import { ALIAS_PERMIS, COUCHE_PERMIS } from '../src/lib/couches/permis/champs.js';
import type { Commune } from '#lib/types.js';
import { choisir, lireDemande, reponseXml, xmlWms } from './faux-wms.js';

/**
 * Faux WMS du canton (couche des permis, CAMAC) et fichiers des communes, pour les tests : un `fetch` qui
 * répond aux seules requêtes qu'envoie le module de données Permis, et garde la trace de chacune.
 */

/** Une commune de l'index, sans lac : son cadre est son emprise, et son hôtel de ville en est le centre. */
export function commune(bfs: number, nom: string, bbox: Commune['bbox']): Commune {
	const [w, s, e, n] = bbox;
	const slug = nom.toLowerCase();
	return { bfs, nom, slug, habitants: 1000, bbox, cadre: bbox, hotel: [(w + e) / 2, (s + n) / 2], adresse: '', anciens: [] };
}

export const PULLY: Commune = commune(5590, 'Pully', [6.65, 46.49, 6.7, 46.52]);
export const LUTRY: Commune = commune(5606, 'Lutry', [6.7, 46.49, 6.75, 46.52]);

/** Limites carrées, sans lac : le rattachement par position est alors évident. */
export const carre = ([w, s, e, n]: Commune['bbox']) => [[[[w, s], [e, s], [e, n], [w, n], [w, s]]]];

export interface EntiteCamac {
	attributes: Record<string, string | number | null>;
	geometry?: { x: number; y: number };
}

/**
 * Un dossier CAMAC, ses champs sous leurs noms ; par défaut, une construction à l'enquête à Pully. Son `OBJECTID`
 * est son n° CAMAC, sauf mention.
 */
export function entite(no: number, a: Record<string, string | number | null> = {}, [x, y] = [6.67, 46.5]): EntiteCamac {
	return {
		attributes: {
			OBJECTID: no,
			NO_CAMAC: no,
			NO_FAO: null,
			DATE_ENQUETE: 'Du 19.09.2026 au 19.10.2026',
			NATURE: 'Construction nouvelle',
			DESCRIPTION: null,
			DECISION_COMMUNALE: null,
			DATE_DECISION: null,
			URL: null,
			ETAT: 'Enquête publique en cours',
			...a
		},
		geometry: { x, y }
	};
}

const annee = (e: EntiteCamac) => String(e.attributes.DATE_ENQUETE ?? '').slice(9, 13);

/** Le sous-ensemble du SQL ArcGIS qu'emploie le module de données. */
function filtre(where: string): (e: EntiteCamac) => boolean {
	if (where === '1=1') return () => true;
	let m = where.match(/^NO_CAMAC IN \(([\d,]+)\)$/);
	if (m) {
		const ids = new Set(m[1].split(',').map(Number));
		return (e) => ids.has(Number(e.attributes.NO_CAMAC));
	}
	m = where.match(/^SUBSTRING\(DATE_ENQUETE FROM 10 FOR 4\) = '(\d{4})'$/);
	if (m) {
		const a = m[1];
		return (e) => annee(e) === a;
	}
	m = where.match(
		/^\(ETAT = '(.+?)' OR \(ETAT = '(.+?)' AND SUBSTRING\(DATE_ENQUETE FROM 10 FOR 4\) >= '(\d{4})'\)\)$/
	);
	if (m) {
		const [, enquete, procedure, a] = m;
		return (e) => e.attributes.ETAT === enquete || (e.attributes.ETAT === procedure && annee(e) >= a);
	}
	throw new Error(`Requête non prévue par le faux canton : ${where}`);
}

/** Les champs d'un dossier sous leurs alias, comme le WMS les écrit (avec la forme du point). */
function versXml(e: EntiteCamac) {
	const champs = Object.fromEntries(
		Object.entries(ALIAS_PERMIS).map(([nom, alias]) => [alias, e.attributes[nom] ?? null])
	);
	return { champs, point: e.geometry ? ([e.geometry.x, e.geometry.y] as [number, number]) : undefined };
}

export interface FauxCanton {
	fetch: typeof fetch;
	/** Clauses `where` des requêtes reçues, sans les bornes d'`OBJECTID` du découpage, dans l'ordre. */
	requetes: string[];
	/** Nombre de réponses pleines (2000 entités) rendues : le site a dû redécouper. */
	pleines: number;
	/** Le service répond désormais par cette erreur HTTP (`null` : rétabli). */
	panne(statut: number | null): void;
	/** Le service devient injoignable, comme sans réseau : `fetch` échoue (`false` : rétabli). */
	horsLigne(oui: boolean): void;
}

export function fauxCanton(entites: EntiteCamac[], communes: Commune[] = [PULLY, LUTRY]): FauxCanton {
	const requetes: string[] = [];
	let pleines = 0;
	let statutPanne: number | null = null;
	let injoignable = false;
	const json = (corps: unknown, status = 200) =>
		new Response(JSON.stringify(corps), { status, headers: { 'Content-Type': 'application/json' } });

	const repondre = async (entree: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const url = new URL(entree instanceof Request ? entree.url : String(entree), 'http://localhost');
		if (url.pathname.endsWith('/communes.json')) return json(communes);
		if (url.pathname.endsWith('/communes-limites.json'))
			return json(Object.fromEntries(communes.map((c) => [c.bfs, carre(c.bbox)])));
		if (url.hostname !== 'www.ogc.vd.ch' || !url.pathname.endsWith('/WMSServer'))
			throw new Error(`Adresse non prévue : ${url}`);
		if (init?.method && init.method !== 'GET') throw new Error(`Méthode non prévue : ${init.method}`);
		if (injoignable) throw new TypeError('Failed to fetch');
		if (statutPanne) return new Response('', { status: statutPanne });

		const d = lireDemande(url);
		if (d.couche !== COUCHE_PERMIS) throw new Error(`Couche non prévue par le faux canton : ${d.couche}`);
		requetes.push(d.where);
		const choisies = choisir(
			d,
			entites,
			filtre(d.where),
			(e) => Number(e.attributes.OBJECTID),
			(e) => (e.geometry ? [e.geometry.x, e.geometry.y] : null)
		);
		if (choisies.length >= 2000) pleines++;
		return reponseXml(xmlWms(d.couche, choisies.map(versXml)));
	};

	return {
		fetch: repondre as typeof fetch,
		requetes,
		get pleines() {
			return pleines;
		},
		panne: (s) => (statutPanne = s),
		horsLigne: (oui) => (injoignable = oui)
	};
}

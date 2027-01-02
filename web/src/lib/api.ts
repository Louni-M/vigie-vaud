import { browser } from '$app/env';
import { delaiDepasse, memoPromesse, requeteAvecDelai } from './chargement.js';
import { ALIAS_PERMIS, COUCHE_PERMIS } from './couches/permis/champs.js';
import type { CauseEchec } from './fraicheur.js';
import type { Emprise } from './types.js';

/**
 * Client du service WMS public du canton, et ce qu'il partage entre la couche Permis (« vd.demande_permis_construire »,
 * CAMAC) et les restrictions de circulation de la DGMR : l'appel `GetFeatureInfo`, sa lecture, le découpage des
 * réponses pleines, la nouvelle tentative et la cause d'un échec.
 *
 * Le canton a fermé l'API REST de son MapServer le 30 novembre 2026 (`/MapServer/537/query` répond 404, `/export`
 * 403) et garde le WMS, son géoservice publié (ADR 0019). Le WMS n'a ni `/query` ni pagination : le site lui demande
 * l'information d'un seul pixel grand comme la zone voulue, filtrée côté serveur par le paramètre `layerDefs`, au
 * format `application/vnd.esri.wms_raw_xml`, le seul qui porte la géométrie.
 *
 * Le site ne stocke ni ne rediffuse aucune donnée CAMAC ni DGMR : c'est le navigateur du visiteur qui interroge
 * directement www.ogc.vd.ch. Ce module refuse donc de s'exécuter ailleurs que dans le navigateur
 * (pré-génération, serveur de développement).
 */

/** Le WMS public de l'État de Vaud. Le nom d'hôte sans `www.` ne se résout pas. */
export const WMS = 'https://www.ogc.vd.ch/public/services/OGC/wmsVD/MapServer/WMSServer';
/**
 * Entités au plus par réponse (`maxRecordCount` du serveur, mesuré le 9 décembre 2026). Une réponse qui en compte
 * autant est pleine : elle peut en taire d'autres, et son intervalle est redécoupé.
 */
export const PLEIN = 2000;
/**
 * Le pixel interrogé touche les entités à 3 fois son côté de son coin nord-ouest, vers l'est comme vers l'ouest, le
 * nord comme le sud (mesuré le 9 décembre 2026, sur le plus grand côté d'un pixel non carré). Le pixel d'une emprise
 * est donc carré, de côté le cinquième de sa plus grande dimension, et son coin nord-ouest est au centre de
 * l'emprise : la zone touchée s'étend à 0,6 fois cette dimension de chaque côté du centre, soit un cinquième de marge
 * sur la moitié qu'il faut couvrir. Le client garde ensuite ce qui est dans l'emprise.
 */
const COTE_PAR_DIMENSION = 1 / 5;
/** Le pixel qui couvre tout le canton, en WGS84 [ouest, sud, est, nord], marge comprise. */
const CANTON: Emprise = [5.9, 46.1, 7.3, 47.0];
/** Requêtes simultanées au plus vers le canton : par politesse, et les navigateurs en limitent le nombre. */
const SIMULTANEES = 6;
/** Délai avant l'unique nouvelle tentative automatique d'un chargement raté. */
const RETENTE_MS = 5_000;

type Fetch = typeof fetch;

/** [longitude, latitude], en WGS84. */
export type Coordonnees = [number, number];

/** Une entité telle que le WMS la décrit : ses champs sous leurs alias, et sa géométrie en WGS84. */
export interface EntiteWms {
	/** Champs sous leur alias (« N° CAMAC », « Statut demande ») ; « Null » du serveur devient `null`. */
	champs: Record<string, string | null>;
	/** Un point, des lignes (une par chemin d'une polyligne), ou rien. */
	geometrie: { point: Coordonnees } | { lignes: Coordonnees[][] } | null;
}

export class ErreurApi extends Error {
	constructor(
		message: string,
		readonly hors_ligne = false
	) {
		super(message);
	}
}

/** Un service, tel que le nomment ses messages d'erreur. */
export interface NomService {
	/** « Le service du canton », « La DGMR » : « … ne répond pas. » */
	sujet: string;
	/** « du service du canton », « de la DGMR » : « Réponse illisible … » */
	complement: string;
}

/* ---- L'adresse d'une demande ---- */

/**
 * L'adresse `GetFeatureInfo` des entités de `couche` qui répondent à `where` (SQL ArcGIS, sur les noms de champs :
 * `NO_CAMAC IN (…)`, `OBJECTID > 12`) et qui tombent dans `emprise`, ou dans tout le canton. La zone touchée déborde
 * l'emprise : à l'appelant de garder ce qui y est.
 */
export function adresseWms(couche: string, where: string, emprise?: Emprise, nombre = PLEIN): string {
	const [w, s, e, n] = emprise ? pixelCarre(emprise) : CANTON;
	const p = new URLSearchParams({
		SERVICE: 'WMS',
		VERSION: '1.3.0',
		REQUEST: 'GetFeatureInfo',
		LAYERS: couche,
		QUERY_LAYERS: couche,
		STYLES: '',
		// CRS:84 : longitude d'abord, dans BBOX comme dans les coordonnées rendues.
		CRS: 'CRS:84',
		BBOX: [w, s, e, n].join(','),
		WIDTH: '1',
		HEIGHT: '1',
		I: '0',
		J: '0',
		INFO_FORMAT: 'application/vnd.esri.wms_raw_xml',
		FEATURE_COUNT: String(nombre),
		layerDefs: JSON.stringify({ [couche]: where })
	});
	return `${WMS}?${p}`;
}

/** Le pixel carré dont la zone touchée couvre `emprise` : son coin nord-ouest au centre (voir `COTE_PAR_DIMENSION`). */
export function pixelCarre([w, s, e, n]: Emprise): Emprise {
	const cote = Math.max(e - w, n - s) * COTE_PAR_DIMENSION;
	const [x, y] = [(w + e) / 2, (s + n) / 2];
	return [x, y - cote, x + cote, y];
}

/* ---- La lecture d'une réponse ---- */

const ENTITES = /<(?:\w+:)?FeatureInfo>([\s\S]*?)<\/(?:\w+:)?FeatureInfo>/g;
const CHAMPS = /<(?:\w+:)?Field>([\s\S]*?)<\/(?:\w+:)?Field>/g;
const balise = (nom: string) => new RegExp(`<(?:\\w+:)?${nom}>([\\s\\S]*?)</(?:\\w+:)?${nom}>`);
const NOM = balise('FieldName');
const VALEUR = balise('FieldValue');
const GEOMETRIE = balise('FieldGeometry');
const CHEMINS = /<(?:\w+:)?Path>([\s\S]*?)<\/(?:\w+:)?Path>/g;
const POINTS = /<(?:\w+:)?Point>([^<]*)<\/(?:\w+:)?Point>/g;
const ENTITES_XML: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/** Le texte d'un élément : ses sections CDATA telles quelles, le reste décodé. */
function texte(contenu: string): string {
	return contenu
		.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
		.map((m) =>
			m.startsWith('<![CDATA[')
				? m.slice(9, -3)
				: m.replace(/&(#x[\da-fA-F]+|#\d+|\w+);/g, (tout, e: string) =>
						e[0] === '#'
							? String.fromCodePoint(Number(e[1] === 'x' ? `0${e.slice(1)}` : e.slice(1)))
							: (ENTITES_XML[e] ?? tout)
					)
		)
		.join('')
		.trim();
}

/** Une emprise large autour du canton (longitudes, latitudes) : un point au-dehors n'est pas une position lue. */
const AUTOUR_DU_CANTON: Emprise = [5.5, 45.7, 7.8, 47.5];
const NOMBRE = /^-?\d+(?:\.\d+)?$/;

/** « 6.67,46.5 », ou `null` si une composante manque, n'est pas un nombre ou tombe loin du canton. */
function coordonnee(xy: string): Coordonnees | null {
	const composantes = xy.split(',').map((c) => c.trim());
	if (composantes.length < 2 || !composantes.slice(0, 2).every((c) => NOMBRE.test(c))) return null;
	const [x, y] = composantes.map(Number);
	const [w, s, e, n] = AUTOUR_DU_CANTON;
	return x >= w && x <= e && y >= s && y <= n ? [x, y] : null;
}

/** Les points d'un élément, ou `null` si l'un d'eux ne se lit pas : un tracé auquel il en manque un serait faux. */
function coordonnees(contenu: string): Coordonnees[] | null {
	const points = [...contenu.matchAll(POINTS)].map(([, xy]) => coordonnee(xy));
	return points.every((p) => p !== null) ? points : null;
}

/**
 * Les entités d'une réponse `application/vnd.esri.wms_raw_xml`. Une exception WMS (`ServiceException`), ou une
 * réponse qui n'est pas un `FeatureInfoResponse`, rejette par `Error`. Une géométrie dont un point ne se lit pas vaut
 * `null`, comme une géométrie absente.
 */
export function lireReponseWms(xml: string): EntiteWms[] {
	if (/<(?:\w+:)?ServiceExceptionReport\b/.test(xml)) {
		const raison = xml.match(/<(?:\w+:)?ServiceException\b[^>]*>([\s\S]*?)<\/(?:\w+:)?ServiceException>/)?.[1];
		throw new Error(texte(raison ?? '') || 'exception WMS');
	}
	if (!/FeatureInfoResponse/.test(xml)) throw new Error('réponse sans FeatureInfoResponse');
	return [...xml.matchAll(ENTITES)].map(([, entite]) => {
		const champs: EntiteWms['champs'] = {};
		let geometrie: EntiteWms['geometrie'] = null;
		for (const [, champ] of entite.matchAll(CHAMPS)) {
			const g = champ.match(GEOMETRIE)?.[1];
			if (g !== undefined) {
				const chemins = [...g.matchAll(CHEMINS)].map(([, c]) => coordonnees(c));
				const points = coordonnees(g);
				if (chemins.length) geometrie = chemins.every((c) => c !== null) ? { lignes: chemins } : null;
				else if (points?.length) geometrie = { point: points[0] };
				continue;
			}
			const valeur = texte(champ.match(VALEUR)?.[1] ?? '');
			champs[texte(champ.match(NOM)?.[1] ?? '')] = valeur === 'Null' || valeur === '' ? null : valeur;
		}
		return { champs, geometrie };
	});
}

/* ---- L'appel ---- */

/**
 * Un appel `GetFeatureInfo` au WMS du canton, depuis le navigateur seulement, avec délai d'attente. Service
 * injoignable ou trop lent, erreur HTTP, réponse illisible et exception WMS (HTTP 200) rejettent par `ErreurApi`,
 * hors ligne si le navigateur le dit.
 */
export async function appelWms(f: Fetch, nom: NomService, adresse: string): Promise<EntiteWms[]> {
	if (!browser) throw new Error(`${nom.sujet} : appel réservé au navigateur.`);
	let r: Response;
	try {
		r = await requeteAvecDelai(f, adresse);
	} catch (e) {
		const delai = delaiDepasse(e);
		throw new ErreurApi(
			delai ? `${nom.sujet} ne répond pas.` : `${nom.sujet} est injoignable.`,
			!delai && globalThis.navigator?.onLine === false
		);
	}
	if (!r.ok) throw new ErreurApi(`${nom.sujet} a répondu ${r.status}.`);
	const xml = await r.text().catch(() => {
		throw new ErreurApi(`Réponse illisible ${nom.complement}.`);
	});
	try {
		return lireReponseWms(xml);
	} catch (e) {
		throw new ErreurApi(`Erreur ${nom.complement} : ${(e as Error).message}.`);
	}
}

/**
 * Toutes les entités qui répondent à `where`, sans troncature : `demander` envoie une clause et rend ses entités.
 * Une réponse pleine (`PLEIN` entités ou plus) est écartée et son intervalle d'`OBJECTID` coupé en deux à la médiane
 * des `OBJECTID` reçus, jusqu'à ce qu'aucune réponse gardée ne soit pleine. Chaque moitié exclut au moins la moitié
 * des entités reçues : le découpage s'arrête. Une entité sans `OBJECTID` dans une réponse pleine rejette.
 */
export async function chercherSansTroncature(
	demander: (where: string) => Promise<EntiteWms[]>,
	where: string
): Promise<EntiteWms[]> {
	async function intervalle(apres: number | null, jusqua: number | null): Promise<EntiteWms[]> {
		const bornes = [apres !== null && `OBJECTID > ${apres}`, jusqua !== null && `OBJECTID <= ${jusqua}`].filter(Boolean);
		const es = await demander(bornes.length ? `(${where}) AND ${bornes.join(' AND ')}` : where);
		if (es.length < PLEIN) return es;
		const ids = es.map((e) => Number(e.champs.OBJECTID)).sort((a, b) => a - b);
		if (!ids.every(Number.isInteger)) throw new ErreurApi('Réponse pleine sans OBJECTID : impossible de la découper.');
		const m = ids[(ids.length - 1) >> 1];
		const [gauche, droite] = await Promise.all([intervalle(apres, m), intervalle(m, jusqua)]);
		return gauche.concat(droite);
	}
	return intervalle(null, null);
}

/* ---- Partagé par les deux couches ---- */

/** `g()`, et s'il échoue, une seule nouvelle tentative automatique au bout d'environ 5 s. */
export function retenterUneFois<T>(g: () => Promise<T>): Promise<T> {
	return g().catch(async () => {
		await new Promise((ok) => setTimeout(ok, RETENTE_MS));
		return g();
	});
}

/** La cause d'un échec : hors ligne si le navigateur le dit (ou le client), sinon le service est indisponible. */
export const causeEchec = (e: unknown): CauseEchec =>
	(e instanceof ErreurApi && e.hors_ligne) || globalThis.navigator?.onLine === false ? 'hors_ligne' : 'indisponible';

/** File d'attente : au plus SIMULTANEES requêtes en vol vers le canton, par client. */
export function fileDAttente(): <T>(g: () => Promise<T>) => Promise<T> {
	let enVol = 0;
	const attente: (() => void)[] = [];
	return async <T>(g: () => Promise<T>): Promise<T> => {
		if (enVol >= SIMULTANEES) await new Promise<void>((r) => attente.push(r));
		enVol++;
		try {
			return await g();
		} finally {
			enVol--;
			attente.shift()?.();
		}
	};
}

/* ---- La couche Permis (CAMAC) ---- */

export type Attributs = Record<string, string | number | null>;
/** Un dossier CAMAC, ses champs sous leurs noms (`NO_CAMAC`, `ETAT`…), sa position en WGS84. */
export interface Entite {
	attributes: Attributs;
	geometry: { x: number; y: number };
}
export interface Requete {
	where: string;
	/** Emprise [ouest, sud, est, nord] en WGS84 : seuls les dossiers qui y sont, bords compris. */
	enveloppe?: Emprise;
	/**
	 * Le message de l'échec quand la réponse est vide, pour une requête qui a toujours des dossiers : le WMS rend une
	 * réponse vide, sans erreur, quand il refuse la clause. Vérifié ici, avant le cache, pour que la réponse rejetée n'y
	 * reste pas et qu'un nouvel essai interroge vraiment le canton. Absent : une réponse vide est juste.
	 */
	siVide?: string;
}

/** Les champs d'une entité sous leurs noms, d'après `alias` ; un alias absent rejette par `ErreurApi`. */
export function renommer<N extends string>(
	e: EntiteWms,
	alias: Record<N, string>,
	nom: NomService
): Record<N, string | null> {
	const r = {} as Record<N, string | null>;
	for (const [champ, a] of Object.entries(alias) as [N, string][]) {
		if (!(a in e.champs)) throw new ErreurApi(`Réponse illisible ${nom.complement} : champ « ${a} » absent.`);
		r[champ] = e.champs[a];
	}
	return r;
}

/**
 * Un dossier, ou `null` s'il n'a pas de n° CAMAC ou pas de position : sans l'un, rien ne l'identifie ; sans l'autre,
 * rien ne dit sa commune.
 */
function versEntite(e: EntiteWms): Entite | null {
	const a: Attributs = renommer(e, ALIAS_PERMIS, CANTON_NOM);
	a.OBJECTID = Number(a.OBJECTID);
	a.NO_CAMAC = Number(a.NO_CAMAC);
	const g = e.geometrie && 'point' in e.geometrie ? e.geometrie.point : null;
	return g && Number.isInteger(a.NO_CAMAC) && a.NO_CAMAC > 0 ? { attributes: a, geometry: { x: g[0], y: g[1] } } : null;
}

const dans = ([w, s, e, n]: Emprise, { geometry: g }: Entite) => g.x >= w && g.x <= e && g.y >= s && g.y <= n;

export interface ClientCanton {
	/**
	 * Tous les dossiers d'une requête, sans troncature (voir `chercherSansTroncature`). Un dossier sans n° ou sans
	 * position est sauté ; une réponse dont aucun dossier ne se lit, ou vide quand elle ne devrait pas l'être
	 * (`siVide`), rejette par `ErreurApi`.
	 */
	chercher(q: Requete): Promise<Entite[]>;
	/** Retire du cache la réponse à cette requête, que l'appelant juge fausse : la suivante interroge le canton. */
	oublier(q: Requete): void;
}

const CANTON_NOM: NomService = { sujet: 'Le service du canton', complement: 'du service du canton' };

/**
 * Client du service du canton, à créer une seule fois : il tient la file d'attente (au plus SIMULTANEES
 * requêtes en vol) et le cache mémoire (une même requête n'est envoyée qu'une fois par visite ; les échecs
 * sont oubliés).
 */
export function creerClientCanton(f: Fetch): ClientCanton {
	const tour = fileDAttente();
	const enCache = memoPromesse<string>();

	const cleDe = (q: Requete) => `${q.where}|${q.enveloppe?.join(',') ?? ''}`;

	function chercher(q: Requete): Promise<Entite[]> {
		return enCache(cleDe(q), async () => {
			const es = await chercherSansTroncature(
				(where) => tour(() => appelWms(f, CANTON_NOM, adresseWms(COUCHE_PERMIS, where, q.enveloppe))),
				q.where
			);
			const lues = es.flatMap((e) => versEntite(e) ?? []);
			if (es.length && !lues.length)
				throw new ErreurApi(`Réponse illisible ${CANTON_NOM.complement} : aucun dossier n’a de n° et de position.`);
			const entites = q.enveloppe ? lues.filter((e) => dans(q.enveloppe!, e)) : lues;
			if (!entites.length && q.siVide) throw new ErreurApi(q.siVide);
			return entites;
		});
	}

	return { chercher, oublier: (q) => enCache.oublier(cleDe(q)) };
}

/** Rejette dès que `signal` est interrompu ; la requête sous-jacente continue et reste en cache. */
export function annulable<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return p;
	if (signal.aborted) return Promise.reject(signal.reason);
	return new Promise<T>((ok, ko) => {
		const stop = () => ko(signal.reason);
		signal.addEventListener('abort', stop, { once: true });
		p.then(ok, ko).finally(() => signal.removeEventListener('abort', stop));
	});
}

/** Chaîne SQL échappée. */
export const sql = (s: string) => `'${s.replace(/'/g, "''")}'`;

import {
	adresseWms,
	appelWms,
	chercherSansTroncature,
	ErreurApi,
	fileDAttente,
	renommer,
	type EntiteWms,
	type NomService
} from '#lib/api.js';
import { jourExiste } from '#lib/dates.js';
import { ALIAS, COUCHES } from './champs.js';
import type { EtatRestriction } from './etats.js';
import type { Geometrie } from './trace.js';

/**
 * Client minimal des restrictions de circulation de la DGMR, sur le WMS de l'État de Vaud : deux couches,
 * `vd.circulation_restriction_actuelle` (en cours) et `vd.circulation_restriction_future` (à venir), deux filtres par
 * date d'une même table. Le transport (appel `GetFeatureInfo`, lecture, découpage) est celui de `api.ts`.
 *
 * Le site ne stocke ni ne rediffuse aucune donnée de la DGMR (norme DCG 8401) : c'est le navigateur du visiteur
 * qui interroge directement www.ogc.vd.ch. Ce module refuse donc de s'exécuter ailleurs que dans le navigateur
 * (pré-génération, serveur de développement). Aucune requête ne porte d'emprise : l'État de Vaud ne reçoit pas la
 * zone affichée.
 */

export type AttributsDgmr = Record<keyof typeof ALIAS, string | number | null>;

/** Une restriction, ses champs sous leurs noms, sa géométrie en GeoJSON WGS84. */
export interface EntiteDgmr {
	properties: AttributsDgmr;
	geometry: Geometrie | null;
}

const DGMR: NomService = { sujet: 'La DGMR', complement: 'de la DGMR' };

type Fetch = typeof fetch;

/**
 * Une date de la DGMR telle que le WMS l'écrit, « 22.09.2026 » ou « 14.12.2026 07:00:00 », en millisecondes : ses
 * composantes codées comme de l'UTC, sans conversion de fuseau, comme l'ancienne API REST les rendait. `null` si
 * elle est vide ou illisible, ou si le jour ou l'heure n'existe pas (« 31.02.2027 »), que `Date` reporterait.
 */
export function dateDgmr(s: string | null): number | null {
	const m = s?.match(/^(\d{2})\.(\d{2})\.(\d{4})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/);
	if (!m) return null;
	const [, j, mo, a, h = '0', mi = '0', se = '0'] = m;
	if (!jourExiste(`${a}-${mo}-${j}`) || Number(h) > 23 || Number(mi) > 59 || Number(se) > 59) return null;
	return Date.UTC(Number(a), Number(mo) - 1, Number(j), Number(h), Number(mi), Number(se));
}

/**
 * Une date absente ou qui ne se lit pas rejette la réponse : la DGMR remplit toujours les deux, et la restriction
 * daterait sinon du 1er janvier 1970.
 */
function dateLue(s: string | null): number {
	const d = dateDgmr(s);
	if (d === null) throw new ErreurApi(`Réponse illisible ${DGMR.complement} : ${s ? `date « ${s} »` : 'date absente'}.`);
	return d;
}

function versEntite(e: EntiteWms): EntiteDgmr {
	const p: AttributsDgmr = renommer(e, ALIAS, DGMR);
	p.OBJECTID = Number(p.OBJECTID);
	p.DATE_DEBUT = dateLue(p.DATE_DEBUT as string | null);
	p.DATE_FIN = dateLue(p.DATE_FIN as string | null);
	const lignes = e.geometrie && 'lignes' in e.geometrie ? e.geometrie.lignes : [];
	const geometry: Geometrie | null =
		lignes.length === 0
			? null
			: lignes.length === 1
				? { type: 'LineString', coordinates: lignes[0] }
				: { type: 'MultiLineString', coordinates: lignes };
	return { properties: p, geometry };
}

export interface ClientDgmr {
	/**
	 * Toutes les restrictions de l'état `etat` (en cours ou à venir) qui répondent à `where` (SQL ArcGIS, sur les noms
	 * de champs : `1=1`, `OBJECTID IN (…)`, `DATE_DEBUT >= DATE 'AAAA-MM-JJ'`), en WGS84, sans troncature. Rejette par
	 * `ErreurApi`.
	 * Le service compare `DATE '…'` à la date telle qu'écrite, minuit compris, sans conversion de fuseau (vérifié
	 * sur l'API REST le 18.10.2026, et sur le WMS le 9.12.2026).
	 */
	chercher(etat: EtatRestriction, where: string): Promise<EntiteDgmr[]>;
}

export function creerClientDgmr(f: Fetch): ClientDgmr {
	const tour = fileDAttente();
	async function chercher(etat: EtatRestriction, where: string): Promise<EntiteDgmr[]> {
		const es = await chercherSansTroncature((w) => tour(() => appelWms(f, DGMR, adresseWms(COUCHES[etat], w))), where);
		return es.map(versEntite);
	}
	return { chercher };
}

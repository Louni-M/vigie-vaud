import type { Emprise } from '#lib/types.js';

/**
 * Le cœur commun des faux services du canton (`faux-canton.ts`) et de la DGMR (`faux-dgmr.ts`) : il lit une demande
 * `GetFeatureInfo` du WMS et écrit sa réponse `application/vnd.esri.wms_raw_xml`, comme le vrai service le
 * 9 décembre 2026 :
 * - le filtre `layerDefs` porte la clause SQL, à laquelle le site ajoute des bornes d'`OBJECTID` ;
 * - le pixel unique touche les entités à 3,5 fois son côté de son centre ;
 * - une réponse compte au plus `FEATURE_COUNT` entités, et jamais plus de 2000, sans ordre ni pagination.
 *
 * Réponses fabriquées, jamais enregistrées : la norme DCG 8401 interdit de rediffuser les données CAMAC et DGMR.
 */

/** Le plafond du vrai serveur (`maxRecordCount`). */
export const PLAFOND = 2000;
/** La zone touchée par le pixel, en multiples de son côté depuis son centre. */
const TOLERANCE = 3.5;

/** Une entité du faux : ses champs sous leurs alias, et sa géométrie en WGS84. */
export interface EntiteXml {
	champs: Record<string, string | number | null>;
	point?: [number, number];
	lignes?: [number, number][][];
}

/** Une demande `GetFeatureInfo` telle que le site l'envoie. */
export interface DemandeWms {
	couche: string;
	/** La clause du site, sans les bornes d'`OBJECTID` que le découpage ajoute. */
	where: string;
	/** Bornes d'`OBJECTID` du découpage : `OBJECTID > apres`, `OBJECTID <= jusqua`. */
	apres: number | null;
	jusqua: number | null;
	/** La zone que touche le pixel, en WGS84. */
	zone: Emprise;
	nombre: number;
	parametres: URLSearchParams;
}

/** Lit une demande du site ; toute autre forme lève une erreur, pour qu'un test la voie. */
export function lireDemande(url: URL): DemandeWms {
	const p = url.searchParams;
	const attendus: Record<string, string> = {
		SERVICE: 'WMS',
		VERSION: '1.3.0',
		REQUEST: 'GetFeatureInfo',
		CRS: 'CRS:84',
		WIDTH: '1',
		HEIGHT: '1',
		I: '0',
		J: '0',
		INFO_FORMAT: 'application/vnd.esri.wms_raw_xml'
	};
	for (const [k, v] of Object.entries(attendus))
		if (p.get(k) !== v) throw new Error(`Paramètre ${k} non prévu par le faux WMS : ${p.get(k)}`);
	const couche = p.get('LAYERS') ?? '';
	if (p.get('QUERY_LAYERS') !== couche) throw new Error('QUERY_LAYERS diffère de LAYERS');
	const defs = JSON.parse(p.get('layerDefs') ?? '{}') as Record<string, string>;
	const brut = defs[couche];
	if (brut === undefined) throw new Error(`layerDefs ne nomme pas la couche ${couche}`);
	let where = brut;
	let apres: number | null = null;
	let jusqua: number | null = null;
	const m = brut.match(/^\((.*)\)((?: AND OBJECTID (?:>|<=) \d+)+)$/);
	if (m) {
		where = m[1];
		apres = Number(m[2].match(/OBJECTID > (\d+)/)?.[1] ?? NaN);
		jusqua = Number(m[2].match(/OBJECTID <= (\d+)/)?.[1] ?? NaN);
		if (Number.isNaN(apres)) apres = null;
		if (Number.isNaN(jusqua)) jusqua = null;
	}
	const [w, s, e, n] = (p.get('BBOX') ?? '').split(',').map(Number);
	const cote = Math.max(e - w, n - s);
	const [x, y] = [(w + e) / 2, (s + n) / 2];
	const zone: Emprise = [x - TOLERANCE * cote, y - TOLERANCE * cote, x + TOLERANCE * cote, y + TOLERANCE * cote];
	return { couche, where, apres, jusqua, zone, nombre: Number(p.get('FEATURE_COUNT') ?? 1), parametres: p };
}

const dansZone = ([w, s, e, n]: Emprise, [x, y]: [number, number]) => x >= w && x <= e && y >= s && y <= n;

/**
 * Les entités que le vrai serveur rendrait : celles que `garde` retient, dans les bornes d'`OBJECTID` et la zone
 * touchée, au plus `nombre` et 2000, dans un ordre qui n'est pas celui des `OBJECTID` (le vrai n'en suit aucun).
 */
export function choisir<E>(
	d: DemandeWms,
	entites: E[],
	garde: (e: E) => boolean,
	objectid: (e: E) => number,
	position: (e: E) => [number, number] | null
): E[] {
	const pos = (e: E) => position(e);
	return entites
		.filter((e) => {
			const id = objectid(e);
			const p = pos(e);
			return (
				garde(e) &&
				(d.apres === null || id > d.apres) &&
				(d.jusqua === null || id <= d.jusqua) &&
				(p === null || dansZone(d.zone, p))
			);
		})
		.sort((a, b) => melange(objectid(a)) - melange(objectid(b)))
		.slice(0, Math.min(d.nombre, PLAFOND));
}

/** Un ordre fixe mais sans rapport avec celui des `OBJECTID`. */
const melange = (id: number) => Math.imul(id, 2654435761) >>> 0;

const cdata = (v: string) => `<![CDATA[${v}]]>`;

/** Une réponse `application/vnd.esri.wms_raw_xml`, à la forme exacte du vrai service ; `null` s'écrit « Null ». */
export function xmlWms(couche: string, entites: EntiteXml[]): string {
	const corps = entites.map(({ champs, point, lignes }) => {
		const lignesChamps = Object.entries(champs).map(
			([nom, v]) =>
				`      <esri_wms:Field><esri_wms:FieldName>${cdata(nom)}</esri_wms:FieldName>` +
				`<esri_wms:FieldValue>${cdata(v === null ? 'Null' : String(v))}</esri_wms:FieldValue></esri_wms:Field>`
		);
		const xy = ([x, y]: [number, number]) => `<esri_wms:Point>${x.toFixed(6)},${y.toFixed(6)}</esri_wms:Point>`;
		if (point) lignesChamps.push(forme('Point', xy(point)));
		if (lignes)
			lignesChamps.push(
				forme(
					'Polyline',
					`<esri_wms:Polyline>\n${lignes.map((l) => `  <esri_wms:Path>\n${l.map(xy).join('\n')}\n  </esri_wms:Path>`).join('\n')}\n</esri_wms:Polyline>`
				)
			);
		return `    <esri_wms:FeatureInfo>\n<esri_wms:CRS>4326</esri_wms:CRS>\n${lignesChamps.join('\n')}\n    </esri_wms:FeatureInfo>`;
	});
	const collection = entites.length
		? `  <esri_wms:FeatureInfoCollection layername="${couche}">\n${corps.join('\n')}\n  </esri_wms:FeatureInfoCollection>\n`
		: '';
	return (
		'<?xml version="1.0" encoding="UTF-8"?>\n<esri_wms:FeatureInfoResponse version="1.3.0"\n' +
		'\txmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n\txmlns:esri_wms="http://www.esri.com/wms"\n' +
		`\txmlns="http://www.esri.com/wms">\n${collection}</esri_wms:FeatureInfoResponse>\n`
	);
}

function forme(type: string, geometrie: string): string {
	return (
		`      <esri_wms:Field>\n        <esri_wms:FieldName>Shape</esri_wms:FieldName>\n` +
		`        <esri_wms:FieldValue>${cdata(type)}</esri_wms:FieldValue>\n        <esri_wms:FieldGeometry>\n` +
		`${geometrie}\n        </esri_wms:FieldGeometry>\n      </esri_wms:Field>`
	);
}

export const reponseXml = (xml: string) =>
	new Response(xml, { status: 200, headers: { 'Content-Type': 'application/vnd.esri.wms_raw_xml' } });

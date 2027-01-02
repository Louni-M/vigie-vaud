import { nombre } from '#lib/almanach/typographie.js';
import { heureDe, jourDe, joursEntre } from '#lib/dates.js';
import type { Commune } from '#lib/types.js';

/**
 * La prévision du modèle ICON-CH1 de MétéoSuisse à l'hôtel de ville d'une commune, lue sur Open-Meteo depuis le
 * navigateur (CORS ouvert, sans clé). Une lecture est faite de deux requêtes, réussies ensemble : la prévision
 * (`adressePrevision`) et l'heure du calcul du modèle (`META`). Ce module est pur : il construit les adresses, lit les
 * réponses et dit ce que l'onglet montre à un instant donné, toujours passé en argument. Les lectures et relectures
 * sont ailleurs.
 *
 * Mesuré le 14 décembre 2026 :
 * - les instants sont demandés en secondes UTC (`timeformat=unixtime`) et écrits à l'heure de Lausanne : avec
 *   `timezone=Europe/Zurich`, un seul décalage vaut pour toute la série, ce qui fausse d'une heure les lignes situées de
 *   l'autre côté d'un changement d'heure ;
 * - une valeur de la série horaire cumule l'heure qui précède son instant ; `current` porte le quart d'heure commencé
 *   et cumule ses précipitations sur 15 minutes, et n'en donne donc pas pour l'heure ;
 * - le modèle a des valeurs pour 33 heures environ après le début de son calcul, puis la série continue en `null` ;
 * - une erreur est un JSON `{"error": true, "reason": …}`.
 */

/** Adresse de la prévision. */
export const FORECAST = 'https://api.open-meteo.com/v1/forecast';
/** Adresse de l'état du modèle, d'où vient l'heure de son calcul. */
export const META = 'https://api.open-meteo.com/data/meteoswiss_icon_ch1/static/meta.json';
/** Au-delà, « Maintenant » n'est plus montré : la prévision lue est périmée. */
export const PEREMPTION_MS = 30 * 60_000;
/** Heures listées au plus. */
export const HEURES_LISTEES = 24;

const HEURE_MS = 3_600_000;

/** Les grandeurs demandées, dans l'ordre de l'adresse ; ni ressenti, ni humidité, ni pression. */
const GRANDEURS = [
	'temperature_2m',
	'weather_code',
	'is_day',
	'precipitation',
	'wind_speed_10m',
	'wind_gusts_10m'
] as const;

/** L'adresse de la prévision du modèle à l'hôtel de ville `[lon, lat]`. */
export function adressePrevision([lon, lat]: readonly [number, number]): string {
	const q = new URLSearchParams({
		latitude: String(lat),
		longitude: String(lon),
		models: 'meteoswiss_icon_ch1',
		current: GRANDEURS.join(','),
		hourly: GRANDEURS.join(','),
		wind_speed_unit: 'kmh',
		timeformat: 'unixtime'
	});
	return `${FORECAST}?${q}`;
}

/** Une réponse d'Open-Meteo illisible : une erreur, une forme inattendue, une grandeur absente ou inconnue. */
export class ReponseIllisible extends Error {
	constructor() {
		super('La prévision est illisible.');
		this.name = 'ReponseIllisible';
	}
}

/** Le dessin du ciel d'une famille de codes WMO. */
export type Dessin =
	| 'degage'
	| 'peu-nuageux'
	| 'nuageux'
	| 'couvert'
	| 'brouillard'
	| 'bruine'
	| 'pluie-verglacante'
	| 'pluie'
	| 'neige'
	| 'averses'
	| 'averses-neige'
	| 'orage';

/** Le pictogramme du ciel d'une heure : son dessin, la lune remplaçant le soleil la nuit. */
export interface Pictogramme {
	dessin: Dessin;
	nuit: boolean;
}

/** Le dessin et le mot du ciel de chaque code WMO de `weather_code`, de jour puis de nuit. */
const CIEL: Record<number, { dessin: Dessin; mots: readonly [string, string] }> = {};
const famille = (codes: number[], dessin: Dessin, jour: string, nuit = jour) => {
	for (const c of codes) CIEL[c] = { dessin, mots: [jour, nuit] };
};
famille([0], 'degage', 'soleil', 'clair');
famille([1], 'peu-nuageux', 'peu nuageux');
famille([2], 'nuageux', 'nuageux');
famille([3], 'couvert', 'couvert');
famille([45, 48], 'brouillard', 'brouillard');
famille([51, 53, 55], 'bruine', 'bruine');
famille([56, 57, 66, 67], 'pluie-verglacante', 'pluie verglaçante');
famille([61, 63, 65], 'pluie', 'pluie');
famille([71, 73, 75, 77], 'neige', 'neige');
famille([80, 81, 82], 'averses', 'averses');
famille([85, 86], 'averses-neige', 'averses de neige');
famille([95, 96, 99], 'orage', 'orage');

/**
 * Le ciel d'un code WMO, de jour ou de nuit : « soleil » le jour, « clair » la nuit. Lève `ReponseIllisible` sur un
 * code inconnu.
 */
export function ciel(code: number, jour: boolean): string {
	const c = CIEL[code];
	if (!c) throw new ReponseIllisible();
	return c.mots[jour ? 0 : 1];
}

/** Le pictogramme d'un code WMO, de jour ou de nuit. Lève `ReponseIllisible` sur un code inconnu. */
export function pictogramme(code: number, jour: boolean): Pictogramme {
	const c = CIEL[code];
	if (!c) throw new ReponseIllisible();
	return { dessin: c.dessin, nuit: !jour };
}

/** Les grandeurs d'une heure de la série, telles que le modèle les donne ; `null` : valeur absente. */
export interface Grandeurs {
	/** °C. */
	temperature: number | null;
	/** Code WMO du temps. */
	code: number | null;
	/** Il fait jour (`is_day`). */
	jour: boolean | null;
	/** Millimètres cumulés sur l'heure qui précède `a`. */
	precipitation: number | null;
	/** km/h. */
	vent: number | null;
	/** km/h. */
	rafales: number | null;
}

/** Une heure de la série. */
export interface HeurePrevue extends Grandeurs {
	/** Instant (ms) : la fin de l'heure dont la ligne donne le cumul. */
	a: number;
}

/** Une réponse de la prévision, lue. */
export interface Prevision {
	/** L'altitude à laquelle Open-Meteo ramène la prévision (m). */
	altitude: number;
	/** Le temps du quart d'heure en cours, sans ses précipitations sur 15 minutes. */
	maintenant: { temperature: number; code: number; jour: boolean; vent: number; rafales: number };
	/** La série horaire entière, `null` en fin de série compris. */
	heures: HeurePrevue[];
}

type Objet = Record<string, unknown>;
const objet = (v: unknown): Objet | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Objet) : null);
const fini = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Un nombre exigé ; lève sinon. */
function exige(v: unknown): number {
	if (!fini(v)) throw new ReponseIllisible();
	return v;
}
/** Un nombre ou `null` ; lève sur toute autre valeur. */
function nombreOuNull(v: unknown): number | null {
	if (v === null) return null;
	return exige(v);
}
function code(v: number): number {
	if (!(v in CIEL)) throw new ReponseIllisible();
	return v;
}
function jour(v: number): boolean {
	if (v !== 0 && v !== 1) throw new ReponseIllisible();
	return v === 1;
}
const complete = (h: Grandeurs) => Object.values(h).every((v) => v !== null);

/**
 * La réponse de la prévision. Lève `ReponseIllisible` sur une erreur, une altitude absente, un `current` incomplet, une
 * série vide, des séries de longueurs différentes, une valeur qui n'est ni un nombre ni `null`, un code du temps
 * inconnu, ou une série dont aucune heure n'a toutes ses valeurs. Les `null` de la série sont gardés.
 */
export function lirePrevision(json: unknown): Prevision {
	const r = objet(json);
	if (!r || r.error) throw new ReponseIllisible();
	const c = objet(r.current);
	const h = objet(r.hourly);
	if (!c || !h) throw new ReponseIllisible();

	const temps = h.time;
	if (!Array.isArray(temps) || temps.length === 0) throw new ReponseIllisible();
	const series = GRANDEURS.map((g) => {
		const s = h[g];
		if (!Array.isArray(s) || s.length !== temps.length) throw new ReponseIllisible();
		return s.map(nombreOuNull);
	});
	const [t, w, d, p, v, g] = series;
	const heures = temps.map(
		(s, i): HeurePrevue => ({
			a: exige(s) * 1000,
			temperature: t[i],
			code: w[i] === null ? null : code(w[i]),
			jour: d[i] === null ? null : jour(d[i]),
			precipitation: p[i],
			vent: v[i],
			rafales: g[i]
		})
	);
	if (!heures.some(complete)) throw new ReponseIllisible();

	return {
		altitude: exige(r.elevation),
		maintenant: {
			temperature: exige(c.temperature_2m),
			code: code(exige(c.weather_code)),
			jour: jour(exige(c.is_day)),
			vent: exige(c.wind_speed_10m),
			rafales: exige(c.wind_gusts_10m)
		},
		heures
	};
}

/** L'heure (ms) du calcul du modèle, tirée de son meta.json. Lève `ReponseIllisible` quand elle n'y est pas. */
export function lireCalcul(json: unknown): number {
	return exige(objet(json)?.last_run_initialisation_time) * 1000;
}

/**
 * Les grandeurs écrites : « 7 °C », « couvert », « 0,2 mm », « 15 km/h » ; « — » pour une valeur absente. Le
 * pictogramme du ciel l'accompagne, `null` quand le ciel est absent.
 */
export interface GrandeursEcrites {
	ciel: string;
	pictogramme: Pictogramme | null;
	temperature: string;
	precipitation: string;
	vent: string;
	rafales: string;
}

/** Une ligne de la liste des heures à venir. */
export interface Ligne extends GrandeursEcrites {
	/** Instant (ms) de la ligne. */
	a: number;
	/** « 22 h », à l'heure de Lausanne. */
	heure: string;
	/**
	 * Sur la première ligne de chaque autre jour que celui de l'instant d'affichage, sinon `null`. « après-demain » : la
	 * nuit du passage à l'heure d'été, 24 heures enjambent une journée de 23 heures.
	 */
	jour: 'demain' | 'après-demain' | null;
}

/** Ce que l'onglet montre de la prévision à un instant donné. */
export interface Affichage {
	/** Le temps qu'il fait, ou `null` quand la dernière lecture réussie a `PEREMPTION_MS` ou plus. */
	maintenant: GrandeursEcrites | null;
	/** « prévision lue à 21 h 15, pas actualisée depuis » quand `maintenant` est retiré, sinon `null`. */
	perimee: string | null;
	/** Les heures à venir, de l'heure pleine suivante, `HEURES_LISTEES` au plus. */
	lignes: Ligne[];
	/** « prévision disponible jusqu'à 4 h » quand la série s'arrête avant `HEURES_LISTEES` lignes, sinon `null`. */
	fin: string | null;
	/** Le point de la prévision et son altitude, en une phrase. */
	lieu: string;
}

const ABSENT = '—';
/** Un entier, sans « -0 » pour une valeur arrondie à zéro. */
const entier = (x: number) => nombre.format(Math.round(x) + 0);
const ecrit = (x: number | null, format: (x: number) => string) => (x === null ? ABSENT : format(x));

function ecrire(g: Grandeurs): GrandeursEcrites {
	return {
		ciel: g.code === null || g.jour === null ? ABSENT : ciel(g.code, g.jour),
		pictogramme: g.code === null || g.jour === null ? null : pictogramme(g.code, g.jour),
		temperature: ecrit(g.temperature, (x) => `${entier(x)} °C`),
		precipitation: ecrit(g.precipitation, (x) => `${nombre.format(x)} mm`),
		vent: ecrit(g.vent, (x) => `${entier(x)} km/h`),
		rafales: ecrit(g.rafales, (x) => `${entier(x)} km/h`)
	};
}

/**
 * Ce que l'onglet montre de la prévision `p` à `maintenant`, la dernière lecture réussie datant de `luA` (ms).
 *
 * La liste commence à l'heure pleine suivante et s'arrête à la dernière heure qui a toutes ses valeurs ; une valeur
 * absente plus tôt s'écrit « — ». « Maintenant » prend les précipitations de l'heure en cours dans la série horaire.
 * La position de l'hôtel de ville est approximative quand la commune n'a pas d'adresse.
 *
 * Rend `null` quand aucune heure à venir ne reste : l'onglet est alors en échec, comme sans lecture.
 */
export function affichage(
	p: Prevision,
	commune: Pick<Commune, 'adresse'>,
	luA: number,
	maintenant: number
): Affichage | null {
	const suivante = Math.floor(maintenant / HEURE_MS) * HEURE_MS + HEURE_MS;
	const derniere = p.heures.findLast(complete);
	const aVenir = p.heures.filter((h) => h.a >= suivante && h.a <= (derniere?.a ?? -Infinity)).slice(0, HEURES_LISTEES);
	if (aVenir.length === 0) return null;

	const aujourdhui = jourDe(new Date(maintenant));
	let jourPrecedent = aujourdhui;
	const lignes = aVenir.map((h): Ligne => {
		const j = jourDe(new Date(h.a));
		const autreJour = j !== jourPrecedent;
		jourPrecedent = j;
		return { a: h.a, heure: heureDe(h.a), jour: autreJour ? (joursEntre(aujourdhui, j) > 1 ? 'après-demain' : 'demain') : null, ...ecrire(h) };
	});

	const perimee = maintenant - luA >= PEREMPTION_MS;
	const enCours = p.heures.find((h) => h.a === suivante)?.precipitation ?? null;
	const altitude = `vers ${entier(p.altitude)} m d’altitude`;
	return {
		maintenant: perimee ? null : ecrire({ ...p.maintenant, precipitation: enCours }),
		perimee: perimee ? `prévision lue à ${heureDe(luA)}, pas actualisée depuis` : null,
		lignes,
		fin: lignes.length < HEURES_LISTEES ? `prévision disponible jusqu’à ${lignes[lignes.length - 1].heure}` : null,
		lieu: commune.adresse
			? `Prévision du modèle pour l’hôtel de ville, ${altitude}.`
			: `Prévision du modèle pour un point approximatif de la commune, ${altitude}.`
	};
}

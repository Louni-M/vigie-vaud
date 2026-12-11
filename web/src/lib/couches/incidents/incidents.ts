import type { Incident } from '#lib/schema.js';

/**
 * Les règles de la couche Incidents, sans état ni navigateur (ADR 0021) : la fenêtre de 90 jours, l'âge d'un Incident
 * tel que la carte le teinte, les Incidents d'une commune, et le regroupement par commune que dessine la carte.
 */

/** Le cron garde 90 jours ; le site les compte depuis l'horloge du visiteur, au cas où le cron s'arrêterait. */
export const FENETRE_JOURS = 90;
const JOUR_MS = 86_400_000;

/** L'âge d'un Incident, en trois teintes sur la carte : la semaine, le mois, le reste de la fenêtre. */
export type Age = 'semaine' | 'mois' | 'ancien';

export const AGES: readonly { age: Age; libelle: string }[] = [
	{ age: 'semaine', libelle: '7 derniers jours' },
	{ age: 'mois', libelle: '30 derniers jours' },
	{ age: 'ancien', libelle: `jusqu’à ${FENETRE_JOURS} jours` }
];

/**
 * L'âge d'un Incident publié à `date`, vu à `maintenant` (ms), en jours civils à Lausanne comme `depuis` : « il y a
 * 7 jours » est de la semaine. Une date à venir (horloge en retard) est de la semaine.
 */
export function ageDe(date: string, maintenant: number): Age {
	const jours = joursDepuis(date, maintenant);
	if (jours <= 7) return 'semaine';
	if (jours <= 30) return 'mois';
	return 'ancien';
}

/**
 * Les Incidents de la fenêtre à `maintenant`, du plus récent au plus ancien (à égalité, par identifiant). Un Incident
 * daté de plus d'un jour à venir n'y est pas : le cron le refuse, un fichier qui en aurait un est faux.
 */
export function dansLaFenetre(incidents: readonly Incident[], maintenant: number): Incident[] {
	const limite = maintenant - FENETRE_JOURS * JOUR_MS;
	const futur = maintenant + JOUR_MS;
	return incidents
		.filter((i) => Date.parse(i.date) >= limite && Date.parse(i.date) <= futur)
		.sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/** Les Incidents qui nomment la commune (n° OFS), dans l'ordre reçu. */
export const deLaCommune = (incidents: readonly Incident[], bfs: number): Incident[] =>
	incidents.filter((i) => i.communes.includes(bfs));

/** Les Incidents qui ne nomment aucune commune : le fil du canton. */
export const duCanton = (incidents: readonly Incident[]): Incident[] => incidents.filter((i) => i.communes.length === 0);

/** Une commune sur la carte : combien d'Incidents la nomment, et l'âge du plus récent. */
export interface Marque {
	bfs: number;
	nombre: number;
	age: Age;
	/** Le plus récent, que la bulle nomme. */
	dernier: Incident;
}

/**
 * Une marque par commune nommée, pour des Incidents déjà dans la fenêtre et triés du plus récent au plus ancien : le
 * premier qui la nomme est donc son plus récent. Un Incident qui nomme deux communes compte dans chacune.
 */
export function marques(incidents: readonly Incident[], maintenant: number): Marque[] {
	const parCommune = new Map<number, Marque>();
	for (const i of incidents)
		for (const bfs of new Set(i.communes)) {
			const m = parCommune.get(bfs);
			if (m) m.nombre++;
			else parCommune.set(bfs, { bfs, nombre: 1, age: ageDe(i.date, maintenant), dernier: i });
		}
	return [...parCommune.values()];
}

/** L'ordre de dessin d'une marque : les récentes passent devant les anciennes, puis, à âge égal, les plus nombreuses. */
export const ordreDeDessin = (age: Age, nombre: number): number =>
	({ ancien: 1, mois: 2, semaine: 3 })[age] * 1000 + Math.min(nombre, 999);

/** Rayon (px) autour du centre d'une marque où un clic ou un doigt la prend : son rayon plus une marge, 22 px au moins. */
export const rayonDeClic = (diametre: number): number => Math.max(diametre / 2 + 6, 22);

/**
 * La marque sous un point (pixels) : la plus proche dont le rayon de clic couvre le point, à distance égale celle
 * dessinée devant (`ordre` le plus grand) ; `null` si aucune. `points` : centre projeté, diamètre et ordre de chacune.
 */
export function marqueSous<T extends { x: number; y: number; diametre: number; ordre: number }>(
	points: readonly T[],
	[x, y]: [number, number]
): T | null {
	let meilleur: T | null = null;
	let ecart = Infinity;
	for (const p of points) {
		const d = Math.hypot(p.x - x, p.y - y);
		if (d > rayonDeClic(p.diametre)) continue;
		if (d < ecart || (d === ecart && meilleur && p.ordre > meilleur.ordre)) {
			ecart = d;
			meilleur = p;
		}
	}
	return meilleur;
}

const jourCourt = new Intl.DateTimeFormat('fr-CH', { day: 'numeric', month: 'short', timeZone: 'Europe/Zurich' });
const jourLong = new Intl.DateTimeFormat('fr-CH', {
	weekday: 'long',
	day: 'numeric',
	month: 'long',
	year: 'numeric',
	timeZone: 'Europe/Zurich'
});
const heureCourte = new Intl.DateTimeFormat('fr-CH', { hour: 'numeric', minute: '2-digit', timeZone: 'Europe/Zurich' });

/** « 21 nov. », pour une ligne de liste. */
/** Le premier du mois s'écrit « 1er » : « 1er nov. », « samedi 1er novembre 2026 ». */
const premier = (texte: string) => texte.replace(/(^|\s)1(?=\s)/u, '$1' + '1er');

export const dateCourte = (date: string) => premier(jourCourt.format(new Date(date)));

/** « samedi 21 novembre 2026, 9 h 34 », pour la fiche : l'heure de publication du communiqué, pas celle des faits. */
export function datePublication(date: string): string {
	const d = new Date(date);
	const [h, m] = heureCourte.format(d).split(':').map(Number);
	// fr-CH écrit « samedi, 21 novembre 2026 » : la virgule après le jour de la semaine est retirée.
	const jour = premier(jourLong.format(d).replace(/^(\p{L}+),/u, '$1'));
	return `${jour}, ${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`;
}

const jourIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' });
/** Le jour civil à Lausanne, compté en jours depuis 1970 : deux instants du même jour donnent le même nombre. */
const jourCivil = (ms: number) => Date.parse(jourIso.format(ms)) / JOUR_MS;

/** Les jours civils, à Lausanne, entre la publication et `maintenant`. */
const joursDepuis = (date: string, maintenant: number) => Math.round(jourCivil(maintenant) - jourCivil(Date.parse(date)));

/** « aujourd’hui », « hier », « il y a 5 jours », « il y a 3 semaines » : en jours civils, à l'heure de Lausanne. */
export function depuis(date: string, maintenant: number): string {
	const jours = joursDepuis(date, maintenant);
	if (jours <= 0) return 'aujourd’hui';
	if (jours === 1) return 'hier';
	if (jours < 14) return `il y a ${jours} jours`;
	return `il y a ${Math.floor(jours / 7)} semaines`;
}

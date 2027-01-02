/**
 * Départs d'une Gare, lus en direct sur `transport.opendata.ch/v1/stationboard` depuis le navigateur (CORS ouvert,
 * sans clé). Ce module ne fait que construire l'adresse et lire la réponse : l'état du tableau, sa fraîcheur et ses
 * relectures sont dans `tableau.ts` et `donnees.svelte.ts`.
 *
 * Piège du service, mesuré le 10 décembre 2026 : il ne rend que les départs dont l'heure **prévue** est à venir. Un
 * train de 17 h 12 annoncé avec 2 min de retard disparaît donc à 17 h 13, alors qu'il est encore à quai. On demande
 * le tableau depuis `FENETRE_PASSEE_MIN` minutes plus tôt, et c'est l'heure **attendue** (prévue + retard) qui décide
 * de ce qui est encore à venir. Un train en retard de plus de `FENETRE_PASSEE_MIN` minutes échappe à la fenêtre :
 * c'est la limite dite dans la fiche.
 */
import { jourExiste } from '#lib/dates.js';

/** Adresse du tableau des départs. */
export const STATIONBOARD = 'https://transport.opendata.ch/v1/stationboard';
/** Minutes demandées avant maintenant, pour garder les trains en retard dont l'heure prévue est passée. */
export const FENETRE_PASSEE_MIN = 60;
/** Départs demandés : une heure passée et au moins une heure à venir à Lausanne (environ 30 trains par heure). */
export const NOMBRE_DEMANDE = 60;
/** Départs affichés au plus. */
export const NOMBRE_AFFICHE = 12;

/** Les seuls champs lus : la réponse complète, arrêts suivants compris, pèse 30 fois plus (670 Ko à Lausanne). */
const CHAMPS = [
	'stationboard/stop/departure',
	'stationboard/stop/delay',
	'stationboard/stop/platform',
	'stationboard/stop/prognosis/platform',
	'stationboard/stop/prognosis/departure',
	'stationboard/category',
	'stationboard/number',
	'stationboard/to',
	'stationboard/operator'
];

const HEURE_A_LAUSANNE = new Intl.DateTimeFormat('sv-SE', {
	timeZone: 'Europe/Zurich',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
	hourCycle: 'h23'
});

/** « AAAA-MM-JJ HH:MM » à l'heure de Lausanne, ce que le service attend dans `datetime`. */
export const heureDuService = (d: Date) => HEURE_A_LAUSANNE.format(d).replace('T', ' ');

/** L'adresse du tableau d'une Gare (n° Didok), depuis `FENETRE_PASSEE_MIN` minutes avant `maintenant`, trains seuls. */
export function adresseDeparts(gare: number, maintenant: Date): string {
	const q = new URLSearchParams({
		id: String(gare),
		limit: String(NOMBRE_DEMANDE),
		datetime: heureDuService(new Date(maintenant.getTime() - FENETRE_PASSEE_MIN * 60_000))
	});
	q.append('transportations[]', 'train');
	for (const c of CHAMPS) q.append('fields[]', c);
	return `${STATIONBOARD}?${q}`;
}

/** Un départ de train d'une Gare, tel que le tableau le montre. */
export interface Depart {
	/** Heure prévue (ms). */
	prevu: number;
	/**
	 * Retard annoncé en minutes (0 : à l'heure ; négatif : en avance), ou `null` quand l'exploitant ne publie pas de temps réel pour ce
	 * train : `null` n'est jamais « à l'heure ».
	 */
	retard: number | null;
	/** Heure attendue (ms) : celle que le service annonce, sinon l'heure prévue plus le retard connu. */
	attendu: number;
	/** « IR 15 », « S 40 », « R » ; le numéro d'un train long (« EC 000142 ») n'est pas une ligne et n'est pas repris. */
	ligne: string;
	/** Catégorie seule (« IR »), pour la couleur de la pastille. */
	categorie: string;
	destination: string;
	/** Voie annoncée, changée ou non ; `null` si le service n'en donne pas. */
	voie: string | null;
	/** La voie annoncée en temps réel n'est pas celle de l'horaire. */
	voieChangee: boolean;
	/** Voie de l'horaire, montrée quand le tableau n'est plus actuel ; `null` si le service n'en donne pas. */
	voiePrevue: string | null;
	exploitant: string;
}

interface ArretBrut {
	departure?: unknown;
	delay?: number | null;
	platform?: string | null;
	prognosis?: { platform?: string | null; departure?: unknown } | null;
}

interface DepartBrut {
	stop?: ArretBrut | null;
	category?: string | null;
	number?: string | null;
	to?: string | null;
	operator?: string | null;
}

/** Une réponse illisible : ni objet, ni liste `stationboard`. */
export class ReponseIllisible extends Error {
	constructor() {
		super('Le tableau des départs est illisible.');
		this.name = 'ReponseIllisible';
	}
}

const texte = (v: unknown) => (v == null || String(v).trim() === '' ? null : String(v).trim());

/** La ligne affichée : catégorie et numéro de ligne, sans un numéro de train (quatre chiffres ou plus). */
function ligneDe(categorie: string, numero: string | null): string {
	if (!numero || /^\d{4,}$/.test(numero)) return categorie;
	return `${categorie} ${numero}`;
}

/** « 2026-12-10T23:16:00+0100 » : jour, heure, décalage en heures (ou « Z ») et en minutes. */
const DATE_DU_SERVICE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2})(?::?(\d{2}))?$/;

/**
 * Une date du service en ms. Il écrit le décalage sans deux-points (`2026-12-10T23:16:00+0100`), hors du format que
 * tout navigateur doit lire : Chromium le lit, Safari pas forcément. On l'écrit `+01:00` avant de la lire. `NaN` pour
 * toute autre valeur : un nombre, une date sans heure, un jour qui n'existe pas (31 février), que `Date` reporterait.
 */
export function lireDate(v: unknown): number {
	const m = typeof v === 'string' ? DATE_DU_SERVICE.exec(v.trim()) : null;
	return m && jourExiste(m[1]) ? Date.parse(`${m[1]}T${m[2]}${m[3]}${m[4] ? `:${m[4]}` : ''}`) : NaN;
}

/**
 * Le départ, ou `null` si la ligne ne se lit pas (`null`, sans heure, heure prévue ou annoncée illisible) : les autres
 * restent au tableau.
 */
function versDepart(b: DepartBrut | null): Depart | null {
	const s = b?.stop;
	const prevu = lireDate(s?.departure);
	if (!b || !s || Number.isNaN(prevu)) return null;
	const retard = typeof s.delay === 'number' && Number.isFinite(s.delay) ? s.delay : null;
	const annoncee = s.prognosis?.departure ?? null;
	const attendu = annoncee === null ? prevu + (retard ?? 0) * 60_000 : lireDate(annoncee);
	if (Number.isNaN(attendu)) return null;
	const categorie = texte(b.category) ?? 'Train';
	const voiePrevue = texte(s.platform);
	const voieAnnoncee = texte(s.prognosis?.platform);
	return {
		prevu,
		retard,
		attendu,
		ligne: ligneDe(categorie, texte(b.number)),
		categorie,
		destination: texte(b.to) ?? '',
		voie: voieAnnoncee ?? voiePrevue,
		voieChangee: voieAnnoncee !== null && voiePrevue !== null && voieAnnoncee !== voiePrevue,
		voiePrevue,
		exploitant: texte(b.operator) ?? ''
	};
}

/**
 * Tous les départs lisibles de la réponse, dans son ordre. Lève `ReponseIllisible` si ce n'en est pas une, ou si elle
 * a des lignes et qu'aucune ne se lit : ce serait sinon montré comme « aucun départ », un fait qu'on ignore.
 */
export function lireDeparts(json: unknown): Depart[] {
	const liste = (json as { stationboard?: unknown } | null)?.stationboard;
	if (!Array.isArray(liste)) throw new ReponseIllisible();
	const departs = liste.flatMap((b) => versDepart(b as DepartBrut | null) ?? []);
	if (liste.length > 0 && departs.length === 0) throw new ReponseIllisible();
	return departs;
}

/**
 * Les départs encore à venir à `maintenant`, triés par heure attendue : un train en retard reste tant que son heure
 * attendue n'est pas passée, même si son heure prévue l'est. À heure égale, l'ordre de la réponse.
 */
export function aVenir(departs: readonly Depart[], maintenant: number): Depart[] {
	return departs
		.map((d, i) => ({ d, i }))
		.filter(({ d }) => d.attendu >= maintenant)
		.sort((a, b) => a.d.attendu - b.d.attendu || a.i - b.i)
		.map(({ d }) => d);
}

/**
 * Ce que le tableau montre : les `NOMBRE_AFFICHE` premiers départs à venir par heure attendue, plus tout train dont
 * l'heure **prévue** tombe avant l'heure attendue du dernier d'entre eux. Un train très en retard (l'EC de 23 h 16
 * annoncé à +42 min, 13e par heure attendue) reste ainsi au tableau pour qui l'attend à son heure.
 */
export function prochains(departs: readonly Depart[], maintenant: number): Depart[] {
	const tous = aVenir(departs, maintenant);
	if (tous.length <= NOMBRE_AFFICHE) return tous;
	const limite = tous[NOMBRE_AFFICHE - 1].attendu;
	return tous.filter((d, i) => i < NOMBRE_AFFICHE || d.prevu <= limite);
}

/** « +3 min », « −2 min » (en avance), « à l'heure », « sans temps réel » : jamais « à l'heure » pour un retard inconnu. */
export function libelleRetard(retard: number | null): string {
	if (retard === null) return 'sans temps réel';
	if (retard === 0) return 'à l’heure';
	return `${retard > 0 ? '+' : '−'}${Math.abs(retard)} min`;
}

const HEURE = new Intl.DateTimeFormat('fr-CH', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const JOUR = new Intl.DateTimeFormat('fr-CH', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' });
const NOM_DU_JOUR = new Intl.DateTimeFormat('fr-CH', { timeZone: 'Europe/Zurich', weekday: 'long' });
/** Le jour civil à Lausanne, compté en jours depuis 1970. */
const jourCivil = (ms: number) => {
	const [j, m, a] = JOUR.format(ms).split('.').map(Number);
	return Date.UTC(a, m - 1, j) / 86_400_000;
};

/**
 * Le jour d'un départ quand ce n'est pas aujourd'hui à Lausanne : « demain », puis le nom du jour ; `null` le jour même.
 * Une Gare calme peut n'avoir son prochain train que le lendemain matin.
 */
export function jourDuDepart(ms: number, maintenant: number): string | null {
	const ecart = jourCivil(ms) - jourCivil(maintenant);
	if (ecart <= 0) return null;
	return ecart === 1 ? 'demain' : NOM_DU_JOUR.format(ms);
}

/** « 17 h 23 », à l'heure de Lausanne. */
export function heure(ms: number): string {
	const [h, m] = HEURE.format(ms).split(':');
	return `${Number(h)} h ${m}`;
}

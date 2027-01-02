import { untrack } from 'svelte';
import { lireJsonVersionne } from '#lib/chargement.js';
import { DONNEES } from '#lib/config.js';
import { dernierSucces } from '#lib/couverture-courante.svelte.js';
import { inscrireEtat } from '#lib/fraicheur.js';
import type { FichierIncidents, Incident } from '#lib/schema.js';
import { maintenant as heureActuelle } from '#lib/horloge.svelte.js';
import { getCommunes } from '#lib/socle/communes.js';
import type { Commune } from '#lib/types.js';
import { dansLaFenetre } from './incidents.js';

/**
 * Module de données de la couche Incidents, partagé par ses composants : `incidents.json`, que le cron écrit dans le
 * dépôt de données (ADR 0021), lu au premier besoin, puis relu quand l'état des sources annonce un nouveau passage
 * réussi du cron ; si la relecture échoue, la liste reste, et sa fraîcheur avec elle. Le site vérifie `version`, puis la forme de chaque Incident
 * (`lisible`) : un élément mal formé est sauté, un fichier sans liste est un échec, que « Réessayer » redemande. Une
 * commune que le site ne connaît pas (fusion récente, correction erronée) est retirée de l'Incident, qui va au fil du
 * canton s'il n'en nomme plus aucune. La fenêtre de 90 jours suit l'heure : un Incident qui en sort pendant la visite
 * quitte la couche sans relire le fichier. Le fichier manque tant que le cron ne l'a jamais écrit : la couche le dit,
 * sans erreur.
 */

/** Seule version de `incidents.json` que le site connaît. */
export const VERSION_INCIDENTS = 1;

type Fetch = typeof fetch;

/** Un lien vers un communiqué de vd.ch, seul lien que la fiche rend. */
const LIEN_VD = /^https:\/\/www\.vd\.ch\/\S+$/;

/** Vrai pour un Incident tel que le schéma le décrit, avec un lien vers vd.ch. */
export function lisible(i: unknown): i is Incident {
	if (typeof i !== 'object' || i === null) return false;
	const { id, titre, date, lien, communes } = i as Record<string, unknown>;
	return (
		typeof id === 'string' &&
		typeof titre === 'string' &&
		typeof date === 'string' &&
		!Number.isNaN(Date.parse(date)) &&
		typeof lien === 'string' &&
		LIEN_VD.test(lien) &&
		Array.isArray(communes) &&
		communes.every((c) => Number.isInteger(c))
	);
}

export type EtatIncidents =
	| { etat: 'chargement' }
	/** Le cron n'a encore jamais écrit le fichier (404). */
	| { etat: 'absent' }
	| { etat: 'echec' }
	/**
	 * Les Incidents de la fenêtre, du plus récent au plus ancien, et l'heure du passage qui les a écrits ; `lus` et
	 * `nonRepris` : combien de communiqués ce passage a lus dans le flux, et combien il n'a pas repris parce qu'ils
	 * pourraient nommer quelqu'un (0 et 0 dans un fichier écrit avant que le cron les compte).
	 */
	| { etat: 'lu'; incidents: Incident[]; genere: string; lus: number; nonRepris: number };

export interface DonneesIncidents {
	readonly etat: EtatIncidents;
	/** Les Incidents de la fenêtre, à l'heure qu'il est ; vides avant la lecture. */
	readonly incidents: Incident[];
	/** Les communes, par n° OFS, une fois chargées. */
	readonly communes: ReadonlyMap<number, Commune>;
	/**
	 * Le dernier succès du cron que la liste affichée contient : celui que le site connaissait en demandant le fichier.
	 * `null` tant qu'aucun n'est connu.
	 */
	readonly succes: Date | null;
	/** Charge le fichier au premier appel ; un échec est redemandé au prochain. */
	charger(): Promise<Incident[]>;
	/** Un Incident par son identifiant (`news-26822`), ou `null` ; rejette si le fichier n'a pas pu être lu. */
	incident(id: string): Promise<Incident | null>;
}

export interface Options {
	fetch: Fetch;
	donnees?: string;
	/** Horloge (ms) ; par défaut celle du site, que suivent les composants. */
	maintenant?: () => number;
	/** Le dernier passage réussi du cron, d'après l'état des sources ; suivi dans le navigateur. */
	dernierSucces?: () => Date | null;
}

export function creerDonneesIncidents({
	fetch: f,
	donnees = DONNEES,
	maintenant = () => heureActuelle().getTime(),
	dernierSucces = () => null
}: Options): DonneesIncidents {
	/** Le fichier tel qu'il a été lu : tous ses Incidents lisibles, ceux sortis de la fenêtre compris. */
	let lecture = $state.raw<EtatIncidents>({ etat: 'chargement' });
	let precedents: Incident[] = [];
	/** Les Incidents de la fenêtre : la même liste d'un battement de l'horloge à l'autre tant qu'aucun n'en sort. */
	const fenetre = $derived.by<Incident[]>(() => {
		const dedans = lecture.etat === 'lu' ? dansLaFenetre(lecture.incidents, maintenant()) : [];
		if (dedans.length !== precedents.length || dedans.some((i, n) => i !== precedents[n])) precedents = dedans;
		return precedents;
	});
	const etat = $derived<EtatIncidents>(lecture.etat === 'lu' ? { ...lecture, incidents: fenetre } : lecture);
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- remplacée d'un bloc, jamais modifiée
	let communes = $state.raw<ReadonlyMap<number, Commune>>(new Map());
	let enCours: Promise<Incident[]> | null = null;
	let succes = $state.raw<Date | null>(null);
	/** Le cron a réussi un passage depuis celui que la liste affichée contient. */
	const depassee = $derived.by(() => {
		const dernier = dernierSucces();
		return dernier !== null && dernier.getTime() > (succes?.getTime() ?? -Infinity);
	});

	/** Lit le fichier et remplace la liste ; un échec rejette sans y toucher. */
	function lire(): Promise<Incident[]> {
		// Le succès connu avant la demande : un passage annoncé pendant la lecture peut manquer au fichier reçu.
		const connu = untrack(dernierSucces);
		return Promise.all([
			lireJsonVersionne<FichierIncidents | null>(f, `${donnees}/incidents.json`, VERSION_INCIDENTS, {
				init: { cache: 'no-cache' },
				absent: { vaut: null }
			}),
			getCommunes(f)
		])
			.then(([fichier, cs]) => {
				if (fichier !== null && !Array.isArray(fichier.incidents)) throw new Error('incidents.json sans liste d’Incidents');
				// Un fichier déjà lu qui manque soudain est un échec : « jamais importé » serait faux, et la liste resterait vide.
				if (fichier === null && lecture.etat === 'lu') throw new Error('incidents.json a disparu du dépôt de données');
				succes = connu;
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- index lu une fois, jamais modifié
				const index = new Map(cs.map((c) => [c.bfs, c]));
				if (fichier === null) {
					communes = index;
					lecture = { etat: 'absent' };
					return [];
				}
				const lus = (fichier.incidents as unknown[])
					.filter(lisible)
					.map((i) => ({ ...i, communes: i.communes.filter((bfs) => index.has(bfs)) }));
				communes = index;
				const nombre = (n: unknown) => (Number.isInteger(n) && (n as number) >= 0 ? (n as number) : 0);
				lecture = {
					etat: 'lu',
					incidents: lus,
					genere: fichier.genere,
					lus: nombre(fichier.lus),
					nonRepris: nombre(fichier.non_repris)
				};
				return fenetre;
			});
	}

	function charger(): Promise<Incident[]> {
		if (enCours) return enCours;
		if (lecture.etat === 'echec') lecture = { etat: 'chargement' };
		suivreLeCron();
		enCours = lire().catch((e: unknown) => {
			enCours = null;
			lecture = { etat: 'echec' };
			throw e;
		});
		return enCours;
	}

	let suivi = false;
	let relecture = false;
	/**
	 * Relit le fichier quand le cron a réussi un nouveau passage ; après un échec, au battement suivant de l'horloge.
	 * Une première lecture en échec, elle, attend « Réessayer ».
	 */
	function suivreLeCron() {
		if (suivi) return;
		suivi = true;
		$effect.root(() => {
			$effect(() => {
				if (!depassee || lecture.etat === 'chargement' || lecture.etat === 'echec') return;
				heureActuelle();
				if (relecture) return;
				relecture = true;
				lire().then(
					() => (relecture = false),
					() => (relecture = false)
				);
			});
		});
	}

	return {
		get etat() {
			return etat;
		},
		get incidents() {
			return fenetre;
		},
		get communes() {
			return communes;
		},
		get succes() {
			return succes;
		},
		charger,
		async incident(id) {
			await charger();
			return fenetre.find((i) => i.id === id) ?? null;
		}
	};
}

/** Le module de données de la couche Incidents, créé une seule fois et partagé par ses composants. */
export const incidents = creerDonneesIncidents({
	fetch: (entree, init) => fetch(entree, init),
	dernierSucces: () => dernierSucces('polcant-incidents')
});

// Le badge donne la fraîcheur de la liste affichée, pas celle d'un passage que le site n'a pas encore relu.
inscrireEtat('polcant-incidents', {
	get derniere() {
		return incidents.succes;
	},
	erreur: null,
	recharger: () => void incidents.charger().catch(() => {})
});

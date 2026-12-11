import { lireJsonVersionne } from '#lib/chargement.js';
import { DONNEES } from '#lib/config.js';
import type { FichierIncidents, Incident } from '#lib/schema.js';
import { getCommunes } from '#lib/socle/communes.js';
import type { Commune } from '#lib/types.js';
import { dansLaFenetre } from './incidents.js';

/**
 * Module de données de la couche Incidents, partagé par ses composants : `incidents.json`, que le cron écrit dans le
 * dépôt de données (ADR 0021), lu une fois par visite. Le site n'y vérifie que `version`, comme pour les conseils.
 * Le fichier manque tant que le cron ne l'a jamais écrit : la couche le dit, sans erreur.
 */

/** Seule version de `incidents.json` que le site connaît. */
export const VERSION_INCIDENTS = 1;

type Fetch = typeof fetch;

export type EtatIncidents =
	| { etat: 'chargement' }
	/** Le cron n'a encore jamais écrit le fichier (404). */
	| { etat: 'absent' }
	| { etat: 'echec' }
	/** Les Incidents de la fenêtre, du plus récent au plus ancien, et l'heure du passage qui les a écrits. */
	| { etat: 'lu'; incidents: Incident[]; genere: string };

export interface DonneesIncidents {
	readonly etat: EtatIncidents;
	/** Les Incidents lus, vides avant. */
	readonly incidents: Incident[];
	/** Les communes, par n° OFS, une fois chargées. */
	readonly communes: ReadonlyMap<number, Commune>;
	/** Charge le fichier, une fois par visite ; un échec est redemandé au prochain appel. */
	charger(): Promise<Incident[]>;
	/** Un Incident par son identifiant (`news-26822`), ou `null` ; rejette si le fichier n'a pas pu être lu. */
	incident(id: string): Promise<Incident | null>;
}

export interface Options {
	fetch: Fetch;
	donnees?: string;
	maintenant?: () => number;
}

export function creerDonneesIncidents({ fetch: f, donnees = DONNEES, maintenant = () => Date.now() }: Options): DonneesIncidents {
	let etat = $state.raw<EtatIncidents>({ etat: 'chargement' });
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- remplacée d'un bloc, jamais modifiée
	let communes = $state.raw<ReadonlyMap<number, Commune>>(new Map());
	let enCours: Promise<Incident[]> | null = null;

	function charger(): Promise<Incident[]> {
		if (enCours) return enCours;
		if (etat.etat === 'echec') etat = { etat: 'chargement' };
		enCours = Promise.all([
			lireJsonVersionne<FichierIncidents | null>(f, `${donnees}/incidents.json`, VERSION_INCIDENTS, {
				init: { cache: 'no-cache' },
				absent: { vaut: null }
			}),
			getCommunes(f)
		]).then(
			([fichier, cs]) => {
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- index lu une fois, jamais modifié
				communes = new Map(cs.map((c) => [c.bfs, c]));
				if (fichier === null) {
					etat = { etat: 'absent' };
					return [];
				}
				const incidents = dansLaFenetre(fichier.incidents, maintenant());
				etat = { etat: 'lu', incidents, genere: fichier.genere };
				return incidents;
			},
			(e) => {
				enCours = null;
				etat = { etat: 'echec' };
				throw e;
			}
		);
		return enCours;
	}

	return {
		get etat() {
			return etat;
		},
		get incidents() {
			return etat.etat === 'lu' ? etat.incidents : [];
		},
		get communes() {
			return communes;
		},
		charger,
		async incident(id) {
			return (await charger()).find((i) => i.id === id) ?? null;
		}
	};
}

/** Le module de données de la couche Incidents, créé une seule fois et partagé par ses composants. */
export const incidents = creerDonneesIncidents({ fetch: (entree, init) => fetch(entree, init) });

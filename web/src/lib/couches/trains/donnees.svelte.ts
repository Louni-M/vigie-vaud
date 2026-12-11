import { browser } from '$app/env';
import { causeEchec } from '#lib/api.js';
import { requeteAvecDelai } from '#lib/chargement.js';
import { inscrireEtat, type CauseEchec, type EtatSourceExecution } from '#lib/fraicheur.js';
import { getCommunes, getGares } from '#lib/socle/communes.js';
import type { Commune } from '#lib/types.js';
import { adresseDeparts, lireDeparts } from './departs.js';
import { arreter, auPas, DEBUT, lancer, rate, recu, type EtatSuivi } from './suivi.js';
import { vue, type Vue } from './tableau.js';

/**
 * Module de données de la couche Trains, partagé par ses composants : les Gares (fichier préparé, lu une fois par
 * visite) et le tableau des départs de la Gare ouverte, lu en direct auprès de transport.opendata.ch.
 *
 * Une seule Gare est suivie à la fois, celle qui est ouverte : la carte, le sommaire, le volet et l'onglet ne lisent
 * que le fichier préparé et n'envoient aucune requête de départs. Le tableau se relit chaque minute tant que la page
 * est visible ; cachée, il ne se relit pas, et ses retards cessent d'être actuels au bout de 90 s (`tableau.ts`).
 */

type Fetch = typeof fetch;

/** Une Gare, telle que l'écrit pipeline/gares.py. */
export interface GarePreparee {
	/** N° Didok, sept chiffres (8501120 pour Lausanne) : l'élément `?g=`. */
	id: number;
	nom: string;
	position: [number, number];
	/** N° OFS de sa commune. */
	bfs: number;
	/** Abréviation française de l'exploitant du point d'arrêt (« CFF », « LEB », « MVR-mtgn »). */
	exploitant: string;
}

/** Une Gare et sa commune. */
export interface Gare extends GarePreparee {
	commune: Commune;
}

/** Fréquence à laquelle l'horloge du tableau avance et décide d'une relecture. */
export const PAS_MS = 5_000;

export interface Suivi {
	/** Ce que le tableau montre maintenant ; suit l'horloge et chaque lecture. */
	readonly vue: Vue;
	/** L'heure (ms) à laquelle la vue a été calculée : celle de la minuterie, d'un retour sur la page ou d'une lecture. */
	readonly maintenant: number;
	/** Une lecture est en cours : « Réessayer » attend sa réponse. */
	readonly lecture: boolean;
	/** Relit tout de suite (« Réessayer »). */
	relire(): void;
	/** Arrête les relectures ; une lecture en cours est ignorée à son arrivée. */
	arreter(): void;
}

export interface DonneesTrains {
	/** Les Gares, une fois le fichier chargé ; vide avant. */
	readonly gares: Gare[];
	readonly chargees: boolean;
	/** Le dernier chargement du fichier des Gares a échoué (le compte du sommaire dit « indisponible »). */
	readonly echecGares: boolean;
	/** Charge le fichier des Gares, une fois par visite ; un échec est redemandé au prochain appel. */
	charger(): Promise<Gare[]>;
	/** Une Gare par son n° Didok, ou `null` si le canton n'en a pas sous ce numéro. */
	gare(id: number): Promise<Gare | null>;
	/**
	 * Commence à suivre les départs d'une Gare ; la précédente cesse d'être suivie. Deux appels pour la même Gare
	 * partagent une seule lecture par minute ; elle s'arrête quand les deux ont appelé `arreter`.
	 */
	suivre(id: number): Suivi;
	/** Nombre de requêtes de départs envoyées depuis le début de la visite (preuve : zéro sans Gare ouverte). */
	readonly requetes: number;
	/** État de la source des départs : dernière lecture réussie, échec. */
	readonly source: EtatSourceExecution;
}

export interface Options {
	fetch: Fetch;
	/** Horloge, en ms. */
	maintenant?: () => number;
	/** La page est visible : sinon, pas de relecture. */
	visible?: () => boolean;
	/** Minuterie de l'horloge du tableau ; rend de quoi l'arrêter. */
	minuterie?: (rappel: () => void, ms: number) => () => void;
	actif?: boolean;
}

const minuterieDuNavigateur = (rappel: () => void, ms: number) => {
	const id = setInterval(rappel, ms);
	return () => clearInterval(id);
};

export function creerDonneesTrains({
	fetch: f,
	maintenant = () => Date.now(),
	visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
	minuterie = minuterieDuNavigateur,
	actif = browser
}: Options): DonneesTrains {
	/* ---- Les Gares ---- */

	let gares = $state.raw<Gare[]>([]);
	let chargees = $state(false);
	let echecGares = $state(false);
	let enCours: Promise<Gare[]> | null = null;

	function charger(): Promise<Gare[]> {
		enCours ??= Promise.all([getGares<GarePreparee>(f), getCommunes(f)]).then(
			([gs, cs]) => {
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- index local, lu une fois, jamais modifié
				const parBfs = new Map(cs.map((c) => [c.bfs, c]));
				gares = gs.flatMap((g) => {
					const commune = parBfs.get(g.bfs);
					return commune ? { ...g, commune } : [];
				});
				chargees = true;
				echecGares = false;
				return gares;
			},
			(e) => {
				enCours = null;
				echecGares = true;
				throw e;
			}
		);
		return enCours;
	}

	async function gare(id: number): Promise<Gare | null> {
		return (await charger()).find((g) => g.id === id) ?? null;
	}

	/* ---- La source des départs : toute lecture la met en erreur ou la rétablit. ---- */

	let derniere = $state.raw<Date | null>(null);
	let erreur = $state<CauseEchec | null>(null);
	let requetes = $state(0);
	/** Le suivi de la Gare ouverte, partagé par ceux qui la montrent (fiche et aperçu), et leur nombre. */
	let courant: { id: number; suivi: Suivi & { forcer(): void; fin(): void }; abonnes: number } | null = null;

	/**
	 * Une Gare ouverte peut être montrée à deux endroits à la fois (la fiche et l'aperçu du téléphone) : ils partagent
	 * un seul suivi, qui s'arrête quand le dernier le rend. Suivre une autre Gare arrête la précédente.
	 */
	function suivre(id: number): Suivi {
		if (courant?.id !== id) {
			courant?.suivi.fin();
			courant = { id, suivi: nouveauSuivi(id), abonnes: 0 };
		}
		const c = courant;
		c.abonnes++;
		let rendu = false;
		return {
			get vue() {
				return c.suivi.vue;
			},
			get maintenant() {
				return c.suivi.maintenant;
			},
			get lecture() {
				return c.suivi.lecture;
			},
			relire: () => c.suivi.relire(),
			arreter() {
				if (rendu) return;
				rendu = true;
				if (--c.abonnes === 0) {
					c.suivi.fin();
					if (courant === c) courant = null;
				}
			}
		};
	}

	function nouveauSuivi(id: number) {
		// Quand une lecture part et ce que sa réponse fait du tableau : les fonctions pures de suivi.ts. Ici, l'heure, la
		// visibilité de la page, la requête et l'état de la source.
		let s = $state.raw<EtatSuivi>(DEBUT);
		let horloge = $state(maintenant());

		/** Fait la lecture que `suivant` vient de lancer ; rien si elle n'a pas pu partir (`null`). */
		async function lire(suivant: EtatSuivi | null) {
			if (!suivant) return;
			s = suivant;
			const demandeA = suivant.demandeA!;
			requetes++;
			try {
				// Une réponse arrivée après l'arrêt du suivi est ignorée (`recu`, `rate`) : la requête n'est pas interrompue.
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- date passée à l'adresse, jamais gardée
				const r = await requeteAvecDelai(f, adresseDeparts(id, new Date(demandeA)));
				if (!r.ok) throw new Error(`stationboard : ${r.status}`);
				const departs = lireDeparts(await r.json());
				const ignoree = s.arrete;
				s = recu(s, departs);
				if (ignoree) return;
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- remplacée d'un bloc ($state.raw), jamais modifiée
				derniere = new Date(demandeA);
				erreur = null;
			} catch (e) {
				const ignoree = s.arrete;
				const cause = causeEchec(e);
				s = rate(s, cause);
				if (!ignoree) erreur = cause;
			} finally {
				horloge = maintenant();
			}
		}

		/** Une lecture lancée maintenant, ou `null` si elle ne peut pas partir (arrêté, ou déjà en vol). */
		const essai = () => (s.arrete || s.enVol ? null : lancer(s, maintenant()));

		function pas() {
			horloge = maintenant();
			lire(auPas(s, horloge, visible()));
		}

		const arreterMinuterie = actif ? minuterie(pas, PAS_MS) : () => {};
		// Un retour sur la page (onglet remontré, fenêtre reprise, appareil réveillé, page rendue par le cache
		// d'historique) relit l'horloge sans attendre la minuterie : « En direct » ne survit pas au seuil.
		const auRetour = () => pas();
		const RETOURS = ['focus', 'pageshow'] as const;
		if (actif && typeof document !== 'undefined') {
			document.addEventListener('visibilitychange', auRetour);
			for (const r of RETOURS) window.addEventListener(r, auRetour);
		}
		if (actif) lire(essai());

		const suivi = {
			get vue() {
				return vue(s.tableau, horloge);
			},
			get maintenant() {
				return horloge;
			},
			get lecture() {
				return s.enVol;
			},
			// L'échec reste affiché jusqu'à la réponse : la fiche et la pastille de la source disent la même chose.
			relire: () => lire(essai()),
			forcer: () => lire(essai()),
			arreter: () => suivi.fin(),
			fin() {
				s = arreter(s);
				arreterMinuterie();
				if (typeof document !== 'undefined') {
					document.removeEventListener('visibilitychange', auRetour);
					for (const r of RETOURS) window.removeEventListener(r, auRetour);
				}
			}
		};
		return suivi;
	}

	return {
		get gares() {
			return gares;
		},
		get chargees() {
			return chargees;
		},
		get echecGares() {
			return echecGares;
		},
		charger,
		gare,
		suivre,
		get requetes() {
			return requetes;
		},
		source: {
			get derniere() {
				return derniere;
			},
			get erreur() {
				return erreur;
			},
			recharger() {
				erreur = null;
				courant?.suivi.forcer();
			}
		}
	};
}

/** Le module de données de la couche Trains, créé une seule fois et partagé par ses composants. */
export const trains = creerDonneesTrains({ fetch: (entree, init) => fetch(entree, init) });
inscrireEtat('transport-departs', trains.source);

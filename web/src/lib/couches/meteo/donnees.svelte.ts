import { browser } from '$app/env';
import { causeEchec } from '#lib/api.js';
import { requeteAvecDelai } from '#lib/chargement.js';
import { inscrireEtat, type CauseEchec, type EtatSourceExecution } from '#lib/fraicheur.js';
import type { Commune } from '#lib/types.js';
import { adressePrevision, lireCalcul, lirePrevision, META } from './prevision.js';
import { arreter, auPas, DEBUT, lancer, rate, recu, type EtatMeteo, type EtatSuivi, type Lecture } from './suivi.js';

/**
 * Module de données de la couche Météo : la prévision de la commune ouverte, lue en direct sur Open-Meteo à la
 * position de son hôtel de ville, seulement tant que son onglet est ouvert. Rien n'est lu côté serveur, ni gardé
 * d'une commune à l'autre.
 *
 * Une lecture fait deux requêtes, parties ensemble : la prévision et l'heure du calcul du modèle (le badge). Elle n'est
 * réussie que si les deux le sont, et toute lecture met la source en erreur ou la rétablit. Une seule commune est
 * suivie à la fois : en suivre une autre arrête la précédente, dont une réponse tardive ne change ni l'onglet ni la
 * source.
 */

type Fetch = typeof fetch;

/** Fréquence à laquelle l'horloge de l'onglet avance et décide d'une relecture. */
export const PAS_MS = 5_000;

export interface SuiviMeteo {
	/** Ce que la dernière lecture a donné ; suit chaque lecture. */
	readonly etat: EtatMeteo;
	/** L'heure (ms) de la minuterie, d'un retour sur la page ou d'une lecture : l'onglet affiche la prévision à cette heure. */
	readonly maintenant: number;
	/** Une lecture est en cours : « Réessayer » attend sa réponse. */
	readonly lecture: boolean;
	/** Relit tout de suite (« Réessayer »). */
	relire(): void;
	/** Arrête les relectures ; une lecture en cours est ignorée à son arrivée. */
	arreter(): void;
}

export interface DonneesMeteo {
	/** Commence à suivre la prévision d'une commune ; la précédente cesse d'être suivie. */
	suivre(commune: Pick<Commune, 'hotel'>): SuiviMeteo;
	/** Requêtes envoyées depuis le début de la visite (preuve : zéro sans onglet Météo ouvert). */
	readonly requetes: number;
	/** État de la source : heure du calcul de la dernière prévision lue, échec. */
	readonly source: EtatSourceExecution;
}

export interface Options {
	fetch: Fetch;
	/** Horloge, en ms. */
	maintenant?: () => number;
	/** La page est visible : sinon, pas de relecture. */
	visible?: () => boolean;
	/** Minuterie de l'horloge de l'onglet ; rend de quoi l'arrêter. */
	minuterie?: (rappel: () => void, ms: number) => () => void;
	actif?: boolean;
}

const minuterieDuNavigateur = (rappel: () => void, ms: number) => {
	const id = setInterval(rappel, ms);
	return () => clearInterval(id);
};

/** Une réponse JSON, ou un rejet sur une erreur HTTP (un 429 compris). */
async function json(f: Fetch, adresse: string): Promise<unknown> {
	const r = await requeteAvecDelai(f, adresse);
	if (!r.ok) throw new Error(`Open-Meteo : ${r.status}`);
	return r.json();
}

export function creerDonneesMeteo({
	fetch: f,
	maintenant = () => Date.now(),
	visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
	minuterie = minuterieDuNavigateur,
	actif = browser
}: Options): DonneesMeteo {
	let derniere = $state.raw<Date | null>(null);
	let erreur = $state<CauseEchec | null>(null);
	let requetes = $state(0);
	let courant: (SuiviMeteo & { forcer(): void }) | null = null;

	function suivre(commune: Pick<Commune, 'hotel'>): SuiviMeteo {
		courant?.arreter();
		const suivi = nouveauSuivi(commune);
		courant = suivi;
		return suivi;
	}

	function nouveauSuivi(commune: Pick<Commune, 'hotel'>) {
		let s = $state.raw<EtatSuivi>(DEBUT);
		let horloge = $state(maintenant());

		/** Fait la lecture que `suivant` vient de lancer ; rien si elle n'a pas pu partir (`null`). */
		async function lire(suivant: EtatSuivi | null) {
			if (!suivant) return;
			s = suivant;
			const luA = suivant.derniereTentative!;
			requetes += 2;
			try {
				// Une réponse arrivée après l'arrêt du suivi est ignorée (`recu`, `rate`) : la requête n'est pas interrompue.
				const [prevision, calcul] = await Promise.all([json(f, adressePrevision(commune.hotel)), json(f, META)]);
				const lecture: Lecture = { prevision: lirePrevision(prevision), calculA: lireCalcul(calcul), luA };
				const ignoree = s.arrete;
				s = recu(s, lecture);
				if (ignoree) return;
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- remplacée d'un bloc ($state.raw), jamais modifiée
				derniere = new Date(lecture.calculA);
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
		// Un retour sur la page (onglet remontré, fenêtre reprise, appareil réveillé) relit l'horloge sans attendre la
		// minuterie : « Maintenant » ne survit pas à sa péremption, et une prévision ancienne est relue tout de suite.
		const auRetour = () => pas();
		const RETOURS = ['focus', 'pageshow'] as const;
		if (actif && typeof document !== 'undefined') {
			document.addEventListener('visibilitychange', auRetour);
			for (const r of RETOURS) window.addEventListener(r, auRetour);
		}
		if (actif) lire(essai());

		const suivi = {
			get etat() {
				return s.meteo;
			},
			get maintenant() {
				return horloge;
			},
			get lecture() {
				return s.enVol;
			},
			relire: () => lire(essai()),
			forcer: () => lire(essai()),
			arreter() {
				if (s.arrete) return;
				s = arreter(s);
				arreterMinuterie();
				if (courant === suivi) courant = null;
				if (typeof document !== 'undefined') {
					document.removeEventListener('visibilitychange', auRetour);
					for (const r of RETOURS) window.removeEventListener(r, auRetour);
				}
			}
		};
		return suivi;
	}

	return {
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
				courant?.forcer();
			}
		}
	};
}

/** Le module de données de la couche Météo, créé une seule fois et partagé par ses composants. */
export const meteo = creerDonneesMeteo({ fetch: (entree, init) => fetch(entree, init) });
inscrireEtat('open-meteo-prevision', meteo.source);

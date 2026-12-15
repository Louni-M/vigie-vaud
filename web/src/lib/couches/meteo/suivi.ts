import type { CauseEchec } from '#lib/fraicheur.js';
import type { Prevision } from './prevision.js';

/**
 * Le suivi de la prévision d'une commune ouverte, en fonctions pures : quand une lecture part, et ce que sa réponse en
 * fait. `donnees.svelte.ts` les appelle avec l'heure et la visibilité de la page, et fait les requêtes. Même forme que
 * le suivi d'une Gare (`trains/suivi.ts`), mais à un autre rythme : une prévision change toutes les 3 heures, pas
 * chaque minute.
 *
 * Une lecture à la fois : tant qu'une réponse est attendue (`enVol`), aucune autre ne part. Une réponse arrivée après
 * l'arrêt du suivi ne change rien.
 */

/** Une relecture tous les quarts d'heure tant que l'onglet est ouvert et la page visible. */
export const INTERVALLE_MS = 15 * 60_000;
/** Après un échec, une relecture par minute jusqu'à la première réussite. */
export const INTERVALLE_ECHEC_MS = 60_000;

/** Une lecture réussie : la prévision, l'heure du calcul du modèle (ms) et l'heure de la requête (ms). */
export interface Lecture {
	prevision: Prevision;
	calculA: number;
	luA: number;
}

export type EtatMeteo =
	| { etat: 'chargement' }
	/** Rien n'a encore été lu, et la dernière lecture a échoué. */
	| { etat: 'echec'; cause: CauseEchec }
	/** Une prévision lue ; `echec` : la lecture suivante a échoué, la prévision lue reste. */
	| { etat: 'lu'; lecture: Lecture; echec: CauseEchec | null };

export interface EtatSuivi {
	meteo: EtatMeteo;
	/** Heure (ms) de la dernière lecture partie, réussie ou non ; `null` avant la première. */
	derniereTentative: number | null;
	enVol: boolean;
	arrete: boolean;
}

export const DEBUT: EtatSuivi = { meteo: { etat: 'chargement' }, derniereTentative: null, enVol: false, arrete: false };

/** Pourquoi une lecture ne part pas. */
export class LectureRefusee extends Error {}

/** La dernière lecture a échoué : la suivante part à la minute. */
const enEchec = (m: EtatMeteo) => m.etat === 'echec' || (m.etat === 'lu' && m.echec !== null);

/**
 * Il est temps de relire : jamais lu, dernière tentative il y a au moins l'intervalle (une minute après un échec), ou
 * horloge reculée depuis (remise à l'heure de l'appareil), sans quoi la prévision attendrait que l'horloge la rattrape.
 */
export function aRelire(s: EtatSuivi, maintenant: number): boolean {
	const { derniereTentative: d } = s;
	if (d === null || maintenant < d) return true;
	return maintenant - d >= (enEchec(s.meteo) ? INTERVALLE_ECHEC_MS : INTERVALLE_MS);
}

/**
 * Une lecture part à `maintenant` : à l'ouverture et sur « Réessayer », sans attendre l'intervalle. Refusée quand le
 * suivi est arrêté ou qu'une lecture est déjà en vol.
 */
export function lancer(s: EtatSuivi, maintenant: number): EtatSuivi {
	if (s.arrete) throw new LectureRefusee('suivi arrêté');
	if (s.enVol) throw new LectureRefusee('une lecture est déjà en vol');
	return { ...s, enVol: true, derniereTentative: maintenant };
}

/**
 * Au pas de la minuterie, ou au retour sur la page : une lecture part si la page est visible et qu'il est temps de
 * relire (`aRelire`) ; sinon `null`, et rien ne part.
 */
export function auPas(s: EtatSuivi, maintenant: number, visible: boolean): EtatSuivi | null {
	if (!visible || s.arrete || s.enVol || !aRelire(s, maintenant)) return null;
	return lancer(s, maintenant);
}

/** La lecture en vol a réussi : elle remplace la précédente. */
export function recu(s: EtatSuivi, lecture: Lecture): EtatSuivi {
	if (!s.enVol) throw new LectureRefusee('aucune lecture en vol');
	if (s.arrete) return { ...s, enVol: false };
	return { ...s, enVol: false, meteo: { etat: 'lu', lecture, echec: null } };
}

/** La lecture en vol a échoué : la prévision lue reste, marquée de l'échec (ou l'onglet passe en échec, sans elle). */
export function rate(s: EtatSuivi, cause: CauseEchec): EtatSuivi {
	if (!s.enVol) throw new LectureRefusee('aucune lecture en vol');
	if (s.arrete) return { ...s, enVol: false };
	const meteo: EtatMeteo = s.meteo.etat === 'lu' ? { ...s.meteo, echec: cause } : { etat: 'echec', cause };
	return { ...s, enVol: false, meteo };
}

/** L'onglet est quitté : plus aucune lecture ne part, et une réponse attendue sera ignorée. */
export const arreter = (s: EtatSuivi): EtatSuivi => ({ ...s, arrete: true });

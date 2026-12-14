import type { CauseEchec } from '#lib/fraicheur.js';
import type { Depart } from './departs.js';
import { aRelire, CHARGEMENT, echec, reussite, type Tableau } from './tableau.js';

/**
 * Le suivi d'une Gare ouverte, en fonctions pures : quand une lecture du tableau part, et ce que sa réponse en fait.
 * `donnees.svelte.ts` les appelle avec l'heure et la visibilité de la page, et fait les requêtes ; le vérificateur de
 * `verify/suivi-tableau.mjs` les appelle sur toutes les suites d'événements d'un petit modèle.
 *
 * Une lecture à la fois : tant qu'une réponse est attendue (`enVol`), aucune autre ne part. Une réponse arrivée après
 * l'arrêt du suivi ne change pas le tableau.
 */
export interface EtatSuivi {
	tableau: Tableau;
	/** Heure (ms) de la dernière lecture partie, réussie ou non ; `null` avant la première. */
	derniereTentative: number | null;
	/** Heure (ms) de la lecture en vol, ou de la dernière ; c'est l'heure de consultation d'une réussite. */
	demandeA: number | null;
	enVol: boolean;
	arrete: boolean;
}

export const DEBUT: EtatSuivi = { tableau: CHARGEMENT, derniereTentative: null, demandeA: null, enVol: false, arrete: false };

/** Pourquoi une lecture ne part pas. */
export class LectureRefusee extends Error {}

/**
 * Une lecture part à `maintenant` : à l'ouverture et sur « Réessayer », sans attendre la minute. Refusée quand le suivi
 * est arrêté ou qu'une lecture est déjà en vol.
 */
export function lancer(s: EtatSuivi, maintenant: number): EtatSuivi {
	if (s.arrete) throw new LectureRefusee('suivi arrêté');
	if (s.enVol) throw new LectureRefusee('une lecture est déjà en vol');
	return { ...s, enVol: true, derniereTentative: maintenant, demandeA: maintenant };
}

/**
 * Au pas de la minuterie, ou au retour sur la page : une lecture part si la page est visible et que la dernière
 * tentative a au moins une minute (`aRelire`), et seulement si `lancer` l'accepte ; sinon `null`, et rien ne part.
 */
export function auPas(s: EtatSuivi, maintenant: number, visible: boolean): EtatSuivi | null {
	if (!visible || s.arrete || s.enVol || !aRelire(s.derniereTentative, maintenant)) return null;
	return lancer(s, maintenant);
}

/** La lecture en vol a réussi : ses départs remplacent le tableau, consultés à l'heure de la requête. */
export function recu(s: EtatSuivi, departs: Depart[]): EtatSuivi {
	if (!s.enVol || s.demandeA === null) throw new LectureRefusee('aucune lecture en vol');
	if (s.arrete) return { ...s, enVol: false };
	return { ...s, enVol: false, tableau: reussite(departs, s.demandeA) };
}

/** La lecture en vol a échoué : le tableau garde ses départs, marqués d'un échec (ou passe en échec, sans eux). */
export function rate(s: EtatSuivi, cause: CauseEchec): EtatSuivi {
	if (!s.enVol) throw new LectureRefusee('aucune lecture en vol');
	if (s.arrete) return { ...s, enVol: false };
	return { ...s, enVol: false, tableau: echec(s.tableau, cause) };
}

/** La fiche est fermée : plus aucune lecture ne part, et une réponse attendue sera ignorée. */
export const arreter = (s: EtatSuivi): EtatSuivi => ({ ...s, arrete: true });

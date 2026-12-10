import { aVenir, NOMBRE_AFFICHE, type Depart } from './departs.js';
import type { CauseEchec } from '#lib/fraicheur.js';

/**
 * Le tableau des départs d'une Gare ouverte, et la seule règle qui dit si ses retards sont actuels. Pur : l'heure
 * est toujours passée en argument, et les relectures sont ailleurs (`donnees.svelte.ts`).
 *
 * Un retard n'est présenté comme actuel que si la dernière lecture a réussi il y a moins de `SEUIL_FRAIS_MS`,
 * mesuré sur l'horloge du navigateur depuis l'heure de la requête (jamais en comparant l'heure du service à la nôtre).
 * Après un échec, ou passé ce délai, le tableau garde ses départs mais dit depuis quand il n'est plus à jour.
 */

/** Une relecture par minute tant que la Gare est ouverte et la page visible. */
export const INTERVALLE_MS = 60_000;
/** Au-delà, les retards ne sont plus actuels : une relecture manquée et une demi-minute de marge. */
export const SEUIL_FRAIS_MS = 90_000;

export type Tableau =
	| { etat: 'chargement' }
	/** Rien n'a encore été lu, et la dernière lecture a échoué. */
	| { etat: 'echec'; cause: CauseEchec }
	/** Des départs lus à `consulteA` (ms) ; `echec` : la lecture suivante a échoué. */
	| { etat: 'lu'; departs: Depart[]; consulteA: number; echec: CauseEchec | null };

export const CHARGEMENT: Tableau = { etat: 'chargement' };

/** Après une lecture réussie, demandée à `demandeA` : les départs remplacent les anciens. */
export const reussite = (departs: Depart[], demandeA: number): Tableau => ({ etat: 'lu', departs, consulteA: demandeA, echec: null });

/** Après une lecture en échec : les départs déjà lus restent, avec l'échec ; sans eux, le tableau est en échec. */
export const echec = (t: Tableau, cause: CauseEchec): Tableau =>
	t.etat === 'lu' ? { ...t, echec: cause } : { etat: 'echec', cause };

/** Ce que la fiche montre du tableau à `maintenant`. */
export interface Vue {
	/** Rien encore : squelette ou message d'échec. */
	etat: 'chargement' | 'echec' | 'lu';
	/** Les prochains départs, à venir à `maintenant`, au plus `NOMBRE_AFFICHE`. */
	departs: Depart[];
	/** Les retards sont actuels : lecture réussie, la dernière, il y a moins de `SEUIL_FRAIS_MS`. */
	actuel: boolean;
	/** Heure (ms) de la dernière lecture réussie, ou `null`. */
	consulteA: number | null;
	cause: CauseEchec | null;
}

/** Les retards du tableau sont actuels à `maintenant`. */
export const actuel = (t: Tableau, maintenant: number): boolean =>
	t.etat === 'lu' && t.echec === null && maintenant - t.consulteA >= 0 && maintenant - t.consulteA < SEUIL_FRAIS_MS;

export function vue(t: Tableau, maintenant: number): Vue {
	if (t.etat !== 'lu') return { etat: t.etat, departs: [], actuel: false, consulteA: null, cause: t.etat === 'echec' ? t.cause : null };
	return {
		etat: 'lu',
		departs: aVenir(t.departs, maintenant).slice(0, NOMBRE_AFFICHE),
		actuel: actuel(t, maintenant),
		consulteA: t.consulteA,
		cause: t.echec
	};
}

/**
 * Il est temps de relire : jamais lu, dernière tentative il y a au moins `INTERVALLE_MS`, ou horloge reculée depuis
 * (remise à l'heure de l'appareil) : sans quoi le tableau attendrait, non actualisé, que l'horloge la rattrape.
 */
export const aRelire = (derniereTentative: number | null, maintenant: number): boolean =>
	derniereTentative === null || maintenant - derniereTentative >= INTERVALLE_MS || maintenant < derniereTentative;

// État partagé d'une source chargée une fois par visite, dans le navigateur, au premier besoin : l'état des sources
// (`couverture-courante`), le dernier import des conseils (`imports-courants`). Après un échec, il réessaie de
// lui-même, à intervalles croissants, jusqu'à la réussite : la page n'a rien à redemander, et ses lectures, faites
// dans des `$derived`, ne relancent jamais de requête. Une source qui change pendant la visite (`relireApres`) est
// relue quand sa dernière lecture a vieilli et que la page est visible.
import { browser } from '$app/env';
import { battre } from './horloge.svelte.js';

/** Attente avant chaque nouvel essai après un échec ; la dernière se répète tant que la source reste en panne. */
export const DELAIS_ESSAI: readonly number[] = [5_000, 15_000, 60_000, 300_000];

/**
 * Ce que rend `creerEtatSource` : à ne pas confondre avec `EtatSource` du schéma, l'état d'une source selon le cron.
 */
export interface EtatSourcePartage<T> {
	/** La valeur du dernier essai réussi ; `null` avant. Demande le chargement. */
	valeur(): T | null;
	/** Vrai une fois le premier essai terminé, même en échec : la valeur reste alors `null` en attendant le suivant. */
	chargee(): boolean;
}

/**
 * L'état d'une source que `charger` lit, et qui rejette en cas d'échec. Rien n'est chargé hors du navigateur
 * (`actif`, faux à la pré-génération) : la valeur y reste `null`. `relireApres` (ms) : une lecture réussie plus ancienne
 * est refaite, page visible ; en attendant, et si elle échoue, la dernière valeur lue reste.
 */
export function creerEtatSource<T>(
	charger: () => Promise<T>,
	{ actif = browser, relireApres }: { actif?: boolean; relireApres?: number } = {}
): EtatSourcePartage<T> {
	let valeur = $state.raw<T | null>(null);
	let chargee = $state(false);
	// Pas d'état réactif ici : `demander` est appelée depuis des `$derived`, où l'écrire est interdit.
	let demande = false;
	let echecs = 0;
	/** L'heure de la dernière réussite, ou `null` pendant un essai et entre deux essais en échec. */
	let reussieA: number | null = null;

	function essayer() {
		reussieA = null;
		charger().then(
			(v) => {
				valeur = v;
				chargee = true;
				echecs = 0;
				reussieA = Date.now();
			},
			() => {
				chargee = true;
				setTimeout(essayer, DELAIS_ESSAI[Math.min(echecs++, DELAIS_ESSAI.length - 1)]);
			}
		);
	}

	/** À chaque battement de l'horloge et au retour sur la page : relit si la dernière lecture a vieilli. */
	function relire() {
		const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
		if (visible && reussieA !== null && Date.now() - reussieA >= relireApres!) essayer();
	}

	function demander() {
		if (actif && !demande) {
			demande = true;
			essayer();
			if (relireApres !== undefined) battre(relire);
		}
	}

	return {
		valeur() {
			demander();
			return valeur;
		},
		chargee() {
			demander();
			return chargee;
		}
	};
}

// L'horloge du site, partagée par tout ce qui dépend de l'heure ou du jour à Lausanne : échéances, âges, fenêtre des
// Incidents, état de la surveillance. Une page peut rester ouverte des jours ou revenir d'une mise en veille : ce qui
// est lu ici suit l'heure, sans minuterie propre à chaque composant. Les tableaux des départs et la météo gardent la
// leur, qui décide aussi de leurs relectures.
import { createSubscriber } from 'svelte/reactivity';
import { jourDe } from './dates.js';

/** L'heure est relue à ce rythme. */
export const PAS_MS = 30_000;

/**
 * Appelle `rappel` toutes les 30 s, et tout de suite au retour sur la page (onglet remontré, fenêtre reprise, appareil
 * réveillé, page rendue par le cache d'historique) ; rend de quoi l'arrêter.
 */
export function battre(rappel: () => void): () => void {
	const t = setInterval(rappel, PAS_MS);
	const navigateur = typeof document !== 'undefined' && typeof window !== 'undefined';
	if (navigateur) {
		document.addEventListener('visibilitychange', rappel);
		window.addEventListener('focus', rappel);
		window.addEventListener('pageshow', rappel);
	}
	return () => {
		clearInterval(t);
		if (!navigateur) return;
		document.removeEventListener('visibilitychange', rappel);
		window.removeEventListener('focus', rappel);
		window.removeEventListener('pageshow', rappel);
	};
}

const suivre = createSubscriber(battre);

/** L'heure qu'il est : lue dans un `$derived` ou un `$effect`, elle le relance à chaque battement. */
export function maintenant(): Date {
	suivre();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- une nouvelle date à chaque lecture, jamais modifiée
	return new Date();
}

/**
 * Le jour qu'il est à Lausanne, AAAA-MM-JJ. À lire dans son propre `$derived` : ce qui en dépend n'est recalculé qu'au
 * changement de jour, pas à chaque battement.
 */
export const aujourdhui = (): string => jourDe(maintenant());

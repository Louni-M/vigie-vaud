import type { Dossier, PointHisto } from '#lib/types.js';
import type { DonneesPermis } from './donnees.svelte.js';

/** Attente avant de demander les fiches, pour que la carte ou un réglage s'arrêtent de bouger. */
export const DELAI_FICHES = 200;

/**
 * Les fiches complètes des dossiers en tête de la liste : un dossier en cours l'a déjà, un point de l'historique la
 * demande. À créer dans un composant, dont elles suivent la vie. Une fiche absente d'une réponse réussie vaut `null`
 * et n'est pas redemandée : le canton a répondu, le dossier n'est plus dans sa couche. Après un échec, elles sont
 * redemandées quand l'état de la source change (« Réessayer »).
 */
export function creerFichesListees(
	listes: () => readonly (Dossier | PointHisto)[],
	permis: Pick<DonneesPermis, 'fiches'> & { source: Pick<DonneesPermis['source'], 'erreur'> }
) {
	let lues: Record<number, Dossier | null> = $state.raw({});
	/** La fiche d'un élément de la liste, `null` si le canton ne la connaît plus, `undefined` tant qu'on ne sait pas. */
	const fiche = (d: Dossier | PointHisto): Dossier | null | undefined => ('slug' in d ? d : lues[d.id]);

	$effect(() => {
		const manquants = listes()
			.filter((d) => fiche(d) === undefined)
			.map((d) => d.id);
		if (!manquants.length) return;
		// Suivi, pour que « Réessayer », qui lève l'erreur de la source, redemande les fiches manquées.
		void permis.source.erreur;
		const ctrl = new AbortController();
		const t = setTimeout(
			() =>
				permis.fiches(manquants, ctrl.signal).then(
					(ds) =>
						(lues = {
							...lues,
							...Object.fromEntries(manquants.map((id) => [id, null])),
							...Object.fromEntries(ds.map((d) => [d.id, d]))
						}),
					() => {}
				),
			DELAI_FICHES
		);
		return () => {
			clearTimeout(t);
			ctrl.abort();
		};
	});

	return fiche;
}

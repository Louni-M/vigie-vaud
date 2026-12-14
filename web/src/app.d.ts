// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		interface PageState {
			/**
			 * Entrée d'historique poussée par l'application à l'ouverture d'un élément : `depuis` est la fiche de
			 * l'entrée précédente (`null` : la carte seule). Fermer l'élément y revient si c'est la même fiche. `pas` :
			 * les entrées poussées depuis par-dessus lui (volet, vue du téléphone), que la fermeture remonte aussi
			 * (1 par défaut).
			 */
			element?: { depuis: import('#lib/registre/types.js').Fiche | null; pas?: number };
			/**
			 * Entrée poussée par un sujet choisi (rubrique à gauche, onglet à droite) qui a fermé l'élément ouvert
			 * (`ferme`) : y revenir par le suivant depuis cet élément cadre la fiche commune, comme à l'aller, au lieu
			 * de garder le zoom de l'élément. Y revenir en fermant un autre élément, ouvert depuis, ne bouge pas la carte.
			 */
			sujet?: { ferme: import('#lib/registre/types.js').Ouvert };
		}
		// interface Platform {}
	}
}

export {};

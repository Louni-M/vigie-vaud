import type { Couche } from '#lib/registre/types.js';

/**
 * La couche Météo : la prévision du modèle ICON-CH1 de MétéoSuisse à l'hôtel de ville de la commune ouverte, le temps
 * qu'il fait maintenant et les 24 heures qui suivent, lue en direct sur Open-Meteo tant que son onglet est ouvert.
 * Un onglet seul : ni rubrique au sommaire, ni volet, ni dessin sur la carte, ni élément à ouvrir. Sa source n'a pas de
 * Couverture : la couche couvre toutes les communes, et aucune n'est grisée quand son onglet est ouvert.
 */
export const coucheMeteo: Couche<undefined> = {
	id: 'meteo',
	nom: 'Météo',
	sources: ['open-meteo-prevision'],
	permanente: false,
	resume: 'le temps prévu à son hôtel de ville pour les 24 prochaines heures, d’après le modèle de MétéoSuisse',
	composants: {
		Onglet: () => import('./Onglet.svelte')
	}
};

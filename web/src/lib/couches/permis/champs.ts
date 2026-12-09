/**
 * La couche des permis dans le WMS du canton, et les champs CAMAC que lit le site sous leur alias. Module léger, sans
 * dépendance : le client du canton (`api.ts`) et le faux canton des tests l'importent.
 */

/** La couche des demandes de permis de construire (CAMAC) dans le WMS. */
export const COUCHE_PERMIS = 'vd.demande_permis_construire';

/**
 * Les champs CAMAC que lit le site, sous leur alias dans le WMS. Le WMS rend tous les champs, sous ces alias ; une
 * réponse où l'un manque est illisible.
 */
export const ALIAS_PERMIS = {
	OBJECTID: 'OBJECTID',
	NO_CAMAC: 'N° CAMAC',
	NO_FAO: 'N° FAO',
	DATE_ENQUETE: 'Date enquête',
	NATURE: 'Nature',
	DESCRIPTION: 'Description',
	DECISION_COMMUNALE: 'Décision communale',
	DATE_DECISION: 'Date décision',
	URL: 'Avis d’enquête',
	ETAT: 'Statut demande'
} as const;

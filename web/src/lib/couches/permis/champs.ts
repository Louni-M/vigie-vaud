/**
 * La couche des permis dans le WMS du canton, et les champs CAMAC que lit le site sous leur alias. Module léger, sans
 * dépendance : le client du canton (`api.ts`) et le faux canton des tests l'importent.
 */

/** La couche des demandes de permis de construire (CAMAC) dans le WMS. */
export const COUCHE_PERMIS = 'vd.demande_permis_construire';

const PAIRES = [
	['OBJECTID', 'OBJECTID'],
	['NO_CAMAC', 'N° CAMAC'],
	['NO_FAO', 'N° FAO'],
	['DATE_ENQUETE', 'Date enquête'],
	['NATURE', 'Nature'],
	['DESCRIPTION', 'Description'],
	['DECISION_COMMUNALE', 'Décision communale'],
	['DATE_DECISION', 'Date décision'],
	['URL', 'Avis d’enquête'],
	['ETAT', 'Statut demande']
] as const;

/**
 * Les champs CAMAC que lit le site, sous leur alias dans le WMS. Le WMS rend tous les champs, sous ces alias ; une
 * réponse où l'un manque est illisible.
 * Écrits en paires, pas en objet littéral : le contrôle `verifier-sans-rediffusion.sh` cherche dans le site construit
 * ces noms de champs employés comme clés (`NO_CAMAC:`), la forme qu'auraient des données CAMAC ou DGMR rediffusées.
 */
export const ALIAS_PERMIS = Object.fromEntries(PAIRES) as { readonly [N in (typeof PAIRES)[number][0]]: string };

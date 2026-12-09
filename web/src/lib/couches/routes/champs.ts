import type { EtatRestriction } from './etats.js';

/**
 * Les couches des restrictions de circulation dans le WMS du canton, et les champs que lit le site sous leur alias.
 * Module léger, sans dépendance : le client de la DGMR (`dgmr.ts`) et le faux DGMR des tests l'importent.
 */

/** La couche des restrictions de chaque état dans le WMS : deux filtres par date d'une même table. */
export const COUCHES: Record<EtatRestriction, string> = {
	en_cours: 'vd.circulation_restriction_actuelle',
	a_venir: 'vd.circulation_restriction_future'
};

/**
 * Les 11 champs que lit le site, sous leur alias dans le WMS (ceux que vérifie la sonde de `sources.json`). Ni
 * l'entité responsable ni l'arrondissement.
 */
export const ALIAS = {
	OBJECTID: 'OBJECTID',
	NOM: 'Nom / Description',
	RESTRICTION: 'Restriction',
	RHRC: 'N° RHRC',
	DATE_DEBUT: 'Date de début',
	DATE_FIN: 'Date de fin',
	HEURE_DEBUT: 'Heure de début',
	HEURE_FIN: 'Heure de fin',
	WEEK_END: 'Fermeture durant le week-end',
	TYPE: 'Type travaux / manifestation',
	REMARQUE: 'Remarque'
} as const;

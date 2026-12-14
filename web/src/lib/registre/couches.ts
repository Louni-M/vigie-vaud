import { coucheConseils } from '#lib/couches/conseils/index.js';
import { coucheHotelsDeVille } from '#lib/couches/hotels-de-ville/index.js';
import { coucheIncidents } from '#lib/couches/incidents/index.js';
import { coucheMeteo } from '#lib/couches/meteo/index.js';
import { couchePermis } from '#lib/couches/permis/index.js';
import { coucheRoutes } from '#lib/couches/routes/index.js';
import { coucheTrains } from '#lib/couches/trains/index.js';
import type { CoucheInscrite } from './types.js';

/**
 * Les couches inscrites. Leur ordre est celui du dessin et des onglets de la fiche commune : la première est dessinée
 * en dessous des autres. Hôtels de ville est dessinée en dernier, au-dessus de toutes. Météo, qui ne dessine rien, n'est
 * jamais la première : le premier onglet est celui d'une fiche ouverte sans rubrique, et il lirait Open-Meteo à chaque
 * fiche.
 */
export const COUCHES: readonly CoucheInscrite[] = [
	couchePermis,
	coucheConseils,
	coucheRoutes,
	coucheTrains,
	coucheMeteo,
	coucheIncidents,
	coucheHotelsDeVille
];

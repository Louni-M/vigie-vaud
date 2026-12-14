import type { FichierIncidents, Incident } from '../src/lib/schema.js';

/*
 * Un faux `incidents.json`, fabriqué : des titres inventés, datés par rapport à l'heure du test (la couche ne montre que
 * les 90 derniers jours, comptés depuis l'horloge du navigateur). Payerne en a deux, dont un de la semaine ; Lausanne
 * un du mois ; un communiqué ne nomme aucune commune ; un autre, trop vieux, ne doit jamais s'afficher.
 */

const JOUR = 86_400_000;

function incident(id: string, joursAvant: number, titre: string, communes: number[]): Incident {
	return {
		id,
		titre,
		date: new Date(Date.now() - joursAvant * JOUR).toISOString().replace(/\.\d{3}Z$/, 'Z'),
		lien: `https://www.vd.ch/actualites/actualite/news/${id.replace('news-', '')}-exemple`,
		communes
	};
}

export const INCIDENTS: Incident[] = [
	incident('news-90003', 2, 'Accident de la circulation à Payerne', [5822]),
	incident('news-90002', 3, 'Escroqueries : plusieurs interpellations dans le canton', []),
	incident('news-90001', 20, 'Cambriolage dans un commerce à Payerne', [5822]),
	incident('news-90000', 25, 'Manifestation en Ville de Lausanne', [5586]),
	incident('news-80000', 120, 'Communiqué trop ancien à Aigle', [5401])
];

export function fichierIncidents(incidents: Incident[] = INCIDENTS): FichierIncidents {
	return { version: 1, genere: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), incidents, lus: 6, non_repris: 1 };
}

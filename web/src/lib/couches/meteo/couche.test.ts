import { describe, expect, it } from 'vitest';
import { COUCHES } from '#lib/registre/couches.js';
import { ongletCourant, ongletsDeLaFiche } from '#lib/registre/onglet.js';
import { rubriquesDuSommaire } from '#lib/registre/rubriques.js';
import { teteCommune } from '#lib/registre/tete.js';
import { commune } from '#tests/faux-canton.js';
import { coucheMeteo } from './index.js';

describe('couche Météo au registre', () => {
	it('porte son identifiant, son nom et sa source, et n’est pas permanente', () => {
		expect(coucheMeteo).toMatchObject({ id: 'meteo', nom: 'Météo', sources: ['open-meteo-prevision'], permanente: false });
	});

	// La propriétaire a choisi l'onglet seul : ni ligne au sommaire, ni volet, ni dessin sur la carte, ni élément à ouvrir.
	it('n’a qu’un onglet : ni rubrique, ni carte, ni volet, ni fiche, ni aperçu', () => {
		expect(Object.keys(coucheMeteo.composants)).toEqual(['Onglet']);
		expect(coucheMeteo.rubriques).toBeUndefined();
		expect(rubriquesDuSommaire(COUCHES).map((r) => r.couche.id)).not.toContain('meteo');
	});

	// Le premier onglet est celui d'une fiche ouverte sans rubrique : en premier, Météo lirait Open-Meteo à chaque fiche.
	it('est inscrite après Trains et avant Incidents, jamais en premier onglet', () => {
		const ids = COUCHES.map((c) => c.id);
		expect(ids.indexOf('meteo')).toBe(ids.indexOf('trains') + 1);
		expect(ids.indexOf('incidents')).toBe(ids.indexOf('meteo') + 1);
		expect(ongletCourant(ongletsDeLaFiche(COUCHES, null), null, null)?.id).not.toBe('meteo');
	});

	it('nomme la prévision dans la description de chaque commune', () => {
		const leysin = commune(5407, 'Leysin', [6.98, 46.32, 7.05, 46.36]);
		expect(teteCommune(leysin, COUCHES).description).toContain(coucheMeteo.resume as string);
	});
});

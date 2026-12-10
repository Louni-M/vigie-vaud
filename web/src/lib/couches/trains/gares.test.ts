import { describe, expect, it } from 'vitest';
import type { Zone } from '#lib/types.js';
import { dansZone, garesDeLaCommune, garesDeLaZone, idGare, nomCherche, sansAccents } from './gares.js';

const gare = (id: number, nom: string, position: [number, number], slug: string) => ({ id, nom, position, commune: { slug } });
const GARES = [
	gare(8501181, 'Lausanne-Flon', [6.63034, 46.5208], 'lausanne'),
	gare(8501120, 'Lausanne', [6.62909, 46.51679], 'lausanne'),
	gare(8501125, 'Epesses', [6.74517, 46.48933], 'bourg-en-lavaux'),
	gare(8501160, 'Lausanne-Chauderon', [6.62606, 46.52323], 'lausanne')
];
const LAUSANNE: Zone = [6.62, 46.51, 6.64, 46.53];

describe('Gares de la zone affichée', () => {
	it('garde celles de la zone, bords compris, et les range par nom', () => {
		expect(garesDeLaZone(GARES, LAUSANNE).map((g) => g.nom)).toEqual(['Lausanne', 'Lausanne-Chauderon', 'Lausanne-Flon']);
		expect(dansZone({ position: [6.62, 46.53] }, LAUSANNE)).toBe(true);
		expect(dansZone({ position: [6.64, 46.51] }, LAUSANNE)).toBe(true);
		expect(dansZone({ position: [6.6401, 46.52] }, LAUSANNE)).toBe(false);
		expect(dansZone({ position: [6.63, 46.5099] }, LAUSANNE)).toBe(false);
		expect(dansZone({ position: [6.6199, 46.52] }, LAUSANNE)).toBe(false);
		expect(dansZone({ position: [6.63, 46.5301] }, LAUSANNE)).toBe(false);
	});

	it('sans zone, compte tout le canton', () => {
		expect(garesDeLaZone(GARES, null)).toHaveLength(4);
	});
});

describe('Gares d’une commune', () => {
	it('garde celles de la commune, par nom, et aucune pour une commune sans gare', () => {
		expect(garesDeLaCommune(GARES, 'lausanne').map((g) => g.id)).toEqual([8501120, 8501160, 8501181]);
		expect(garesDeLaCommune(GARES, 'agiez')).toEqual([]);
	});
});

describe('numéro de Gare dans l’adresse', () => {
	it('lit un n° Didok suisse de sept chiffres, et rien d’autre', () => {
		expect(idGare('8501120')).toBe(8501120);
		for (const autre of ['850112', '85011200', '9501120', '8501120a', '', 'lausanne']) expect(idGare(autre)).toBeNull();
	});
});

describe('nom tapé', () => {
	it('compare sans accents, casse ni ponctuation', () => {
		expect(sansAccents('Épesses')).toBe('epesses');
		expect(sansAccents('Lausanne-Flon')).toBe('lausanne flon');
		expect(sansAccents('  St.-Saphorin ')).toBe('st saphorin');
	});

	it('trouve « Gare de Lausanne » et « Saint-Saphorin » sous les noms de Didok', () => {
		for (const t of ['Gare Lausanne', 'gare de lausanne', 'Gare du Lausanne', 'lausanne gare', 'lausanne']) expect(nomCherche(t)).toBe('lausanne');
		expect(nomCherche('Saint-Saphorin')).toBe(nomCherche('St-Saphorin'));
		expect(nomCherche('Sainte-Croix')).toBe('ste croix');
		expect(nomCherche('gare')).toBe('gare');
		// Comparé des deux côtés : « St-Légier-Gare » se trouve par « st legier » comme par son nom entier.
		expect(nomCherche('St-Légier-Gare')).toBe(nomCherche('st legier'));
		expect(nomCherche('Saintes')).toBe('saintes');
	});
});

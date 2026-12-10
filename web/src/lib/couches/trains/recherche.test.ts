import { describe, expect, it, vi } from 'vitest';

/*
 * La recherche d'une Gare par son nom (`coucheTrains.chercher`) : synchrone, elle ne trouve rien tant que les Gares ne
 * sont pas chargées, et lance leur chargement à la première frappe. Le module de données est remplacé par trois Gares.
 */

const GARES = [
	{ id: 8501125, nom: 'Epesses', commune: { nom: 'Bourg-en-Lavaux' } },
	{ id: 8501120, nom: 'Lausanne', commune: { nom: 'Lausanne' } },
	{ id: 8501181, nom: 'Lausanne-Flon', commune: { nom: 'Lausanne' } },
	{ id: 8501041, nom: 'Prilly-Malley', commune: { nom: 'Prilly' } },
	{ id: 8501390, nom: 'Belmont-sur-Montreux', commune: { nom: 'Montreux' } },
	{ id: 8501400, nom: 'Montreux', commune: { nom: 'Montreux' } },
	{ id: 8501401, nom: 'Montreux-Collège', commune: { nom: 'Montreux' } },
	{ id: 8501402, nom: 'Montreux-Est', commune: { nom: 'Montreux' } },
	{ id: 8501403, nom: 'Montreux-Ouest', commune: { nom: 'Montreux' } },
	{ id: 8501404, nom: 'Montreux-Sud', commune: { nom: 'Montreux' } }
];
const charger = vi.fn(async () => GARES);

vi.mock('./donnees.svelte.js', () => ({ trains: { gares: GARES, charger } }));

const { coucheTrains } = await import('./index.js');
const chercher = (t: string) => coucheTrains.chercher!(t, []);

/** Laisse l'import différé du module de données se faire. */
const charge = async () => {
	await vi.dynamicImportSettled();
	await Promise.resolve();
};

describe('recherche d’une Gare', () => {
	it('ne trouve rien à la première frappe, lance le chargement, puis trouve', async () => {
		expect(chercher('Epesses')).toEqual([]);
		await charge();
		expect(charger).toHaveBeenCalled();
		expect(chercher('Epesses')).toEqual([{ couche: 'trains', element: '8501125', libelle: 'Gare Epesses · Bourg-en-Lavaux' }]);
	});

	it('ignore les accents et la casse, et attend trois lettres', () => {
		expect(chercher('épes').map((r) => r.element)).toEqual(['8501125']);
		expect(chercher('EP')).toEqual([]);
	});

	it('met d’abord les noms qui commencent par le texte, puis par ordre alphabétique, cinq au plus', () => {
		expect(chercher('montreux').map((r) => r.libelle)).toEqual([
			'Gare Montreux · Montreux',
			'Gare Montreux-Collège · Montreux',
			'Gare Montreux-Est · Montreux',
			'Gare Montreux-Ouest · Montreux',
			'Gare Montreux-Sud · Montreux'
		]);
		expect(chercher('lly').map((r) => r.libelle)).toEqual(['Gare Prilly-Malley · Prilly']);
	});
});

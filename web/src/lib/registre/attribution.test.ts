import { describe, expect, it } from 'vitest';
import { sourcesCarte } from './attribution.js';
import type { CoucheInscrite } from './types.js';

const couche = (id: string, sources: string[], champs: Partial<CoucheInscrite> = {}): CoucheInscrite => ({
	id,
	nom: id,
	sources,
	permanente: false,
	composants: { Carte: () => Promise.reject(new Error('non chargé')) },
	...champs
});

/** `a` et `b` ne sont sur la carte que dessinées ; `h` est permanente. */
const COUCHES = [couche('a', ['sa', 'commune']), couche('b', ['sb']), couche('h', ['commune', 'sh'], { permanente: true })];

describe('attribution de la carte', () => {
	it('cite le fond de carte, puis les sources des couches sur la carte, une fois chacune', () => {
		expect(sourcesCarte(COUCHES, 'a')).toEqual(['swisstopo-fond', 'sa', 'commune', 'sh']);
	});

	it('suit la couche dessinée', () => {
		expect(sourcesCarte(COUCHES, null)).toEqual(['swisstopo-fond', 'commune', 'sh']);
		expect(sourcesCarte(COUCHES, 'b')).toEqual(['swisstopo-fond', 'sb', 'commune', 'sh']);
	});
});

describe('attribution de la carte, couche sans carte', () => {
	/** `o` n'a qu'un onglet : dessinée, elle ne met rien sur la carte. */
	const AVEC_ONGLET_SEUL = [
		...COUCHES,
		couche('o', ['so'], { composants: { Onglet: () => Promise.reject(new Error('non chargé')) } })
	];

	it('ne cite pas les sources d’une couche dessinée qui n’a pas de carte', () => {
		expect(sourcesCarte(AVEC_ONGLET_SEUL, 'o')).toEqual(['swisstopo-fond', 'commune', 'sh']);
	});

	it('cite les autres comme avant', () => {
		expect(sourcesCarte(AVEC_ONGLET_SEUL, 'a')).toEqual(['swisstopo-fond', 'sa', 'commune', 'sh']);
	});
});

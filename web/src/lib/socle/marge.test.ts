import { describe, expect, it } from 'vitest';
import { bandeEtroite, LARGEUR_UTILE } from './marge.js';

describe('bande de carte à côté du panneau', () => {
	it('suffit pour cadrer une emprise sur un écran large', () => {
		expect(bandeEtroite(1280, 370)).toBe(false);
		expect(bandeEtroite(370 + LARGEUR_UTILE, 370)).toBe(false);
	});

	it('est trop étroite sur tablette, une fiche ouverte', () => {
		expect(bandeEtroite(480, 370)).toBe(true);
		expect(bandeEtroite(370 + LARGEUR_UTILE - 1, 370)).toBe(true);
	});

	it('est toute la carte sans panneau (téléphone)', () => {
		expect(bandeEtroite(280, 0)).toBe(true);
	});
});

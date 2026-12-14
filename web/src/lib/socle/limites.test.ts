import { describe, expect, it } from 'vitest';
import { contraindre, LIMITES, ouestVisible, type Ecran } from './limites.js';

const ecran = (largeur: number, hauteur: number, gauche = 0): Ecran => ({
	largeur,
	hauteur,
	marges: { top: 0, right: 0, bottom: 0, left: gauche },
	zoomMin: 0,
	zoomMax: 22
});

const [OUEST, , EST] = LIMITES;

describe('limites de la carte', () => {
	it('laisse telle quelle une vue déjà dans les limites', () => {
		const v = contraindre(ecran(1280, 800, 370), 6.63, 46.52, 11);
		expect(v.lng).toBeCloseTo(6.63, 9);
		expect(v.lat).toBeCloseTo(46.52, 9);
		expect(v.zoom).toBe(11);
	});

	it('garde sous le panneau la bande à gauche dans les limites, au dézoom maximal', () => {
		// La vue de la capture : toute la Suisse, sur une fenêtre de 1466 × 905 px avec le sommaire à gauche.
		const e = ecran(1466, 905, 370);
		const v = contraindre(e, 7.45, 46.8, 7.3);
		expect(ouestVisible(e, v.lng, v.zoom)).toBeGreaterThanOrEqual(OUEST - 1e-9);
	});

	it('pousse vers l’est une vue tirée trop à l’ouest, marge comprise', () => {
		const e = ecran(1280, 800, 370);
		const v = contraindre(e, 4.9, 46.5, 9);
		expect(v.zoom).toBe(9);
		expect(ouestVisible(e, v.lng, v.zoom)).toBeCloseTo(OUEST, 9);
		expect(v.lng).toBeGreaterThan(4.9);
	});

	it('monte le zoom tant que les limites ne couvrent pas toute la carte', () => {
		const e = ecran(1920, 1080, 370);
		const v = contraindre(e, 6.7, 46.5, 5);
		expect(v.zoom).toBeGreaterThan(5);
		expect(ouestVisible(e, v.lng, v.zoom)).toBeGreaterThanOrEqual(OUEST - 1e-9);
		// Le bord droit de la carte entière reste aussi dans les limites : la carte est au plus aussi large qu'elles.
		const est = ouestVisible(e, v.lng, v.zoom) + (e.largeur / (512 * 2 ** v.zoom)) * 360;
		expect(est).toBeLessThanOrEqual(EST + 1e-9);
	});

	it('ne descend pas sous le zoom minimal ni au-dessus du maximal', () => {
		expect(contraindre({ ...ecran(800, 600), zoomMin: 10 }, 6.6, 46.5, 9).zoom).toBe(10);
		expect(contraindre({ ...ecran(800, 600), zoomMax: 18 }, 6.6, 46.5, 20).zoom).toBe(18);
	});
});

import { describe, expect, it } from 'vitest';
import { autourDe, cadreAutourDe, RAYON_PRIVE } from './cadrage.js';
import { coordonnee } from './url.js';

const versY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

describe('cadre autour de l’hôtel de ville', () => {
	// Une commune dont l'hôtel de ville est au sud-ouest de son emprise terrestre.
	const cadre: [number, number, number, number] = [6.6, 46.5, 6.7, 46.6];
	const hotel: [number, number] = [6.62, 46.52];
	const [ouest, sud, est, nord] = cadreAutourDe(cadre, hotel);

	it('contient toute la commune', () => {
		// À l'arrondi près des aller-retour en Mercator.
		const e = 1e-9;
		expect(ouest).toBeLessThanOrEqual(cadre[0] + e);
		expect(sud).toBeLessThanOrEqual(cadre[1] + e);
		expect(est).toBeGreaterThanOrEqual(cadre[2] - e);
		expect(nord).toBeGreaterThanOrEqual(cadre[3] - e);
	});

	it('a l’hôtel de ville en son milieu, sur la carte', () => {
		expect((ouest + est) / 2).toBeCloseTo(hotel[0], 10);
		expect((versY(sud) + versY(nord)) / 2).toBeCloseTo(versY(hotel[1]), 10);
	});

	it('ne s’étend que du côté le plus éloigné', () => {
		expect(est).toBeCloseTo(6.7, 10);
		expect(nord).toBeCloseTo(46.6, 10);
	});

	it('reste le cadre quand l’hôtel de ville en est le milieu', () => {
		const r = cadreAutourDe([6, 46, 7, 47], [6.5, 46.50182]);
		expect(r[0]).toBeCloseTo(6, 10);
		expect(r[2]).toBeCloseTo(7, 10);
	});
});

describe('autour de la position de l’appareil', () => {
	/** Distance (m) sur la sphère, celle de MapLibre (`LngLat.distanceTo`). */
	function distance(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
		const rad = Math.PI / 180;
		const cos =
			Math.sin(a.lat * rad) * Math.sin(b.lat * rad) +
			Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
		return 6_371_008.8 * Math.acos(Math.min(cos, 1));
	}

	it('aucune vue écrite à moins de 200 m ne passe, dans toutes les directions ; à 203 m, toutes passent', () => {
		const passees: number[] = [];
		const retenues: number[] = [];
		for (const position of [{ lon: 6.5, lat: 46.500004 }, { lon: 6.123456, lat: 46.234567 }, { lon: 7.2, lat: 46.98 }])
			for (let angle = 0; angle < 360; angle += 3)
				for (let metres = 190; metres < 206; metres += 0.25) {
					const a = (angle * Math.PI) / 180;
					const centre = {
						lon: position.lon + (metres * Math.sin(a)) / (111_195 * Math.cos((position.lat * Math.PI) / 180)),
						lat: position.lat + (metres * Math.cos(a)) / 111_195
					};
					const ecrite = distance(position, {
						lon: Number(coordonnee(centre.lon)),
						lat: Number(coordonnee(centre.lat))
					});
					(autourDe(position, centre) ? retenues : passees).push(ecrite);
				}
		expect(Math.min(...passees)).toBeGreaterThanOrEqual(RAYON_PRIVE);
		expect(Math.max(...retenues)).toBeLessThan(RAYON_PRIVE + 3);
	});
});

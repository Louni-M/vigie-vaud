import { describe, expect, it } from 'vitest';
import type { Zone } from '#lib/types.js';
import { inviteListe, ordonner } from './ordre.js';

/** Trois Gares de Lausanne, par nom, et une zone centrée sur la gare CFF. */
const PAR_NOM = [
	{ nom: 'Lausanne', position: [6.62909, 46.51679] as [number, number] },
	{ nom: 'Lausanne-Chauderon', position: [6.62606, 46.52323] as [number, number] },
	{ nom: 'Lausanne-Flon', position: [6.63034, 46.5208] as [number, number] },
	{ nom: 'Prilly-Malley', position: [6.60371, 46.52693] as [number, number] }
];
const AUTOUR_DE_FLON: Zone = [6.6, 46.51, 6.66, 46.532];

describe('ordre de la liste des Gares', () => {
	it('met d’abord la Gare la plus proche du centre de la zone', () => {
		// Centre : 6,63 / 46,521, à quelques mètres du Flon.
		expect(ordonner(PAR_NOM, AUTOUR_DE_FLON, 'proximite').map((g) => g.nom)).toEqual([
			'Lausanne-Flon',
			'Lausanne-Chauderon',
			'Lausanne',
			'Prilly-Malley'
		]);
	});

	it('ramène les longitudes à la latitude : un écart est-ouest compte moins qu’un écart nord-sud de mêmes degrés', () => {
		const zone: Zone = [6, 46, 7, 47];
		const est = { nom: 'Est', position: [6.6, 46.5] as [number, number] };
		const nord = { nom: 'Nord', position: [6.5, 46.6] as [number, number] };
		expect(ordonner([nord, est], zone, 'proximite').map((g) => g.nom)).toEqual(['Est', 'Nord']);
	});

	it('garde l’ordre par nom quand on le choisit, ou sans zone (tout le canton)', () => {
		expect(ordonner(PAR_NOM, AUTOUR_DE_FLON, 'nom')).toEqual(PAR_NOM);
		expect(ordonner(PAR_NOM, null, 'proximite')).toEqual(PAR_NOM);
	});

	it('dit l’ordre sous le compte', () => {
		expect(inviteListe(AUTOUR_DE_FLON, 'proximite')).toMatch(/^Les plus proches du centre de la carte d’abord\./);
		expect(inviteListe(AUTOUR_DE_FLON, 'nom')).toBe('Choisissez une gare pour voir ses prochains départs.');
	});
});

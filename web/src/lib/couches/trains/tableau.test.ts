import { describe, expect, it } from 'vitest';
import { lireDeparts } from './departs.js';
import { actuel, aRelire, CHARGEMENT, echec, INTERVALLE_MS, reussite, SEUIL_FRAIS_MS, vue } from './tableau.js';

const T0 = Date.parse('2026-12-10T17:00:00+01:00');
const departs = lireDeparts({
	stationboard: [
		{ stop: { departure: '2026-12-10T16:58:00+0100', delay: 0 }, category: 'R', number: '4', to: 'Vevey' },
		{ stop: { departure: '2026-12-10T17:05:00+0100', delay: 3 }, category: 'IR', number: '15', to: 'Genève' },
		{ stop: { departure: '2026-12-10T17:40:00+0100', delay: null }, category: 'R', number: '20', to: 'Echallens' }
	]
});

describe('fraîcheur des retards', () => {
	it('présente les retards comme actuels juste après une lecture réussie', () => {
		expect(actuel(reussite(departs, T0), T0)).toBe(true);
		expect(actuel(reussite(departs, T0), T0 + SEUIL_FRAIS_MS - 1)).toBe(true);
	});

	it(`ne les présente plus comme actuels ${SEUIL_FRAIS_MS / 1000} s après la lecture, sans nouvelle réponse`, () => {
		expect(actuel(reussite(departs, T0), T0 + SEUIL_FRAIS_MS)).toBe(false);
	});

	it('ne les présente plus comme actuels après une lecture en échec, même aussitôt', () => {
		expect(actuel(echec(reussite(departs, T0), 'indisponible'), T0 + 1_000)).toBe(false);
	});

	it('garde les départs déjà lus après un échec, avec la cause et l’heure de la dernière lecture réussie', () => {
		const v = vue(echec(reussite(departs, T0), 'hors_ligne'), T0 + 1_000);
		expect(v.etat).toBe('lu');
		expect(v.departs).toHaveLength(2);
		expect(v.cause).toBe('hors_ligne');
		expect(v.consulteA).toBe(T0);
	});

	it('redevient actuel à la lecture réussie suivante', () => {
		const t = reussite(departs, T0 + 120_000);
		expect(actuel(echec(reussite(departs, T0), 'indisponible'), T0 + 120_000)).toBe(false);
		expect(actuel(t, T0 + 120_000)).toBe(true);
	});

	it('n’est jamais actuel sans lecture, ni quand l’horloge recule avant la lecture', () => {
		expect(actuel(CHARGEMENT, T0)).toBe(false);
		expect(actuel(echec(CHARGEMENT, 'indisponible'), T0)).toBe(false);
		expect(actuel(reussite(departs, T0), T0 - 1)).toBe(false);
	});

	it('montre un échec sans départ quand rien n’a jamais été lu', () => {
		expect(vue(echec(CHARGEMENT, 'indisponible'), T0)).toEqual({
			etat: 'echec',
			departs: [],
			actuel: false,
			consulteA: null,
			cause: 'indisponible'
		});
	});

	it('retire les trains partis à l’heure de la vue, pas à celle de la lecture', () => {
		const t = reussite(departs, T0);
		expect(vue(t, T0).departs.map((d) => d.ligne)).toEqual(['IR 15', 'R 20']);
		expect(vue(t, Date.parse('2026-12-10T17:08:01+01:00')).departs.map((d) => d.ligne)).toEqual(['R 20']);
	});
});

describe('relecture', () => {
	it(`relit à la première demande, puis pas avant ${INTERVALLE_MS / 1000} s`, () => {
		expect(aRelire(null, T0)).toBe(true);
		expect(aRelire(T0, T0 + INTERVALLE_MS - 1)).toBe(false);
		expect(aRelire(T0, T0 + INTERVALLE_MS)).toBe(true);
	});

	it('relit tout de suite quand l’horloge a reculé depuis la dernière tentative (remise à l’heure)', () => {
		expect(aRelire(T0, T0 - 1)).toBe(true);
		expect(aRelire(T0, T0 - 3_600_000)).toBe(true);
	});

	it('relit avant que les retards cessent d’être actuels : la relecture précède le seuil', () => {
		expect(INTERVALLE_MS).toBeLessThan(SEUIL_FRAIS_MS);
	});
});

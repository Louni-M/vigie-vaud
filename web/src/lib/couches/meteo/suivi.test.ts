import { describe, expect, it } from 'vitest';
import type { Prevision } from './prevision.js';
import { aRelire, arreter, auPas, DEBUT, INTERVALLE_ECHEC_MS, INTERVALLE_MS, lancer, LectureRefusee, rate, recu } from './suivi.js';

const T0 = Date.parse('2026-12-14T17:00:00+01:00');
const lecture = { prevision: {} as Prevision, calculA: T0 - 2 * 3_600_000, luA: T0 };

/** Une lecture partie à T0 et réussie. */
const lu = recu(lancer(DEBUT, T0), lecture);
/** Une lecture partie à T0 et ratée, sans prévision lue avant. */
const enEchec = rate(lancer(DEBUT, T0), 'indisponible');

describe('aRelire', () => {
	it('relit si rien n’a été lu, puis tous les quarts d’heure', () => {
		expect(aRelire(DEBUT, T0)).toBe(true);
		expect(aRelire(lu, T0 + INTERVALLE_MS - 1)).toBe(false);
		expect(aRelire(lu, T0 + INTERVALLE_MS)).toBe(true);
	});

	it('relit à la minute après un échec, avec ou sans prévision lue', () => {
		expect(aRelire(enEchec, T0 + INTERVALLE_ECHEC_MS - 1)).toBe(false);
		expect(aRelire(enEchec, T0 + INTERVALLE_ECHEC_MS)).toBe(true);
		const luPuisRate = rate(lancer(lu, T0), 'hors_ligne');
		expect(aRelire(luPuisRate, T0 + INTERVALLE_ECHEC_MS)).toBe(true);
	});

	it('relit tout de suite quand l’horloge a reculé depuis la dernière tentative (remise à l’heure)', () => {
		expect(aRelire(lu, T0 - 1)).toBe(true);
		expect(aRelire(lu, T0 - 3_600_000)).toBe(true);
	});
});

describe('lancer, auPas, recu, rate', () => {
	it('ne lance qu’une lecture à la fois, et aucune après l’arrêt', () => {
		const enVol = lancer(DEBUT, T0);
		expect(() => lancer(enVol, T0)).toThrow(LectureRefusee);
		expect(() => lancer(arreter(DEBUT), T0)).toThrow(LectureRefusee);
		expect(auPas(enVol, T0 + INTERVALLE_MS, true)).toBeNull();
	});

	it('ne relit pas au pas quand la page est masquée', () => {
		expect(auPas(lu, T0 + INTERVALLE_MS, false)).toBeNull();
		expect(auPas(lu, T0 + INTERVALLE_MS, true)?.derniereTentative).toBe(T0 + INTERVALLE_MS);
	});

	it('refuse une réponse sans lecture en vol, et ignore celle qui arrive après l’arrêt', () => {
		expect(() => recu(DEBUT, lecture)).toThrow(LectureRefusee);
		expect(() => rate(DEBUT, 'indisponible')).toThrow(LectureRefusee);
		const arrete = arreter(lancer(DEBUT, T0));
		expect(recu(arrete, lecture).meteo).toEqual({ etat: 'chargement' });
		expect(rate(arrete, 'indisponible').meteo).toEqual({ etat: 'chargement' });
	});
});

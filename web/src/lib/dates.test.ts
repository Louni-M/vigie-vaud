import { describe, expect, it, vi } from 'vitest';
import { heureDe, jourDe, jourExiste, joursRestants } from './dates.js';

describe('jour d’un instant à Lausanne', () => {
	it('suit l’heure d’été de Zurich : minuit à Lausanne est 22 h UTC', () => {
		expect(jourDe(new Date('2026-07-14T21:59:59Z'))).toBe('2026-07-14');
		expect(jourDe(new Date('2026-07-14T22:00:00Z'))).toBe('2026-07-15');
	});

	it('suit l’heure d’hiver de Zurich : minuit à Lausanne est 23 h UTC', () => {
		expect(jourDe(new Date('2026-12-31T22:59:59Z'))).toBe('2026-12-31');
		expect(jourDe(new Date('2026-12-31T23:00:00Z'))).toBe('2027-01-01');
	});
});

describe('heure d’un instant à Lausanne', () => {
	it('écrit les minutes, et rien à l’heure pile, avec des espaces insécables', () => {
		expect(heureDe(Date.parse('2026-12-01T16:23:00Z'))).toBe('17 h 23');
		expect(heureDe(Date.parse('2026-12-01T16:05:00Z'))).toBe('17 h 05');
		expect(heureDe(new Date('2026-12-01T01:00:00Z'))).toBe('2 h');
		expect(heureDe(Date.parse('2026-12-14T23:00:00Z'))).toBe('0 h');
	});

	it('suit le retour à l’heure d’hiver : 0 h et 1 h UTC, le 25 octobre 2026, sont tous deux 2 h', () => {
		expect(heureDe(Date.parse('2026-10-25T00:00:00Z'))).toBe('2 h');
		expect(heureDe(Date.parse('2026-10-25T01:00:00Z'))).toBe('2 h');
	});

	it('ne dépend pas du fuseau de la machine', async () => {
		const avant = process.env.TZ;
		process.env.TZ = 'America/Los_Angeles';
		try {
			// Le module est rechargé pour que son formateur naisse dans l'autre fuseau.
			vi.resetModules();
			const dates = await import('./dates.js');
			expect(dates.heureDe(Date.parse('2026-12-01T16:23:00Z'))).toBe('17 h 23');
		} finally {
			process.env.TZ = avant;
		}
	});
});

describe('jours restants', () => {
	it('compte en jours civils, jour de fin inclus, même par-dessus un changement d’heure', () => {
		expect(joursRestants('2027-01-02', '2027-01-02')).toBe(0);
		expect(joursRestants('2027-01-05', '2027-01-02')).toBe(3);
		expect(joursRestants('2027-01-01', '2027-01-02')).toBe(-1);
		expect(joursRestants('2027-03-29', '2027-03-27')).toBe(2);
		expect(joursRestants(null, '2027-01-02')).toBeNull();
	});

	it('ne dépend pas du fuseau de l’appareil : à 0 h 30 à Lausanne, la veille à Los Angeles', async () => {
		const avant = process.env.TZ;
		process.env.TZ = 'America/Los_Angeles';
		try {
			vi.resetModules();
			const dates = await import('./dates.js');
			const jour = dates.jourDe(new Date('2027-01-01T23:30:00Z'));
			expect(jour).toBe('2027-01-02');
			expect(dates.joursRestants('2027-01-02', jour)).toBe(0);
		} finally {
			process.env.TZ = avant;
		}
	});
});

describe('existence d’un jour', () => {
	it('refuse un jour absent du calendrier et une autre écriture', () => {
		for (const jour of ['2027-01-02', '2028-02-29']) expect(jourExiste(jour)).toBe(true);
		for (const jour of ['2027-02-31', '2027-02-29', '2027-13-01', '2027-00-10', '2027-04-31', '2.1.2027', ''])
			expect(jourExiste(jour)).toBe(false);
	});
});

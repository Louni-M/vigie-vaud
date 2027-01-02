import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { PAS_MS } from '#lib/horloge.svelte.js';
import { creerDonneesIncidents } from './donnees.svelte.js';

/* La fenêtre de 90 jours suit l'heure pendant la visite, sans relire le fichier (ADR 0021). */

vi.mock('$app/env', () => ({ browser: true }));

const JOUR = 86_400_000;
const incident = (id: string, date: number) => ({
	id,
	titre: `Communiqué ${id}`,
	date: new Date(date).toISOString(),
	lien: `https://www.vd.ch/${id}`,
	communes: []
});

describe('fenêtre des Incidents pendant la visite', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('retire un Incident quand ses 90 jours sont passés, et garde la même liste d’ici là', async () => {
		const debut = Date.parse('2027-01-02T11:58:00Z');
		vi.setSystemTime(debut);
		const expire = incident('expire', debut + 2 * 60_000 - 90 * JOUR);
		const recent = incident('recent', debut - JOUR);
		const fetch = vi.fn(async (u: RequestInfo | URL) =>
			Response.json(
				String(u).endsWith('communes.json') ? [] : { version: 1, genere: '2027-01-02T11:00:00Z', incidents: [recent, expire] }
			)
		);
		const donnees = creerDonneesIncidents({ fetch: fetch as unknown as typeof globalThis.fetch, donnees: 'https://donnees.test' });
		await donnees.charger();

		const vus: string[][] = [];
		const fin = $effect.root(() => {
			$effect(() => void vus.push(donnees.incidents.map((i) => i.id)));
		});
		flushSync();
		await vi.advanceTimersByTimeAsync(2 * PAS_MS);
		flushSync();
		expect(vus).toEqual([['recent', 'expire']]);

		await vi.advanceTimersByTimeAsync(3 * PAS_MS);
		flushSync();
		expect(vus).toEqual([['recent', 'expire'], ['recent']]);
		expect(donnees.etat).toMatchObject({ etat: 'lu', incidents: [{ id: 'recent' }] });
		expect(await donnees.incident('expire')).toBeNull();
		expect(fetch).toHaveBeenCalledTimes(2);
		fin();
	});
});

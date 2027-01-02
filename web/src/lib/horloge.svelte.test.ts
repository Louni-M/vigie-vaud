import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { aujourdhui, maintenant, PAS_MS } from './horloge.svelte.js';

/** Ce que `lire` a rendu à chaque fois qu'un effet l'a relu, et de quoi arrêter cet effet. */
function suivre<T>(lire: () => T) {
	const vus: T[] = [];
	const fin = $effect.root(() => {
		const valeur = $derived(lire());
		$effect(() => void vus.push(valeur));
	});
	flushSync();
	return { vus, fin };
}
const passe = async (ms: number) => {
	await vi.advanceTimersByTimeAsync(ms);
	flushSync();
};

describe('horloge partagée', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('relit l’heure à chaque battement', async () => {
		vi.setSystemTime(new Date('2027-01-02T10:00:00Z'));
		const { vus, fin } = suivre(() => maintenant().getTime());
		await passe(2 * PAS_MS);
		expect(vus).toEqual([0, 1, 2].map((n) => Date.parse('2027-01-02T10:00:00Z') + n * PAS_MS));
		fin();
	});

	it('ne prévient ceux qui lisent le jour qu’au passage de minuit à Lausanne', async () => {
		vi.setSystemTime(new Date('2027-01-02T22:58:00Z'));
		const { vus, fin } = suivre(aujourdhui);
		await passe(60_000);
		expect(vus).toEqual(['2027-01-02']);
		await passe(60_000);
		expect(vus).toEqual(['2027-01-02', '2027-01-03']);
		fin();
	});

	it('n’a qu’une minuterie pour tous ses lecteurs, arrêtée avec le dernier', async () => {
		const a = suivre(aujourdhui);
		const b = suivre(() => maintenant().getTime());
		expect(vi.getTimerCount()).toBe(1);
		a.fin();
		await Promise.resolve();
		expect(vi.getTimerCount()).toBe(1);
		b.fin();
		await Promise.resolve();
		expect(vi.getTimerCount()).toBe(0);
	});

	it('ne laisse aucune minuterie quand elle est lue hors d’un effet', async () => {
		expect(aujourdhui()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(vi.getTimerCount()).toBe(0);
	});
});

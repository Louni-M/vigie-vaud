import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { PAS_MS } from '#lib/horloge.svelte.js';
import { creerDonneesIncidents } from './donnees.svelte.js';

/* `incidents.json` est relu quand le cron a réussi un nouveau passage (ADR 0021, audit B06). */

vi.mock('$app/env', () => ({ browser: true }));

const MAINTENANT = Date.parse('2027-01-02T12:00:00Z');
const PASSAGES = ['2027-01-02T11:30:00Z', '2027-01-02T12:00:00Z'].map((d) => new Date(d));
const incident = (id: string) => ({
	id,
	titre: `Communiqué ${id}`,
	date: '2027-01-01T10:00:00Z',
	lien: `https://www.vd.ch/${id}`,
	communes: []
});

/** Un dépôt dont on change les Incidents et l'état, et le module qui le lit, avec le dernier succès que le site connaît. */
function monde(connu: Date | null) {
	const depot = { ids: ['a'], statut: 200, lectures: 0 };
	let dernier = $state.raw(connu);
	const fetch = vi.fn(async (u: RequestInfo | URL) => {
		if (String(u).endsWith('communes.json')) return Response.json([]);
		depot.lectures++;
		if (depot.statut !== 200) return new Response('', { status: depot.statut });
		return Response.json({ version: 1, genere: '2027-01-02T11:00:00Z', incidents: depot.ids.map(incident) });
	}) as unknown as typeof globalThis.fetch;
	const donnees = creerDonneesIncidents({ fetch, donnees: 'https://donnees.test', dernierSucces: () => dernier });
	return { depot, donnees, annoncer: (d: Date) => (dernier = d), ids: () => donnees.incidents.map((i) => i.id) };
}

const laisser = async (ms: number) => {
	flushSync();
	await vi.advanceTimersByTimeAsync(ms);
	flushSync();
};

describe('relecture des Incidents', () => {
	// Une seule fausse horloge pour le fichier : la relecture, qui dure autant que la page, reste abonnée à celle du site.
	beforeAll(() => void vi.useFakeTimers({ now: MAINTENANT }));
	afterAll(() => void vi.useRealTimers());

	it('relit le fichier quand le dernier succès avance, et seulement alors', async () => {
		const { depot, donnees, annoncer, ids } = monde(PASSAGES[0]);
		await donnees.charger();
		await laisser(3 * PAS_MS);
		expect(depot.lectures).toBe(1);
		expect(donnees.succes).toEqual(PASSAGES[0]);

		depot.ids = ['b', 'a'];
		annoncer(PASSAGES[1]);
		await laisser(0);
		expect(ids()).toEqual(['b', 'a']);
		expect(donnees.succes).toEqual(PASSAGES[1]);
		await laisser(3 * PAS_MS);
		expect(depot.lectures).toBe(2);
	});

	it.each([503, 404])('garde la liste et sa fraîcheur quand la relecture échoue (%i), puis réessaie', async (statut) => {
		const { depot, donnees, annoncer, ids } = monde(PASSAGES[0]);
		await donnees.charger();
		depot.ids = ['b', 'a'];
		depot.statut = statut;
		annoncer(PASSAGES[1]);
		await laisser(0);
		expect(depot.lectures).toBe(2);
		expect(donnees.etat).toMatchObject({ etat: 'lu', incidents: [{ id: 'a' }] });
		expect(donnees.succes).toEqual(PASSAGES[0]);

		depot.statut = 200;
		await laisser(PAS_MS);
		await laisser(0);
		expect(ids()).toEqual(['b', 'a']);
		expect(donnees.succes).toEqual(PASSAGES[1]);
	});

	it('relit un fichier lu avant que l’état des sources soit connu, puisqu’il peut dater d’avant ce passage', async () => {
		const { depot, donnees, annoncer } = monde(null);
		await donnees.charger();
		expect(donnees.succes).toBeNull();
		annoncer(PASSAGES[1]);
		await laisser(0);
		expect(depot.lectures).toBe(2);
		expect(donnees.succes).toEqual(PASSAGES[1]);
	});
});

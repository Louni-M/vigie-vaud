import { describe, expect, it, vi } from 'vitest';
import { creerDonneesIncidents } from './donnees.svelte.js';

vi.mock('$app/env', () => ({ browser: true }));

const MAINTENANT = Date.parse('2026-12-11T10:00:00Z');
const JOUR = 86_400_000;
const COMMUNES = [{ bfs: 5822, nom: 'Payerne', slug: 'payerne', hotel: [6.94, 46.82] }];
const incident = (id: string, jours: number) => ({
	id,
	titre: `Communiqué ${id}`,
	date: new Date(MAINTENANT - jours * JOUR).toISOString(),
	lien: `https://www.vd.ch/${id}`,
	communes: [5822]
});
const FICHIER = { version: 1, genere: '2026-12-11T09:00:00Z', incidents: [incident('a', 1), incident('b', 89), incident('c', 91)] };

/** Un faux dépôt : `incidents.json` répond `statut` (200 avec FICHIER par défaut), `communes.json` toujours. */
function monde(statut = 200, fichier: unknown = FICHIER) {
	const etat = { statut, fichier, lectures: 0 };
	const fetch = vi.fn(async (entree: RequestInfo | URL, init?: RequestInit) => {
		const url = String(entree);
		if (url.endsWith('communes.json')) return Response.json(COMMUNES);
		if (url === 'https://donnees.test/incidents.json') {
			etat.lectures++;
			expect(init?.cache).toBe('no-cache');
			return etat.statut === 200 ? Response.json(etat.fichier) : new Response('', { status: etat.statut });
		}
		throw new Error(`inattendu : ${url}`);
	}) as unknown as typeof globalThis.fetch;
	const donnees = creerDonneesIncidents({ fetch, donnees: 'https://donnees.test', maintenant: () => MAINTENANT });
	return { etat, donnees };
}

describe('données de la couche Incidents', () => {
	it('lit incidents.json une fois, et ne garde que les Incidents des 90 derniers jours', async () => {
		const { etat, donnees } = monde();
		expect(donnees.etat).toEqual({ etat: 'chargement' });
		expect(donnees.incidents).toEqual([]);
		const lus = await donnees.charger();
		expect(lus.map((i) => i.id)).toEqual(['a', 'b']);
		// Un fichier écrit avant que le cron compte les communiqués lus et non repris : 0 et 0.
		expect(donnees.etat).toEqual({ etat: 'lu', incidents: lus, genere: FICHIER.genere, lus: 0, nonRepris: 0 });
		expect(donnees.incidents).toBe(lus);
		expect(donnees.communes.get(5822)?.slug).toBe('payerne');
		await donnees.charger();
		expect(await donnees.incident('b')).toMatchObject({ id: 'b' });
		expect(await donnees.incident('c')).toBeNull();
		expect(etat.lectures).toBe(1);
	});

	it('lit combien de communiqués le cron a lus et n’a pas repris, et ignore un nombre faux', async () => {
		const { donnees } = monde(200, { ...FICHIER, lus: 30, non_repris: 2 });
		await donnees.charger();
		expect(donnees.etat).toMatchObject({ lus: 30, nonRepris: 2 });
		const faux = monde(200, { ...FICHIER, lus: '30', non_repris: -1 }).donnees;
		await faux.charger();
		expect(faux.etat).toMatchObject({ lus: 0, nonRepris: 0 });
	});

	it('dit « absent » sans erreur quand le cron n’a jamais écrit le fichier (404)', async () => {
		const { donnees } = monde(404);
		expect(await donnees.charger()).toEqual([]);
		expect(donnees.etat).toEqual({ etat: 'absent' });
		expect(await donnees.incident('a')).toBeNull();
	});

	it('saute un Incident mal formé ou au lien hors de vd.ch, et retire une commune inconnue', async () => {
		const { donnees } = monde(200, {
			...FICHIER,
			incidents: [
				incident('a', 1),
				{ ...incident('sans-communes', 1), communes: undefined },
				{ ...incident('lien', 1), lien: 'javascript:alert(1)' },
				{ ...incident('ailleurs', 1), lien: 'https://example.org/news/1' },
				{ ...incident('date', 1), date: 'hier' },
				null,
				{ ...incident('inconnue', 2), communes: [9999, 5822] },
				{ ...incident('canton', 3), communes: [9999] }
			]
		});
		const lus = await donnees.charger();
		expect(lus.map((i) => [i.id, i.communes])).toEqual([
			['a', [5822]],
			['inconnue', [5822]],
			['canton', []]
		]);
	});

	it('dit « échec » d’un fichier sans liste, puis relit au prochain appel', async () => {
		const { etat, donnees } = monde(200, { version: 1 });
		await expect(donnees.charger()).rejects.toThrow();
		expect(donnees.etat).toEqual({ etat: 'echec' });
		etat.fichier = FICHIER;
		expect((await donnees.charger()).map((i) => i.id)).toEqual(['a', 'b']);
	});

	it('dit « échec » sur une panne ou une autre version, puis relit au prochain appel', async () => {
		const { etat, donnees } = monde(503);
		await expect(donnees.charger()).rejects.toThrow();
		expect(donnees.etat).toEqual({ etat: 'echec' });
		await expect(donnees.incident('a')).rejects.toThrow();

		etat.statut = 200;
		etat.fichier = { ...FICHIER, version: 2 };
		await expect(donnees.charger()).rejects.toThrow();
		expect(donnees.etat).toEqual({ etat: 'echec' });

		etat.fichier = FICHIER;
		const relu = donnees.charger();
		expect(donnees.etat).toEqual({ etat: 'chargement' });
		expect((await relu).map((i) => i.id)).toEqual(['a', 'b']);
		expect(donnees.etat.etat).toBe('lu');
	});
});

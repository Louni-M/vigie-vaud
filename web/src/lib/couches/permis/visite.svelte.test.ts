import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { PAS_MS } from '#lib/horloge.svelte.js';
import type { Dossier, PointHisto } from '#lib/types.js';
import { entite, fauxCanton, PULLY } from '#tests/faux-canton.js';
import { comptePermis, creerDonneesPermis } from './donnees.svelte.js';
import { creerFichesListees, DELAI_FICHES } from './fiches-listees.svelte.js';

/* Ce que la couche Permis montre quand la visite dure, et quand une fiche manque à une réponse réussie. */

vi.mock('$app/env', () => ({ browser: true }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('dossiers en cours quand le jour change (audit B04 et B05)', () => {
	it('une procédure qui passe ses trois ans quitte les dossiers en cours pour l’historique, sans relecture', async () => {
		// Le 2 janvier 2027, 23 h 59 à Lausanne.
		vi.setSystemTime(new Date('2027-01-02T22:59:00Z'));
		const canton = fauxCanton([entite(1, { ETAT: 'Procédure en cours', DATE_ENQUETE: 'Du 02.01.2024 au 01.02.2024' })]);
		const permis = creerDonneesPermis({ fetch: canton.fetch });
		expect(permis.actifsLus).toBe(false);
		// Lus d'abord hors de tout effet, comme le fait le chargement.
		expect((await permis.chargerActifs()).map((d) => d.id)).toEqual([1]);
		const chiffres = await permis.chiffres(PULLY);
		expect(chiffres.historique).toEqual([]);
		const demandes = canton.requetes.length;

		const vus: number[][][] = [];
		const fin = $effect.root(() => {
			$effect(() => void vus.push([permis.actifs.map((d) => d.id), chiffres.historique.map((d) => d.id)]));
		});
		flushSync();
		await vi.advanceTimersByTimeAsync(4 * PAS_MS);
		flushSync();
		// Une seule mise à jour, au changement de jour, pas à chaque battement de l'horloge.
		expect(vus).toEqual([[[1], []], [[], [1]]]);
		expect(permis.actifsLus).toBe(true);
		expect(comptePermis(permis, [6, 46, 7, 47])).toEqual({ etat: 'nombre', nombre: 0 });
		expect(canton.requetes).toHaveLength(demandes);
		fin();
	});
});

describe('fiches de la liste (audit B03)', () => {
	const point = (id: number) => ({ id }) as PointHisto;
	const attendre = async () => {
		flushSync();
		await vi.advanceTimersByTimeAsync(DELAI_FICHES);
		flushSync();
	};

	it('une fiche absente d’une réponse réussie atteint un état final, et n’est pas redemandée', async () => {
		const fiches = vi.fn(async (ids: number[]) => ids.filter((id) => id !== 2).map((id) => ({ id, slug: 'pully' }) as Dossier));
		let liste = $state.raw([point(1), point(2)]);
		let fiche!: ReturnType<typeof creerFichesListees>;
		const fin = $effect.root(() => {
			fiche = creerFichesListees(() => liste, { fiches, source: { erreur: null } });
		});
		expect(fiche(point(2))).toBeUndefined();
		await attendre();
		expect(fiche(point(1))).toMatchObject({ id: 1 });
		expect(fiche(point(2))).toBeNull();

		await attendre();
		await attendre();
		expect(fiches).toHaveBeenCalledTimes(1);

		liste = [point(2), point(3)];
		await attendre();
		expect(fiches.mock.calls.map(([ids]) => ids)).toEqual([[1, 2], [3]]);
		fin();
	});

	it('une lecture en échec ne dit pas la fiche absente, et la redemande quand l’erreur est levée', async () => {
		const source = $state<{ erreur: 'indisponible' | null }>({ erreur: null });
		const fiches = vi.fn(async (): Promise<Dossier[]> => [{ id: 1, slug: 'pully' } as Dossier]);
		fiches.mockImplementationOnce(async () => {
			throw new Error('panne');
		});
		let fiche!: ReturnType<typeof creerFichesListees>;
		const fin = $effect.root(() => {
			fiche = creerFichesListees(() => [point(1)], { fiches, source });
		});
		await attendre();
		expect(fiche(point(1))).toBeUndefined();
		source.erreur = 'indisponible';
		source.erreur = null;
		flushSync();
		source.erreur = 'indisponible';
		await attendre();
		expect(fiche(point(1))).toMatchObject({ id: 1 });
		fin();
	});
});

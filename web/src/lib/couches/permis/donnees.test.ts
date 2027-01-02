import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { creerDonneesPermis, SOURCE } from './donnees.svelte.js';
import { entite, fauxCanton, PULLY } from '#tests/faux-canton.js';

// Le client du canton refuse de partir ailleurs que dans un navigateur.
vi.mock('$app/env', () => ({ browser: true }));

/** Horloge fixée : 14 octobre 2026. Les « procédures en cours » comptent depuis le 14 octobre 2023. */
const maintenant = () => new Date('2026-10-14T10:00:00Z');
const A_LUTRY: [number, number] = [6.72, 46.5];

/** Nombre de n° demandés par chaque requête de fiches. */
const lots = (requetes: string[]) =>
	requetes.filter((w) => w.startsWith('NO_CAMAC IN')).map((w) => w.split(',').length);

describe('mention de la source', () => {
	it('lie « Source » et ses deux-points par une espace insécable, et dit que les dossiers sont lus en direct', () => {
		expect(SOURCE).toMatch(/^Source\u00a0: \S/);
		expect(SOURCE).not.toMatch(/ [;:?!»]/);
		expect(SOURCE.endsWith(', consultées en direct')).toBe(true);
	});
});

describe('fiches', () => {
	const delivres = Array.from({ length: 650 }, (_, i) => entite(1000 + i, { ETAT: 'Permis délivré' }));

	it('charge les fiches demandées par lots de 300 n°, dans l’ordre demandé', async () => {
		const canton = fauxCanton(delivres);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
		const ids = delivres.map((e) => Number(e.attributes.NO_CAMAC)).reverse();

		const fiches = await donnees.fiches(ids);

		expect(fiches.map((d) => d.id)).toEqual(ids);
		expect(fiches[0]).toMatchObject({ statut: 'delivre', commune: 'Pully' });
		expect(lots(canton.requetes).sort()).toEqual([300, 300, 50].sort());
	});

	it('ne redemande pas une fiche déjà chargée, ni un dossier en cours', async () => {
		const canton = fauxCanton([entite(1), ...delivres.slice(0, 3)]);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
		await donnees.chargerActifs();
		await donnees.fiches([1000, 1001]);
		canton.requetes.length = 0;

		expect((await donnees.fiches([1, 1000, 1001, 1002])).map((d) => d.id)).toEqual([1, 1000, 1001, 1002]);
		expect((await donnees.fiche(1001))?.id).toBe(1001);
		expect(canton.requetes).toEqual(['NO_CAMAC IN (1002)']);
	});

	it('omet les n° inconnus du canton', async () => {
		const canton = fauxCanton(delivres.slice(0, 1));
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });

		expect(await donnees.fiche(999999)).toBeUndefined();
		expect((await donnees.fiches([999999, 1000])).map((d) => d.id)).toEqual([1000]);
	});
});

describe('historique', () => {
	const enquete = (jour: string) => `Du ${jour} au 01.01.2099`;
	const historique = [
		entite(1, { ETAT: 'Réalisé', DATE_ENQUETE: enquete('03.02.2026'), NATURE: 'Transformation' }),
		entite(2, { ETAT: 'Permis délivré', DATE_ENQUETE: enquete('10.05.2025') }),
		entite(3, { ETAT: 'Abandonné/refusé', DATE_ENQUETE: enquete('11.11.2024') }),
		entite(4, { ETAT: 'Permis délivré', DATE_ENQUETE: enquete('12.12.2023') })
	];
	const ids = (pts: { id: number }[]) => pts.map((p) => p.id).sort();
	const annees = (requetes: string[]) => requetes.map((w) => w.match(/= '(\d{4})'/)?.[1]);

	it('charge des points légers, de l’année en cours jusqu’à l’année choisie', async () => {
		const canton = fauxCanton(historique);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });

		const chargement = donnees.chargerHisto(2025);
		expect(donnees.histoChargement).toBe(true);
		await chargement;

		expect(donnees.histoChargement).toBe(false);
		expect(ids(donnees.histo)).toEqual([1, 2]);
		expect(donnees.histo.find((p) => p.id === 1)).toStrictEqual({
			id: 1,
			statut: 'realise',
			nature: 'transformation',
			debut: '2026-02-03',
			fin: '2099-01-01',
			lon: 6.67,
			lat: 46.5
		});
		expect(annees(canton.requetes).sort()).toEqual(['2025', '2026']);
	});

	it('ne charge que les années qui manquent quand on remonte plus loin', async () => {
		const canton = fauxCanton(historique);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
		await donnees.chargerHisto(2025);
		canton.requetes.length = 0;

		await donnees.chargerHisto(2023);
		await donnees.chargerHisto(2024);

		expect(ids(donnees.histo)).toEqual([1, 2, 3, 4]);
		expect(annees(canton.requetes).sort()).toEqual(['2023', '2024']);
	});

	it('signale une année passée rendue vide comme manquée, mais pas l’année en cours', async () => {
		const canton = fauxCanton([historique[1]]);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });

		await donnees.chargerHisto(2025);
		expect(donnees.histoEchec).toBe(false);
		await donnees.chargerHisto(2024);
		expect(donnees.histoEchec).toBe(true);
		expect(ids(donnees.histo)).toEqual([2]);
	});

	it('signale un historique partiel, et recharge les années manquées au nouvel essai', async () => {
		const canton = fauxCanton(historique);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
		await donnees.chargerHisto(2026);
		canton.panne(503);

		await donnees.chargerHisto(2025);
		expect(donnees.histoEchec).toBe(true);
		expect(ids(donnees.histo)).toEqual([1]);

		canton.panne(null);
		await donnees.chargerHisto(2025);
		expect(donnees.histoEchec).toBe(false);
		expect(ids(donnees.histo)).toEqual([1, 2]);
	});
});

describe('chiffres d’une commune', () => {
	const du = (jour: string) => `Du ${jour} au 01.01.2099`;
	const canton = () =>
		fauxCanton([
			entite(1, { DATE_ENQUETE: du('19.09.2026') }),
			entite(2, { ETAT: 'Procédure en cours', DATE_ENQUETE: du('15.01.2024') }),
			entite(3, { ETAT: 'Procédure en cours', DATE_ENQUETE: du('15.01.2022') }),
			entite(4, { ETAT: 'Permis délivré', DATE_ENQUETE: du('01.04.2025') }),
			entite(5, { ETAT: 'Réalisé', DATE_ENQUETE: du('01.04.2025') }),
			entite(6, { ETAT: 'Abandonné/refusé', DATE_ENQUETE: du('30.06.2024') }),
			// Sur le lac, juste hors de Pully : rattaché à la commune la plus proche.
			entite(7, { ETAT: 'Permis délivré', DATE_ENQUETE: du('02.03.2023') }, [6.645, 46.5]),
			entite(8, { ETAT: 'Permis délivré', DATE_ENQUETE: du('02.03.2023') }, A_LUTRY)
		]);

	it('échoue quand le canton ne rend aucun dossier pour la commune, plutôt que de compter zéro, et met la source en erreur', async () => {
		vi.useFakeTimers();
		try {
			const vide = fauxCanton([]);
			const donnees = creerDonneesPermis({ fetch: vide.fetch, maintenant });
			const rejet = expect(donnees.chiffres(PULLY)).rejects.toThrow(
				'Le service du canton n’a rendu aucun dossier pour cette commune.'
			);
			await vi.advanceTimersByTimeAsync(6_000);
			await rejet;
			expect(donnees.source.erreur).toBe('indisponible');
			// La nouvelle tentative a interrogé le canton, pas relu la réponse vide gardée en cache.
			expect(vide.requetes).toEqual(['1=1', '1=1']);
		} finally {
			vi.useRealTimers();
		}
	});

	it('échoue aussi quand la réponse n’a que des dossiers voisins, et interroge de nouveau le canton (audit B02)', async () => {
		vi.useFakeTimers();
		try {
			const entites = [entite(8, {}, [6.705, 46.5])];
			const voisin = fauxCanton(entites);
			const donnees = creerDonneesPermis({ fetch: voisin.fetch, maintenant });
			const rejet = expect(donnees.chiffres(PULLY)).rejects.toThrow(
				'Le service du canton n’a rendu aucun dossier pour cette commune.'
			);
			await vi.advanceTimersByTimeAsync(6_000);
			await rejet;
			expect(donnees.source.erreur).toBe('indisponible');
			expect(voisin.requetes).toEqual(['1=1', '1=1']);

			entites.push(entite(1));
			expect((await donnees.chiffres(PULLY)).statuts.enquete).toBe(1);
			expect(donnees.source.erreur).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it('compte les dossiers rattachés à la commune, par statut et par année', async () => {
		const donnees = creerDonneesPermis({ fetch: canton().fetch, maintenant });

		const chiffres = await donnees.chiffres(PULLY);

		expect(chiffres.statuts).toEqual({ enquete: 1, procedure: 2, delivre: 2, realise: 1, abandonne: 1, autre: 0 });
		expect(chiffres.parAnnee).toEqual({ '2022': 1, '2023': 1, '2024': 2, '2025': 2, '2026': 1 });
	});

	it('liste l’historique hors dossiers en cours, publication la plus récente d’abord', async () => {
		const donnees = creerDonneesPermis({ fetch: canton().fetch, maintenant });

		const { historique } = await donnees.chiffres(PULLY);

		expect(historique.map((p) => p.id)).toEqual([5, 4, 6, 7, 3]);
	});
});

describe('dossiers en cours', () => {
	it('convertit les dossiers du canton, rattachés à leur commune, noms de particuliers masqués', async () => {
		const canton = fauxCanton([
			entite(101, {
				NO_FAO: 'P-2026-0412',
				DESCRIPTION: 'Construction d’une villa pour le compte de Dupont Jean',
				URL: 'https://www.camac.vd.ch/101'
			}),
			entite(102, { ETAT: 'Procédure en cours', DATE_ENQUETE: 'Du 01.11.2023 au 30.11.2023', NATURE: 'Démolition totale' }, A_LUTRY)
		]);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });

		const actifs = await donnees.chargerActifs();

		expect(actifs).toStrictEqual([
			{
				id: 101,
				statut: 'enquete',
				nature: 'construction',
				debut: '2026-09-19',
				fin: '2026-10-19',
				lon: 6.67,
				lat: 46.5,
				fao: 'P-2026-0412',
				description: 'Construction d’une villa pour le compte de [particulier]',
				url: 'https://www.camac.vd.ch/101',
				bfs: 5590,
				commune: 'Pully',
				slug: 'pully'
			},
			{
				id: 102,
				statut: 'procedure',
				nature: 'demolition',
				debut: '2023-11-01',
				fin: '2023-11-30',
				lon: 6.72,
				lat: 46.5,
				bfs: 5606,
				commune: 'Lutry',
				slug: 'lutry'
			}
		]);
		expect(donnees.actifs).toStrictEqual(actifs);
	});

	it('écarte les procédures commencées il y a plus de 3 ans et les dossiers clos, triés par n°', async () => {
		const canton = fauxCanton([
			entite(205),
			entite(203, { ETAT: 'Procédure en cours', DATE_ENQUETE: 'Du 13.10.2023 au 12.11.2023' }),
			entite(202, { ETAT: 'Procédure en cours', DATE_ENQUETE: 'Du 14.10.2023 au 13.11.2023' }),
			entite(204, { ETAT: 'Procédure en cours', DATE_ENQUETE: 'Du 01.06.2022 au 30.06.2022' }),
			entite(201, { ETAT: 'Permis délivré' }),
			entite(206, { ETAT: 'Enquête publique en cours', DATE_ENQUETE: 'Du 02.02.2019 au 03.03.2019' })
		]);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });

		expect((await donnees.chargerActifs()).map((d) => d.id)).toEqual([202, 205, 206]);
	});
});

describe('dossier illisible', () => {
	it('saute un dossier sans position, qu’aucune commune ne peut recevoir', async () => {
		const canton = fauxCanton([entite(1), { ...entite(2), geometry: undefined }]);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
		expect((await donnees.fiches([1, 2])).map((d) => d.id)).toEqual([1]);
	});

	it('saute un dossier sans n° CAMAC, plutôt que de lui donner le n° 0', async () => {
		const canton = fauxCanton([entite(1), entite(2, { NO_CAMAC: null }), entite(3, { NO_CAMAC: null })]);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
		expect((await donnees.chargerActifs()).map((d) => d.id)).toEqual([1]);
	});

	it('rejette une réponse dont aucun dossier ne se lit', async () => {
		const canton = fauxCanton([{ ...entite(2), geometry: undefined }]);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
		await expect(donnees.fiche(2)).rejects.toThrow('Réponse illisible du service du canton');
	});

	it('laisse vide une date absente du calendrier, sans décaler l’autre', async () => {
		const canton = fauxCanton([
			entite(1, { DATE_ENQUETE: 'Du 01.02.2027 au 31.02.2027' }),
			entite(2, { DATE_ENQUETE: 'Du 31.02.2027 au 15.03.2027' })
		]);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
		const [a, b] = await donnees.chargerActifs();
		expect([a.debut, a.fin]).toEqual(['2027-02-01', undefined]);
		expect([b.debut, b.fin]).toEqual([undefined, '2027-03-15']);
	});
});

describe('limite des procédures en cours', () => {
	const procedure = (id: number, jour: string) =>
		entite(id, { ETAT: 'Procédure en cours', DATE_ENQUETE: `Du ${jour} au 01.01.2099` });

	it('suit le jour à Lausanne, la nuit du Nouvel An comprise', async () => {
		// 0 h 30 le 1er janvier 2027 à Lausanne ; encore le 31 décembre 2026 en UTC.
		const nouvelAn = () => new Date('2026-12-31T23:30:00Z');
		const canton = fauxCanton([procedure(1, '31.12.2023'), procedure(2, '01.01.2024'), procedure(3, '31.12.2024')]);
		const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant: nouvelAn });
		expect((await donnees.chargerActifs()).map((d) => d.id)).toEqual([2, 3]);
	});
});

describe('état de la source CAMAC', () => {
	it('met la source en erreur quand le canton ne rend aucun dossier en cours, comme pour une clause refusée', async () => {
		vi.useFakeTimers();
		try {
			const canton = fauxCanton([entite(1, { ETAT: 'Réalisé' })]);
			const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });

			const rejet = expect(donnees.chargerActifs()).rejects.toThrow('Le service du canton n’a rendu aucun dossier en cours.');
			await vi.advanceTimersByTimeAsync(60_000);
			await rejet;

			expect(donnees.source.erreur).toBe('indisponible');
			expect(donnees.actifs).toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});

	it('date la dernière consultation réussie', async () => {
		let heure = new Date('2026-10-14T10:00:00Z');
		const donnees = creerDonneesPermis({ fetch: fauxCanton([entite(1)]).fetch, maintenant: () => heure });
		expect(donnees.source).toMatchObject({ derniere: null, erreur: null });

		heure = new Date('2026-10-14T10:02:00Z');
		await donnees.chargerActifs();

		expect(donnees.source).toMatchObject({ derniere: heure, erreur: null });
	});

	describe('échecs', () => {
		beforeEach(() => {
			vi.useFakeTimers();
			vi.stubGlobal('navigator', { onLine: true });
		});
		afterEach(() => {
			vi.useRealTimers();
			vi.unstubAllGlobals();
		});

		it('passe en « service indisponible » quand la nouvelle tentative échoue aussi', async () => {
			const canton = fauxCanton([entite(1)]);
			canton.panne(503);
			const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });

			const chargement = donnees.chargerActifs();
			const rejet = expect(chargement).rejects.toThrow();
			await vi.advanceTimersByTimeAsync(6_000);
			await rejet;

			expect(donnees.source).toMatchObject({ derniere: null, erreur: 'indisponible' });
		});

		it('passe en « hors ligne » quand le navigateur n’a plus de réseau', async () => {
			const canton = fauxCanton([entite(1)]);
			canton.horsLigne(true);
			vi.stubGlobal('navigator', { onLine: false });
			const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });

			const rejet = expect(donnees.chiffres(PULLY)).rejects.toThrow();
			await vi.advanceTimersByTimeAsync(6_000);
			await rejet;

			expect(donnees.source.erreur).toBe('hors_ligne');
		});

		it('retente une seule fois, au bout d’environ 5 s, sans signaler d’erreur entre-temps', async () => {
			const canton = fauxCanton([entite(1)]);
			canton.panne(503);
			const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });

			const chargement = donnees.chargerActifs();
			await vi.advanceTimersByTimeAsync(10);
			expect(canton.requetes).toHaveLength(0);
			canton.panne(null);
			await vi.advanceTimersByTimeAsync(4_000);
			expect(canton.requetes).toHaveLength(0);
			expect(donnees.source.erreur).toBeNull();

			await vi.advanceTimersByTimeAsync(1_500);
			expect((await chargement).map((d) => d.id)).toEqual([1]);
			expect(canton.requetes).toHaveLength(1);
			expect(donnees.source.erreur).toBeNull();
		});

		it('ne retente pas une troisième fois', async () => {
			const canton = fauxCanton([entite(1)]);
			canton.panne(503);
			const appels = vi.fn(canton.fetch);
			const donnees = creerDonneesPermis({ fetch: appels, maintenant });

			const rejet = expect(donnees.chargerActifs()).rejects.toThrow();
			await vi.advanceTimersByTimeAsync(60_000);
			await rejet;

			// Un appel au WMS par tentative : la première, et la seule nouvelle tentative.
			expect(appels.mock.calls.filter(([url]) => String(url).includes('/WMSServer'))).toHaveLength(2);
		});

		it('interroge de nouveau le canton après une réponse vide, et se rétablit', async () => {
			const dossiers: ReturnType<typeof entite>[] = [];
			const canton = fauxCanton(dossiers);
			const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
			const rejet = expect(donnees.chargerActifs()).rejects.toThrow();
			await vi.advanceTimersByTimeAsync(6_000);
			await rejet;
			expect(canton.requetes).toHaveLength(2);

			dossiers.push(entite(1));
			donnees.source.recharger();
			await vi.advanceTimersByTimeAsync(10);
			expect(donnees.actifs.map((d) => d.id)).toEqual([1]);
			expect(donnees.source.erreur).toBeNull();
		});

		it('met la source en erreur quand une fiche ne se charge pas, et la rétablit à la suivante', async () => {
			const canton = fauxCanton([entite(1)]);
			const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
			canton.panne(503);
			await expect(donnees.fiche(1)).rejects.toThrow();
			expect(donnees.source.erreur).toBe('indisponible');

			canton.panne(null);
			expect((await donnees.fiche(1))?.id).toBe(1);
			expect(donnees.source.erreur).toBeNull();
		});

		it('met la source en erreur quand une année d’historique manque, et « Réessayer » la recharge', async () => {
			const canton = fauxCanton([entite(1), entite(2, { ETAT: 'Réalisé', DATE_ENQUETE: 'Du 03.02.2025 au 05.03.2025' })]);
			const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
			await donnees.chargerActifs();
			canton.panne(503);
			await donnees.chargerHisto(2025);
			expect(donnees.source.erreur).toBe('indisponible');
			expect(donnees.histoEchec).toBe(true);

			canton.panne(null);
			donnees.source.recharger();
			await vi.advanceTimersByTimeAsync(10);
			expect(donnees.histo.map((p) => p.id).sort()).toEqual([1, 2]);
			expect(donnees.histoEchec).toBe(false);
			expect(donnees.source.erreur).toBeNull();
		});

		it('ne se rétablit pas sur une lecture tirée du cache, qui ne dit rien du canton', async () => {
			const canton = fauxCanton([entite(1)]);
			const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
			await donnees.chiffres(PULLY);
			canton.panne(503);
			await expect(donnees.fiche(99)).rejects.toThrow();
			await donnees.chiffres(PULLY);
			expect(donnees.source.erreur).toBe('indisponible');
		});

		it('nomme les limites des communes, pas le canton, quand seul ce fichier manque', async () => {
			// Les limites se lisent une fois par visite, pour tous les modules : on repart d'une visite neuve.
			vi.resetModules();
			const { creerDonneesPermis } = await import('./donnees.svelte.js');
			const canton = fauxCanton([entite(1)]);
			let limites = false;
			const fetch: typeof globalThis.fetch = (u, i) =>
				String(u).includes('communes-limites') && !limites ? Promise.resolve(new Response('', { status: 404 })) : canton.fetch(u, i);
			const donnees = creerDonneesPermis({ fetch, maintenant });
			const rejet = expect(donnees.chargerActifs()).rejects.toThrow();
			await vi.advanceTimersByTimeAsync(6_000);
			await rejet;
			expect(donnees.source.erreur).toBe('limites');

			limites = true;
			donnees.source.recharger();
			await vi.advanceTimersByTimeAsync(10);
			expect(donnees.actifs.map((d) => d.id)).toEqual([1]);
			expect(donnees.source.erreur).toBeNull();
		});

		it('garde l’erreur des limites quand le canton seul répond (audit B08)', async () => {
			vi.resetModules();
			const { creerDonneesPermis } = await import('./donnees.svelte.js');
			const canton = fauxCanton([entite(1)]);
			let limites = false;
			const fetch: typeof globalThis.fetch = (u, i) =>
				String(u).includes('communes-limites') && !limites ? Promise.resolve(new Response('', { status: 404 })) : canton.fetch(u, i);
			const donnees = creerDonneesPermis({ fetch, maintenant });
			await expect(donnees.fiche(1)).rejects.toThrow();
			expect(donnees.source.erreur).toBe('limites');

			// Les points de l'historique se lisent sans les limites.
			await donnees.chargerHisto(2026);
			expect(donnees.histo.map((p) => p.id)).toEqual([1]);
			expect(donnees.source.erreur).toBe('limites');

			limites = true;
			expect((await donnees.fiche(1))?.id).toBe(1);
			expect(donnees.source.erreur).toBeNull();
		});

		it('« Réessayer » recharge les dossiers en cours et lève l’erreur', async () => {
			const canton = fauxCanton([entite(1)]);
			canton.horsLigne(true);
			vi.stubGlobal('navigator', { onLine: false });
			const donnees = creerDonneesPermis({ fetch: canton.fetch, maintenant });
			donnees.chargerActifs().catch(() => {});
			await vi.advanceTimersByTimeAsync(6_000);
			expect(donnees.source.erreur).toBe('hors_ligne');

			canton.horsLigne(false);
			vi.stubGlobal('navigator', { onLine: true });
			donnees.source.recharger();
			await vi.advanceTimersByTimeAsync(10);

			expect(donnees.actifs.map((d) => d.id)).toEqual([1]);
			expect(donnees.source).toMatchObject({ derniere: maintenant(), erreur: null });
		});
	});
});

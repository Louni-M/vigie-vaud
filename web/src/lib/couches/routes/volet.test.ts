import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fauxDgmr, heureLocale, restriction, type RestrictionDgmr } from '#tests/faux-dgmr.js';
import { creerDonneesRoutes, type Restriction } from './donnees.svelte.js';
import { SORTES } from './sortes.js';
import { basculer, compteRoutes, FILTRES_INITIAUX, sortesDesPuces, visibles, type Filtres } from './volet.js';

// Le module de données refuse d'interroger la DGMR ailleurs que dans un navigateur.
vi.mock('$app/env', () => ({ browser: true }));

const maintenant = () => new Date('2026-10-18T10:00:00Z');

/** Les restrictions telles que les lit le module de données, rattachées à leurs communes. */
async function lues(dgmr: { enCours?: RestrictionDgmr[]; aVenir?: RestrictionDgmr[] }): Promise<Restriction[]> {
	const donnees = creerDonneesRoutes({ fetch: fauxDgmr(dgmr).fetch, maintenant });
	return donnees.rattachees();
}

/** Zone visible : Pully et Lutry (le tracé par défaut traverse Pully). */
const ZONE: [number, number, number, number] = [6.65, 46.49, 6.75, 46.52];
const ids = (rs: { id: number }[]) => rs.map((r) => r.id);

describe('visibles', () => {
	describe('filtres', () => {
		const DGMR = {
			enCours: [
				restriction(1),
				restriction(2, { RESTRICTION: 'Déviation' }),
				restriction(3, { RESTRICTION: 'Feux' }),
				restriction(4, { RESTRICTION: 'Manifestation' })
			],
			aVenir: [restriction(5, { DATE_DEBUT: heureLocale('2026-10-25'), DATE_FIN: heureLocale('2026-11-06') })]
		};

		it.each<[string, Partial<Filtres>, number[]]>([
			['toutes les sortes, en cours et à venir', {}, [1, 2, 3, 4, 5]],
			['les fermetures seulement', { sortes: ['fermeture'] }, [1, 5]],
			['les déviations et les feux', { sortes: ['deviation', 'feux'] }, [2, 3]],
			['« Autres » pour une sorte inconnue', { sortes: ['autre'] }, [4]],
			['aucune sorte', { sortes: [] }, []],
			['l’en cours seulement', { etats: ['en_cours'] }, [1, 2, 3, 4]],
			['l’à venir seulement', { etats: ['a_venir'] }, [5]],
			['les fermetures à venir', { sortes: ['fermeture'], etats: ['a_venir'] }, [5]],
			['ni en cours ni à venir', { etats: [] }, []]
		])('%s', async (_, filtres, attendus) => {
			const rs = await lues(DGMR);
			expect(ids(visibles(rs, { ...FILTRES_INITIAUX, ...filtres }, ZONE)).sort((a, b) => a - b)).toEqual(attendus);
		});
	});

	describe('zone visible', () => {
		type Cas = [string, [number, number][] | [number, number][][], boolean];
		it.each<Cas>([
			['un tracé dans la zone', [[6.67, 46.5], [6.68, 46.5]], true],
			['un tracé loin de la zone', [[6.9, 46.6], [6.95, 46.6]], false],
			[
				'un tracé qui coupe la zone sans que son milieu ni aucun de ses sommets y soit',
				[[6.6, 46.5], [6.8, 46.5], [6.8, 46.7], [6.8, 47]],
				true
			],
			['un tracé qui passe au coin de la zone, sans y entrer', [[6.74, 46.54], [6.77, 46.51]], false],
			// Quelque 270 m dans le coin de Lutry : assez pour l'y rattacher, sans que son milieu ni ses sommets soient dans la zone.
			['un tracé qui entre dans la zone par un coin', [[6.7, 46.568], [6.755, 46.513]], true],
			['une MultiLineString dont un seul morceau est dans la zone', [[[6.9, 46.6], [6.95, 46.6]], [[6.7, 46.5], [6.71, 46.5]]], true],
			['une MultiLineString dont aucun morceau n’est dans la zone', [[[6.9, 46.6], [6.95, 46.6]], [[6.6, 46.4], [6.6, 46.45]]], false]
		])('%s', async (_, trace, dedans) => {
			const rs = await lues({ enCours: [restriction(1, {}, trace)] });
			expect(ids(visibles(rs, FILTRES_INITIAUX, ZONE))).toEqual(dedans ? [1] : []);
		});

		it('ne montre rien tant que la zone visible est inconnue', async () => {
			const rs = await lues({ enCours: [restriction(1)] });
			expect(visibles(rs, FILTRES_INITIAUX, null)).toEqual([]);
		});
	});

	it('range l’en cours par fin la plus proche, puis l’à venir par jour de début, sorte et numéro n’y changeant rien', async () => {
		const fin = (jour: string) => ({ DATE_FIN: heureLocale(jour) });
		const debut = (jour: string) => ({ DATE_DEBUT: heureLocale(jour), DATE_FIN: heureLocale('2026-11-06') });
		const rs = await lues({
			enCours: [
				restriction(1, fin('2026-10-23')),
				restriction(2, { RESTRICTION: 'Déviation', ...fin('2026-10-20') }),
				restriction(3, { RESTRICTION: 'Feux', ...fin('2026-11-30') }),
				restriction(4, fin('2026-10-19'))
			],
			aVenir: [
				restriction(5, debut('2026-10-28')),
				restriction(6, { RESTRICTION: 'Feux', ...debut('2026-10-21') }),
				restriction(7, debut('2026-10-25'))
			]
		});
		expect(ids(visibles(rs, FILTRES_INITIAUX, ZONE))).toEqual([4, 2, 1, 3, 6, 7, 5]);
	});

	it('range par début, le plus récent d’abord, quand on le demande', async () => {
		const quand = (debut: string, fin: string) => ({ DATE_DEBUT: heureLocale(debut), DATE_FIN: heureLocale(fin) });
		const rs = await lues({
			enCours: [restriction(1, quand('2026-10-01', '2026-10-23')), restriction(2, quand('2026-10-15', '2026-11-30'))],
			aVenir: [restriction(3, quand('2026-10-28', '2026-11-06')), restriction(4, quand('2026-10-21', '2026-11-06'))]
		});
		expect(ids(visibles(rs, { ...FILTRES_INITIAUX, ordre: 'recent' }, ZONE))).toEqual([3, 4, 2, 1]);
	});
});

describe('puces des sortes', () => {
	it('suivent l’ordre de la légende, sans « Autres » tant qu’aucune restriction n’en est', async () => {
		const rs = await lues({ enCours: [restriction(1, { RESTRICTION: 'Feux' })] });
		expect(sortesDesPuces(rs)).toEqual(['fermeture', 'deviation', 'feux', 'particuliere']);
		expect(sortesDesPuces([])).toEqual(['fermeture', 'deviation', 'feux', 'particuliere']);
	});

	it('montrent « Autres » dès qu’une restriction d’une sorte inconnue est chargée, en cours ou à venir', async () => {
		const autre = restriction(2, { RESTRICTION: 'Manifestation', DATE_DEBUT: heureLocale('2026-10-25') });
		const rs = await lues({ enCours: [restriction(1)], aVenir: [autre] });
		expect(sortesDesPuces(rs)).toEqual(['fermeture', 'deviation', 'feux', 'particuliere', 'autre']);
		expect(sortesDesPuces(rs).map((s) => SORTES[s].nom)).toEqual([
			'Fermeture',
			'Déviation',
			'Feux',
			'Restriction particulière',
			'Autres'
		]);
	});
});

describe('clic sur une puce', () => {
	it('éteint une puce allumée et rallume une puce éteinte, sans toucher aux autres', () => {
		expect(basculer(['fermeture', 'feux'], 'feux')).toEqual(['fermeture']);
		expect(basculer(['fermeture'], 'feux')).toEqual(['fermeture', 'feux']);
		expect(basculer([], 'a_venir')).toEqual(['a_venir']);
	});
});

describe('compte de la rubrique Routes', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('compte les restrictions de la zone avec toutes les puces allumées, zéro compris', async () => {
		const dgmr = fauxDgmr({ enCours: [restriction(1), restriction(2, { RESTRICTION: 'Feux' })], aVenir: [restriction(3)] });
		const routes = creerDonneesRoutes({ fetch: dgmr.fetch, maintenant });
		await routes.rattachees();
		expect(compteRoutes(routes, ZONE)).toEqual({ etat: 'nombre', nombre: 3 });
		expect(compteRoutes(routes, [7.0, 46.7, 7.1, 46.8])).toEqual({ etat: 'nombre', nombre: 0 });
	});

	it('se charge tant que l’en cours ou l’à venir manque', () => {
		const routes = creerDonneesRoutes({ fetch: fauxDgmr({ enCours: [restriction(1)] }).fetch, maintenant });
		expect(compteRoutes(routes, ZONE)).toEqual({ etat: 'chargement' });
	});

	it('est indisponible quand l’à venir a échoué, jamais le nombre de l’en cours seul', async () => {
		const dgmr = fauxDgmr({ enCours: [restriction(1)], aVenir: [restriction(2)] });
		dgmr.panne(500, 'a_venir');
		const routes = creerDonneesRoutes({ fetch: dgmr.fetch, maintenant });
		routes.charger().catch(() => {});
		await vi.advanceTimersByTimeAsync(6_000);
		expect(routes.restrictions).toHaveLength(1);
		expect(compteRoutes(routes, ZONE)).toEqual({ etat: 'indisponible' });
	});
});

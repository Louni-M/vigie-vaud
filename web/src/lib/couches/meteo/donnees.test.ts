import { afterEach, describe, expect, it, vi } from 'vitest';
import { creerDonneesMeteo, PAS_MS } from './donnees.svelte.js';
import lausanne from './echantillons/lausanne.json';
import meta from './echantillons/meta.json';
import { INTERVALLE_ECHEC_MS, INTERVALLE_MS } from './suivi.js';

// Le module ne lit rien hors d'un navigateur.
vi.mock('$app/env', () => ({ browser: true }));

afterEach(() => vi.unstubAllGlobals());

/** Peu après la lecture de l'échantillon (14 décembre 2026, 21 h 42 à Lausanne) : il a encore des heures à venir. */
const T0 = Date.parse('2026-12-14T21:45:00+01:00');
const CALCUL = new Date(meta.last_run_initialisation_time * 1000);
const MORGES = { bfs: 5642, hotel: [6.4983, 46.5108] as [number, number] };
const LEYSIN = { bfs: 5407, hotel: [7.0128, 46.3417] as [number, number] };

type Panne = 'reseau' | 'trop' | 'meta' | null;

/**
 * Un faux Open-Meteo : la prévision et l'heure du calcul. `panne` fait échouer la lecture : réseau coupé, 429, ou
 * meta.json seul en erreur. `differer` retient les réponses de la prévision jusqu'à `repondre`.
 */
function monde() {
	let t = T0;
	let panne: Panne = null;
	let visible = true;
	let differer = false;
	const appels: string[] = [];
	const attente: { url: string; ok: (r: Response) => void }[] = [];
	let rappel: (() => void) | null = null;
	const fetch = vi.fn(async (entree: RequestInfo | URL) => {
		const url = String(entree);
		appels.push(url);
		if (panne === 'reseau') throw new TypeError('Failed to fetch');
		if (panne === 'trop') return Response.json({ error: true, reason: 'Daily API request limit exceeded' }, { status: 429 });
		if (url.includes('/static/meta.json')) return panne === 'meta' ? new Response('', { status: 503 }) : Response.json(meta);
		if (url.startsWith('https://api.open-meteo.com/v1/forecast?')) {
			if (differer) return new Promise<Response>((ok) => attente.push({ url, ok }));
			return Response.json(lausanne);
		}
		throw new Error(`inattendu : ${url}`);
	}) as unknown as typeof globalThis.fetch;
	const meteo = creerDonneesMeteo({
		fetch,
		maintenant: () => t,
		visible: () => visible,
		minuterie: (r) => {
			rappel = r;
			return () => (rappel = null);
		},
		actif: true
	});
	const vider = () => new Promise((ok) => setTimeout(ok, 0));
	return {
		meteo,
		/** Lectures parties : une par requête de prévision (chacune va avec sa requête de meta.json). */
		lectures: () => appels.filter((u) => u.includes('/v1/forecast?')).length,
		requetes: () => appels.length,
		appels,
		/** Avance l'horloge de `ms`, par pas de la minuterie, et laisse finir les lectures. */
		async avancer(ms: number) {
			for (let fait = 0; fait < ms; fait += PAS_MS) {
				t += Math.min(PAS_MS, ms - fait);
				rappel?.();
				await vider();
			}
		},
		vider,
		set panne(v: Panne) {
			panne = v;
		},
		set visible(v: boolean) {
			visible = v;
		},
		set differer(v: boolean) {
			differer = v;
		},
		/** Répond aux lectures retenues, dans l'ordre ; `enPanne` : par une erreur du service. */
		repondre: async (enPanne = false) => {
			attente.splice(0).forEach(({ ok }) => ok(enPanne ? new Response('', { status: 503 }) : Response.json(lausanne)));
			await vider();
			await vider();
		},
		get minuterieArmee() {
			return rappel !== null;
		}
	};
}

describe('lecture de la prévision d’une commune ouverte', () => {
	it('lit la prévision et l’heure du calcul à l’ouverture, ensemble, à la position de l’hôtel de ville', async () => {
		const m = monde();
		const s = m.meteo.suivre(MORGES);
		await m.vider();
		expect(m.lectures()).toBe(1);
		expect(m.requetes()).toBe(2);
		expect(m.appels[0]).toContain('latitude=46.5108&longitude=6.4983');
		expect(s.etat).toMatchObject({ etat: 'lu', echec: null, lecture: { luA: T0 } });
		expect(s.etat.etat === 'lu' && s.etat.lecture.prevision.altitude).toBe(lausanne.elevation);
		expect(m.meteo.source.derniere).toEqual(CALCUL);
		expect(m.meteo.source.erreur).toBeNull();
	});

	it(`relit toutes les ${INTERVALLE_MS / 60_000} min tant que la page est visible, pas plus souvent`, async () => {
		const m = monde();
		m.meteo.suivre(MORGES);
		await m.vider();
		await m.avancer(INTERVALLE_MS - PAS_MS);
		expect(m.lectures()).toBe(1);
		await m.avancer(PAS_MS);
		expect(m.lectures()).toBe(2);
		await m.avancer(2 * INTERVALLE_MS);
		expect(m.lectures()).toBe(4);
	});

	it('ne relit pas tant que la page est cachée, puis relit au retour', async () => {
		const m = monde();
		m.meteo.suivre(MORGES);
		await m.vider();
		m.visible = false;
		await m.avancer(2 * INTERVALLE_MS);
		expect(m.lectures()).toBe(1);
		m.visible = true;
		await m.avancer(PAS_MS);
		expect(m.lectures()).toBe(2);
	});

	it(`après un échec, relit au bout d’une minute, puis revient au pas de ${INTERVALLE_MS / 60_000} min`, async () => {
		const m = monde();
		m.panne = 'reseau';
		m.meteo.suivre(MORGES);
		await m.vider();
		await m.avancer(INTERVALLE_ECHEC_MS - PAS_MS);
		expect(m.lectures()).toBe(1);
		m.panne = null;
		await m.avancer(PAS_MS);
		expect(m.lectures()).toBe(2);
		await m.avancer(INTERVALLE_ECHEC_MS);
		expect(m.lectures()).toBe(2);
		await m.avancer(INTERVALLE_MS - INTERVALLE_ECHEC_MS);
		expect(m.lectures()).toBe(3);
	});

	it('« Réessayer » relit tout de suite, sauf si une lecture est déjà en vol', async () => {
		const m = monde();
		m.differer = true;
		const s = m.meteo.suivre(MORGES);
		await m.vider();
		expect(s.lecture).toBe(true);
		s.relire();
		await m.vider();
		expect(m.lectures()).toBe(1);
		await m.repondre();
		expect(s.lecture).toBe(false);
		m.differer = false;
		s.relire();
		await m.vider();
		expect(m.lectures()).toBe(2);
	});
});

describe('échecs et état de la source', () => {
	it('hors ligne à la première lecture : l’onglet est en échec et la source hors ligne', async () => {
		vi.stubGlobal('navigator', { onLine: false });
		const m = monde();
		m.panne = 'reseau';
		const s = m.meteo.suivre(MORGES);
		await m.vider();
		expect(s.etat).toEqual({ etat: 'echec', cause: 'hors_ligne' });
		expect(m.meteo.source.erreur).toBe('hors_ligne');
		expect(m.meteo.source.derniere).toBeNull();
	});

	it('une relecture en échec garde la prévision lue et met la source en erreur ; la réussite suivante la rétablit', async () => {
		const m = monde();
		const s = m.meteo.suivre(MORGES);
		await m.vider();
		m.panne = 'reseau';
		await m.avancer(INTERVALLE_MS);
		expect(s.etat).toMatchObject({ etat: 'lu', echec: 'indisponible', lecture: { luA: T0 } });
		expect(m.meteo.source.erreur).toBe('indisponible');
		m.panne = null;
		await m.avancer(INTERVALLE_ECHEC_MS);
		expect(s.etat).toMatchObject({ etat: 'lu', echec: null, lecture: { luA: T0 + INTERVALLE_MS + INTERVALLE_ECHEC_MS } });
		expect(m.meteo.source.erreur).toBeNull();
	});

	it('un refus pour trop de requêtes (429) est un service indisponible', async () => {
		const m = monde();
		m.panne = 'trop';
		const s = m.meteo.suivre(MORGES);
		await m.vider();
		expect(s.etat).toEqual({ etat: 'echec', cause: 'indisponible' });
		expect(m.meteo.source.erreur).toBe('indisponible');
	});

	it('l’heure du calcul en échec fait échouer la lecture entière, même avec la prévision lue', async () => {
		const m = monde();
		m.panne = 'meta';
		const s = m.meteo.suivre(MORGES);
		await m.vider();
		expect(s.etat).toEqual({ etat: 'echec', cause: 'indisponible' });
		expect(m.meteo.source.derniere).toBeNull();
	});

	it('la réponse lente de Morges, arrivée après l’ouverture de Leysin, ne change ni l’onglet ni la source', async () => {
		const m = monde();
		m.differer = true;
		const morges = m.meteo.suivre(MORGES);
		await m.vider();
		m.differer = false;
		m.panne = 'reseau';
		const leysin = m.meteo.suivre(LEYSIN);
		await m.vider();
		expect(leysin.etat).toEqual({ etat: 'echec', cause: 'indisponible' });
		m.panne = null;
		await m.repondre();
		expect(leysin.etat).toEqual({ etat: 'echec', cause: 'indisponible' });
		expect(morges.etat).toEqual({ etat: 'chargement' });
		expect(m.meteo.source.derniere).toBeNull();
		expect(m.meteo.source.erreur).toBe('indisponible');
	});

	it('l’échec tardif de Morges, arrivé après la lecture de Leysin, ne met pas la source en erreur', async () => {
		const m = monde();
		m.differer = true;
		m.meteo.suivre(MORGES);
		await m.vider();
		m.differer = false;
		const leysin = m.meteo.suivre(LEYSIN);
		await m.vider();
		await m.repondre(true);
		expect(leysin.etat).toMatchObject({ etat: 'lu', echec: null });
		expect(m.meteo.source.erreur).toBeNull();
		expect(m.meteo.source.derniere).toEqual(CALCUL);
	});

	it('après l’arrêt du suivi, une réponse attendue est ignorée et la minuterie ne tourne plus', async () => {
		const m = monde();
		m.differer = true;
		const s = m.meteo.suivre(MORGES);
		await m.vider();
		s.arreter();
		expect(m.minuterieArmee).toBe(false);
		await m.repondre();
		expect(s.etat).toEqual({ etat: 'chargement' });
		expect(m.meteo.source.derniere).toBeNull();
		await m.avancer(2 * INTERVALLE_MS);
		expect(m.lectures()).toBe(1);
	});
});

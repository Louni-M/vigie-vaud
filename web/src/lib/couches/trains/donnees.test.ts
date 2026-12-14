import { describe, expect, it, vi } from 'vitest';
import { etatExecution } from '#lib/fraicheur.js';
import { creerDonneesTrains, PAS_MS } from './donnees.svelte.js';
import { INTERVALLE_MS, SEUIL_FRAIS_MS } from './tableau.js';

// Le module ne lit rien hors d'un navigateur.
vi.mock('$app/env', () => ({ browser: true }));

const T0 = Date.parse('2026-12-10T17:00:00+01:00');
const COMMUNES = [
	{ bfs: 5586, nom: 'Lausanne', slug: 'lausanne', hotel: [6.63, 46.52] },
	{ bfs: 5621, nom: 'Aclens', slug: 'aclens', hotel: [6.51, 46.57] }
];
const GARES = [
	{ id: 8501120, nom: 'Lausanne', position: [6.62909, 46.51679], bfs: 5586, exploitant: 'CFF' },
	{ id: 8501181, nom: 'Lausanne-Flon', position: [6.63034, 46.5208], bfs: 5586, exploitant: 'LEB' }
];
const TABLEAU = {
	stationboard: [
		{ stop: { departure: '2026-12-10T17:05:00+0100', delay: 2 }, category: 'IR', number: '15', to: 'Genève' },
		{ stop: { departure: '2026-12-10T17:10:00+0100', delay: null }, category: 'R', number: '4', to: 'Vevey' }
	]
};

/** Un faux service : les fichiers préparés et le tableau des départs ; `panne` fait échouer le tableau. */
function monde() {
	let t = T0;
	let panne = false;
	let visible = true;
	const appels: string[] = [];
	let rappel: (() => void) | null = null;
	const reponses: ((r: Response) => void)[] = [];
	let differer = false;
	const fetch = vi.fn(async (entree: RequestInfo | URL) => {
		const url = String(entree);
		appels.push(url);
		if (url.endsWith('gares.json')) return Response.json(GARES);
		if (url.endsWith('communes.json')) return Response.json(COMMUNES);
		if (url.startsWith('https://transport.opendata.ch/')) {
			if (differer) return new Promise<Response>((ok) => reponses.push(ok));
			if (panne) return new Response('', { status: 503 });
			return Response.json(TABLEAU);
		}
		throw new Error(`inattendu : ${url}`);
	}) as unknown as typeof globalThis.fetch;
	const trains = creerDonneesTrains({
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
		trains,
		departs: () => appels.filter((u) => u.startsWith('https://transport.opendata.ch/')).length,
		/** Avance l'horloge de `ms`, par pas de la minuterie, et laisse finir les lectures. */
		async avancer(ms: number) {
			for (let fait = 0; fait < ms; fait += PAS_MS) {
				t += Math.min(PAS_MS, ms - fait);
				rappel?.();
				await vider();
			}
		},
		vider,
		set panne(v: boolean) {
			panne = v;
		},
		set visible(v: boolean) {
			visible = v;
		},
		set differer(v: boolean) {
			differer = v;
		},
		repondre: () => reponses.splice(0).forEach((ok) => ok(Response.json(TABLEAU))),
		get minuterieArmee() {
			return rappel !== null;
		}
	};
}

describe('Gares', () => {
	it('lit le fichier préparé et rattache chaque Gare à sa commune, sans demander de départ', async () => {
		const m = monde();
		const gares = await m.trains.charger();
		expect(gares.map((g) => [g.nom, g.commune.slug])).toEqual([
			['Lausanne', 'lausanne'],
			['Lausanne-Flon', 'lausanne']
		]);
		expect(await m.trains.gare(8501181)).toMatchObject({ exploitant: 'LEB' });
		expect(await m.trains.gare(8500000)).toBeNull();
		expect(m.departs()).toBe(0);
	});
});

describe('suivi d’une Gare ouverte', () => {
	it('lit le tableau une fois à l’ouverture, et le présente comme actuel', async () => {
		const m = monde();
		const s = m.trains.suivre(8501120);
		await m.vider();
		expect(m.departs()).toBe(1);
		expect(s.vue).toMatchObject({ etat: 'lu', actuel: true, consulteA: T0 });
		expect(s.vue.departs.map((d) => d.ligne)).toEqual(['IR 15', 'R 4']);
		expect(m.trains.source.derniere).toEqual(new Date(T0));
	});

	it(`relit toutes les ${INTERVALLE_MS / 1000} s, pas plus souvent`, async () => {
		const m = monde();
		m.trains.suivre(8501120);
		await m.vider();
		await m.avancer(INTERVALLE_MS - PAS_MS);
		expect(m.departs()).toBe(1);
		await m.avancer(PAS_MS);
		expect(m.departs()).toBe(2);
		await m.avancer(3 * INTERVALLE_MS);
		expect(m.departs()).toBe(5);
	});

	it('ne relit pas tant que la page est cachée ; ses retards cessent d’être actuels ; elle relit au retour', async () => {
		const m = monde();
		const s = m.trains.suivre(8501120);
		await m.vider();
		m.visible = false;
		await m.avancer(SEUIL_FRAIS_MS);
		expect(m.departs()).toBe(1);
		expect(s.vue.actuel).toBe(false);
		m.visible = true;
		await m.avancer(PAS_MS);
		expect(m.departs()).toBe(2);
		expect(s.vue.actuel).toBe(true);
	});

	it('après un échec, garde les départs mais pas leurs retards, et met la source en erreur ; « Réessayer » la rétablit', async () => {
		const m = monde();
		const s = m.trains.suivre(8501120);
		await m.vider();
		m.panne = true;
		await m.avancer(INTERVALLE_MS);
		expect(s.vue).toMatchObject({ etat: 'lu', actuel: false, cause: 'indisponible', consulteA: T0 });
		expect(m.trains.source.erreur).toBe('indisponible');
		m.panne = false;
		m.trains.source.recharger();
		await m.vider();
		expect(s.vue.actuel).toBe(true);
		expect(m.trains.source.erreur).toBeNull();
	});

	it('« Réessayer » pendant la lecture : l’échec reste dit jusqu’à la réponse, la lecture est signalée, une seule part', async () => {
		const m = monde();
		m.panne = true;
		const s = m.trains.suivre(8501120);
		await m.vider();
		expect(s.lecture).toBe(false);
		m.panne = false;
		m.differer = true;
		s.relire();
		expect(s.lecture).toBe(true);
		expect(m.trains.source.erreur).toBe('indisponible');
		expect(s.vue.etat).toBe('echec');
		s.relire();
		expect(m.departs()).toBe(2);
		m.repondre();
		await m.vider();
		expect(s.lecture).toBe(false);
		expect(m.trains.source.erreur).toBeNull();
		expect(s.vue).toMatchObject({ etat: 'lu', actuel: true });
	});

	it('donne l’heure de la vue, celle de la minuterie', async () => {
		const m = monde();
		const s = m.trains.suivre(8501120);
		await m.vider();
		await m.avancer(3 * PAS_MS);
		expect(s.maintenant).toBe(T0 + 3 * PAS_MS);
	});

	it('montre l’échec, sans départ, quand la première lecture échoue', async () => {
		const m = monde();
		m.panne = true;
		const s = m.trains.suivre(8501120);
		await m.vider();
		expect(s.vue).toMatchObject({ etat: 'echec', departs: [], actuel: false });
	});

	it('n’envoie pas une deuxième requête tant que la première est en vol', async () => {
		const m = monde();
		m.differer = true;
		const s = m.trains.suivre(8501120);
		await m.avancer(2 * INTERVALLE_MS);
		expect(m.departs()).toBe(1);
		m.repondre();
		await m.vider();
		expect(s.vue.etat).toBe('lu');
	});

	it('arrêté, ne relit plus et ignore la réponse qui arrive après', async () => {
		const m = monde();
		m.differer = true;
		const s = m.trains.suivre(8501120);
		s.arreter();
		expect(m.minuterieArmee).toBe(false);
		m.repondre();
		await m.vider();
		expect(s.vue.etat).toBe('chargement');
		expect(m.trains.source.derniere).toBeNull();
	});

	it('ne suit qu’une Gare à la fois : en ouvrir une autre arrête la précédente', async () => {
		const m = monde();
		m.trains.suivre(8501120);
		await m.vider();
		m.trains.suivre(8501181);
		await m.vider();
		expect(m.departs()).toBe(2);
		await m.avancer(INTERVALLE_MS);
		expect(m.departs()).toBe(3);
	});
});

describe('état de la source des départs', () => {
	it('est inscrit au nom de `transport-departs`, pour le badge et « Réessayer »', async () => {
		await import('./donnees.svelte.js');
		expect(etatExecution('transport-departs')).not.toBeNull();
	});
});

describe('fichier des Gares en échec', () => {
	it('le dit (compte « indisponible »), puis le redemande au prochain appel', async () => {
		let essais = 0;
		const fetch = (async (entree: RequestInfo | URL) => {
			const url = String(entree);
			if (url.endsWith('gares.json') && essais++ === 0) return new Response('', { status: 500 });
			if (url.endsWith('gares.json')) return Response.json(GARES);
			return Response.json(COMMUNES);
		}) as typeof globalThis.fetch;
		// Le fichier lu par un test précédent est gardé pour la visite : un module neuf part sans lui.
		vi.resetModules();
		const { creerDonneesTrains: creer } = await import('./donnees.svelte.js');
		const trains = creer({ fetch, actif: true });
		await expect(trains.charger()).rejects.toThrow();
		expect(trains.echecGares).toBe(true);
		expect(await trains.charger()).toHaveLength(2);
		expect(trains.echecGares).toBe(false);
	});
});

describe('une Gare montrée à deux endroits (fiche et aperçu du téléphone)', () => {
	it('partage un seul suivi : une lecture par minute, les deux vues remplies, arrêt au dernier', async () => {
		const m = monde();
		const fiche = m.trains.suivre(8501120);
		const apercu = m.trains.suivre(8501120);
		await m.vider();
		expect(m.departs()).toBe(1);
		expect(fiche.vue.etat).toBe('lu');
		expect(apercu.vue.etat).toBe('lu');
		fiche.arreter();
		fiche.arreter();
		await m.avancer(INTERVALLE_MS);
		expect(m.departs()).toBe(2);
		apercu.arreter();
		expect(m.minuterieArmee).toBe(false);
		await m.avancer(INTERVALLE_MS);
		expect(m.departs()).toBe(2);
	});
});

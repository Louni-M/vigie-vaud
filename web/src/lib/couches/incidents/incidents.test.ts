import { describe, expect, it } from 'vitest';
import type { Incident } from '#lib/schema.js';
import {
	AGES,
	ageDe,
	dansLaFenetre,
	dateCourte,
	datePublication,
	deLaCommune,
	depuis,
	duCanton,
	marques,
	marqueSous,
	ordreDeDessin,
	rayonDeClic
} from './incidents.js';

const MAINTENANT = Date.parse('2026-12-11T09:00:00Z');
const JOUR = 86_400_000;

function incident(id: string, joursAvant: number, communes: number[] = []): Incident {
	return {
		id,
		titre: `Communiqué ${id}`,
		date: new Date(MAINTENANT - joursAvant * JOUR).toISOString(),
		lien: `https://www.vd.ch/actualites/actualite/news/${id}`,
		communes
	};
}

describe('ageDe', () => {
	it('teinte la semaine, le mois, puis le reste de la fenêtre', () => {
		expect(ageDe(incident('a', 0).date, MAINTENANT)).toBe('semaine');
		expect(ageDe(incident('a', 7).date, MAINTENANT)).toBe('semaine');
		expect(ageDe(incident('a', 8).date, MAINTENANT)).toBe('mois');
		expect(ageDe(incident('a', 30).date, MAINTENANT)).toBe('mois');
		expect(ageDe(incident('a', 31).date, MAINTENANT)).toBe('ancien');
	});
	it('compte en jours civils, comme « il y a 7 jours » : la teinte et le texte disent la même chose', () => {
		for (const jours of [6.9, 7.2, 7.4, 29.9, 30.3]) {
			const date = incident('a', jours).date;
			const n = Number(/(\d+)\sjours/.exec(depuis(date, MAINTENANT))?.[1] ?? Math.floor(jours));
			expect(ageDe(date, MAINTENANT), `${jours} jours : ${depuis(date, MAINTENANT)}`).toBe(
				n <= 7 ? 'semaine' : n <= 30 ? 'mois' : 'ancien'
			);
		}
		// 7 jours et 2 heures, mais 7 jours civils : de la semaine, comme le dit « il y a 7 jours ».
		const date = new Date(MAINTENANT - 7 * 86_400_000 - 2 * 3_600_000).toISOString();
		expect(depuis(date, MAINTENANT)).toBe('il y a 7 jours');
		expect(ageDe(date, MAINTENANT)).toBe('semaine');
	});
	it('une date à venir (horloge du visiteur en retard) est de la semaine', () => {
		expect(ageDe(incident('a', -2).date, MAINTENANT)).toBe('semaine');
	});
});

describe('le premier du mois', () => {
	it('s’écrit « 1er », pas « 1 »', () => {
		expect(dateCourte('2026-11-01T09:00:00+01:00')).toMatch(/^1er\snov\.$/);
		expect(datePublication('2026-11-01T09:00:00+01:00')).toMatch(/^dimanche 1er\snovembre 2026, 9 h$/);
		expect(dateCourte('2026-11-11T09:00:00+01:00')).toMatch(/^11\snov\.$/);
		expect(datePublication('2026-11-21T09:34:00+01:00')).not.toContain('1er');
	});
});

describe('marques sur la carte', () => {
	it('dessine les récentes devant, puis, à âge égal, les plus nombreuses', () => {
		const ordre = (['ancien', 'mois', 'semaine'] as const).flatMap((a) => [1, 5, 121].map((n) => ordreDeDessin(a, n)));
		expect(ordre).toEqual([...ordre].sort((x, y) => x - y));
		expect(ordreDeDessin('semaine', 1)).toBeGreaterThan(ordreDeDessin('mois', 999));
	});
	it('prend un clic à 22 px au moins du centre, plus loin pour une grande marque', () => {
		expect(rayonDeClic(24)).toBe(22);
		expect(rayonDeClic(40)).toBe(26);
	});
	it('rend la marque la plus proche sous le doigt, devant à égalité, aucune au-delà de son rayon', () => {
		const a = { id: 'a', x: 0, y: 0, diametre: 32, ordre: 1001 };
		const b = { id: 'b', x: 40, y: 0, diametre: 32, ordre: 3001 };
		expect(marqueSous([a, b], [20, 0])?.id).toBe('b');
		expect(marqueSous([a, b], [19, 0])?.id).toBe('a');
		expect(marqueSous([a, b], [0, 22])?.id).toBe('a');
		expect(marqueSous([a, b], [0, 23])).toBeNull();
	});
	it('à égalité de distance, rend celle dessinée devant, dans quelque ordre qu’on les donne', () => {
		const a = { id: 'a', x: 0, y: 10, diametre: 32, ordre: 1001 };
		const b = { id: 'b', x: 40, y: 10, diametre: 32, ordre: 3001 };
		expect(marqueSous([b, a], [20, 10])?.id).toBe('b');
		expect(marqueSous([a, b], [20, 10])?.id).toBe('b');
		expect(marqueSous([b, a], [19, 20])?.id).toBe('a');
		expect(marqueSous([a, b], [21, 20])?.id).toBe('b');
	});
});

describe('dansLaFenetre', () => {
	it('garde 90 jours, du plus récent au plus ancien, même si le cron s’est arrêté', () => {
		const lus = [incident('vieux', 91), incident('b', 3), incident('limite', 90), incident('a', 1)];
		expect(dansLaFenetre(lus, MAINTENANT).map((i) => i.id)).toEqual(['a', 'b', 'limite']);
	});
	it('laisse un Incident daté de plus d’un jour à venir, comme le cron', () => {
		const lus = [incident('apres-demain', -2), incident('dans-un-jour', -1), incident('a', 1)];
		expect(dansLaFenetre(lus, MAINTENANT).map((i) => i.id)).toEqual(['dans-un-jour', 'a']);
	});
	it('départage deux Incidents de la même heure par identifiant, du plus grand au plus petit', () => {
		// Chaque ordre d'arrivée de quatre Incidents de la même heure : le tri ne dépend pas de l'ordre reçu.
		const ids = ['news-1', 'news-2', 'news-3', 'news-4'];
		const ordres = (reste: string[]): string[][] =>
			reste.length ? reste.flatMap((x) => ordres(reste.filter((y) => y !== x)).map((o) => [x, ...o])) : [[]];
		for (const ordre of ordres(ids))
			expect(dansLaFenetre(ordre.map((id) => incident(id, 2)), MAINTENANT).map((i) => i.id)).toEqual([...ids].reverse());
	});
	it('une liste vide reste vide', () => {
		expect(dansLaFenetre([], MAINTENANT)).toEqual([]);
	});
});

describe('deLaCommune et duCanton', () => {
	const lus = [incident('payerne', 1, [5822]), incident('canton', 2), incident('deux', 3, [5822, 5586])];
	it('une commune reçoit chaque Incident qui la nomme', () => {
		expect(deLaCommune(lus, 5822).map((i) => i.id)).toEqual(['payerne', 'deux']);
		expect(deLaCommune(lus, 5586).map((i) => i.id)).toEqual(['deux']);
		expect(deLaCommune(lus, 5401)).toEqual([]);
	});
	it('le fil du canton n’a que ceux qui ne nomment aucune commune', () => {
		expect(duCanton(lus).map((i) => i.id)).toEqual(['canton']);
	});
});

describe('marques', () => {
	it('une marque par commune, comptée, teintée par son Incident le plus récent', () => {
		const lus = dansLaFenetre(
			[incident('ancien', 40, [5822]), incident('recent', 2, [5822]), incident('lausanne', 20, [5586]), incident('canton', 1)],
			MAINTENANT
		);
		const m = marques(lus, MAINTENANT);
		expect(m.map(({ bfs, nombre, age, dernier }) => ({ bfs, nombre, age, dernier: dernier.id }))).toEqual([
			{ bfs: 5822, nombre: 2, age: 'semaine', dernier: 'recent' },
			{ bfs: 5586, nombre: 1, age: 'mois', dernier: 'lausanne' }
		]);
	});
	it('un Incident qui nomme deux fois la même commune n’y compte qu’une fois', () => {
		expect(marques([incident('x', 1, [5822, 5822])], MAINTENANT)).toMatchObject([{ bfs: 5822, nombre: 1 }]);
	});
	it('aucun Incident rattaché, aucune marque', () => {
		expect(marques([incident('canton', 1)], MAINTENANT)).toEqual([]);
	});
});

describe('dates', () => {
	it('écrit le jour de Lausanne, pas celui de l’UTC', () => {
		// 23 h 30 UTC le 30 novembre : déjà le 1er décembre à Lausanne.
		expect(dateCourte('2026-11-30T23:30:00Z')).toBe('1er déc.');
		expect(datePublication('2026-11-21T08:34:00Z')).toBe('samedi 21 novembre 2026, 9 h 34');
		expect(datePublication('2026-10-02T08:00:00Z')).toBe('vendredi 2 octobre 2026, 10 h');
	});
	it('compte en jours civils de Lausanne', () => {
		const soir = Date.parse('2026-12-11T22:30:00Z'); // 23 h 30 à Lausanne
		expect(depuis('2026-12-11T06:00:00Z', soir)).toBe('aujourd’hui');
		expect(depuis('2026-12-10T22:30:00Z', soir)).toBe('hier'); // 23 h 30 la veille
		expect(depuis('2026-12-11T23:30:00Z', Date.parse('2026-12-12T00:30:00Z'))).toBe('aujourd’hui'); // 0 h 30 et 1 h 30
		expect(depuis('2026-12-06T10:00:00Z', soir)).toBe('il y a 5 jours');
		expect(depuis('2026-11-20T10:00:00Z', soir)).toBe('il y a 3 semaines');
		expect(depuis('2026-11-28T10:00:00Z', soir)).toBe('il y a 13 jours');
		expect(depuis('2026-11-27T10:00:00Z', soir)).toBe('il y a 2 semaines');
	});
});

describe('légende', () => {
	it('nomme les trois âges dans l’ordre de la carte, la fenêtre comprise', () => {
		expect(AGES).toEqual([
			{ age: 'semaine', libelle: '7 derniers jours' },
			{ age: 'mois', libelle: '30 derniers jours' },
			{ age: 'ancien', libelle: 'jusqu’à 90 jours' }
		]);
	});
});

import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { Depart } from './departs.js';
import Tableau from './Tableau.svelte';

/** Le texte du tableau, sans balises ni commentaires, espaces réduites : ce qu'un lecteur d'écran lit à la suite. */
const texte = (props: { departs: Depart[]; actuel: boolean; maintenant: number }) =>
	render(Tableau, { props })
		.body.replace(/<!--.*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

const MAINTENANT = Date.parse('2026-12-10T19:50:00+01:00');
const depart = (heure: string, retard: number | null, autres: Partial<Depart> = {}): Depart => {
	const prevu = Date.parse(`${heure}+01:00`);
	return {
		prevu,
		retard,
		attendu: prevu + (retard ?? 0) * 60_000,
		ligne: 'R 1',
		categorie: 'R',
		destination: 'St-Maurice',
		voie: '6',
		voieChangee: false,
		voiePrevue: '6',
		exploitant: 'CFF',
		...autres
	};
};

describe('tableau des départs', () => {
	it('donne l’heure attendue d’un train en retard sous son heure prévue, tant que le tableau est actuel', () => {
		const t = texte({ departs: [depart('2026-12-10T19:55:00', 3)], actuel: true, maintenant: MAINTENANT });
		expect(t).toContain('19 h 55 attendu à → 19 h 58');
		expect(t).toContain('+3 min');
	});

	it('non actuel, tait retards et heures attendues, range par l’horaire et montre la voie de l’horaire', () => {
		const t = texte({
			departs: [
				depart('2026-12-10T19:57:00', 0, { destination: 'Vallorbe' }),
				depart('2026-12-10T19:55:00', 3, { voie: '7', voieChangee: true, voiePrevue: '6' })
			],
			actuel: false,
			maintenant: MAINTENANT
		});
		expect(t).not.toMatch(/\+3 min|attendu|à l’heure|changée/);
		expect(t.indexOf('St-Maurice')).toBeLessThan(t.indexOf('Vallorbe'));
		expect(t).toContain('voie 6');
		expect(t).not.toContain('voie 7');
	});

	it('écrit une voie changée en toutes lettres, pas seulement en couleur', () => {
		const t = texte({
			departs: [depart('2026-12-10T19:55:00', 0, { voie: '7', voieChangee: true })],
			actuel: true,
			maintenant: MAINTENANT
		});
		expect(t).toContain('voie 7 (changée)');
	});

	it('écrit « demain », séparé de l’heure, devant un départ du lendemain', () => {
		const t = texte({ departs: [depart('2026-12-11T06:59:00', null)], actuel: true, maintenant: MAINTENANT });
		expect(t).toContain('demain 6 h 59');
		expect(t).toContain('sans temps réel');
	});
});

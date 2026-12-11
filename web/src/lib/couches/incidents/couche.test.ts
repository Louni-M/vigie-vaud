import { describe, expect, it, vi } from 'vitest';
import { coucheIncidents } from './index.js';

const PAYERNE = { bfs: 5822, slug: 'payerne', nom: 'Payerne', hotel: [6.9396, 46.82146] };
const CORCELLES = { bfs: 5813, slug: 'corcelles-pres-payerne', nom: 'Corcelles-près-Payerne', hotel: [6.96, 46.83] };
const INCIDENTS = {
	'news-1': { id: 'news-1', titre: 'Accident à Payerne et Corcelles-près-Payerne', communes: [5822, 5813] },
	'news-2': { id: 'news-2', titre: 'Escroqueries dans le canton', communes: [] }
} as Record<string, { id: string; titre: string; communes: number[] }>;

vi.mock('./donnees.svelte.js', () => ({
	incidents: {
		communes: new Map([
			[5822, PAYERNE],
			[5813, CORCELLES]
		]),
		incident: async (id: string) => INCIDENTS[id] ?? null
	}
}));

describe('couche Incidents : localiser un Incident de l’adresse', () => {
	// Le communiqué ne situe pas les faits plus précisément que la commune : sans position, le registre cadre la
	// commune entière au lieu de zoomer sur son hôtel de ville, qui passerait pour le lieu des faits.
	it('l’ouvre dans la fiche de ses communes, dans l’ordre du titre, sans position', async () => {
		expect(await coucheIncidents.localiser!('news-1')).toEqual({
			fiches: [{ commune: 'payerne' }, { commune: 'corcelles-pres-payerne' }]
		});
	});

	it('ne localise ni un Incident sans commune, ni un identifiant inconnu ou mal formé', async () => {
		expect(await coucheIncidents.localiser!('news-2')).toBeNull();
		expect(await coucheIncidents.localiser!('news-9')).toBeNull();
		expect(await coucheIncidents.localiser!('../etat-sources')).toBeNull();
	});
});

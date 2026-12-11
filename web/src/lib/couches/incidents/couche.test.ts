import { describe, expect, it, vi } from 'vitest';
import { coucheIncidents, incidentOuvert, ouvrirIncident } from './index.js';

const PAYERNE = { bfs: 5822, slug: 'payerne', nom: 'Payerne', hotel: [6.9396, 46.82146] };
const CORCELLES = { bfs: 5813, slug: 'corcelles-pres-payerne', nom: 'Corcelles-près-Payerne', hotel: [6.96, 46.83] };
const INCIDENTS = {
	'news-1': { id: 'news-1', titre: 'Accident à Payerne et Corcelles-près-Payerne', communes: [5822, 5813] },
	'news-2': { id: 'news-2', titre: 'Escroqueries dans le canton', communes: [] }
} as Record<string, { id: string; titre: string; communes: number[] }>;

const lecture = vi.hoisted(() => ({ etat: { etat: 'chargement' } as { etat: string; incidents?: unknown[] } }));

vi.mock('./donnees.svelte.js', () => ({
	incidents: {
		get etat() {
			return lecture.etat;
		},
		charger: async () => [],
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

describe('couche Incidents au registre', () => {
	it('porte son identifiant, sa source, sa clé d’élément, et n’est pas permanente', () => {
		expect(coucheIncidents).toMatchObject({
			id: 'incidents',
			nom: 'Incidents',
			sources: ['polcant-incidents'],
			permanente: false,
			cleElement: 'i'
		});
	});

	it('a une rubrique cantonale, rangée après Trains, comptée en communiqués', () => {
		expect(coucheIncidents.rubriques).toHaveLength(1);
		expect(coucheIncidents.rubriques![0]).toMatchObject({
			id: 'incidents',
			nom: 'Incidents',
			rang: 38,
			unite: { un: 'communiqué', plusieurs: 'communiqués' },
			portee: 'canton'
		});
	});

	it('compte les Incidents lus, « indisponible » sans fichier ou après un échec, « chargement » avant', async () => {
		const compter = await coucheIncidents.rubriques![0].compteur();
		lecture.etat = { etat: 'chargement' };
		expect(compter(null, [])).toEqual({ etat: 'chargement' });
		lecture.etat = { etat: 'lu', incidents: [{}, {}, {}] };
		expect(compter(null, [])).toEqual({ etat: 'nombre', nombre: 3 });
		// Avant le premier import du cron, « aucun incident pour tout le canton » serait faux.
		lecture.etat = { etat: 'absent' };
		expect(compter(null, [])).toEqual({ etat: 'indisponible' });
		lecture.etat = { etat: 'echec' };
		expect(compter(null, [])).toEqual({ etat: 'indisponible' });
	});

	it('ouvre un Incident par le registre, et ne reconnaît que les siens comme ouverts', () => {
		const ouvrir = vi.fn();
		ouvrirIncident({ ouvrir }, 'news-1');
		expect(ouvrir).toHaveBeenCalledWith({ couche: 'incidents', element: 'news-1' });
		expect(incidentOuvert({ couche: 'incidents', element: 'news-1' })).toBe('news-1');
		expect(incidentOuvert({ couche: 'incidents', element: '../x' })).toBeNull();
		expect(incidentOuvert({ couche: 'trains', element: 'news-1' })).toBeNull();
		expect(incidentOuvert(null)).toBeNull();
	});
});

import { describe, expect, it, vi } from 'vitest';

/*
 * La recherche d'une Gare par son nom (`coucheTrains.chercher`) : synchrone, elle ne trouve rien tant que les Gares ne
 * sont pas chargées, et lance leur chargement à la première frappe. Le module de données est remplacé par trois Gares.
 */

const GARES = [
	{ id: 8501125, nom: 'Epesses', commune: { nom: 'Bourg-en-Lavaux' } },
	{ id: 8501120, nom: 'Lausanne', commune: { nom: 'Lausanne' } },
	{ id: 8501181, nom: 'Lausanne-Flon', commune: { nom: 'Lausanne' } },
	{ id: 8501041, nom: 'Prilly-Malley', commune: { nom: 'Prilly' } },
	{ id: 8501390, nom: 'Belmont-sur-Montreux', commune: { nom: 'Montreux' } },
	{ id: 8501400, nom: 'Montreux', commune: { nom: 'Montreux' } },
	{ id: 8501401, nom: 'Montreux-Collège', commune: { nom: 'Montreux' } },
	{ id: 8501402, nom: 'Montreux-Est', commune: { nom: 'Montreux' } },
	{ id: 8501403, nom: 'Montreux-Ouest', commune: { nom: 'Montreux' } },
	{ id: 8501404, nom: 'Montreux-Sud', commune: { nom: 'Montreux' } },
	{ id: 8504050, nom: "Château-d'Oex", commune: { nom: "Château-d'Oex" } }
];
const charger = vi.fn(async () => GARES);
/** Le module de données remplacé : ses drapeaux se changent d'un test à l'autre. */
const etat = vi.hoisted(() => ({ chargees: true, echecGares: false }));
const POSITION: [number, number] = [6.74517, 46.48933];
const gare = vi.fn(async (id: number) =>
	id === 8501125 ? { id, nom: 'Epesses', position: POSITION, commune: { slug: 'bourg-en-lavaux', nom: 'Bourg-en-Lavaux' } } : null
);

vi.mock('./donnees.svelte.js', () => ({
	trains: {
		gares: GARES.map((g, i) => ({ ...g, position: [6.5 + i / 100, 46.5] })),
		charger,
		gare,
		get chargees() {
			return etat.chargees;
		},
		get echecGares() {
			return etat.echecGares;
		}
	}
}));

const { coucheTrains, ouvrirGare } = await import('./index.js');
const chercher = (t: string) => coucheTrains.chercher!(t, []);

/** Laisse l'import différé du module de données se faire. */
const charge = async () => {
	await vi.dynamicImportSettled();
	await Promise.resolve();
};

describe('recherche d’une Gare', () => {
	it('ne trouve rien à la première frappe, lance le chargement, puis trouve', async () => {
		expect(chercher('Epesses')).toEqual([]);
		await charge();
		expect(charger).toHaveBeenCalled();
		expect(chercher('Epesses')).toEqual([{ couche: 'trains', element: '8501125', libelle: 'Gare Epesses · Bourg-en-Lavaux' }]);
	});

	it('ignore les accents et la casse, et attend trois lettres', () => {
		expect(chercher('épes').map((r) => r.element)).toEqual(['8501125']);
		expect(chercher('EP')).toEqual([]);
	});

	it('met d’abord les noms qui commencent par le texte, puis par ordre alphabétique, cinq au plus', () => {
		expect(chercher('montreux').map((r) => r.libelle)).toEqual([
			'Gare Montreux · Montreux',
			'Gare Montreux-Collège · Montreux',
			'Gare Montreux-Est · Montreux',
			'Gare Montreux-Ouest · Montreux',
			'Gare Montreux-Sud · Montreux'
		]);
		expect(chercher('lly').map((r) => r.libelle)).toEqual(['Gare Prilly-Malley · Prilly']);
		// L'apostrophe typographique, comme partout ailleurs dans le site.
		expect(chercher('chateau-d').map((r) => r.libelle)).toContain('Gare Château-d’Oex · Château-d’Oex');
	});
});

describe('couche Trains : ce que le registre en lit', () => {
	it('s’inscrit sous « trains », clé g, avec ses deux sources, et rend des résultats de recherche qui ouvrent la Gare', async () => {
		expect([coucheTrains.id, coucheTrains.nom, coucheTrains.cleElement]).toEqual(['trains', 'Trains', 'g']);
		expect(coucheTrains.sources).toEqual(['didok-gares', 'transport-departs']);
		expect(coucheTrains.libelle!(undefined as never)).toBe('Gare');
		const [r] = chercher('epesses');
		expect(r).toEqual({ couche: 'trains', element: '8501125', libelle: 'Gare Epesses · Bourg-en-Lavaux' });
		const rubrique = coucheTrains.rubriques![0];
		expect([rubrique.id, rubrique.nom, rubrique.portee]).toEqual(['trains', 'Trains', 'zone']);
		expect(rubrique.unite).toEqual({ un: 'gare', plusieurs: 'gares', feminin: true });
	});

	it('ouvre une Gare par le registre, avec sa position pour que la carte y vole', () => {
		const ouvrir = vi.fn();
		ouvrirGare({ ouvrir }, { id: 8501125, position: POSITION });
		expect(ouvrir).toHaveBeenCalledWith({ couche: 'trains', element: '8501125', position: POSITION });
	});
});

describe('couche Trains : localiser une Gare de l’adresse, et compter', () => {
	it('localise une Gare par son n° Didok dans la fiche de sa commune, et rien pour un autre texte ou un n° inconnu', async () => {
		expect(await coucheTrains.localiser!('8501125')).toEqual({ fiches: [{ commune: 'bourg-en-lavaux' }], position: POSITION });
		expect(await coucheTrains.localiser!('8599999')).toBeNull();
		expect(await coucheTrains.localiser!('epesses')).toBeNull();
		expect(gare).not.toHaveBeenCalledWith(Number.NaN);
	});

	it('compte les Gares de la zone, dit « chargement » avant le fichier et « indisponible » après son échec', async () => {
		const compter = await coucheTrains.rubriques![0].compteur();
		// Les dix Gares du faux sont à 6,50…6,59 E : la zone en garde trois.
		expect(compter([6.5, 46.4, 6.52, 46.6], [])).toEqual({ etat: 'nombre', nombre: 3 });
		expect(compter(null, [])).toEqual({ etat: 'nombre', nombre: GARES.length });
		etat.chargees = false;
		expect(compter(null, [])).toEqual({ etat: 'chargement' });
		etat.echecGares = true;
		expect(compter(null, [])).toEqual({ etat: 'indisponible' });
		etat.chargees = true;
		etat.echecGares = false;
	});
});

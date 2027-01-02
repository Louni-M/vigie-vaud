import { afterEach, describe, expect, it, vi } from 'vitest';
import { adresseCherchable, clesDesResultats, ancienEtActuelle, avecAdresses, chercherAdresses, chercherCommunes, resultatsLocaux } from './recherche.js';
import { delaiDepasse } from '#lib/chargement.js';
import { delaiExpire, sansReponse } from '#tests/sans-reponse.js';
import { commune } from '#tests/faux-canton.js';
import { COUCHES } from '#lib/registre/couches.js';
import { resultatsCouches } from '#lib/registre/recherche.js';
import type { AncienNom, Commune, Resultat } from '#lib/types.js';

const ancienne = (nom: string, slug: string, annee = 2011): AncienNom => ({ nom, slug, type: 'Ancienne commune', annee });
const avec = (c: Commune, anciens: AncienNom[]): Commune => ({ ...c, anciens });

const BEL = avec(commune(5613, 'Bourg-en-Lavaux', [6.68, 46.44, 6.76, 46.52]), [
	ancienne('Cully', 'cully'),
	ancienne('Epesses', 'epesses'),
	ancienne('Villette (Lavaux)', 'villette-lavaux')
]);
const PULLY = commune(5590, 'Pully', [6.62, 46.49, 6.69, 46.53]);

const libelles = (communes: Commune[], saisie: string) => chercherCommunes(communes, saisie).map((r) => r.libelle);

describe('recherche des communes', () => {
	it('retrouve une ancienne commune et mène à la commune actuelle (« Cully → Bourg-en-Lavaux »)', () => {
		const [r] = chercherCommunes([PULLY, BEL], 'cully');
		expect(r.libelle).toBe('Cully → Bourg-en-Lavaux');
		expect(r.commune.slug).toBe('bourg-en-lavaux');
	});

	it('coupe le libellé d’un ancien nom autour de sa flèche, pour la montrer sans la faire lire', () => {
		const [ancien, actuelle] = chercherCommunes([PULLY, BEL], 'cully').concat(chercherCommunes([PULLY], 'pully'));
		expect(ancienEtActuelle(ancien)).toEqual(['Cully', 'Bourg-en-Lavaux']);
		expect(ancienEtActuelle(actuelle)).toBeNull();
		expect(ancienEtActuelle({ type: 'adresse', categorie: 'Adresse', libelle: 'A → B', lon: 6.6, lat: 46.5 })).toBeNull();
	});

	it('propose d’abord les communes actuelles qui correspondent, puis les anciennes communes', () => {
		const villars = commune(5649, 'Villars-Sainte-Croix', [6.55, 46.56, 6.58, 46.58]);
		expect(libelles([BEL, PULLY, villars], 'vill')).toEqual(['Villars-Sainte-Croix', 'Villette (Lavaux) → Bourg-en-Lavaux']);
	});

	it('ne repropose pas par un ancien nom une commune déjà proposée (« Yverdon »)', () => {
		const yverdon = avec(commune(5938, 'Yverdon-les-Bains', [6.6, 46.76, 6.68, 46.8]), [
			{ nom: 'Yverdon', slug: 'yverdon', type: 'Ancien nom', annee: 1982 }
		]);
		expect(libelles([BEL, yverdon], 'yverdon')).toEqual(['Yverdon-les-Bains']);
	});

	it('ne cherche rien avant deux lettres', () => {
		expect(libelles([PULLY, BEL], 'c')).toEqual([]);
		expect(libelles([PULLY, BEL], ' c ')).toEqual([]);
	});

	it('garde au plus quatre communes actuelles et trois anciennes communes', () => {
		const communes = [
			...['Bex', 'Bexo', 'Bexon', 'Bexonne', 'Bexonnes'].map((n, i) => commune(i, n, [6, 46, 7, 47])),
			avec(commune(9, 'Ailleurs', [6, 46, 7, 47]), ['Lebex', 'Labex', 'Lobex', 'Lubex'].map((n) => ancienne(n, n.toLowerCase())))
		];
		expect(libelles(communes, 'bex')).toEqual([
			'Bex',
			'Bexo',
			'Bexon',
			'Bexonne',
			'Lebex → Ailleurs',
			'Labex → Ailleurs',
			'Lobex → Ailleurs'
		]);
	});
});

describe('ordre des résultats de la recherche', () => {
	const GRANDSON = commune(5561, 'Grandson', [6.6, 46.8, 6.7, 46.85]);
	const adresse = (libelle: string): Resultat => ({ type: 'adresse', categorie: 'Adresse', libelle, lon: 6.6, lat: 46.5 });

	it('donne les communes, puis les fiches propres, puis les éléments des couches, puis les adresses et lieux', () => {
		const locaux = resultatsLocaux([PULLY, GRANDSON], 'gr', (texte) => resultatsCouches(COUCHES, texte, [PULLY, GRANDSON]));
		const tous = avecAdresses(locaux, [adresse('Grand-Rue 1, 1095 Lutry')]);
		expect(tous.map((r) => [r.type, r.libelle])).toEqual([
			['commune', 'Grandson'],
			['fiche', 'Grand Conseil'],
			['adresse', 'Grand-Rue 1, 1095 Lutry']
		]);
	});

	it('met un élément d’une couche après les communes et avant les adresses, qui ne répètent pas un libellé', () => {
		const element: Resultat = { type: 'element', nomRubrique: 'Permis de construire', libelle: 'Dossier', couche: 'permis', element: '1' };
		const locaux = resultatsLocaux([PULLY], 'pully', () => [element]);
		expect(avecAdresses(locaux, [adresse('Pully'), adresse('Pully')]).map((r) => r.type)).toEqual(['commune', 'element']);
	});
});

describe('adresses et lieux swisstopo', () => {
	afterEach(() => vi.restoreAllMocks());

	const reponse = (corps: unknown, status = 200) =>
		new Response(typeof corps === 'string' ? corps : JSON.stringify(corps), { status });
	const lieu = (origin: string, label: string, detail = '') => ({ attrs: { origin, label, detail, lon: 6.65, lat: 46.51 } });

	it('demande les adresses, NPA et lieux de la saisie, et ne garde que ceux du canton', async () => {
		const demandes: URL[] = [];
		const f = async (url: RequestInfo | URL) => (
			demandes.push(new URL(String(url))),
			reponse({
				results: [
					lieu('address', 'Avenue de Lavaux 1 <b>1009 Pully</b>', 'avenue de lavaux 1 1009 pully 5590 pully ch vd'),
					lieu('address', 'Rue du Lac 1 <b>1200 Genève</b>', 'rue du lac 1 1200 geneve ch ge'),
					lieu('gazetteer', '<i>Lieu</i> <b>Pully</b> (VD) - Pully'),
					lieu('zipcode', '<b>1009</b> - Pully')
				]
			})
		);
		const adresses = await chercherAdresses(f, 'avenue de lavaux', [PULLY]);
		expect(demandes[0].origin + demandes[0].pathname).toBe('https://api3.geo.admin.ch/rest/services/api/SearchServer');
		expect(demandes[0].searchParams.get('searchText')).toBe('avenue de lavaux');
		expect(adresses.map((r) => r.type === 'adresse' && [r.categorie, r.libelle])).toEqual([
			['Adresse', 'Avenue de Lavaux 1 1009 Pully'],
			['Lieu', 'Pully'],
			['NPA', '1009 - Pully']
		]);
	});

	it('rejette une réponse HTTP en erreur, au lieu de la lire comme une recherche vide', async () => {
		await expect(chercherAdresses(async () => reponse({ results: [] }, 500), 'pully', [PULLY])).rejects.toThrow('HTTP 500');
		await expect(chercherAdresses(async () => reponse('Too many requests', 429), 'pully', [PULLY])).rejects.toThrow(
			'HTTP 429'
		);
	});

	it.each([{ error: 'format inattendu' }, { results: null }, null])(
		'rejette une réponse sans liste de résultats, au lieu d’annoncer qu’il n’y a rien : %j',
		async (corps) => {
			await expect(chercherAdresses(async () => reponse(corps), 'pully', [PULLY])).rejects.toThrow('sans liste');
		}
	);

	describe('un résultat illisible', () => {
		const bon = lieu('address', 'Rue de Test 1 <b>1009 Pully</b>', 'rue de test 1 1009 pully ch vd');
		const sans = (attrs: object) => ({ attrs: { ...bon.attrs, ...attrs } });
		const ILLISIBLES: [string, unknown][] = [
			['sans position', { attrs: { origin: 'address', label: 'Test', detail: 'rue de test ch vd' } }],
			['à la position en texte', sans({ lon: '6.65', lat: '46.51' })],
			['à la position nulle', sans({ lon: null, lat: null })],
			['à la longitude et la latitude échangées', sans({ lon: 46.51, lat: 6.65 })],
			['aux coordonnées suisses en mètres', sans({ lon: 2_540_000, lat: 1_151_000 })],
			['sans libellé', sans({ label: undefined })],
			['sans attributs', {}],
			['nul', null]
		];

		it.each(ILLISIBLES)('%s est sauté, et les autres restent', async (_, illisible) => {
			const trouvees = await chercherAdresses(async () => reponse({ results: [illisible, bon] }), 'test', [PULLY]);
			expect(trouvees.map((r) => r.libelle)).toEqual(['Rue de Test 1 1009 Pully']);
		});

		it.each(ILLISIBLES)('%s et seul : la réponse est un échec', async (_, illisible) => {
			await expect(chercherAdresses(async () => reponse({ results: [illisible] }), 'test', [PULLY])).rejects.toThrow(
				'illisibles'
			);
		});

		it('ne change rien à une réponse vide, ou dont tous les résultats sont hors du canton', async () => {
			const geneve = { attrs: { ...bon.attrs, detail: 'rue du lac 1 1200 geneve ch ge', lon: 6.14, lat: 46.2 } };
			for (const results of [[], [geneve]])
				expect(await chercherAdresses(async () => reponse({ results }), 'test', [PULLY])).toEqual([]);
		});
	});

	it('rejette quand swisstopo est injoignable ou ne répond pas à temps', async () => {
		await expect(chercherAdresses(() => Promise.reject(new TypeError('réseau')), 'pully', [PULLY])).rejects.toThrow(
			'réseau'
		);
		delaiExpire();
		await expect(chercherAdresses(sansReponse, 'pully', [PULLY])).rejects.toSatisfy(delaiDepasse);
	});
});

describe('ce qui part à la recherche d’adresses', () => {
	it.each(['Pully', '1009', 'rue du Lac 12', '25 rue 12', '1009 Pully'])('« %s » peut être une adresse ou un NPA', (q) => {
		expect(adresseCherchable(q)).toBe(true);
	});

	it.each(['26010', '260101', ' 260 101 ', 'pu', ''])('« %s » n’est pas envoyé', (q) => {
		expect(adresseCherchable(q)).toBe(false);
	});
});

describe('clés de la liste', () => {
	const element = (libelle: string, n: string): Resultat => ({
		type: 'element',
		nomRubrique: 'Trains',
		libelle,
		couche: 'trains',
		element: n
	});

	it('gardent à chaque résultat la sienne quand d’autres arrivent avant lui, et restent uniques', () => {
		const adresse: Resultat = { type: 'adresse', categorie: 'Adresse', libelle: 'Pully', lon: 6.6, lat: 46.5 };
		const [cle] = clesDesResultats([adresse]);
		const cles = clesDesResultats([element('Gare Pully', '1'), element('Gare Pully', '2'), adresse]);
		expect(cles[2]).toBe(cle);
		expect(new Set(cles).size).toBe(3);
	});
});

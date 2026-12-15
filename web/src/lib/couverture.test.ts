import { describe, expect, it, vi } from 'vitest';
import { delaiDepasse } from './chargement.js';
import { delaiExpire, sansReponse } from '#tests/sans-reponse.js';
import {
	dateHeure,
	deduireCouverture,
	libelleCellule,
	libelleCommunes,
	libelleEtat,
	libelleLimites,
	libellePaire,
	libellePlateforme
} from './couverture.js';
import { chargerEtatSources, lienIssuePlateforme, lienPannes, lireEtatSources } from './etat-sources.js';
import type { CoucheInscrite } from './registre/types.js';
import { COUCHES } from './registre/couches.js';
import type { EtatSource, EtatSources, Plateforme, RaisonNonCouvert, Source } from './schema.js';
import { PLATEFORMES, SOURCES } from './sources.js';
import communesJ0 from '../../static/communes.json';
import { avecSources, sourceNonCouverte, sourceSite } from '#tests/faux-conseils.js';

const MAINTENANT = new Date('2026-10-12T14:30:00Z');
const COMMUNES = [{ bfs: 5586 }, { bfs: 5590 }, { bfs: 5889 }];

const source = (id: string, couverture: Source['couverture'], sonde = true): Source => ({
	id,
	nom: `Source ${id}`,
	nom_court: id,
	attribution: { texte: id, lien: `https://exemple.ch/${id}`, licence: 'libre' },
	voie_acces: 'direct',
	fraicheur: 'requete',
	couverture,
	sonde: sonde ? { url: `https://exemple.ch/${id}/sonde`, delai: 20 } : null
});

const charger = () => Promise.reject(new Error('non chargé'));
const couche = (id: string, sources: string[], onglet = true): CoucheInscrite => ({
	id,
	nom: id,
	sources,
	permanente: !onglet,
	composants: onglet ? { Carte: charger, Onglet: charger } : { Carte: charger }
});

const disponible: EtatSource = {
	etat: 'disponible',
	depuis: '2026-10-10T08:17:00Z',
	derniere_sonde: '2026-10-12T14:17:00Z',
	dernier_succes: '2026-10-12T14:17:00Z',
	echecs_consecutifs: 0,
	motif: null
};

const etat = (sources: Record<string, EtatSource>, genere = '2026-10-12T14:17:00Z'): EtatSources => ({
	version: 1,
	genere,
	sources
});

describe('Couverture déduite', () => {
	it('donne le mode de chaque paire (source, commune) : API, scrapé ou non couvert', () => {
		const c = deduireCouverture({
			sources: [
				source('canton', { communes: 'canton', mode: 'api' }),
				source('liste', { communes: [5586, 5889], mode: 'scrape' })
			],
			etat: etat({ canton: disponible, liste: disponible }),
			couches: [couche('a', ['canton', 'liste'])],
			communes: COMMUNES,
			maintenant: MAINTENANT
		});
		expect(c.mode('canton', 5590)).toBe('api');
		expect(c.mode('liste', 5586)).toBe('scrape');
		expect(c.mode('liste', 5590)).toBe('non_couvert');
	});

	const camac = source('camac', { communes: [5586, 5889], mode: 'api' });
	const deduire = (e: EtatSources | null, maintenant = MAINTENANT, sources = [camac]) =>
		deduireCouverture({ sources, etat: e, couches: [couche('a', sources.map((s) => s.id))], communes: COMMUNES, maintenant });

	it("donne l'état de la source à chaque commune qu'elle couvre, et aucun à celles qu'elle ne couvre pas", () => {
		const c = deduire(etat({ camac: disponible }));
		expect(c.paire('camac', 5586)).toEqual({ mode: 'api', etat: { etat: 'disponible' } });
		expect(c.paire('camac', 5889)).toEqual({ mode: 'api', etat: { etat: 'disponible' } });
		expect(c.paire('camac', 5590)).toEqual({ mode: 'non_couvert', etat: null });
	});

	it('date une panne de la première sonde en échec', () => {
		const panne: EtatSource = {
			etat: 'en_panne',
			depuis: '2026-10-12T12:17:00Z',
			derniere_sonde: '2026-10-12T14:17:00Z',
			dernier_succes: '2026-10-12T11:47:00Z',
			echecs_consecutifs: 5,
			motif: 'HTTP 503'
		};
		expect(deduire(etat({ camac: panne })).etat('camac')).toEqual({ etat: 'en_panne', depuis: '2026-10-12T12:17:00Z' });
	});

	it("dit la surveillance interrompue quand le dernier passage du cron date de plus de 8 h", () => {
		const e = etat({ camac: disponible }, '2026-10-12T12:30:00Z');
		// 7 h 48 sans passage, le plus long écart observé : l'état reste lu.
		expect(deduire(e, new Date('2026-10-12T20:18:00Z')).etat('camac')).toEqual({ etat: 'disponible' });
		expect(deduire(e, new Date('2026-10-12T20:30:00Z')).etat('camac')).toEqual({ etat: 'disponible' });
		expect(deduire(e, new Date('2026-10-12T20:30:01Z')).etat('camac')).toEqual({ etat: 'surveillance_interrompue' });
	});

	it("dit non surveillée une source sans bloc sonde, même sans état lisible", () => {
		const fond = source('fond', { communes: 'canton', mode: 'api' }, false);
		expect(deduire(etat({}), MAINTENANT, [fond]).etat('fond')).toEqual({ etat: 'non_surveillee' });
		expect(deduire(null, MAINTENANT, [fond]).etat('fond')).toEqual({ etat: 'non_surveillee' });
	});

	it("dit inconnu l'état d'une source sondée quand l'état des sources est illisible ou ne la cite pas", () => {
		expect(deduire(null).paire('camac', 5586)).toEqual({ mode: 'api', etat: { etat: 'inconnu' } });
		expect(deduire(etat({})).etat('camac')).toEqual({ etat: 'inconnu' });
	});

	it("dit qu'une couche couvre une commune dès qu'une de ses sources la couvre", () => {
		const c = deduireCouverture({
			sources: [
				source('ouest', { communes: [5586], mode: 'api' }),
				source('est', { communes: [5889], mode: 'scrape' })
			],
			etat: null,
			couches: [couche('conseils', ['ouest', 'est'])],
			communes: COMMUNES,
			maintenant: MAINTENANT
		});
		expect(c.couvre('conseils', 5586)).toBe(true);
		expect(c.couvre('conseils', 5889)).toBe(true);
		expect(c.couvre('conseils', 5590)).toBe(false);
	});

	it("ne donne une Couverture qu'aux sources des couches qui en ont une, dans l'ordre du registre", () => {
		const c = deduireCouverture({
			sources: [
				source('ucv', null, false),
				source('camac', { communes: 'canton', mode: 'api' }),
				source('presse', { communes: [5586, 5590], mode: 'scrape' }),
				source('fond', { communes: 'canton', mode: 'api' }, false)
			],
			etat: etat({ camac: disponible }),
			couches: [
				couche('permis', ['camac']),
				couche('presse', ['presse', 'camac']),
				couche('hotels-de-ville', ['ucv'], false)
			],
			communes: COMMUNES,
			maintenant: MAINTENANT
		});
		expect(c.sources.map((s) => [s.source.id, s.communes])).toEqual([
			['camac', 3],
			['presse', 2]
		]);
		expect(c.sources[0].etat).toEqual({ etat: 'disponible' });
		expect(c.sources[0].sonde).toEqual(disponible);
		expect(c.sources[1].sonde).toBeNull();
		// Sans Couverture, une couche ne laisse aucune commune « non couverte ».
		expect(c.couvre('hotels-de-ville', 5889)).toBe(true);
	});

	it("ne donne aucune commune à une source sans Couverture : la couche est couverte par l'union des autres", () => {
		const c = deduireCouverture({
			sources: [
				source('canton', null),
				source('ouest', { communes: [5586], mode: 'api' }),
				source('est', { communes: [5889], mode: 'api' })
			],
			etat: etat({ canton: disponible, ouest: disponible, est: disponible }),
			couches: [couche('conseils', ['canton', 'ouest', 'est'])],
			communes: COMMUNES,
			maintenant: MAINTENANT
		});
		expect(COMMUNES.map((x) => c.mode('canton', x.bfs))).toEqual(['non_couvert', 'non_couvert', 'non_couvert']);
		expect(c.paire('canton', 5586)).toEqual({ mode: 'non_couvert', etat: null });
		expect(COMMUNES.map((x) => c.couvre('conseils', x.bfs))).toEqual([true, false, true]);
		expect(c.grisees('conseils')).toEqual([5590]);
	});

	it('couvre toutes les communes par une couche dont aucune source n’a de Couverture, et ne grise rien', () => {
		const c = deduireCouverture({
			sources: [source('canton', null), source('presse', undefined)],
			etat: etat({}),
			couches: [couche('presse', ['canton', 'presse'])],
			communes: COMMUNES,
			maintenant: MAINTENANT
		});
		expect(COMMUNES.map((x) => c.couvre('presse', x.bfs))).toEqual([true, true, true]);
		expect(c.grisees('presse')).toEqual([]);
	});

	it("refuse un état des sources d'une version inconnue, et dit alors l'état inconnu", () => {
		const v2 = { ...etat({ camac: disponible }), version: 2 };
		expect(deduire(lireEtatSources(v2)).etat('camac')).toEqual({ etat: 'inconnu' });
		expect(deduire(lireEtatSources('<html>')).etat('camac')).toEqual({ etat: 'inconnu' });
		expect(deduire(lireEtatSources(etat({ camac: disponible }))).etat('camac')).toEqual({ etat: 'disponible' });
	});
});

describe('grisage de la carte', () => {
	const panne: EtatSource = { ...disponible, etat: 'en_panne', depuis: '2026-10-12T12:17:00Z', motif: 'HTTP 503' };
	const deduire = (e: EtatSources | null) =>
		deduireCouverture({
			sources: [
				source('camac', { communes: 'canton', mode: 'api' }),
				source('ouest', { communes: [5586], mode: 'api' }),
				source('est', { communes: [5889], mode: 'scrape' }),
				source('ucv', null, false)
			],
			etat: e,
			couches: [
				couche('permis', ['camac']),
				couche('conseils', ['ouest', 'est']),
				couche('fond', ['ucv'], false),
				couche('ecoles', ['ouest'], false)
			],
			communes: COMMUNES,
			maintenant: MAINTENANT
		});

	it('grise les communes que la couche du volet ouvert ne couvre pas', () => {
		expect(deduire(etat({})).grisees('conseils')).toEqual([5590]);
	});

	it('ne grise rien sans volet ouvert', () => {
		expect(deduire(etat({})).grisees(null)).toEqual([]);
	});

	it('ne grise rien pour une couche cantonale, ni pour une couche dont aucune source n’a de Couverture', () => {
		expect(deduire(etat({})).grisees('permis')).toEqual([]);
		expect(deduire(etat({})).grisees('fond')).toEqual([]);
	});

	it("grise selon les Couvertures de ses sources une couche sans onglet : la règle ne dépend pas de l'onglet", () => {
		expect(deduire(etat({})).grisees('ecoles')).toEqual([5590, 5889]);
	});

	it('ne grise rien de plus pour une panne', () => {
		const c = deduire(etat({ camac: panne, ouest: panne, est: panne }));
		expect(c.grisees('permis')).toEqual([]);
		expect(c.grisees('conseils')).toEqual([5590]);
	});

	it('grise, avec les couches inscrites, toutes les communes sauf Lausanne, Yverdon et les 46 communes scrapées couvertes (19 i-web, 27 Quicksite) au volet Conseils, et rien ailleurs', () => {
		const c = deduireCouverture({
			sources: SOURCES,
			etat: etat({ 'camac-permis': panne, 'openparldata-5586': panne }),
			couches: COUCHES,
			communes: communesJ0,
			maintenant: MAINTENANT
		});
		expect(communesJ0).toHaveLength(300);
		const grisees = c.grisees('conseils');
		expect(grisees).toHaveLength(300 - 2 - 46);
		expect(grisees).not.toContain(5586);
		expect(grisees).not.toContain(5938);
		expect(grisees).not.toContain(5643); // Préverenges, i-web
		expect(grisees).toContain(5568); // Sainte-Croix, i-web non couverte
		expect(grisees).toContain(5410); // Ormont-Dessous, i-web sans page des Séances
		expect(grisees).toContain(5624); // Bussigny
		expect(grisees).not.toContain(5717); // Founex, Quicksite
		expect(grisees).not.toContain(5886); // Montreux, module Conseil de Quicksite
		expect(grisees).toContain(5726); // La Rippe, Quicksite non couverte (préavis seuls)
		expect(c.grisees('permis')).toEqual([]);
		expect(c.grisees('routes')).toEqual([]);
		expect(c.grisees('hotels-de-ville')).toEqual([]);
		// Météo : sa source n'a pas de Couverture, la couche couvre toutes les communes et n'a pas de ligne sur la page.
		expect(c.grisees('meteo')).toEqual([]);
		expect(c.sources.map((s) => s.source.id)).not.toContain('open-meteo-prevision');
	});
});

describe('Couverture des conseils déclarés dans sources.json', () => {
	const conseils = SOURCES.filter((s) => s.conseil);
	const c = deduireCouverture({
		sources: SOURCES,
		etat: null,
		couches: [couche('conseils', conseils.map((s) => s.id))],
		communes: communesJ0,
		maintenant: MAINTENANT
	});
	const couvertes = (id: string) => communesJ0.filter((x) => c.mode(id, x.bfs) !== 'non_couvert').map((x) => x.bfs);

	it('donne à chaque conseil communal exactement sa commune, par API', () => {
		expect(couvertes('openparldata-5586')).toEqual([5586]);
		expect(couvertes('openparldata-5938')).toEqual([5938]);
		expect(c.mode('openparldata-5586', 5586)).toBe('api');
	});

	it("ne donne pas de Couverture au Grand Conseil, qui porte sur le canton", () => {
		expect(SOURCES.find((s) => s.id === 'openparldata-vd')?.couverture).toBeUndefined();
		expect(couvertes('openparldata-vd')).toEqual([]);
	});

	it('couvre Lausanne, Yverdon et les 46 communes scrapées couvertes, et grise toutes les autres communes', () => {
		expect(conseils.slice(0, 3).map((s) => s.id)).toEqual(['openparldata-vd', 'openparldata-5586', 'openparldata-5938']);
		expect(conseils).toHaveLength(3 + 19 + 27);
		expect(c.couvre('conseils', 5586)).toBe(true);
		expect(c.couvre('conseils', 5938)).toBe(true);
		expect(c.couvre('conseils', 5643)).toBe(true);
		expect(c.couvre('conseils', 5590)).toBe(false);
		expect(c.couvre('conseils', 5568)).toBe(false);
		expect(c.grisees('conseils')).toHaveLength(300 - 2 - 46);
	});
});

describe('tableau de la page Couverture : une colonne par couche', () => {
	const tous = Object.fromEntries(SOURCES.map((s) => [s.id, disponible]));
	const c = deduireCouverture({
		sources: SOURCES,
		etat: etat(tous),
		couches: COUCHES,
		communes: communesJ0,
		maintenant: MAINTENANT
	});
	const cellule = (couche: string, bfs: number, charge = true) => libelleCellule(c.cellule(couche, bfs), charge);

	it('a une colonne par couche qui a une Couverture, dans l’ordre du registre : Permis, Conseils, Routes et Trains', () => {
		expect(c.colonnes.map((x) => x.nom)).toEqual(['Permis', 'Conseils', 'Routes', 'Trains']);
	});

	it('donne pour Conseils la paire du conseil communal à Lausanne et à Yverdon, « Non couvert » à Bussigny', () => {
		expect(cellule('conseils', 5586)).toEqual(['API · disponible']);
		expect(cellule('conseils', 5938)).toEqual(['API · séances seulement · disponible']);
		expect(cellule('conseils', 5624)).toEqual(['Non couvert']);
	});

	describe('commune scrapée : son site est sondé par le cron, sans bloc sonde', () => {
		const site = sourceSite();
		const avecSite = (sources: Record<string, EtatSource>) =>
			deduireCouverture({
				sources: avecSources(SOURCES, site),
				etat: etat(sources),
				couches: COUCHES.map((x) => (x.id === 'conseils' ? { ...x, sources: [...new Set([...x.sources, site.id])] } : x)),
				communes: communesJ0,
				maintenant: MAINTENANT
			});

		it('donne « Scrapé · séances seulement · disponible » à une commune sondée avec succès', () => {
			const d = avecSite({ ...tous, 'site-5643': disponible });
			expect(libelleCellule(d.cellule('conseils', 5643))).toEqual(['Scrapé · séances seulement · disponible']);
		});

		it('dit depuis quand une commune dont la sonde échoue est en panne', () => {
			const panne: EtatSource = {
				etat: 'en_panne',
				depuis: '2026-10-12T05:17:00Z',
				derniere_sonde: '2026-10-12T05:47:00Z',
				dernier_succes: '2026-10-11T05:17:00Z',
				echecs_consecutifs: 2,
				motif: 'marqueur absent'
			};
			const d = avecSite({ ...tous, 'site-5643': panne });
			expect(libelleCellule(d.cellule('conseils', 5643))).toEqual([
				'Scrapé · séances seulement · en panne depuis le 12 oct., 7 h 17'
			]);
			// La fiche de sa plateforme, faute d'encart, dit ce que la sonde a mesuré.
			expect(d.plateformes[0].communes.find((x) => x.source.id === 'site-5643')?.sonde).toEqual(panne);
			// Une panne ne grise rien.
			expect(d.couvre('conseils', 5643)).toBe(true);
		});

		it("dit l'état inconnu d'une commune pas encore sondée", () => {
			const { 'site-5643': _, ...sansPreverenges } = tous;
			expect(libelleCellule(avecSite(sansPreverenges).cellule('conseils', 5643))).toEqual([
				'Scrapé · séances seulement · inconnu'
			]);
		});

		it("ne surveille pas une source communale sans conseil (commune non couverte d'une plateforme retenue)", () => {
			const d = deduireCouverture({
				sources: [sourceSite({ conseil: null })],
				etat: etat({}),
				couches: [couche('conseils', ['site-5643'])],
				communes: COMMUNES,
				maintenant: MAINTENANT
			});
			expect(d.etat('site-5643')).toEqual({ etat: 'non_surveillee' });
		});

		it.each([
			[['objets', 'seances'], 'Scrapé · disponible'],
			[['preavis', 'seances'], 'Scrapé · séances et préavis · disponible']
		] as const)('donne le niveau d’une commune scrapée seulement s’il manque quelque chose (%j)', (donne, cellule) => {
			const niveau = sourceSite({ conseil: { body_key: '5643', donne: [...donne] } });
			const d = deduireCouverture({
				sources: avecSources(SOURCES, niveau),
				etat: etat({ ...tous, 'site-5643': disponible }),
				couches: COUCHES.map((x) => (x.id === 'conseils' ? { ...x, sources: [...new Set([...x.sources, niveau.id])] } : x)),
				communes: communesJ0,
				maintenant: MAINTENANT
			});
			expect(libelleCellule(d.cellule('conseils', 5643))).toEqual([cellule]);
		});
	});

	describe('commune non couverte d’une plateforme retenue', () => {
		const d = (raison: RaisonNonCouvert = 'preavis_seuls') => {
			const nonCouverte = sourceNonCouverte(raison);
			return deduireCouverture({
				sources: avecSources(SOURCES, nonCouverte),
				etat: etat(tous),
				couches: COUCHES.map((x) => (x.id === 'conseils' ? { ...x, sources: [...new Set([...x.sources, nonCouverte.id])] } : x)),
				communes: communesJ0,
				maintenant: MAINTENANT
			});
		};

		it.each([
			['preavis_seuls', 'Non couvert · préavis seuls'],
			['rien_en_ligne', 'Non couvert · rien en ligne'],
			['demande_commune', 'Non couvert · à la demande de la commune'],
			['refus_robots', 'Non couvert · le site refuse les robots'],
			['nouveau_site', 'Non couvert · nouveau site pas encore lu'],
			['forme_non_lue', 'Non couvert · forme pas encore lue']
		] as const)('donne sa raison dans la cellule (%s), les autres restent « Non couvert »', (raison, libelle) => {
			expect(libelleCellule(d(raison).cellule('conseils', 5568))).toEqual([libelle]);
			expect(libelleCellule(d(raison).cellule('conseils', 5624))).toEqual(['Non couvert']);
		});

		it('ne couvre pas sa commune : elle est grisée au volet Conseils, et sans encart de source', () => {
			const c = d();
			expect(c.couvre('conseils', 5568)).toBe(false);
			expect(c.grisees('conseils')).toContain(5568);
			expect(c.grisees('conseils')).toHaveLength(300 - 2 - 46);
			expect(c.sources.map((s) => s.source.id)).not.toContain('site-5568');
		});
	});

	it('donne pour Permis la paire de la CAMAC partout', () => {
		expect(cellule('permis', 5586)).toEqual(['API · disponible']);
		expect(cellule('permis', 5624)).toEqual(['API · disponible']);
	});

	it('donne pour Routes la paire de la DGMR partout', () => {
		expect(cellule('routes', 5586)).toEqual(['API · disponible']);
		expect(cellule('routes', 5624)).toEqual(['API · disponible']);
	});

	it("liste chacune des sources qui couvrent la commune, et ne dit l'état qu'une fois chargé", () => {
		const d = deduireCouverture({
			sources: [source('ouest', { communes: [5586], mode: 'api' }), source('presse', { communes: 'canton', mode: 'scrape' })],
			etat: etat({ ouest: disponible }),
			couches: [couche('presse', ['ouest', 'presse'])],
			communes: COMMUNES,
			maintenant: MAINTENANT
		});
		expect(libelleCellule(d.cellule('presse', 5586))).toEqual(['API · disponible', 'Scrapé · inconnu']);
		expect(libelleCellule(d.cellule('presse', 5590))).toEqual(['Scrapé · inconnu']);
		expect(libelleCellule(d.cellule('presse', 5586), false)).toEqual(['API · …', 'Scrapé · …']);
	});
});

describe('encarts de la page Couverture : un par source', () => {
	const c = deduireCouverture({ sources: SOURCES, etat: null, couches: COUCHES, communes: communesJ0, maintenant: MAINTENANT });
	const encart = (id: string) => c.sources.find((s) => s.source.id === id)!;

	it('a un encart par source des couches Permis, Conseils, Routes et Trains, Grand Conseil compris', () => {
		// Les communes scrapées n'ont pas d'encart : elles sont dans la fiche de leur plateforme.
		expect(c.sources.map((s) => s.source.id)).toEqual([
			'camac-permis',
			'openparldata-vd',
			'openparldata-5586',
			'openparldata-5938',
			'dgmr-restrictions',
			'didok-gares',
			'transport-departs'
		]);
	});

	it('a les fiches i-web et Quicksite des communes déclarées dans sources.json, couvertes et non couvertes', () => {
		const d = deduireCouverture({
			sources: SOURCES,
			etat: null,
			couches: COUCHES,
			communes: communesJ0,
			plateformes: PLATEFORMES,
			maintenant: MAINTENANT
		});
		expect(d.plateformes.map((p) => libellePlateforme(p, false))).toEqual([
			'i-web : 19\u00a0communes couvertes, 9\u00a0non couvertes',
			'Quicksite : 27\u00a0communes couvertes, 11\u00a0non couvertes'
		]);
	});

	it('donne à l’encart de la DGMR tout le canton et sa ligne Limites', () => {
		expect(libelleCommunes(encart('dgmr-restrictions'), 300)).toBe('300\u00a0communes sur\u00a0300');
		expect(libelleLimites(encart('dgmr-restrictions').source)).toBe(
			'Publie surtout les routes cantonales ; les routes communales n’y figurent pas toujours.'
		);
	});

	it('dit « Porte sur le canton » pour une source sans Couverture, et le nombre de communes sinon', () => {
		expect(libelleCommunes(encart('openparldata-vd'), 300)).toBe('Porte sur le canton');
		expect(libelleCommunes(encart('openparldata-5586'), 300)).toBe('1\u00a0commune sur\u00a0300');
		expect(libelleCommunes(encart('camac-permis'), 300)).toBe('300\u00a0communes sur\u00a0300');
	});

	it('donne une ligne Limites à une source qui en déclare, et aucune sinon', () => {
		const limitee = { ...source('limitee', { communes: 'canton', mode: 'api' }), limites: 'surtout les rues principales' };
		expect(libelleLimites(limitee)).toBe('Publie surtout les rues principales.');
		expect(libelleLimites(source('entiere', { communes: 'canton', mode: 'api' }))).toBeNull();
	});

	it('reprend les limites de la DGMR déclarées dans sources.json, et aucune pour la CAMAC', () => {
		expect(libelleLimites(SOURCES.find((s) => s.id === 'dgmr-restrictions')!)).toBe(
			'Publie surtout les routes cantonales ; les routes communales n’y figurent pas toujours.'
		);
		expect(libelleLimites(SOURCES.find((s) => s.id === 'camac-permis')!)).toBeNull();
	});
});

describe('source DGMR déclarée dans sources.json', () => {
	const dgmr = SOURCES.find((s) => s.id === 'dgmr-restrictions')!;
	const c = deduireCouverture({
		sources: SOURCES,
		etat: etat({ 'dgmr-restrictions': disponible }),
		couches: [couche('routes', ['dgmr-restrictions'])],
		communes: communesJ0,
		maintenant: MAINTENANT
	});

	it('couvre le canton en mode API, sans griser aucune commune', () => {
		expect(dgmr.couverture).toEqual({ communes: 'canton', mode: 'api' });
		expect(libelleCellule(c.cellule('routes', 5586))).toEqual(['API · disponible']);
		expect(libelleCellule(c.cellule('routes', 5624))).toEqual(['API · disponible']);
		expect(c.grisees('routes')).toEqual([]);
	});

	it('ne change ni le mode ni l’état par ses limites', () => {
		const sans = deduireCouverture({
			sources: [{ ...dgmr, limites: null }],
			etat: etat({ 'dgmr-restrictions': disponible }),
			couches: [couche('routes', ['dgmr-restrictions'])],
			communes: communesJ0,
			maintenant: MAINTENANT
		});
		expect(c.paire('dgmr-restrictions', 5586)).toEqual(sans.paire('dgmr-restrictions', 5586));
		expect(c.sources).toHaveLength(1);
		expect(c.sources[0].communes).toBe(300);
	});
});

describe('fiche par plateforme de la page Couverture', () => {
	const IWEB: Plateforme = {
		id: 'i-web',
		nom: 'i-web',
		editeur: 'Innovative Web AG',
		variantes: [{ id: 'seances', marqueur: 'icmsTablePastSitzungen', niveaux: [['seances']] }]
	};
	const QUICKSITE: Plateforme = { ...IWEB, id: 'quicksite', nom: 'Quicksite', editeur: 'Quicksite AG' };
	const preverenges = sourceSite();
	const blonay = sourceSite({
		id: 'site-5892',
		nom: 'Conseil communal de Blonay - Saint-Légier (site de la commune)',
		nom_court: 'Site de Blonay - Saint-Légier',
		attribution: { ...preverenges.attribution, lien: 'https://www.blonay-saint-legier.ch/conseil-communal' },
		couverture: { communes: [5892], mode: 'scrape' },
		conseil: { body_key: '5892', donne: ['preavis', 'seances'] }
	});
	const sainteCroix = sourceNonCouverte('preavis_seuls');
	const aigle = sourceSite({
		id: 'site-5401',
		nom_court: 'Site d’Aigle',
		couverture: { communes: [5401], mode: 'scrape' },
		conseil: { body_key: '5401', donne: ['seances'] },
		site: { plateforme: 'quicksite', variante: 'seances', seances: 'https://www.aigle.ch/conseil' }
	});
	const panne: EtatSource = {
		etat: 'en_panne',
		depuis: '2026-10-12T05:17:00Z',
		derniere_sonde: '2026-10-12T05:47:00Z',
		dernier_succes: '2026-10-11T05:17:00Z',
		echecs_consecutifs: 2,
		motif: 'marqueur absent'
	};
	// Les sources réelles sans leurs communes scrapées, pour que la fiche ne compte que celles du test.
	const reelles = SOURCES.filter((x) => !x.site);
	const communes = (...s: Source[]) =>
		deduireCouverture({
			sources: [...reelles, ...s],
			etat: etat(Object.fromEntries([...reelles.map((x) => [x.id, disponible]), ['site-5643', panne], ['site-5892', disponible]])),
			couches: COUCHES.map((x) => (x.id === 'conseils' ? { ...x, sources: [...x.sources, ...s.map((y) => y.id)] } : x)),
			communes: communesJ0,
			plateformes: [IWEB, QUICKSITE],
			maintenant: MAINTENANT
		});
	const c = communes(preverenges, blonay, sainteCroix, aigle);
	const iweb = c.plateformes.find((p) => p.id === 'i-web')!;

	it('a une fiche par plateforme, dans l’ordre de la section plateformes', () => {
		expect(c.plateformes.map((p) => p.nom)).toEqual(['i-web', 'Quicksite']);
	});

	it('compte les communes couvertes, en panne et non couvertes : « i-web : 2 communes couvertes, 1 en panne »', () => {
		expect(libellePlateforme(iweb)).toBe('i-web : 2\u00a0communes couvertes, 1 en panne, 1\u00a0non couverte');
		expect(libellePlateforme(c.plateformes[1])).toBe('Quicksite : 1\u00a0commune couverte, aucune en panne');
		// Tant que l'état des sources n'est pas chargé, la fiche ne compte pas les pannes.
		expect(libellePlateforme(iweb, false)).toBe('i-web : 2\u00a0communes couvertes, 1\u00a0non couverte');
	});

	it('liste ses communes avec leur paire, leur dernière sonde et le lien vers leur site', () => {
		expect(iweb.communes.map((x) => [x.source.id, x.bfs, libelleCellule([x])[0]])).toEqual([
			['site-5643', 5643, 'Scrapé · séances seulement · en panne depuis le 12 oct., 7 h 17'],
			['site-5892', 5892, 'Scrapé · séances et préavis · disponible'],
			['site-5568', 5568, 'Non couvert · préavis seuls']
		]);
		expect(iweb.communes[0].sonde).toEqual(panne);
		expect(iweb.communes[2].sonde).toBeNull();
		expect(iweb.communes[1].source.attribution.lien).toBe('https://www.blonay-saint-legier.ch/conseil-communal');
	});

	it('mène à l’issue panne-source de la plateforme, par son nom, quand une commune est en panne', () => {
		const url = new URL(lienIssuePlateforme(iweb)!);
		expect(url.searchParams.get('q')).toBe('is:issue is:open label:panne-source in:title "Panne : i-web"');
		expect(lienIssuePlateforme(c.plateformes[1])).toBeNull();
		const quicksite = new URL(lienPannes(aigle, [IWEB, QUICKSITE]));
		expect(quicksite.searchParams.get('q')).toBe('is:issue is:open label:panne-source in:title "Panne : Quicksite"');
	});

	it('remplace l’encart de chaque commune scrapée ; les sources OpenParlData gardent le leur', () => {
		expect(c.sources.map((s) => s.source.id)).toEqual([
			'camac-permis',
			'openparldata-vd',
			'openparldata-5586',
			'openparldata-5938',
			'dgmr-restrictions',
			'didok-gares',
			'transport-departs'
		]);
	});

	it('n’a aucune fiche sans commune déclarée sur une plateforme', () => {
		expect(communes().plateformes).toEqual([]);
	});
});

describe("libellé d'une paire (source, commune)", () => {
	it('suit les formats « API · disponible », « Scrapé · en panne depuis le … » et « Non couvert »', () => {
		expect(libellePaire({ mode: 'api', etat: { etat: 'disponible' } })).toBe('API · disponible');
		// 12 h UTC = 14 h à Lausanne en octobre (heure d'été).
		expect(libellePaire({ mode: 'scrape', etat: { etat: 'en_panne', depuis: '2026-10-12T12:00:00Z' } })).toBe(
			'Scrapé · en panne depuis le 12 oct., 14 h'
		);
		expect(libellePaire({ mode: 'non_couvert', etat: null })).toBe('Non couvert');
	});

	it('nomme chacun des autres états, et donne les minutes de la panne quand il y en a', () => {
		expect(libelleEtat({ etat: 'en_panne', depuis: '2026-12-01T07:47:00Z' })).toBe('en panne depuis le 1 déc., 8 h 47');
		expect(libelleEtat({ etat: 'en_panne', depuis: null })).toBe('en panne');
		expect(libelleEtat({ etat: 'surveillance_interrompue' })).toBe('surveillance interrompue');
		expect(libelleEtat({ etat: 'non_surveillee' })).toBe('non surveillée');
		expect(libelleEtat({ etat: 'inconnu' })).toBe('inconnu');
	});

	it('ne coupe pas l’heure en fin de ligne : espaces insécables autour du « h »', () => {
		expect(dateHeure('2026-12-01T07:47:00Z')).toBe('1 déc., 8\u00a0h\u00a047');
		expect(dateHeure('2026-10-12T12:05:00Z')).toBe('12 oct., 14\u00a0h\u00a005');
		expect(dateHeure('2026-10-12T12:00:00Z')).toBe('12 oct., 14\u00a0h');
	});
});

describe("chargement de l'état des sources", () => {
	const reponse = (corps: unknown, status = 200) =>
		new Response(typeof corps === 'string' ? corps : JSON.stringify(corps), { status });

	it('lit etat-sources.json à la base du dépôt de données', async () => {
		const demandes: string[] = [];
		const f = async (url: RequestInfo | URL) => (demandes.push(String(url)), reponse(etat({ camac: disponible })));
		expect(await chargerEtatSources(f, 'https://donnees.exemple')).toEqual(etat({ camac: disponible }));
		expect(demandes).toEqual(['https://donnees.exemple/etat-sources.json']);
	});

	it("mène aux issues panne-source ouvertes de la source, dans le dépôt de données", () => {
		const url = new URL(lienPannes(source('camac', { communes: 'canton', mode: 'api' })));
		expect(url.origin + url.pathname).toBe('https://github.com/Louni-M/vigie-vaud-donnees/issues');
		expect(url.searchParams.get('q')).toBe('is:issue is:open label:panne-source in:title "Panne : Source camac"');
	});

	it("mène à l'issue panne-source de sa plateforme pour une commune scrapée", () => {
		const url = new URL(lienPannes(sourceSite()));
		expect(url.searchParams.get('q')).toBe('is:issue is:open label:panne-source in:title "Panne : i-web"');
	});

	it('rejette si le fichier est absent, illisible, injoignable ou d’une version inconnue, pour être relu', async () => {
		await expect(chargerEtatSources(async () => reponse('Not found', 404), 'https://d')).rejects.toThrow('HTTP 404');
		await expect(chargerEtatSources(async () => reponse('Erreur', 503), 'https://d')).rejects.toThrow('HTTP 503');
		await expect(chargerEtatSources(async () => reponse('{', 200), 'https://d')).rejects.toThrow();
		await expect(chargerEtatSources(() => Promise.reject(new TypeError('réseau')), 'https://d')).rejects.toThrow('réseau');
		await expect(chargerEtatSources(async () => reponse({ version: 2 }), 'https://d')).rejects.toThrow('version');
	});

	it('rejette quand le dépôt de données ne répond pas à temps', async () => {
		const delai = delaiExpire();
		try {
			await expect(chargerEtatSources(sansReponse, 'https://d')).rejects.toSatisfy(delaiDepasse);
			expect(delai).toHaveBeenCalledWith(20_000);
		} finally {
			vi.restoreAllMocks();
		}
	});

	it('relit le fichier sans se fier au cache du navigateur', async () => {
		const f = vi.fn(async (_e: RequestInfo | URL, _i?: RequestInit) => reponse(etat({ camac: disponible })));
		await chargerEtatSources(f, 'https://d');
		expect(f).toHaveBeenCalledWith('https://d/etat-sources.json', expect.objectContaining({ cache: 'no-cache' }));
	});
});

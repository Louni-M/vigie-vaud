import { afterEach, describe, expect, it } from 'vitest';
import { flushSync } from 'svelte';
import { cadreAutourDe } from './cadrage.js';
import { creerRegistre, type Registre, type VueCarte } from './registre.svelte.js';
import type { CoucheInscrite, Lieu, Rubrique } from './types.js';
import { SOMMAIRE } from './url.js';
import { LUTRY, PULLY } from '#tests/faux-canton.js';
import { creerFauxNavigateur, tache, type FauxNavigateur } from '#tests/faux-navigateur.svelte.js';

/*
 * Le registre par scénarios, sans navigateur ni SvelteKit : un faux navigateur tient l'historique, une fausse carte
 * note ce qu'on lui demande.
 */

/** Un dossier de Pully, avec sa position. */
const DOSSIER = { couche: 'permis', element: '1' };
const POSITION: [number, number] = [6.67, 46.5];
const LIEUX: Record<string, Lieu> = {
	'1': { fiches: [{ commune: 'pully' }], position: POSITION },
	'2': { fiches: [{ commune: 'pully' }], position: POSITION }
};

const composant = async () => ({ default: (() => {}) as never });

const rubrique = (id: string, champs: Partial<Rubrique> = {}): Rubrique => ({
	id,
	nom: id,
	phrase: '',
	rang: 0,
	unite: { un: '', plusieurs: '' },
	portee: 'zone',
	compteur: () => Promise.reject(new Error('non chargé')),
	...champs
});

/**
 * Trois couches à onglet, chacune avec sa rubrique : Permis (ses dossiers, `?d=`), Conseils, qui déclare aussi la
 * fiche du Grand Conseil et sa rubrique, et Routes.
 */
const COUCHES: CoucheInscrite[] = [
	{
		id: 'permis',
		nom: 'Permis',
		sources: [],
		permanente: false,
		cleElement: 'd',
		localiser: async (element) => LIEUX[element] ?? null,
		introuvable: (element) => `Aucun dossier n° ${element}.`,
		rubriques: [rubrique('permis')],
		composants: { Carte: composant, Volet: composant, Onglet: composant, Fiche: composant }
	},
	{
		id: 'conseils',
		nom: 'Conseils',
		sources: [],
		permanente: false,
		fiche: {
			id: 'grand-conseil',
			chemin: '/grand-conseil',
			nom: 'Grand Conseil',
			sousTitre: '',
			description: '',
			position: [6.63, 46.52]
		},
		rubriques: [rubrique('conseils'), rubrique('grand-conseil', { fiche: 'grand-conseil' })],
		composants: { Carte: composant, Volet: composant, Onglet: composant }
	},
	{
		id: 'routes',
		nom: 'Routes',
		sources: [],
		permanente: false,
		rubriques: [rubrique('routes')],
		composants: { Carte: composant, Volet: composant, Onglet: composant }
	}
];

/** Une carte qui note les mouvements demandés par le registre. */
function fausseCarte() {
	const mouvements: unknown[] = [];
	const carte: VueCarte = {
		aller: (c, anime) => void mouvements.push({ aller: c, anime }),
		voler: (lon, lat, zoom) => void mouvements.push({ voler: [lon, lat], zoom }),
		vueCanton: () => void mouvements.push('canton'),
		cadrer: (emprise, anime) => void mouvements.push({ cadrer: emprise, anime })
	};
	return { carte, mouvements };
}

const fins: (() => void)[] = [];
afterEach(() => fins.splice(0).forEach((f) => f()));

/** Laisse aboutir navigations, localisations et effets. */
async function calme() {
	for (let i = 0; i < 10; i++) {
		flushSync();
		await tache();
	}
	flushSync();
}

interface Site {
	nav: FauxNavigateur;
	registre: Registre;
	mouvements: unknown[];
}

/** Arrive sur le site à `adresse`, sur bureau ou sur téléphone : la coquille crée le registre et le branche. */
async function arriver(adresse: string, { telephone = false } = {}): Promise<Site> {
	const nav = creerFauxNavigateur(adresse);
	const { carte, mouvements } = fausseCarte();
	let registre!: Registre;
	fins.push(
		$effect.root(() => {
			registre = creerRegistre(COUCHES, () => [PULLY, LUTRY], nav.navigateur);
			registre.brancherAdresse(
				() => carte,
				() => telephone
			);
		})
	);
	// SvelteKit appelle `afterNavigate` au montage de la coquille, une fois ses effets lancés.
	flushSync();
	nav.monter();
	await calme();
	return { nav, registre, mouvements };
}

describe('ouvrir un lien partagé', () => {
	it('mène le dossier de la carte seule à la fiche de sa commune, sans nouvelle entrée, et y va d’un saut', async () => {
		const { nav, registre, mouvements } = await arriver('/?d=1');

		expect(nav.historique).toEqual(['/commune/pully?d=1']);
		expect(registre.fiche).toEqual({ commune: 'pully' });
		expect(registre.ouvert).toEqual(DOSSIER);
		expect(registre.panneau).toBe('permis');
		expect(mouvements).toEqual([{ aller: { lon: 6.67, lat: 46.5, zoom: 16 }, anime: false }]);
	});

	it('retire le dossier introuvable de l’adresse, et le dit près de la recherche', async () => {
		const { nav, registre } = await arriver('/commune/lutry?d=404&volet=permis');

		expect(nav.historique).toEqual(['/commune/lutry?volet=permis']);
		expect(registre.fiche).toEqual({ commune: 'lutry' });
		expect(registre.ouvert).toBeNull();
		expect(registre.avis).toBe('Aucun dossier n° 404.');
		expect(registre.panneau).toBe('permis');
	});

	it('rétablit la vue partagée, qui l’emporte sur la fiche', async () => {
		const { nav, registre, mouvements } = await arriver('/commune/pully?vue=46.50000,6.60000,13.00');

		expect(nav.historique).toEqual(['/commune/pully?vue=46.50000,6.60000,13.00']);
		expect(registre.fiche).toEqual({ commune: 'pully' });
		expect(mouvements).toEqual([{ aller: { lat: 46.5, lon: 6.6, zoom: 13 }, anime: false }]);
	});
});

describe('précédent et suivant du navigateur', () => {
	it('referment puis rouvrent le dossier ouvert dans la fiche, et la carte revient au canton', async () => {
		const { nav, registre, mouvements } = await arriver('/');
		registre.ouvrir({ commune: 'pully' });
		await calme();
		registre.ouvrir(DOSSIER);
		await calme();
		expect(nav.historique).toEqual(['/', '/commune/pully', '/commune/pully?d=1&volet=sommaire']);
		mouvements.length = 0;

		await nav.precedent();
		await calme();
		expect(nav.adresse).toBe('/commune/pully');
		expect(registre.fiche).toEqual({ commune: 'pully' });
		expect(registre.ouvert).toBeNull();
		expect(mouvements).toEqual([]);

		await nav.suivant();
		await calme();
		expect(nav.adresse).toBe('/commune/pully?d=1&volet=sommaire');
		expect(registre.ouvert).toEqual(DOSSIER);
		expect(mouvements).toEqual([{ voler: POSITION, zoom: 16 }]);

		await nav.precedent();
		await nav.precedent();
		await calme();
		expect(nav.adresse).toBe('/');
		expect(registre.fiche).toBeNull();
		expect(registre.ouvert).toBeNull();
		expect(mouvements.at(-1)).toBe('canton');
		expect(nav.historique).toEqual(['/', '/commune/pully', '/commune/pully?d=1&volet=sommaire']);
	});

	it('rétablissent la rubrique ouverte : elle entre dans l’historique, et la vue de la carte non', async () => {
		const { nav, registre } = await arriver('/');
		expect(registre.panneau).toBe(SOMMAIRE);
		registre.deplacement([6.5, 46.4, 6.8, 46.6], { lat: 46.5, lon: 6.65, zoom: 12 }, false);
		await calme();
		registre.panneau = 'routes';
		await calme();
		expect(nav.historique).toEqual(['/?vue=46.50000,6.65000,12.00', '/?vue=46.50000,6.65000,12.00&volet=routes']);

		await nav.precedent();
		await calme();
		expect(registre.panneau).toBe(SOMMAIRE);
		await nav.suivant();
		await calme();
		expect(registre.panneau).toBe('routes');
	});
});

describe('de la carte à une fiche commune, et retour', () => {
	const VUE = { lat: 46.5, lon: 6.65, zoom: 12 };

	it('ouvre la fiche dans une nouvelle entrée, cadrée sur la commune autour de son hôtel de ville ; le retour rend la vue de la carte', async () => {
		const { nav, registre, mouvements } = await arriver('/');
		registre.deplacement([6.5, 46.4, 6.8, 46.6], VUE, false);
		await calme();

		registre.ouvrir({ commune: 'pully' });
		await calme();
		expect(nav.historique).toEqual(['/?vue=46.50000,6.65000,12.00', '/commune/pully']);
		expect(registre.fiche).toEqual({ commune: 'pully' });
		expect(registre.commune).toBe(PULLY);
		expect(registre.titre).not.toBeNull();
		expect(mouvements).toEqual([{ cadrer: cadreAutourDe(PULLY.cadre, PULLY.hotel), anime: true }]);

		await nav.precedent();
		await calme();
		expect(nav.adresse).toBe('/?vue=46.50000,6.65000,12.00');
		expect(registre.fiche).toBeNull();
		expect(registre.titre).toBeNull();
		expect(mouvements.at(-1)).toEqual({ aller: VUE, anime: true });
	});

	it('ferme la fiche vers la carte seule, dans une nouvelle entrée, en gardant la vue', async () => {
		const { nav, registre } = await arriver('/commune/pully');
		registre.deplacement([6.6, 46.45, 6.7, 46.55], VUE, false);
		await calme();

		registre.fermerFiche();
		await calme();
		expect(nav.historique).toEqual(['/commune/pully?vue=46.50000,6.65000,12.00', '/?vue=46.50000,6.65000,12.00']);
		expect(registre.fiche).toBeNull();
	});

	it('ouvre la fiche propre d’une couche à son chemin', async () => {
		const { nav, registre, mouvements } = await arriver('/');
		registre.ouvrir({ fiche: 'grand-conseil' });
		await calme();

		expect(nav.historique).toEqual(['/', '/grand-conseil']);
		expect(registre.fiche).toEqual({ fiche: 'grand-conseil' });
		expect(registre.propre?.fiche.nom).toBe('Grand Conseil');
		expect(mouvements).toEqual([{ voler: [6.63, 46.52], zoom: 16 }]);
	});

	it('ferme un dossier ouvert dans la fiche par un retour arrière', async () => {
		const { nav, registre } = await arriver('/commune/pully');
		registre.ouvrir(DOSSIER);
		await calme();
		expect(nav.historique).toEqual(['/commune/pully', '/commune/pully?d=1&volet=sommaire']);

		registre.fermer();
		await calme();
		expect(nav.index).toBe(0);
		expect(nav.adresse).toBe('/commune/pully');
		expect(registre.ouvert).toBeNull();
	});

	it('ferme un dossier ouvert depuis la carte seule en remplaçant l’adresse : le retour arrière quitterait la fiche', async () => {
		const { nav, registre } = await arriver('/');
		registre.ouvrir(DOSSIER);
		await calme();
		expect(nav.historique).toEqual(['/', '/commune/pully?d=1&volet=sommaire']);
		expect(nav.etat).toEqual({ element: { depuis: null } });

		registre.fermer();
		await calme();
		expect(nav.historique).toEqual(['/', '/commune/pully']);
		expect(registre.fiche).toEqual({ commune: 'pully' });
		expect(registre.ouvert).toBeNull();
	});

	it('remonte aussi les entrées poussées par-dessus le dossier, et garde la rubrique ouverte depuis', async () => {
		const { nav, registre } = await arriver('/commune/pully');
		registre.ouvrir(DOSSIER);
		await calme();
		// La rubrique de la couche du dossier : il reste ouvert, et l'entrée est poussée par-dessus la sienne.
		registre.panneau = 'permis';
		await calme();
		expect(nav.historique).toEqual([
			'/commune/pully',
			'/commune/pully?d=1&volet=sommaire',
			'/commune/pully?d=1'
		]);

		registre.fermer();
		await calme();
		expect(nav.index).toBe(0);
		expect(nav.adresse).toBe('/commune/pully?volet=permis');
		expect(registre.ouvert).toBeNull();
		expect(registre.panneau).toBe('permis');
	});

	it('le suivant vers la rubrique qui avait fermé le dossier cadre la commune, comme à l’aller', async () => {
		const { nav, registre, mouvements } = await arriver('/commune/pully');
		registre.ouvrir(DOSSIER);
		await calme();
		registre.panneau = 'conseils';
		await calme();
		await nav.precedent();
		await calme();
		expect(registre.ouvert).toEqual(DOSSIER);
		mouvements.length = 0;
		await nav.suivant();
		await calme();
		expect(registre.ouvert).toBeNull();
		expect(registre.dessinee).toBe('conseils');
		expect(mouvements).toEqual([{ cadrer: cadreAutourDe(PULLY.cadre, PULLY.hotel), anime: true }]);
	});

	it.each([
		['/commune/pully?d=1&volet=conseils', 'permis'],
		['/commune/pully?volet=routes&onglet=conseils', 'conseils'],
		['/commune/pully?d=1&volet=sommaire', SOMMAIRE],
		['/grand-conseil?volet=routes', SOMMAIRE]
	])('une adresse qui met deux sujets à l’écran (%s) ouvre la rubrique du sujet de la fiche', async (adresse, attendu) => {
		const { registre } = await arriver(adresse);
		await calme();
		expect(registre.panneau).toBe(attendu);
	});

	it('un onglet qui ferme le dossier, le sommaire à gauche, pousse une entrée et cadre la commune', async () => {
		const { nav, registre, mouvements } = await arriver('/commune/pully?volet=sommaire');
		registre.ouvrir(DOSSIER);
		await calme();
		const avant = nav.historique.length;
		mouvements.length = 0;
		registre.choisirOnglet('conseils', true);
		await calme();
		expect(registre.panneau).toBe(SOMMAIRE);
		expect(registre.ouvert).toBeNull();
		expect(registre.dessinee).toBe('conseils');
		expect(nav.historique.length).toBe(avant + 1);
		expect(nav.adresse).not.toMatch(/vue=/);
		expect(mouvements).toEqual([{ cadrer: cadreAutourDe(PULLY.cadre, PULLY.hotel), anime: true }]);
		await nav.precedent();
		await calme();
		expect(registre.ouvert).toEqual(DOSSIER);
	});

	it('les flèches qui parcourent les onglets font suivre la rubrique sans pousser d’entrée', async () => {
		const { nav, registre } = await arriver('/commune/pully?volet=routes');
		const avant = nav.historique.length;
		registre.choisirOnglet('conseils', false, true);
		await calme();
		registre.choisirOnglet('permis', false, true);
		await calme();
		expect(registre.panneau).toBe('permis');
		expect(nav.historique.length).toBe(avant);
	});

	it('fermer un autre élément, ouvert après le sujet choisi, ne recadre pas la commune', async () => {
		const { registre, mouvements } = await arriver('/commune/pully');
		registre.ouvrir(DOSSIER);
		await calme();
		registre.panneau = 'conseils';
		await calme();
		registre.ouvrir({ couche: 'permis', element: '2' });
		await calme();
		mouvements.length = 0;
		registre.fermer();
		await calme();
		expect(registre.ouvert).toBeNull();
		expect(mouvements).toEqual([]);
	});

	it('le suivant vers le sujet qui avait fermé le dossier ne laisse pas son zoom à l’adresse', async () => {
		const { nav, registre } = await arriver('/commune/pully?volet=permis');
		registre.ouvrir(DOSSIER);
		await calme();
		registre.panneau = 'conseils';
		await calme();
		await nav.precedent();
		await calme();
		await nav.suivant();
		await calme();
		expect(nav.adresse).not.toMatch(/vue=/);
	});

	it('un onglet qui fait suivre la rubrique pousse une entrée, et ferme le dossier comme elle', async () => {
		const { nav, registre } = await arriver('/commune/pully?volet=permis');
		registre.ouvrir(DOSSIER);
		await calme();
		const avant = nav.historique.length;
		registre.choisirOnglet('routes', true);
		await calme();
		expect(registre.panneau).toBe('routes');
		expect(registre.ouvert).toBeNull();
		expect(nav.historique.length).toBe(avant + 1);
		await nav.precedent();
		await calme();
		expect(registre.ouvert).toEqual(DOSSIER);
		expect(registre.panneau).toBe('permis');
	});

	it('la fiche du Grand Conseil ouverte depuis une rubrique à volet ramène le sommaire, dans la même entrée', async () => {
		const { nav, registre } = await arriver('/commune/pully?volet=routes');
		const avant = nav.historique.length;
		registre.ouvrir({ fiche: 'grand-conseil' });
		await calme();
		expect(registre.fiche).toEqual({ fiche: 'grand-conseil' });
		expect(registre.panneau).toBe(SOMMAIRE);
		expect(nav.historique.length).toBe(avant + 1);
		await nav.precedent();
		await calme();
		expect(registre.panneau).toBe('routes');
	});

	it('une rubrique à volet ferme la fiche du Grand Conseil, et la carte revient au canton', async () => {
		const { nav, registre, mouvements } = await arriver('/grand-conseil');
		mouvements.length = 0;
		registre.panneau = 'routes';
		await calme();
		expect(registre.fiche).toBeNull();
		expect(registre.panneau).toBe('routes');
		expect(registre.dessinee).toBe('routes');
		expect(nav.adresse).toBe('/?volet=routes');
		expect(mouvements).toEqual(['canton']);
		// Le sommaire, lui, la laisse ouverte.
		const gc = await arriver('/grand-conseil?volet=routes');
		gc.registre.panneau = SOMMAIRE;
		await calme();
		expect(gc.registre.fiche).toEqual({ fiche: 'grand-conseil' });
	});

	it('une rubrique d’une autre couche ferme le dossier, dans une entrée que le précédent défait', async () => {
		const { nav, registre } = await arriver('/commune/pully');
		registre.ouvrir(DOSSIER);
		await calme();
		registre.panneau = 'conseils';
		await calme();
		expect(registre.ouvert).toBeNull();
		expect(registre.ongletCourant).toBe('conseils');
		expect(registre.dessinee).toBe('conseils');
		expect(nav.historique).toEqual([
			'/commune/pully',
			'/commune/pully?d=1&volet=sommaire',
			'/commune/pully?volet=conseils&onglet=conseils'
		]);

		await nav.precedent();
		await calme();
		expect(registre.ouvert).toEqual(DOSSIER);
		expect(registre.ongletCourant).toBe('permis');
		expect(registre.panneau).toBe(SOMMAIRE);
	});
});

describe('le lien d’une rubrique mène où mène son clic', () => {
	it.each([
		['/commune/pully?onglet=conseils', 'routes'],
		['/commune/pully?d=1&volet=sommaire', 'routes'],
		['/commune/pully?d=1', SOMMAIRE],
		['/commune/pully?volet=routes&onglet=routes', SOMMAIRE],
		['/grand-conseil', 'routes'],
		['/', 'conseils']
	])('depuis %s vers %s', async (depart, id) => {
		const { nav, registre } = await arriver(depart);
		const lien = registre.adressePanneau(id);
		registre.panneau = id;
		await calme();
		expect(nav.adresse).toBe(lien);
		// Ouvert dans un nouvel onglet, le lien montre la même rubrique, et son adresse n'est pas réécrite.
		const copie = await arriver(lien);
		expect(copie.registre.panneau).toBe(id);
		expect(copie.nav.adresse).toBe(lien);
	});

	it('sans le zoom de l’élément que la rubrique ferme', async () => {
		const { registre } = await arriver('/commune/pully?d=1&volet=sommaire');
		registre.deplacement([6.6, 46.45, 6.7, 46.55], { lat: 46.5, lon: 6.67, zoom: 16 }, false);
		expect(registre.adressePanneau('routes')).toBe('/commune/pully?volet=routes&onglet=routes');
	});
});

describe('le dernier choix l’emporte sur un élément encore cherché', () => {
	const localiser = COUCHES[0].localiser;
	afterEach(() => void (COUCHES[0].localiser = localiser));

	/** Un dossier de Pully, dont la réponse se fait attendre. */
	async function enAttente(adresse: string) {
		let repondre!: (l: Lieu) => void;
		COUCHES[0].localiser = () => new Promise((r) => (repondre = r));
		const site = await arriver(adresse);
		site.registre.ouvrir(DOSSIER, { rubrique: true });
		await calme();
		return { ...site, repondre: () => repondre(LIEUX['1']) };
	}

	it('une commune choisie ensuite reste ouverte', async () => {
		const { nav, registre, repondre } = await enAttente('/');
		registre.ouvrir({ commune: 'lutry' });
		await calme();
		repondre();
		await calme();
		expect(nav.historique).toEqual(['/', '/commune/lutry']);
		expect(registre.ouvert).toBeNull();
	});

	it('une rubrique, un onglet, une fiche fermée ou un retour aussi', async () => {
		const choix: [string, (s: Site) => unknown][] = [
			['/', (s) => (s.registre.panneau = 'routes')],
			['/commune/lutry', (s) => s.registre.choisirOnglet('conseils', false)],
			['/commune/lutry', (s) => s.registre.fermerFiche()],
			['/', (s) => s.registre.nouveauChoix()]
		];
		for (const [adresse, choisir] of choix) {
			const site = await enAttente(adresse);
			choisir(site);
			await calme();
			const avant = site.nav.adresse;
			site.repondre();
			await calme();
			expect(site.registre.ouvert).toBeNull();
			expect(site.nav.adresse).toBe(avant);
		}
	});

	it('mais revenir au sommaire ne choisit pas de sujet : le dossier s’ouvre', async () => {
		const { registre, repondre } = await enAttente('/?volet=routes');
		registre.panneau = SOMMAIRE;
		await calme();
		repondre();
		await calme();
		expect(registre.ouvert).toEqual(DOSSIER);
	});
});

describe('choisir la fiche déjà ouverte', () => {
	it('ferme le dossier, dans une entrée que le précédent défait, et cadre la commune', async () => {
		const { nav, registre, mouvements } = await arriver('/commune/pully?d=1');
		mouvements.length = 0;
		registre.ouvrir({ commune: 'pully' });
		await calme();
		expect(registre.ouvert).toBeNull();
		expect(nav.historique).toEqual(['/commune/pully?d=1', '/commune/pully?volet=permis']);
		expect(mouvements).toEqual([{ cadrer: cadreAutourDe(PULLY.cadre, PULLY.hotel), anime: true }]);

		await nav.precedent();
		await calme();
		expect(registre.ouvert).toEqual(DOSSIER);
	});

	it('sans élément ouvert, la cadre seulement', async () => {
		const { nav, registre, mouvements } = await arriver('/commune/pully');
		mouvements.length = 0;
		registre.ouvrir({ commune: 'pully' });
		await calme();
		expect(nav.historique).toEqual(['/commune/pully']);
		expect(mouvements).toHaveLength(1);
	});

	it('sur téléphone, depuis le panneau, montre la vue Fiche', async () => {
		const { registre } = await arriver('/commune/pully?affichage=panneau', { telephone: true });
		registre.ouvrir({ commune: 'pully' });
		await calme();
		expect(registre.affichage).toBe('fiche');
	});
});

describe('la position de l’appareil n’entre pas dans l’adresse', () => {
	const ZONE: [number, number, number, number] = [6.6, 46.45, 6.7, 46.55];
	const POSITION_APPAREIL = { lon: 6.66432, lat: 46.51234 };

	it('ni à l’arrivée sur elle, ni après un zoom du visiteur, qui garde le même centre', async () => {
		const { nav, registre } = await arriver('/');
		registre.positionPrivee(POSITION_APPAREIL);
		registre.deplacement(ZONE, { ...POSITION_APPAREIL, zoom: 15 }, true);
		await calme();
		expect(nav.adresse).toBe('/');
		registre.deplacement(ZONE, { ...POSITION_APPAREIL, zoom: 16 }, false);
		await calme();
		expect(nav.adresse).toBe('/');
		// À une centaine de mètres, la vue dirait encore où il est.
		registre.deplacement(ZONE, { lon: 6.6656, lat: 46.5125, zoom: 16 }, false);
		await calme();
		expect(nav.adresse).toBe('/');
	});

	it('ni une vue que l’arrondi de l’adresse ramènerait à moins de 200 m', async () => {
		const { nav, registre } = await arriver('/');
		registre.positionPrivee({ lon: 6.5, lat: 46.500004 });
		registre.deplacement(ZONE, { lon: 6.5, lat: 46.501801, zoom: 15 }, false);
		await calme();
		expect(nav.adresse).toBe('/');
	});

	it('la carte déplacée plus loin, la vue est de nouveau un choix du visiteur', async () => {
		const { nav, registre } = await arriver('/');
		registre.positionPrivee(POSITION_APPAREIL);
		registre.deplacement(ZONE, { lon: 6.67, lat: 46.515, zoom: 15 }, false);
		await calme();
		expect(nav.adresse).toBe('/?vue=46.51500,6.67000,15.00');
	});

	it('fermer la fiche ne l’écrit pas non plus, et ne bouge pas la carte', async () => {
		const { nav, registre, mouvements } = await arriver('/commune/pully');
		registre.positionPrivee(POSITION_APPAREIL);
		registre.deplacement(ZONE, { ...POSITION_APPAREIL, zoom: 15 }, true);
		await calme();
		mouvements.length = 0;
		registre.fermerFiche();
		await calme();
		expect(nav.historique).toEqual(['/commune/pully', '/']);
		expect(mouvements).toEqual([]);
	});

	it('une adresse choisie ensuite au même endroit s’y écrit : le visiteur l’a nommée', async () => {
		const { nav, registre } = await arriver('/');
		registre.positionPrivee(POSITION_APPAREIL);
		registre.positionPrivee(null);
		registre.deplacement(ZONE, { ...POSITION_APPAREIL, zoom: 16 }, false);
		await calme();
		expect(nav.adresse).toBe('/?vue=46.51234,6.66432,16.00');
	});
});

describe('sans carte', () => {
	it('les comptes portent sur la zone donnée, et la vue de l’adresse reste', async () => {
		const { nav, registre } = await arriver('/?vue=46.50000,6.65000,12.00');
		registre.sansCarte([5.9, 46.18, 7.25, 46.99]);
		await calme();
		expect(registre.zone).toEqual([5.9, 46.18, 7.25, 46.99]);
		expect(nav.adresse).toBe('/?vue=46.50000,6.65000,12.00');
	});
});

describe('panneau : le sommaire ou une rubrique', () => {
	it('ouvre la rubrique que nomme une ancienne adresse de volet, et le sommaire pour les autres', async () => {
		expect((await arriver('/?volet=routes')).registre.panneau).toBe('routes');
		expect((await arriver('/?volet=conseils')).registre.panneau).toBe('conseils');
		for (const volet of ['fil', 'hotels-de-ville', '', 'inconnu'])
			expect((await arriver(`/?volet=${volet}`)).registre.panneau).toBe(SOMMAIRE);
	});

	it('n’écrit plus couches= : une ancienne adresse à couches= donne le sommaire', async () => {
		const { nav, registre } = await arriver('/?couches=routes');
		expect(registre.panneau).toBe(SOMMAIRE);
		expect(registre.dessinee).toBeNull();
		registre.panneau = 'routes';
		await calme();
		expect(nav.adresse).toBe('/?volet=routes');
	});

	it('garde le sommaire d’un dossier ouvert depuis le sommaire, au rechargement', async () => {
		const { registre } = await arriver('/commune/pully?d=1&volet=sommaire');
		expect(registre.ouvert).toEqual(DOSSIER);
		expect(registre.panneau).toBe(SOMMAIRE);
	});

	it('ouvre un élément cherché dans sa rubrique, en une seule entrée que le retour défait', async () => {
		const { nav, registre } = await arriver('/');
		registre.ouvrir(DOSSIER, { rubrique: true });
		await calme();
		expect(nav.historique).toEqual(['/', '/commune/pully?d=1']);
		expect(registre.panneau).toBe('permis');

		await nav.precedent();
		await calme();
		expect(nav.adresse).toBe('/');
		expect(registre.panneau).toBe(SOMMAIRE);
	});

	it('laisse le panneau tel quel quand l’élément cherché est introuvable', async () => {
		const { nav, registre } = await arriver('/');
		registre.ouvrir({ couche: 'permis', element: '404' }, { rubrique: true });
		await calme();
		expect(registre.avis).toBe('Aucun dossier n° 404.');
		expect(registre.panneau).toBe(SOMMAIRE);
		expect(nav.historique).toEqual(['/']);
	});

	it('reste sur le sommaire à la fiche du Grand Conseil, dont la rubrique n’a pas de volet', async () => {
		const { registre } = await arriver('/grand-conseil');
		expect(registre.panneau).toBe(SOMMAIRE);
	});
});

describe('couche dessinée', () => {
	// Les hôtels de ville, couche permanente, sont dessinés au-dessus : quand la couche dessinée réclame ses éléments
	// (Trains, ses Gares), ils s'estompent et lui cèdent les points qu'elle réclame, et seulement ceux-là.
	it('réclame ses points : les autres couches les lui cèdent et s’estompent, tant qu’elle est dessinée', async () => {
		const { registre } = await arriver('/?volet=routes');
		const routes = registre.contexte(COUCHES[2]);
		const permis = registre.contexte(COUCHES[0]);
		flushSync();
		const pres: [number, number] = [10, 10];
		routes.reclamer(([x, y]) => Math.hypot(x - pres[0], y - pres[1]) <= 10);
		flushSync();
		expect(permis.estompee).toBe(true);
		expect(permis.cede(pres)).toBe(true);
		expect(permis.cede([100, 100])).toBe(false);
		expect(routes.estompee).toBe(false);
		expect(routes.cede(pres)).toBe(false);
		expect(permis.sujet).toBe('routes');
		expect(routes.sujet).toBeNull();

		registre.panneau = 'permis';
		flushSync();
		expect(permis.estompee).toBe(false);
		expect(permis.cede(pres)).toBe(false);

		registre.panneau = 'routes';
		routes.reclamer(null);
		flushSync();
		expect(permis.estompee).toBe(false);
		expect(permis.cede(pres)).toBe(false);
	});

	it('aucune au sommaire, celle de la rubrique ouverte ensuite', async () => {
		const { registre } = await arriver('/');
		expect(registre.dessinee).toBeNull();
		registre.panneau = 'permis';
		expect(registre.dessinee).toBe('permis');
		registre.panneau = SOMMAIRE;
		registre.panneau = 'routes';
		expect(registre.dessinee).toBe('routes');
	});

	it('le dernier sujet choisi : la fiche commune s’ouvre sur la rubrique ouverte, et le panneau suit l’onglet', async () => {
		const { registre } = await arriver('/?volet=routes');
		registre.ouvrir({ commune: 'pully' });
		await calme();
		expect(registre.ongletCourant).toBe('routes');
		expect(registre.dessinee).toBe('routes');
		expect(registre.panneau).toBe('routes');

		const routes = registre.contexte(COUCHES[2]);
		expect([routes.listee, routes.dessinee]).toEqual([true, true]);

		// Un onglet choisi à droite : la rubrique de gauche suit, la carte dessine les permis.
		registre.choisirOnglet('permis', false);
		expect(registre.dessinee).toBe('permis');
		expect(registre.panneau).toBe('permis');
		expect([routes.listee, routes.dessinee]).toEqual([false, false]);

		// Une rubrique choisie à gauche : l'onglet suit.
		registre.panneau = 'routes';
		expect(registre.ongletCourant).toBe('routes');
		expect(registre.dessinee).toBe('routes');

		// Le sommaire ne touche pas à l'onglet, et ne suit pas.
		registre.panneau = SOMMAIRE;
		expect(registre.dessinee).toBe('routes');
		registre.choisirOnglet('permis', false);
		expect(registre.panneau).toBe(SOMMAIRE);
	});

	it('une adresse de fiche commune sans onglet s’ouvre sur la rubrique du panneau', async () => {
		const { registre } = await arriver('/commune/pully?volet=routes');
		expect(registre.ongletCourant).toBe('routes');
		expect(registre.dessinee).toBe('routes');
	});

	it('la feuille d’une rubrique au bureau reste listée pendant qu’elle sort, quel que soit le panneau demandé', async () => {
		const { registre } = await arriver('/?volet=routes');
		const feuille = registre.contexte(COUCHES[2], { listee: true });
		const ordinaire = registre.contexte(COUCHES[2]);
		expect([feuille.listee, ordinaire.listee]).toEqual([true, true]);
		registre.panneau = 'permis';
		expect([feuille.listee, ordinaire.listee]).toEqual([true, false]);
		registre.panneau = SOMMAIRE;
		expect([feuille.listee, ordinaire.listee]).toEqual([true, false]);
	});

	it('prend l’onglet de l’élément ouvert dans la fiche commune', async () => {
		const { registre } = await arriver('/commune/pully?d=1&onglet=routes');
		expect(registre.ongletCourant).toBe('permis');
		expect(registre.dessinee).toBe('permis');
	});

	it('n’est aucune sous la fiche du Grand Conseil, même quand l’adresse nomme une rubrique (ADR 0018, amendement)', async () => {
		const { registre } = await arriver('/grand-conseil?volet=routes');
		expect(registre.ongletCourant).toBeNull();
		expect(registre.dessinee).toBeNull();
	});

	it('monte dès l’arrivée la carte des couches qui ont une fiche propre, puis celle de la couche dessinée', async () => {
		const { registre } = await arriver('/');
		const montees = () => ['permis', 'conseils', 'routes'].filter((id) => registre.montee(id));
		expect(montees()).toEqual(['conseils']);
		registre.panneau = 'routes';
		await calme();
		registre.panneau = SOMMAIRE;
		await calme();
		expect(montees()).toEqual(['conseils', 'routes']);
	});
});

describe('vue du téléphone', () => {
	it('arrive sur la vue Fiche d’une fiche, sans l’écrire ; changer de vue crée une entrée que le retour défait', async () => {
		const { nav, registre } = await arriver('/commune/pully', { telephone: true });
		expect(registre.affichage).toBe('fiche');
		expect(nav.historique).toEqual(['/commune/pully']);

		registre.affichage = 'carte';
		await calme();
		expect(nav.historique).toEqual(['/commune/pully', '/commune/pully?affichage=carte']);

		await nav.precedent();
		await calme();
		expect(registre.affichage).toBe('fiche');
	});

	it('arrive sur le panneau, la carte ou la fiche selon l’adresse', async () => {
		expect((await arriver('/', { telephone: true })).registre.affichage).toBe('panneau');
		expect((await arriver('/?affichage=fil', { telephone: true })).registre.affichage).toBe('panneau');
		expect((await arriver('/?affichage=couches', { telephone: true })).registre.affichage).toBe('panneau');
		expect((await arriver('/?vue=46.50000,6.60000,13.00', { telephone: true })).registre.affichage).toBe('carte');
		expect((await arriver('/commune/pully?affichage=carte', { telephone: true })).registre.affichage).toBe('carte');
	});

	it('ouvre un dossier depuis une rubrique sur la carte, en une seule entrée, et le retour ramène au panneau', async () => {
		const { nav, registre } = await arriver('/', { telephone: true });
		registre.panneau = 'permis';
		await calme();
		expect(nav.historique).toEqual(['/', '/?volet=permis']);

		registre.ouvrir(DOSSIER);
		expect(registre.affichage).toBe('carte');
		await calme();
		expect(nav.historique).toEqual(['/', '/?volet=permis', '/commune/pully?d=1&affichage=carte']);
		expect(registre.fiche).toEqual({ commune: 'pully' });
		expect(registre.ouvert).toEqual(DOSSIER);

		await nav.precedent();
		await calme();
		expect(nav.adresse).toBe('/?volet=permis');
		expect(registre.ouvert).toBeNull();
		expect(registre.affichage).toBe('panneau');
		expect(registre.panneau).toBe('permis');
	});

	it('ouvre une fiche depuis le panneau dans la vue Fiche, et sa fermeture ramène au panneau', async () => {
		const { nav, registre } = await arriver('/', { telephone: true });
		registre.deplacement([6.5, 46.4, 6.8, 46.6], { lat: 46.5, lon: 6.65, zoom: 12 }, false);
		await calme();
		registre.ouvrir({ commune: 'pully' });
		await calme();
		expect(registre.affichage).toBe('fiche');

		registre.fermerFiche();
		await calme();
		expect(registre.affichage).toBe('panneau');
		// La carte a une vue : sans `affichage=`, l'adresse rouvrirait la carte.
		expect(nav.adresse).toBe('/?vue=46.50000,6.65000,12.00&affichage=panneau');
		expect((await arriver(nav.adresse, { telephone: true })).registre.affichage).toBe('panneau');
	});

	it('ramène à la carte la fermeture d’une fiche ouverte depuis la carte', async () => {
		const { registre } = await arriver('/?vue=46.50000,6.60000,13.00', { telephone: true });
		registre.ouvrir({ commune: 'pully' });
		await calme();
		expect(registre.affichage).toBe('carte');
		registre.affichage = 'fiche';
		await calme();

		registre.fermerFiche();
		await calme();
		expect(registre.affichage).toBe('carte');
	});

	it('ouvre la Recherche plein écran dans une entrée de même adresse, que le précédent referme sans rien fermer d’autre', async () => {
		const { nav, registre } = await arriver('/commune/pully?d=1&affichage=carte', { telephone: true });
		expect(registre.recherche).toBe(false);

		registre.ouvrirRecherche();
		expect(registre.recherche).toBe(true);
		await calme();
		expect(nav.historique).toEqual(['/commune/pully?d=1&affichage=carte', '/commune/pully?d=1&affichage=carte']);
		expect(nav.index).toBe(1);

		await nav.precedent();
		await calme();
		expect(registre.recherche).toBe(false);
		expect(nav.index).toBe(0);
		expect(registre.fiche).toEqual({ commune: 'pully' });
		expect(registre.ouvert).toEqual(DOSSIER);
		expect(registre.affichage).toBe('carte');

		// Le suivant ne la rouvre pas : il mène à son entrée, sans rien changer.
		await nav.suivant();
		await calme();
		expect(registre.recherche).toBe(false);
		expect(nav.adresse).toBe('/commune/pully?d=1&affichage=carte');
		expect(registre.ouvert).toEqual(DOSSIER);

		// Rouverte, elle remplace l’entrée laissée par le suivant.
		await nav.precedent();
		await calme();
		registre.ouvrirRecherche();
		await calme();
		expect(nav.historique).toHaveLength(2);
		expect(nav.index).toBe(1);
	});

	it('referme la Recherche en retirant son entrée, au retour', async () => {
		const { nav, registre } = await arriver('/', { telephone: true });
		registre.ouvrirRecherche();
		await calme();

		registre.fermerRecherche();
		// Refermée au retour seulement : ce qu'on y a choisi s'ouvre une fois l'entrée retirée.
		expect(registre.recherche).toBe(true);
		await calme();
		expect(registre.recherche).toBe(false);
		expect(nav.index).toBe(0);
		expect(nav.adresse).toBe('/');
	});

	it('compte l’entrée de la Recherche dans celles que remonte la fermeture du dossier', async () => {
		const { nav, registre } = await arriver('/commune/pully?affichage=carte', { telephone: true });
		registre.ouvrir(DOSSIER);
		await calme();
		registre.ouvrirRecherche();
		await calme();
		expect(nav.historique).toHaveLength(3);

		// Refermée par le précédent ; le suivant mène à son entrée, d’où fermer le dossier ramène à la fiche.
		await nav.precedent();
		await calme();
		await nav.suivant();
		await calme();
		registre.fermer();
		await calme();
		expect(nav.index).toBe(0);
		expect(registre.ouvert).toBeNull();
	});

	it('n’écrit pas la vue du téléphone sur bureau', async () => {
		const { nav, registre } = await arriver('/commune/pully');
		registre.affichage = 'carte';
		await calme();
		expect(nav.historique).toEqual(['/commune/pully']);
	});
});

describe('composants des couches', () => {
	it('importe chaque composant une fois, et réimporte celui dont l’import a échoué', async () => {
		let essais = 0;
		const volet = async () => {
			if (++essais === 1) throw new Error('import raté');
			return { default: (() => {}) as never };
		};
		const couche: CoucheInscrite = { ...COUCHES[0], composants: { Carte: composant, Volet: volet } };
		const nav = creerFauxNavigateur('/');
		let registre!: Registre;
		fins.push($effect.root(() => void (registre = creerRegistre([couche], () => [PULLY], nav.navigateur))));

		await expect(registre.composant(couche, 'Volet')).rejects.toThrow('import raté');
		const p = registre.composant(couche, 'Volet');
		await p;
		expect(registre.composant(couche, 'Volet')).toBe(p);
		expect(essais).toBe(2);
		expect(registre.composant(couche, 'Onglet')).toBeNull();
	});
});

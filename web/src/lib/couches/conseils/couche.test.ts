import { describe, expect, it } from 'vitest';
import { commune } from '#tests/faux-canton.js';
import { avecSources, sourceSite } from '#tests/faux-conseils.js';
import { SOURCES } from '#lib/sources.js';
import { messageIntrouvable } from './cles.js';
import { COUCHES } from '#lib/registre/couches.js';
import { clesEnDouble, ecrireUrl, lireUrl } from '#lib/registre/url.js';
import { coucheConseils } from './index.js';

describe('couche Conseils', () => {
	it.each([
		['5586/POS25-115', 'Lausanne', 'Objet POS25/115 – Lausanne – Vigie Vaud'],
		['vd/26_INT_140', 'Grand Conseil', 'Objet 26_INT_140 – Grand Conseil – Vigie Vaud'],
		['vd/26_INT_140', 'Pully', 'Objet 26_INT_140 – Pully – Vigie Vaud'],
		['5586/2026-10-06', 'Lausanne', 'Séance du 6 octobre 2026 – Lausanne – Vigie Vaud'],
		['5938/2026-10-01', 'Yverdon-les-Bains', 'Séance du 1er octobre 2026 – Yverdon-les-Bains – Vigie Vaud']
	])('titre l’élément %s, ouvert dans la fiche %s, par sa clé seule', (cle, fiche, attendu) => {
		expect(coucheConseils.titre?.(cle, fiche)).toBe(attendu);
	});
});

describe('puce des Objets du Grand Conseil dans l’adresse', () => {
	const codec = coucheConseils.codec!;
	const lire = (requete: string) => codec.lire(new URLSearchParams(requete));

	it('montre tous les Objets sans rien écrire par défaut', () => {
		expect(lire('')).toEqual({ objets: 'tous' });
		expect(codec.ecrire({ objets: 'tous' })).toEqual([]);
		expect(ecrireUrl(COUCHES, lireUrl(COUCHES, new URLSearchParams()))).toBe('');
	});

	it.each([
		['avec', 'communes=avec'],
		['sans', 'communes=sans']
	] as const)('écrit et relit la puce « %s »', (objets, requete) => {
		expect(new URLSearchParams(codec.ecrire({ objets })).toString()).toBe(requete);
		expect(lire(requete)).toEqual({ objets });
	});

	it('ignore une valeur inconnue', () => {
		expect(lire('communes=toutes')).toEqual({ objets: 'tous' });
	});

	it('garde la puce à côté de l’élément ouvert, et ne prend aucune clé déjà prise', () => {
		const etat = lireUrl(COUCHES, new URLSearchParams('c=vd/26_INT_140&communes=sans'));
		expect(etat.ouvert).toEqual({ couche: 'conseils', element: 'vd/26_INT_140' });
		expect(ecrireUrl(COUCHES, etat)).toBe('?c=vd/26_INT_140&communes=sans');
		expect(clesEnDouble(COUCHES)).toEqual([]);
	});
});

describe('fil d’Ariane de l’élément ouvert', () => {
	it.each([
		['5586/POS25-115', 'POS25/115'],
		['vd/26_INT_140', '26_INT_140'],
		['5586/2026-10-06', 'Séance du 6 octobre 2026'],
		['vd/2027-13-01', 'vd/2027-13-01']
	])('%s', (cle, attendu) => {
		expect(coucheConseils.libelle?.(cle)).toBe(attendu);
	});
});

describe('élément introuvable', () => {
	it.each([
		['vd/26_INT_999', 'Aucun objet n° 26_INT_999 au Grand Conseil dans les données d’OpenParlData.'],
		['5586/POS25-999', 'Aucun objet n° POS25/999 au Conseil communal de Lausanne dans les données d’OpenParlData.'],
		[
			'5586/2026-10-07',
			'Aucune séance le 7 octobre 2026 au Conseil communal de Lausanne dans les données d’OpenParlData.'
		],
		['9999/POS25-115', 'Aucun objet n° 9999/POS25-115 dans les données d’OpenParlData.'],
		['n’importe quoi', 'Aucun objet n° n’importe quoi dans les données d’OpenParlData.'],
		// Un jour qui n'existe pas n'est la clé d'aucune Séance, et ne s'écrit pas.
		['vd/2027-13-01', 'Aucun objet n° vd/2027-13-01 dans les données d’OpenParlData.'],
		['5586/2027-02-31', 'Aucun objet n° 5586/2027-02-31 dans les données d’OpenParlData.']
	])('%s', (cle, attendu) => {
		expect(coucheConseils.introuvable?.(cle)).toBe(attendu);
	});

	it.each([
		['5643/2026-09-11', 'Aucune séance le 11 septembre 2026 au Conseil communal de Préverenges dans les données du site de Préverenges.'],
		['5643/12-2026', 'Aucun objet n° 12/2026 au Conseil communal de Préverenges dans les données du site de Préverenges.']
	])('nomme le site de la commune d’un conseil scrapé : %s', (cle, attendu) => {
		expect(messageIntrouvable(cle, avecSources(SOURCES, sourceSite()))).toBe(attendu);
	});

	it('met l’apostrophe typographique au site d’une commune en voyelle', () => {
		const aigle = sourceSite({
			id: 'site-5401',
			nom: "Conseil communal d'Aigle (site de la commune)",
			nom_court: "Site d'Aigle",
			conseil: { body_key: '5401', donne: ['seances'] }
		});
		expect(messageIntrouvable('5401/2026-10-06', [aigle])).toBe(
			'Aucune séance le 6 octobre 2026 au Conseil communal d’Aigle dans les données du site d’Aigle.'
		);
	});
});

describe('recherche d’un Objet par son numéro', () => {
	const LAUSANNE = commune(5586, 'Lausanne', [6.58, 46.5, 6.72, 46.6]);
	const cherche = (texte: string) => coucheConseils.chercher?.(texte, [LAUSANNE]) ?? [];

	it('reconnaît un numéro du Grand Conseil et le donne à sa forme canonique', () => {
		expect(cherche('26 int 140')).toEqual([
			{ couche: 'conseils', element: 'vd/26_INT_140', libelle: 'Objet 26_INT_140 · Grand Conseil' }
		]);
	});

	it.each([
		['26-INT-140', 'vd/26_INT_140', 'Objet 26_INT_140 · Grand Conseil'],
		['26_int_0140', 'vd/26_INT_140', 'Objet 26_INT_140 · Grand Conseil'],
		['  26INT140 ', 'vd/26_INT_140', 'Objet 26_INT_140 · Grand Conseil'],
		['25 hqu 7', 'vd/25_HQU_7', 'Objet 25_HQU_7 · Grand Conseil'],
		['int 26/56', '5586/INT26-056', 'Objet INT26/056 · Lausanne'],
		['POS25/115', '5586/POS25-115', 'Objet POS25/115 · Lausanne'],
		['prea 20 12', '5586/PREA20-012', 'Objet PREA20/012 · Lausanne'],
		['Q22-3', '5586/Q22-003', 'Objet Q22/003 · Lausanne'],
		['comc24014', '5586/COMC24-014', 'Objet COMC24/014 · Lausanne']
	])('« %s » : %s', (texte, element, libelle) => {
		expect(cherche(texte)).toEqual([{ couche: 'conseils', element, libelle }]);
	});

	it('ne propose pas une demande de grâce, qui n’est pas un Objet', () => {
		expect(cherche('26 GRA 1')).toEqual([]);
	});

	it('garde tel quel un ancien numéro du Grand Conseil, dont les zéros de tête varient', () => {
		expect(cherche('07 int 004').map((r) => r.element)).toEqual(['vd/07_INT_004']);
		expect(cherche('8_LEG_124').map((r) => r.element)).toEqual(['vd/8_LEG_124']);
	});

	it.each([
		'25 rue 12',
		'26 abc 140',
		'26 PREA 140',
		'abc 26/56',
		'HQU 26/56',
		'26 int',
		'int 26',
		'26 int 0',
		'2026 int 140',
		'Pully 26 int 140',
		'248845',
		'gr'
	])('« %s » n’est pas un numéro d’Objet', (texte) => {
		expect(cherche(texte)).toEqual([]);
	});
});

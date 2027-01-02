import { describe, expect, it } from 'vitest';
import { libelleBadge, libelleBadgeEnPanne, libelleBadgeSites, messageEchec } from './fraicheur.js';

/** Horloge fixée : 15 octobre 2026, 10 h UTC. */
const maintenant = new Date('2026-10-15T10:00:00Z');
const ilYa = (minutes: number) => new Date(maintenant.getTime() - minutes * 60_000);

const camac = { fraicheur: 'requete', nom_court: 'CAMAC' } as const;
const datee = { fraicheur: 'donnee', nom_court: 'Datée' } as const;
const ucv = { fraicheur: 'millesime', nom_court: 'UCV' } as const;
const gc = { fraicheur: 'import', nom_court: 'Grand Conseil' } as const;

describe('libellé du badge de fraîcheur', () => {
	it('donne l’heure de la requête pour une source consultée en direct', () => {
		expect(libelleBadge(camac, { derniere: ilYa(2), erreur: null }, maintenant)).toBe('consulté il y a 2 min · CAMAC');
	});

	it('donne l’âge de la donnée elle-même', () => {
		expect(libelleBadge(datee, { derniere: ilYa(4), erreur: null }, maintenant)).toBe('il y a 4 min · Datée');
	});

	it('donne l’édition d’une source préparée', () => {
		expect(libelleBadge(ucv, { derniere: 2025, erreur: null }, maintenant)).toBe('édition 2025 · UCV');
	});

	it('donne l’âge du dernier import réussi d’un conseil', () => {
		expect(libelleBadge(gc, { derniere: ilYa(6 * 60 + 10), erreur: null }, maintenant)).toBe(
			'mis à jour il y a 6 h · Grand Conseil'
		);
	});

	it('dit la dernière mise à jour inconnue tant que import.json manque ou ne cite pas le conseil', () => {
		expect(libelleBadge(gc, { derniere: null, erreur: null }, maintenant)).toBe(
			'dernière mise à jour inconnue · Grand Conseil'
		);
	});

	it('passe des minutes aux heures puis aux jours', () => {
		const libelle = (minutes: number) => libelleBadge(datee, { derniere: ilYa(minutes), erreur: null }, maintenant);
		expect(libelle(0.5)).toBe('à l’instant · Datée');
		expect(libelle(59)).toBe('il y a 59 min · Datée');
		expect(libelle(60)).toBe('il y a 1 h · Datée');
		expect(libelle(23 * 60 + 59)).toBe('il y a 23 h · Datée');
		expect(libelle(3 * 24 * 60)).toBe('il y a 3 j · Datée');
	});

	it('dit qu’une source n’a pas encore été obtenue', () => {
		expect(libelleBadge(camac, { derniere: null, erreur: null }, maintenant)).toBe('pas encore consulté · CAMAC');
		expect(libelleBadge(datee, { derniere: null, erreur: null }, maintenant)).toBe('pas encore chargé · Datée');
		expect(libelleBadge(ucv, { derniere: null, erreur: null }, maintenant)).toBe('édition inconnue · UCV');
	});

	describe('prévision d’un modèle, datée par l’heure de son calcul', () => {
		const meteo = { fraicheur: 'calcul', nom_court: 'MétéoSuisse par Open-Meteo' } as const;
		/** Calcul de 14 h UTC, 15 h à Lausanne. */
		const calcul = new Date('2026-12-14T14:00:00Z');

		it('donne l’heure du calcul à Lausanne, lu le même jour', () => {
			expect(libelleBadge(meteo, { derniere: calcul, erreur: null }, new Date('2026-12-14T20:20:00Z'))).toBe(
				'prévision du calcul de 15\u00a0h · MétéoSuisse par Open-Meteo'
			);
		});

		it('dit « d’hier » quand le calcul date de la veille à Lausanne', () => {
			expect(libelleBadge(meteo, { derniere: calcul, erreur: null }, new Date('2026-12-15T00:00:00Z'))).toBe(
				'prévision du calcul d’hier, 15\u00a0h · MétéoSuisse par Open-Meteo'
			);
		});

		it('donne la date d’un calcul plus ancien que la veille', () => {
			expect(libelleBadge(meteo, { derniere: calcul, erreur: null }, new Date('2026-12-18T09:00:00Z'))).toBe(
				'prévision du calcul du 14 décembre 2026, 15\u00a0h · MétéoSuisse par Open-Meteo'
			);
		});

		it('écrit les minutes d’un calcul qui ne tombe pas à l’heure pile', () => {
			expect(
				libelleBadge(meteo, { derniere: new Date('2026-12-14T21:30:00Z'), erreur: null }, new Date('2026-12-14T22:00:00Z'))
			).toBe('prévision du calcul de 22\u00a0h\u00a030 · MétéoSuisse par Open-Meteo');
		});

		it('dit qu’elle n’est pas encore chargée, puis la cause d’un échec', () => {
			expect(libelleBadge(meteo, { derniere: null, erreur: null }, maintenant)).toBe(
				'pas encore chargé · MétéoSuisse par Open-Meteo'
			);
			expect(libelleBadge(meteo, { derniere: calcul, erreur: 'hors_ligne' }, maintenant)).toBe(
				'hors ligne · MétéoSuisse par Open-Meteo'
			);
		});
	});

	it('passe en erreur, hors ligne ou service indisponible, même après un succès', () => {
		expect(libelleBadge(camac, { derniere: ilYa(2), erreur: 'hors_ligne' }, maintenant)).toBe('hors ligne · CAMAC');
		expect(libelleBadge(camac, { derniere: null, erreur: 'indisponible' }, maintenant)).toBe(
			'service indisponible · CAMAC'
		);
	});
});

describe('libellé du badge des sites d’une plateforme', () => {
	it('donne le plus ancien des derniers imports quand tous les sites ont été importés', () => {
		expect(libelleBadgeSites([ilYa(45), ilYa(11 * 60), ilYa(5)], maintenant)).toBe(
			'mis à jour il y a 11 h · sites de 3\u00a0communes'
		);
	});

	it('dit combien de sites ont été importés tant qu’il en manque', () => {
		expect(libelleBadgeSites([ilYa(45), null, null], maintenant)).toBe(
			'mis à jour il y a 45 min · 1\u00a0site de commune sur 3'
		);
	});

	it('dit le dernier import inconnu tant qu’aucun site n’a été importé', () => {
		expect(libelleBadgeSites([null, null], maintenant)).toBe('dernière mise à jour inconnue · sites de 2\u00a0communes');
	});

	it('accorde un site seul', () => {
		expect(libelleBadgeSites([ilYa(2)], maintenant)).toBe('mis à jour il y a 2 min · site de 1\u00a0commune');
	});
});

describe('message d’échec d’une source Direct', () => {
	const PERMIS = 'Les permis n’ont pas pu être chargés';
	// 12 h UTC = 14 h à Lausanne en octobre (heure d'été).
	const panne = { etat: 'en_panne', depuis: '2026-10-12T12:00:00Z' } as const;

	it('dit la panne constatée par la surveillance, avec sa date', () => {
		expect(messageEchec(PERMIS, 'indisponible', panne)).toBe('Source en panne depuis le 12 oct., 14 h.');
		expect(messageEchec(PERMIS, 'indisponible', { etat: 'en_panne', depuis: null })).toBe('Source en panne.');
	});

	it('donne le message de la couche et la cause vue du navigateur quand la surveillance n’a pas constaté de panne', () => {
		expect(messageEchec(PERMIS, 'indisponible', { etat: 'disponible' })).toBe(
			'Les permis n’ont pas pu être chargés : le service est indisponible pour le moment.'
		);
		expect(messageEchec(PERMIS, 'hors_ligne', { etat: 'inconnu' })).toBe(
			'Les permis n’ont pas pu être chargés : vous semblez hors ligne.'
		);
		// Un état périmé ne dit plus rien de la source.
		expect(messageEchec(PERMIS, 'indisponible', { etat: 'surveillance_interrompue' })).toBe(
			'Les permis n’ont pas pu être chargés : le service est indisponible pour le moment.'
		);
	});

	it('n’impute pas à la source l’échec du fichier des limites, même si la surveillance la dit en panne', () => {
		expect(messageEchec(PERMIS, 'limites', panne)).toBe(
			'Les permis n’ont pas pu être chargés : les limites des communes, un fichier de ce site, n’ont pas pu être lues.'
		);
		expect(libelleBadge(camac, { derniere: ilYa(0), erreur: 'limites' }, maintenant)).toBe(
			'limites des communes non chargées · CAMAC'
		);
	});

	it('ne dit rien quand le navigateur a obtenu les données, même si le cron déclare la panne', () => {
		expect(messageEchec(PERMIS, null, panne)).toBeNull();
	});
});

describe('badge d’une source que le cron ne lit plus', () => {
	const maintenant = new Date('2026-12-11T12:00:00Z');
	const jours = (n: number) => new Date(maintenant.getTime() - n * 86_400_000);
	const police = { nom_court: 'Police cantonale' };
	it('dit depuis quand le flux est injoignable, et le dernier import réussi', () => {
		expect(libelleBadgeEnPanne(police, jours(3), jours(4), maintenant)).toBe(
			'flux injoignable depuis 3 j, dernier import il y a 4 j · Police cantonale'
		);
	});
	it('sans import réussi, ou tout juste en panne', () => {
		expect(libelleBadgeEnPanne(police, jours(1), null, maintenant)).toBe('flux injoignable depuis 1 j · Police cantonale');
		expect(libelleBadgeEnPanne(police, maintenant, null, maintenant)).toBe('flux injoignable · Police cantonale');
	});
});

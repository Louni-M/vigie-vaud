import { describe, expect, it } from 'vitest';
import {
	adressePrevision,
	affichage,
	ciel,
	pictogramme,
	lireCalcul,
	lirePrevision,
	META,
	PEREMPTION_MS,
	ReponseIllisible
} from './prevision.js';
import lausanne from './echantillons/lausanne.json';
import meta from './echantillons/meta.json';
import nuitHeureHiver from './echantillons/nuit-heure-hiver.json';
import lus from './echantillons/lus.json';

/**
 * Les échantillons sont de vraies réponses d'Open-Meteo pour l'hôtel de ville de Lausanne (`echantillons/lus.json`) :
 * - `lausanne.json`, lue le 14 décembre 2026 à 21 h 42 min 26 s, heure de Lausanne, du calcul de 19 h ; ses valeurs
 *   s'arrêtent le 16 décembre à 4 h, et la série continue en `null` ;
 * - `meta.json`, lu une minute plus tôt ;
 * - `nuit-heure-hiver.json`, la série horaire des 24 et 25 octobre 2026 tirée des archives d'Open-Meteo
 *   (historical-forecast-api), dont le bloc `current` a été remplacé par celui du 24 octobre à 23 h 30 : une réponse de
 *   la prévision lue cette nuit-là n'est plus obtenable. Le dimanche 25 à 3 h, les horloges reviennent à 2 h.
 * Données MétéoSuisse par Open-Meteo, sous licence CC BY 4.0.
 */
const LU_A = Date.parse('2026-12-14T21:42:26+01:00');
const LU_EN_OCTOBRE = Date.parse('2026-10-24T23:40:00+02:00');
const MINUTE = 60_000;

const LAUSANNE = { adresse: 'Place de la Palud 2, 1003 Lausanne' };
const POSITION_APPROXIMATIVE = { adresse: '' };

/** Une copie de la réponse, à modifier sans toucher l'échantillon. */
const copie = <T>(json: T): T => structuredClone(json);

const heures = (a: ReturnType<typeof affichage>) => a?.lignes.map((l) => l.heure);

describe('adresses des deux requêtes', () => {
	it('demande la prévision du modèle à l’hôtel de ville, en secondes UTC, avec les seules grandeurs montrées', () => {
		expect(adressePrevision([6.63293, 46.52179])).toBe(lus['lausanne.json'].adresse);
	});

	it('lit l’heure du calcul dans le meta.json du modèle', () => {
		expect(META).toBe(lus['meta.json'].adresse);
	});
});

describe('affichage d’une réponse normale', () => {
	const prevision = lirePrevision(lausanne);
	const a = affichage(prevision, LAUSANNE, LU_A, LU_A);

	it('montre le temps qu’il fait maintenant, avec la pluie de l’heure en cours', () => {
		expect(a?.maintenant).toEqual({
			ciel: 'couvert',
			pictogramme: { dessin: 'couvert', nuit: true },
			temperature: '7 °C',
			precipitation: '0 mm',
			vent: '4 km/h',
			rafales: '8 km/h'
		});
		expect(a?.perimee).toBeNull();
	});

	it('liste 24 heures, de 22 h à 21 h le lendemain, la ligne de 0 h marquée « demain »', () => {
		expect(heures(a)).toEqual([22, 23, ...Array.from({ length: 22 }, (_, i) => i)].map((h) => `${h} h`));
		expect(a?.lignes.map((l) => l.jour)).toEqual([null, null, 'demain', ...Array(21).fill(null)]);
		expect(a?.fin).toBeNull();
	});

	it('donne à chaque ligne les grandeurs de son heure', () => {
		expect(a?.lignes[0]).toEqual({
			a: Date.parse('2026-12-14T22:00:00+01:00'),
			heure: '22 h',
			jour: null,
			ciel: 'couvert',
			pictogramme: { dessin: 'couvert', nuit: true },
			temperature: '7 °C',
			precipitation: '0 mm',
			vent: '5 km/h',
			rafales: '10 km/h'
		});
		// Ciel dégagé avant et après le lever du jour.
		expect(a?.lignes[8]).toMatchObject({ heure: '6 h', ciel: 'clair', pictogramme: { dessin: 'degage', nuit: true } });
		expect(a?.lignes[11]).toMatchObject({ heure: '9 h', ciel: 'soleil', pictogramme: { dessin: 'degage', nuit: false } });
	});
});

describe('fin de la série', () => {
	const prevision = lirePrevision(lausanne);

	it('arrête la liste à la dernière heure qui a ses valeurs, et dit jusqu’à quand la prévision est disponible', () => {
		const a = affichage(prevision, LAUSANNE, LU_A, Date.parse('2026-12-15T08:10:00+01:00'));
		expect(a?.lignes).toHaveLength(20);
		expect(a?.lignes[0].heure).toBe('9 h');
		expect(a?.lignes.at(-1)?.heure).toBe('4 h');
		expect(a?.lignes.at(-5)).toMatchObject({ heure: '0 h', jour: 'demain' });
		expect(a?.fin).toBe('prévision disponible jusqu’à 4 h');
	});

	it('écrit « — » pour une valeur absente au milieu de la série, jamais 0, et garde la ligne', () => {
		const json = copie(lausanne);
		// 0 h UTC le 15 décembre : la ligne de 1 h.
		json.hourly.precipitation[24] = null as unknown as number;
		const a = affichage(lirePrevision(json), LAUSANNE, LU_A, LU_A);
		expect(a?.lignes).toHaveLength(24);
		expect(a?.lignes[3]).toMatchObject({ heure: '1 h', precipitation: '—', temperature: '7 °C' });
		expect(a?.fin).toBeNull();
	});

	it('est un échec quand aucune heure à venir ne reste', () => {
		expect(affichage(prevision, LAUSANNE, LU_A, Date.parse('2026-12-16T03:59:00+01:00'))?.lignes).toHaveLength(1);
		expect(affichage(prevision, LAUSANNE, LU_A, Date.parse('2026-12-16T04:00:00+01:00'))).toBeNull();
	});
});

describe('nuit du passage à l’heure d’été', () => {
	it('distingue demain, journée de 23 heures, d’après-demain', () => {
		// Le 28 mars 2027 n'a pas de 2 h : 24 lignes à partir de minuit finissent le 29 à 0 h.
		const json = copie(lausanne);
		const minuit = Date.parse('2027-03-28T00:00:00+01:00') / 1000;
		json.hourly.time = json.hourly.time.map((_, i) => minuit + (i - 1) * 3600);
		const t = Date.parse('2027-03-27T23:30:00+01:00');
		const a = affichage(lirePrevision(json), LAUSANNE, t, t);
		expect(a?.lignes.filter((l) => l.jour).map((l) => [l.heure, l.jour])).toEqual([
			['0\u00a0h', 'demain'],
			['0\u00a0h', 'après-demain']
		]);
	});
});

describe('nuit du retour à l’heure d’hiver', () => {
	const a = affichage(lirePrevision(nuitHeureHiver), LAUSANNE, LU_EN_OCTOBRE, LU_EN_OCTOBRE);

	it('écrit deux lignes « 2 h » de suite, heure d’été puis heure d’hiver', () => {
		expect(heures(a)).toEqual(
			[0, 1, 2, 2, ...Array.from({ length: 20 }, (_, i) => i + 3)].map((h) => `${h} h`)
		);
		expect(a?.lignes[0].jour).toBe('demain');
		expect(a?.lignes.slice(1).every((l) => l.jour === null)).toBe(true);
	});

	it('ne décale aucune ligne : chacune a les valeurs de son instant', () => {
		// Rafales de 0 h, 1 h, 2 h et 3 h UTC le 25 octobre : 40, 41, 40,3 et 25,2 km/h.
		expect(a?.lignes.slice(2, 6).map((l) => [l.heure, l.rafales])).toEqual([
			['2 h', '40 km/h'],
			['2 h', '41 km/h'],
			['3 h', '40 km/h'],
			['4 h', '25 km/h']
		]);
	});

	it('donne à « Maintenant » la pluie de l’heure en cours tirée de la série horaire, pas celle du quart d’heure', () => {
		expect(a?.maintenant).toEqual({
			ciel: 'bruine',
			pictogramme: { dessin: 'bruine', nuit: true },
			temperature: '8 °C',
			precipitation: '0,2 mm',
			vent: '10 km/h',
			rafales: '23 km/h'
		});
	});
});

describe('péremption', () => {
	const prevision = lirePrevision(lausanne);

	it('montre « Maintenant » tant que la dernière lecture réussie a moins de 30 minutes', () => {
		const a = affichage(prevision, LAUSANNE, LU_A, LU_A + 29 * MINUTE);
		expect(a?.maintenant).not.toBeNull();
		expect(a?.perimee).toBeNull();
	});

	it('retire « Maintenant » au-delà, garde les heures à venir et dit depuis quand la prévision n’est pas actualisée', () => {
		const a = affichage(prevision, LAUSANNE, LU_A, LU_A + 31 * MINUTE);
		expect(PEREMPTION_MS).toBe(30 * MINUTE);
		expect(a?.maintenant).toBeNull();
		expect(a?.perimee).toBe('prévision lue à 21 h 42, pas actualisée depuis');
		expect(a?.lignes).toHaveLength(24);
		expect(a?.lignes[0].heure).toBe('23 h');
	});
});

describe('lecture stricte', () => {
	it('lève ReponseIllisible sur une réponse d’erreur ou vide', () => {
		// Réponse réelle d'Open-Meteo à une grandeur inconnue (14 décembre 2026), raccourcie.
		expect(() => lirePrevision({ error: true, reason: 'Invalid value: … nope' })).toThrow(ReponseIllisible);
		expect(() => lirePrevision({})).toThrow(ReponseIllisible);
		expect(() => lireCalcul({ error: true, reason: '…' })).toThrow(ReponseIllisible);
	});

	it('lève ReponseIllisible sur un « current » sans température', () => {
		const json = copie(lausanne) as { current: Partial<typeof lausanne.current> };
		delete json.current.temperature_2m;
		expect(() => lirePrevision(json)).toThrow(ReponseIllisible);
	});

	it('lève ReponseIllisible sur des séries de longueurs différentes', () => {
		const json = copie(lausanne);
		json.hourly.precipitation.pop();
		expect(() => lirePrevision(json)).toThrow(ReponseIllisible);
	});

	it('lit l’heure du calcul, et lève ReponseIllisible sur un meta.json qui n’en a pas', () => {
		expect(lireCalcul(meta)).toBe(Date.parse('2026-12-14T19:00:00+01:00'));
		const sans = copie(meta) as Partial<typeof meta>;
		delete sans.last_run_initialisation_time;
		expect(() => lireCalcul(sans)).toThrow(ReponseIllisible);
	});

	it('lève ReponseIllisible sur un code du temps inconnu, maintenant ou dans la série', () => {
		const maintenant = copie(lausanne);
		maintenant.current.weather_code = 4;
		expect(() => lirePrevision(maintenant)).toThrow(ReponseIllisible);
		const serie = copie(lausanne);
		serie.hourly.weather_code[30] = 42;
		expect(() => lirePrevision(serie)).toThrow(ReponseIllisible);
	});
});

describe('ciel', () => {
	/** Les codes WMO que documente Open-Meteo pour `weather_code`. */
	const DOCUMENTES = [
		0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99
	];

	it('dit « soleil » de jour et « clair » de nuit pour un ciel dégagé', () => {
		expect(ciel(0, true)).toBe('soleil');
		expect(ciel(0, false)).toBe('clair');
		expect(ciel(66, false)).toBe('pluie verglaçante');
	});

	it('a un mot pour chaque code documenté, de jour comme de nuit, et lève ReponseIllisible sur un autre', () => {
		for (const code of DOCUMENTES) {
			expect(ciel(code, true)).toMatch(/\p{L}/u);
			expect(ciel(code, false)).toMatch(/\p{L}/u);
		}
		expect(() => ciel(4, true)).toThrow(ReponseIllisible);
	});

	it('a un pictogramme pour chaque code documenté, la lune remplaçant le soleil la nuit', () => {
		for (const code of DOCUMENTES) {
			expect(pictogramme(code, true).nuit).toBe(false);
			expect(pictogramme(code, false)).toEqual({ dessin: pictogramme(code, true).dessin, nuit: true });
		}
		expect(pictogramme(0, true).dessin).toBe('degage');
		expect(pictogramme(96, false).dessin).toBe('orage');
		expect(() => pictogramme(4, true)).toThrow(ReponseIllisible);
	});
});

describe('point et altitude de la prévision', () => {
	const prevision = lirePrevision(lausanne);

	it('nomme l’hôtel de ville et l’altitude du modèle', () => {
		expect(affichage(prevision, LAUSANNE, LU_A, LU_A)?.lieu).toBe(
			'Prévision du modèle pour l’hôtel de ville, vers 505 m d’altitude.'
		);
	});

	it('dit que le point est approximatif quand l’hôtel de ville n’a pas d’adresse', () => {
		expect(affichage(prevision, POSITION_APPROXIMATIVE, LU_A, LU_A)?.lieu).toBe(
			'Prévision du modèle pour un point approximatif de la commune, vers 505 m d’altitude.'
		);
	});
});

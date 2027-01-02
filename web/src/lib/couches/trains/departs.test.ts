import { describe, expect, it } from 'vitest';
import {
	adresseDeparts,
	aVenir,
	FENETRE_PASSEE_MIN,
	heure,
	heureDuService,
	jourDuDepart,
	libelleRetard,
	lireDate,
	lireDeparts,
	NOMBRE_AFFICHE,
	prochains,
	ReponseIllisible,
	type Depart
} from './departs.js';
import lausanne from './echantillons/lausanne.json';
import laFaverge from './echantillons/la-faverge.json';
import orbe from './echantillons/orbe.json';
import glion from './echantillons/glion.json';
import epesses from './echantillons/epesses.json';
import jouxtens from './echantillons/jouxtens-mezery.json';
import belmont from './echantillons/belmont-sur-montreux.json';

/**
 * Les échantillons ont été lus le 10 décembre 2026 à 17 h 24 min 30 s, heure de Lausanne, sur transport.opendata.ch
 * (`echantillons/lus.json`). Source : opentransportdata.swiss, données ouvertes dont les conditions permettent la
 * publication en citant la source (https://opentransportdata.swiss/en/terms-of-use/, ch. 1 et 5.1).
 */
const LU_A = Date.parse('2026-12-10T17:24:30+01:00');

/** Un départ brut, tel que le service l'écrit, avec les seuls champs demandés. */
function brut(heurePrevue: string, delay: number | null, extra: Record<string, unknown> = {}) {
	const departure = `2026-12-10T${heurePrevue}:00+0100`;
	return {
		stop: {
			departure,
			delay,
			platform: '3',
			prognosis: { platform: null, departure: null }
		},
		category: 'R',
		number: '4',
		to: 'Vallorbe',
		operator: 'SBB',
		...extra
	};
}

describe('adresse du tableau des départs', () => {
	it('demande la Gare par son n° Didok, les trains seuls et les seuls champs lus', () => {
		const u = new URL(adresseDeparts(8501120, new Date(LU_A)));
		expect(u.origin + u.pathname).toBe('https://transport.opendata.ch/v1/stationboard');
		expect(u.searchParams.get('id')).toBe('8501120');
		expect(u.searchParams.getAll('transportations[]')).toEqual(['train']);
		expect(u.searchParams.getAll('fields[]')).toContain('stationboard/stop/delay');
		expect(u.searchParams.getAll('fields[]').some((f) => f.includes('passList'))).toBe(false);
	});

	it(`part de ${FENETRE_PASSEE_MIN} minutes plus tôt, à l’heure de Lausanne, pour garder les trains en retard`, () => {
		expect(new URL(adresseDeparts(8501120, new Date(LU_A))).searchParams.get('datetime')).toBe('2026-12-10 16:24');
	});

	it('écrit l’heure de Lausanne en hiver comme en été, quel que soit le fuseau de la machine', () => {
		expect(heureDuService(new Date('2026-12-10T23:30:00Z'))).toBe('2026-12-11 00:30');
		expect(heureDuService(new Date('2026-07-01T22:05:00Z'))).toBe('2026-07-02 00:05');
	});
});

describe('lecture des départs', () => {
	it('lit le tableau de Lausanne : des trains seuls, avec leur ligne, leur destination et leur voie', () => {
		const ds = lireDeparts(lausanne);
		expect(ds).toHaveLength(60);
		expect(new Set(ds.map((d) => d.categorie))).toEqual(new Set(['EC', 'IC', 'IR', 'R', 'RE', 'S']));
		const d = ds.find((x) => x.ligne === 'IR 15' && x.destination === 'Genève-Aéroport');
		expect(d?.voie).toMatch(/^\d+$/);
	});

	it('ne prend pas le numéro d’un train pour une ligne : « EC », pas « EC 000142 »', () => {
		const [d] = lireDeparts({ stationboard: [brut('17:30', 0, { category: 'EC', number: '000142' })] });
		expect(d.ligne).toBe('EC');
	});

	it('lit un arrêt du LEB (Jouxtens-Mézery) : R 20, temps réel pour certains trains seulement', () => {
		const ds = lireDeparts(jouxtens);
		expect(new Set(ds.map((d) => d.ligne))).toEqual(new Set(['R 20']));
		expect(ds.every((d) => d.exploitant === 'LEB')).toBe(true);
		expect(ds.some((d) => d.retard === null)).toBe(true);
		const enRetard = ds.find((d) => d.prevu === Date.parse('2026-12-10T17:04:00+01:00'));
		expect(enRetard).toMatchObject({ retard: 1, destination: 'Bercher', voie: '2' });
		expect(enRetard!.attendu).toBe(Date.parse('2026-12-10T17:05:00+01:00'));
	});

	it('lit un arrêt du MOB (Belmont-sur-Montreux) sans voie publiée : aucune voie inventée', () => {
		const ds = lireDeparts(belmont);
		expect(ds.every((d) => d.exploitant === 'MOB')).toBe(true);
		expect(new Set(ds.map((d) => d.ligne))).toEqual(new Set(['R 30', 'R 34']));
		expect(ds.every((d) => !d.voie)).toBe(true);
		expect(ds.find((d) => d.destination === 'Les Avants')?.retard).toBe(1);
	});

	it('garde, dans le tableau réel d’Epesses lu à 17 h 14, le train de 17 h 12 en retard de 4 min', () => {
		const lu = Date.parse('2026-12-10T17:14:00+01:00');
		const vallorbe = aVenir(lireDeparts(epesses), lu).find((d) => d.prevu === Date.parse('2026-12-10T17:12:00+01:00'));
		expect(vallorbe).toMatchObject({ destination: 'Vallorbe', retard: 4 });
		// Arrivé à son heure attendue (17 h 16), il quitte le tableau.
		expect(aVenir(lireDeparts(epesses), Date.parse('2026-12-10T17:16:01+01:00')).map((d) => d.prevu)).not.toContain(
			vallorbe!.prevu
		);
	});

	it('lit les trains à crémaillère (Glion) comme des départs de train', () => {
		expect(lireDeparts(glion).length).toBeGreaterThan(0);
	});

	it('garde un retard inconnu inconnu : `null`, jamais 0 (La Faverge, TPC, au-delà de l’heure qui vient)', () => {
		const ds = lireDeparts(laFaverge);
		expect(ds.some((d) => d.retard === null)).toBe(true);
		for (const d of ds.filter((x) => x.retard === null)) expect(d.attendu).toBe(d.prevu);
	});

	it('rend une liste vide pour une Gare sans départ de train (Orbe, ligne fermée pour travaux)', () => {
		expect(lireDeparts(orbe)).toEqual([]);
	});

	it('saute une ligne nulle ou sans arrêt, et garde les autres', () => {
		const lus = lireDeparts({ stationboard: [null, 'x', { stop: null }, brut('17:30', 0, { to: 'Genève' })] });
		expect(lus.map((d) => d.destination)).toEqual(['Genève']);
		expect(() => lireDeparts({ stationboard: [null] })).toThrow(ReponseIllisible);
	});

	// Audit B11 : un nombre arrêtait tout le tableau, et `Date` reportait le 31 février au 3 mars.
	it.each([1_798_000_000, {}, '2027-02-31T17:30:00+0100', '2026-12-10', 'bientôt'])(
		'saute une ligne dont l’heure prévue ou annoncée est %j, et garde les autres',
		(heure) => {
			const prevue = brut('17:30', 0);
			const annoncee = brut('17:30', 0);
			const abimees = [
				{ ...prevue, stop: { ...prevue.stop, departure: heure } },
				{ ...annoncee, stop: { ...annoncee.stop, prognosis: { platform: null, departure: heure } } }
			];
			const lus = lireDeparts({ stationboard: [...abimees, brut('17:40', 0, { to: 'Genève' })] });
			expect(lus.map((d) => d.destination)).toEqual(['Genève']);
		}
	);

	it('refuse une réponse sans liste `stationboard`', () => {
		expect(() => lireDeparts({ errors: [{ message: 'x' }] })).toThrow(ReponseIllisible);
		expect(() => lireDeparts(null)).toThrow(ReponseIllisible);
	});

	it('repère une voie changée en temps réel', () => {
		const [d] = lireDeparts({
			stationboard: [{ ...brut('17:30', 0), stop: { departure: '2026-12-10T17:30:00+0100', delay: 0, platform: '3', prognosis: { platform: '5' } } }]
		});
		expect(d.voie).toBe('5');
		expect(d.voieChangee).toBe(true);
		// La voie de l'horaire reste connue : un tableau qui n'est plus actuel la montre.
		expect(d.voiePrevue).toBe('3');
	});
});

describe('jour d’un départ', () => {
	const MAINTENANT = Date.parse('2026-12-10T18:45:00+01:00');
	it('ne dit rien le jour même, « demain » le lendemain, puis le nom du jour, à l’heure de Lausanne', () => {
		expect(jourDuDepart(Date.parse('2026-12-10T23:59:00+01:00'), MAINTENANT)).toBeNull();
		expect(jourDuDepart(Date.parse('2026-12-11T00:00:00+01:00'), MAINTENANT)).toBe('demain');
		expect(jourDuDepart(Date.parse('2026-12-11T09:14:00+01:00'), MAINTENANT)).toBe('demain');
		expect(jourDuDepart(Date.parse('2026-12-12T06:00:00+01:00'), MAINTENANT)).toBe('samedi');
	});

	it('compte les jours à Lausanne, pas en UTC : 0 h 30 à Lausanne est encore la veille en UTC', () => {
		const minuitEtDemi = Date.parse('2026-12-11T00:30:00+01:00');
		expect(jourDuDepart(minuitEtDemi, Date.parse('2026-12-10T23:50:00+01:00'))).toBe('demain');
		expect(jourDuDepart(Date.parse('2026-07-01T00:30:00+02:00'), Date.parse('2026-06-30T23:00:00+02:00'))).toBe('demain');
		expect(jourDuDepart(Date.parse('2026-12-10T18:40:00+01:00'), MAINTENANT)).toBeNull();
	});
});

describe('départs à venir', () => {
	// Cas planté, mesuré à Epesses le 10 décembre 2026 : le R 4 de 17 h 12 avait 2 min de retard ; à 17 h 13, le
	// service ne le rendait plus, alors qu'il était encore attendu à 17 h 14.
	const enRetard = brut('17:12', 2);
	const parti = brut('17:10', 0);
	const aLHeure = brut('17:46', 0);
	const aTreizeHeures = Date.parse('2026-12-10T17:13:00+01:00');

	it('garde le train de 17 h 12 en retard de 2 min, encore attendu à 17 h 13', () => {
		const ds = aVenir(lireDeparts({ stationboard: [parti, enRetard, aLHeure] }), aTreizeHeures);
		expect(ds.map((d) => heure(d.prevu))).toEqual(['17 h 12', '17 h 46']);
	});

	it('retire le même train une fois son heure attendue passée', () => {
		const ds = aVenir(lireDeparts({ stationboard: [enRetard] }), Date.parse('2026-12-10T17:14:01+01:00'));
		expect(ds).toEqual([]);
	});

	it('préfère l’heure annoncée par le service à l’heure prévue plus le retard', () => {
		const annonce = { ...enRetard, stop: { ...enRetard.stop, prognosis: { departure: '2026-12-10T17:15:30+0100' } } };
		const [d] = lireDeparts({ stationboard: [annonce] });
		expect(d.attendu).toBe(Date.parse('2026-12-10T17:15:30+01:00'));
	});

	it('trie par heure attendue : un train en retard passe après celui qui part avant lui', () => {
		const tard = brut('17:20', 15, { to: 'Genève' });
		const suivant = brut('17:25', 0, { to: 'Brigue' });
		const ds = aVenir(lireDeparts({ stationboard: [tard, suivant] }), aTreizeHeures);
		expect(ds.map((d) => d.destination)).toEqual(['Brigue', 'Genève']);
	});

	it('sur le tableau réel de Lausanne, ne garde aucun train déjà parti', () => {
		const ds = aVenir(lireDeparts(lausanne), LU_A);
		expect(ds.length).toBeGreaterThan(10);
		expect(ds.every((d: Depart) => d.attendu >= LU_A)).toBe(true);
	});
});

describe('libellé du retard', () => {
	it('dit « sans temps réel » pour un retard inconnu, jamais « à l’heure » ni « +0 »', () => {
		expect(libelleRetard(null)).toBe('sans temps réel');
	});

	it('dit « à l’heure » pour un retard de 0 et « +3 min » pour 3', () => {
		expect(libelleRetard(0)).toBe('à l’heure');
		expect(libelleRetard(3)).toBe('+3 min');
	});

	it('dit l’avance d’un train annoncé plus tôt, en accord avec son heure attendue', () => {
		const [d] = lireDeparts({ stationboard: [brut('10:00', -2)] });
		expect(d.attendu - d.prevu).toBe(-2 * 60_000);
		expect(libelleRetard(d.retard)).toBe('−2\u00a0min');
	});
});

describe('ce que le tableau montre', () => {
	// Tour 5 de revue, Lausanne à 23 h 21 : l'EC de 23 h 16 annoncé à +42 min était 13e par heure attendue, et le
	// tableau, coupé à 12, le perdait alors que search.ch le montrait en tête.
	const MAINTENANT = Date.parse('2026-12-10T23:21:00+01:00');
	const reguliers = Array.from({ length: 14 }, (_, i) => brut(`23:${String(22 + i * 2).padStart(2, '0')}`, 0, { to: `Gare ${i}` }));
	const ec = brut('23:16', 42, { category: 'EC', number: null, to: 'Genève' });

	it('garde un train très en retard, 13e par heure attendue, pour qui l’attend à son heure prévue', () => {
		const montres = prochains(lireDeparts({ stationboard: [ec, ...reguliers] }), MAINTENANT);
		expect(montres.map((d) => d.destination)).toContain('Genève');
		expect(montres.length).toBe(NOMBRE_AFFICHE + 1);
		// Toujours trié par heure attendue : l'EC vient après les douze premiers.
		expect(montres.at(-1)!.destination).toBe('Genève');
	});

	it('coupe à douze quand aucun train plus loin n’était prévu avant le douzième', () => {
		const montres = prochains(lireDeparts({ stationboard: reguliers }), MAINTENANT);
		expect(montres.length).toBe(NOMBRE_AFFICHE);
	});
});

describe('dates du service', () => {
	it('lit le décalage sans deux-points comme avec, ce que tout navigateur sait lire', () => {
		expect(lireDate('2026-12-10T23:16:00+0100')).toBe(Date.parse('2026-12-10T23:16:00+01:00'));
		expect(lireDate('2026-06-10T23:16:00+0200')).toBe(Date.parse('2026-06-10T22:16:00+01:00'));
		expect(lireDate('2026-12-10T23:16:00+01:00')).toBe(Date.parse('2026-12-10T23:16:00+01:00'));
		expect(lireDate(null)).toBeNaN();
	});

	it('refuse une réponse dont aucune ligne ne se lit, plutôt que de dire « aucun départ »', () => {
		const ligne = brut('23:16', 0);
		ligne.stop.departure = 'jeudi soir';
		expect(() => lireDeparts({ stationboard: [ligne] })).toThrow(ReponseIllisible);
		expect(lireDeparts({ stationboard: [] })).toEqual([]);
	});
});

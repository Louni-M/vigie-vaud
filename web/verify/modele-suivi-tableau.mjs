// Vérificateur du suivi d'une Gare ouverte (Must not break de la couche Trains) : « un retard affiché est frais ».
// Il parcourt toutes les suites d'événements d'un petit modèle (horloge par pas de 30 s jusqu'à 3 min, page visible ou
// cachée, lecture réussie ou en échec, « Réessayer », fermeture de la fiche) en appelant les fonctions du site
// (`suivi.ts`, `tableau.ts`, `departs.ts`), et vérifie dans chaque état ce que la fiche montre (`vue`).
//
//   cd web && node --import ./verify/ts.mjs verify/suivi-tableau.mjs
//
// Ce fichier est le modèle ; le moteur, copié de property-checker.mjs (licence MIT, voir LICENCE-moteur.txt), est dans suivi-tableau.mjs.
import { arreter, auPas, DEBUT, lancer, rate, recu } from '../src/lib/couches/trains/suivi.js';
import { SEUIL_FRAIS_MS, vue } from '../src/lib/couches/trains/tableau.js';
import { libelleRetard } from '../src/lib/couches/trains/departs.js';

/** Le pas de l'horloge du modèle, et l'horizon. */
const PAS = 30_000;
const HORIZON = 180_000;

/** Un départ, à la forme que rend `lireDeparts`. */
const depart = (prevu, retard, destination) => ({
	prevu,
	retard,
	attendu: prevu + (retard ?? 0) * 60_000,
	ligne: 'R 4',
	categorie: 'R',
	destination,
	voie: '1',
	voieChangee: false,
	exploitant: 'CFF'
});

/**
 * Ce que rend toute lecture réussie : un train parti à l'heure prévue 0 mais en retard de 2 min (attendu à 2 min,
 * le piège du service), un train sans temps réel à 1 min, un à l'heure à 2 min 30.
 */
const DEPARTS = [depart(0, 2, 'Vallorbe'), depart(60_000, null, 'Echallens'), depart(150_000, 0, 'Vevey')];

const refus = (message) => {
	throw new Error(message);
};

const memeTableau = (a, b) => JSON.stringify(a.s.tableau) === JSON.stringify(b.s.tableau);
/** L'état de suivi après le pas est exactement `attendu` (tous ses champs). */
const suiviEst = (b, attendu, message) => JSON.stringify(b.s) === JSON.stringify(attendu) || message;
/** Ce que fait une réponse au tableau, d'après la spécification (pas d'après le code). */
const tableauApres = (a, issue) => {
	if (a.s.arrete) return a.s.tableau;
	if (issue === 'ok') return { etat: 'lu', departs: DEPARTS, consulteA: a.s.demandeA, echec: null };
	const avant = derniereLu(a);
	return avant ? { ...avant, echec: 'reseau' } : { etat: 'echec', cause: 'reseau' };
};
const derniereLu = (st) => (st.s.tableau.etat === 'lu' ? st.s.tableau : null);

export const model = {
	name: `suivi d'une Gare ouverte, pas de ${PAS / 1000} s jusqu'à ${HORIZON / 1000} s`,
	assumptions: [
		`l'horloge avance (ou recule) par pas de ${PAS / 1000} s entre 0 et ${HORIZON / 1000} s ; la minuterie du site (5 s) n'est pas modélisée, son pas (auPas) peut venir à chaque instant du modèle`,
		'une seule Gare suivie ; toute lecture réussie rend les mêmes trois départs ; la panne rend « reseau »',
		'la requête, son délai et la lecture du JSON ne sont pas modélisés : une réponse arrive ou échoue (recu, rate)',
		'liveness sous équité forte : un pas toujours possible finit par être fait, et le réseau finit par répondre'
	],
	refuses: 'throw',
	// `issue` est une variable du modèle : l'issue de la dernière lecture prise en compte, pour juger la vue.
	init: () => ({ t: 0, visible: true, issue: null, s: lancer(DEBUT, 0) }),
	terminal: (st) => (st.t === HORIZON || st.s.arrete) && !st.s.enVol,
	actions: [
		{
			name: 'avancer',
			pre: (st) => st.t + PAS <= HORIZON,
			apply: (st) => (st.t + PAS <= HORIZON ? { ...st, t: st.t + PAS } : refus("au-delà de l'horizon")),
			post: (a, b) => b.t === a.t + PAS || "l'horloge avance d'un pas"
		},
		{
			// L'horloge de l'appareil peut reculer (remise à l'heure).
			name: 'reculer',
			pre: (st) => st.t >= PAS,
			apply: (st) => (st.t >= PAS ? { ...st, t: st.t - PAS } : refus("avant l'origine")),
			post: (a, b) => b.t === a.t - PAS || "l'horloge recule d'un pas"
		},
		{
			name: 'cacher',
			pre: (st) => st.visible,
			apply: (st) => (st.visible ? { ...st, visible: false } : refus('déjà cachée')),
			post: (a, b) => b.visible === false || 'la page est cachée'
		},
		{
			name: 'montrer',
			pre: (st) => !st.visible,
			apply: (st) => (!st.visible ? { ...st, visible: true } : refus('déjà visible')),
			post: (a, b) => b.visible === true || 'la page est visible'
		},
		{
			// Le pas de la minuterie ou le retour sur la page : une lecture ne part que pour une page visible, une Gare
			// ouverte, aucune lecture en vol, et au moins 60 s après la dernière tentative.
			name: 'pas',
			// Appelé par la minuterie : refuser, c'est rendre `null` et ne rien lancer, jamais lever une erreur.
			refuses: 'unchanged',
			pre: (st) =>
				st.visible &&
				!st.s.arrete &&
				!st.s.enVol &&
				(st.s.derniereTentative === null || st.t - st.s.derniereTentative >= 60_000 || st.t < st.s.derniereTentative),
			apply: (st) => {
				const s = auPas(st.s, st.t, st.visible);
				return s ? { ...st, s } : st;
			},
			post: [
				(a, b) => b.s.enVol || 'une lecture est en vol',
				(a, b) => b.s.derniereTentative === a.t || 'la tentative est datée de maintenant',
				(a, b) => b.s.demandeA === a.t || "l'heure de la requête est maintenant",
				(a, b) => memeTableau(a, b) || 'le tableau ne change pas au départ de la lecture',
				(a, b) => suiviEst(b, { ...a.s, enVol: true, derniereTentative: a.t, demandeA: a.t }, 'seuls enVol et les heures changent')
			]
		},
		{
			// « Réessayer » : sans attendre la minute, mais jamais deux lectures à la fois, ni après la fermeture.
			name: 'reessayer',
			pre: (st) => !st.s.arrete && !st.s.enVol,
			apply: (st) => ({ ...st, s: lancer(st.s, st.t) }),
			post: [
				(a, b) => b.s.enVol || 'une lecture est en vol',
				(a, b) => b.s.derniereTentative === a.t || 'la tentative est datée de maintenant',
				(a, b) => b.s.demandeA === a.t || "l'heure de la requête est maintenant",
				(a, b) => memeTableau(a, b) || 'le tableau ne change pas au départ de la lecture',
				(a, b) => suiviEst(b, { ...a.s, enVol: true, derniereTentative: a.t, demandeA: a.t }, 'seuls enVol et les heures changent')
			]
		},
		{
			name: 'reussite',
			pre: (st) => st.s.enVol,
			apply: (st) => ({ ...st, s: recu(st.s, DEPARTS), issue: st.s.arrete ? st.issue : 'ok' }),
			post: [
				(a, b) => !b.s.enVol || 'plus rien en vol',
				(a, b) =>
					a.s.arrete
						? memeTableau(a, b) || 'une réponse après la fermeture ne change pas le tableau'
						: (b.s.tableau.etat === 'lu' &&
								b.s.tableau.echec === null &&
								b.s.tableau.consulteA === a.s.demandeA &&
								b.s.tableau.departs === DEPARTS) ||
							"le tableau est celui de la réponse, consulté à l'heure de la requête",
				(a, b) => (a.s.arrete ? b.issue === a.issue : b.issue === 'ok') || "l'issue suit la réponse prise en compte",
				(a, b) => suiviEst(b, { ...a.s, enVol: false, tableau: tableauApres(a, 'ok') }, 'seuls enVol et le tableau changent')
			]
		},
		{
			name: 'echec',
			pre: (st) => st.s.enVol,
			apply: (st) => ({ ...st, s: rate(st.s, 'reseau'), issue: st.s.arrete ? st.issue : 'ko' }),
			post: [
				(a, b) => !b.s.enVol || 'plus rien en vol',
				(a, b) => {
					if (a.s.arrete) return memeTableau(a, b) || 'une réponse après la fermeture ne change pas le tableau';
					const avant = derniereLu(a);
					if (!avant) return (b.s.tableau.etat === 'echec' && b.s.tableau.cause === 'reseau') || 'sans départs, le tableau est en échec';
					return (
						(b.s.tableau.etat === 'lu' &&
							b.s.tableau.echec === 'reseau' &&
							b.s.tableau.consulteA === avant.consulteA &&
							b.s.tableau.departs === avant.departs) ||
						'les départs restent, avec leur heure de consultation, marqués de l’échec'
					);
				},
				(a, b) => (a.s.arrete ? b.issue === a.issue : b.issue === 'ko') || "l'issue suit la réponse prise en compte",
				(a, b) => suiviEst(b, { ...a.s, enVol: false, tableau: tableauApres(a, 'ko') }, 'seuls enVol et le tableau changent')
			]
		},
		{
			name: 'fermer',
			// Fermer deux fois ne fait rien de plus : le suivi déjà arrêté revient tel quel.
			refuses: 'unchanged',
			pre: (st) => !st.s.arrete,
			apply: (st) => ({ ...st, s: arreter(st.s) }),
			post: [
				(a, b) => b.s.arrete || 'le suivi est arrêté',
				(a, b) => memeTableau(a, b) || 'fermer ne change pas le tableau',
				(a, b) => suiviEst(b, { ...a.s, arrete: true }, 'seul arrete change')
			]
		}
	],
	invariants: [
		{
			// Le cœur : un retard n'est présenté comme actuel que lu avec succès, à la dernière lecture, il y a moins de 90 s.
			name: 'actuel-seulement-frais',
			holds: (st) => {
				const v = vue(st.s.tableau, st.t);
				if (!v.actuel) return true;
				const lu = derniereLu(st);
				return (
					(lu !== null && lu.echec === null && st.issue === 'ok' && st.t >= lu.consulteA && st.t - lu.consulteA < SEUIL_FRAIS_MS) ||
					'des retards présentés comme actuels sans lecture réussie de moins de 90 s'
				);
			}
		},
		{
			name: 'echec-jamais-actuel',
			holds: (st) => st.issue !== 'ko' || !vue(st.s.tableau, st.t).actuel || 'des retards actuels après un échec'
		},
		{
			name: 'frais-est-actuel',
			holds: (st) => {
				const lu = derniereLu(st);
				// Un âge négatif (horloge reculée depuis la lecture) n'est pas frais : on ne sait plus quand elle a eu lieu.
				const frais = lu !== null && lu.echec === null && st.t >= lu.consulteA && st.t - lu.consulteA < SEUIL_FRAIS_MS;
				return !frais || vue(st.s.tableau, st.t).actuel || 'une lecture réussie de moins de 90 s non présentée comme actuelle';
			}
		},
		{
			// Le piège du service : un train en retard reste au tableau tant que son heure attendue n'est pas passée.
			name: 'aucun-train-attendu-perdu',
			holds: (st) => {
				const lu = derniereLu(st);
				if (!lu) return true;
				const montres = vue(st.s.tableau, st.t).departs;
				const perdu = lu.departs.find((d) => d.attendu >= st.t && !montres.includes(d));
				return !perdu || `le train de ${perdu.destination}, attendu à ${perdu.attendu / 1000} s, manque à ${st.t / 1000} s`;
			}
		},
		{
			name: 'montres-a-venir-et-tries',
			holds: (st) => {
				const montres = vue(st.s.tableau, st.t).departs;
				if (montres.some((d) => d.attendu < st.t)) return 'un train déjà parti est montré';
				return montres.every((d, i) => i === 0 || montres[i - 1].attendu <= d.attendu) || 'les départs ne sont pas triés par heure attendue';
			}
		},
		{
			name: 'inconnu-jamais-a-l-heure',
			holds: (st) =>
				vue(st.s.tableau, st.t)
					.departs.filter((d) => d.retard === null)
					.every((d) => !/à l’heure|\+0/.test(libelleRetard(d.retard))) || 'un retard inconnu dit « à l’heure » ou « +0 »'
		},
		{
			name: 'chargement-avant-reponse',
			holds: (st) => st.issue !== null || vue(st.s.tableau, st.t).etat === 'chargement' || 'la fiche montre autre chose que le chargement avant toute réponse'
		},
		{
			name: 'etat-et-cause-de-la-vue',
			holds: (st) => {
				const v = vue(st.s.tableau, st.t);
				if (v.etat !== st.s.tableau.etat) return `la vue dit ${v.etat} pour un tableau ${st.s.tableau.etat}`;
				return v.cause === (st.issue === 'ko' ? 'reseau' : null) || 'la cause montrée n’est pas celle de la dernière réponse';
			}
		},
		{
			name: 'une-lecture-a-la-fois',
			holds: (st) => !st.s.enVol || (st.s.demandeA !== null && st.s.demandeA === st.s.derniereTentative) || 'lecture en vol sans heure de requête'
		}
	],
	liveness: [
		{
			// Tant que la Gare est ouverte et la page visible, une lecture part au plus 60 s après la précédente.
			name: 'relecture-a-la-minute',
			from: (st) =>
				st.visible &&
				!st.s.arrete &&
				!st.s.enVol &&
				st.s.derniereTentative !== null &&
				(st.t - st.s.derniereTentative >= 60_000 || st.t < st.s.derniereTentative),
			to: (st) => st.s.enVol || st.s.arrete || !st.visible
		},
		{
			name: 'une-lecture-finit',
			from: (st) => st.s.enVol,
			to: (st) => !st.s.enVol
		}
	]
};

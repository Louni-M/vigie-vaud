// Vérificateur du sujet à l'écran (Must not break de la règle « le dernier sujet choisi est dessiné », ADR 0018 amendé) :
// il parcourt toutes les suites de choix d'un petit registre (rubrique du panneau, onglet de la fiche commune,
// élément ouvert, ouverture et fermeture d'une fiche commune) en appelant les fonctions du site (`sujet.ts`,
// `onglet.ts`, `dessin.ts`), et vérifie dans chaque état ce que la carte dessine et ce que la fiche montre.
//
//   cd web && node --import ./verify/ts.mjs verify/sujet.mjs
//
// Ce fichier est le modèle ; le moteur, copié de property-checker.mjs (licence MIT, voir LICENCE-moteur.txt), est dans sujet.mjs.
import {
	choisirElement,
	choisirOnglet,
	choisirRubrique,
	ongletDeLaRubrique,
	ouvrirCommune
} from '../src/lib/registre/sujet.js';
import { ongletCourant, ongletsDeLaFiche } from '../src/lib/registre/onglet.js';
import { coucheDessinee } from '../src/lib/registre/dessin.js';
import { SOMMAIRE } from '../src/lib/registre/url.js';

/**
 * La spécification : un seul sujet à l'écran (le défaut de `SUJET_UNIQUE`). Le modèle ne lit pas l'interrupteur du
 * site : le basculer à `false` fait échouer ce vérificateur, qu'il faut alors basculer aussi, exprès.
 */
const SUJET_UNIQUE = true;

const composant = () => Promise.resolve({ default: null });
/** Une couche du registre, à la forme de `CoucheInscrite`, réduite à ce que lisent les fonctions vérifiées. */
const couche = (id, { onglet = true, fiche = true, rubriques = [{ id, rang: 10 }], permanente = false } = {}) => ({
	id,
	nom: id,
	sources: [],
	permanente,
	rubriques: rubriques.map((r) => ({ nom: r.id, phrase: '', unite: { un: 'x', plusieurs: 'x' }, portee: 'canton', ...r })),
	composants: { ...(onglet && { Onglet: composant }), ...(fiche && { Fiche: composant }) }
});

/**
 * Le registre du modèle : Permis (premier onglet), Routes, Conseils (une rubrique à volet et une à fiche propre,
 * comme le Grand Conseil), Météo (un onglet sans rubrique ni élément), Hôtels de ville (permanente, ni rubrique ni
 * onglet), et Liste, une rubrique à volet dont la couche n'a pas d'onglet dans la fiche commune (aucune couche du site
 * n'a cette forme aujourd'hui ; sujet.ts la prévoit).
 */
const COUCHES = [
	couche('permis'),
	couche('routes'),
	{
		...couche('conseils', { rubriques: [{ id: 'conseils', rang: 20 }, { id: 'grand-conseil', rang: 21, fiche: 'grand-conseil' }] }),
		// Un texte du Grand Conseil (« gc-… ») va à la rubrique Grand Conseil, une séance communale à Conseils communaux.
		rubriqueDe: (el) => (el.startsWith('gc') ? 'grand-conseil' : 'conseils')
	},
	couche('meteo', { fiche: false, rubriques: [] }),
	couche('hotels-de-ville', { onglet: false, fiche: false, rubriques: [], permanente: true }),
	couche('liste', { onglet: false, fiche: false, rubriques: [{ id: 'liste', rang: 40 }] })
];
const ONGLETS = ['permis', 'routes', 'conseils', 'meteo'];
/** Les valeurs du panneau : le sommaire et les rubriques à volet. Météo n'en a pas. */
const PANNEAUX = [SOMMAIRE, 'permis', 'routes', 'conseils', 'liste'];

/** L'onglet que montre la fiche commune ouverte, et la couche que dessine la carte : les fonctions du site. */
const montre = (st) => (st.commune ? (ongletCourant(ongletsDeLaFiche(COUCHES, null), st.s.onglet, st.s.ouvert)?.id ?? null) : null);
const dessinee = (st) => coucheDessinee(COUCHES, { panneau: st.s.panneau, ongletCommune: montre(st) });
/** Le sujet de la rubrique ouverte, quand la fiche commune peut le montrer ; `null` sinon. */
const sujetAGauche = (st) => ongletDeLaRubrique(COUCHES, st.s.panneau);
const element = (c) => (c === 'gc' ? { couche: 'conseils', element: 'gc-1' } : { couche: c, element: `${c}-1` });
/**
 * Les éléments du modèle : un par couche à onglet qui en a (Météo n'en a pas), et un texte du Grand Conseil ouvert dans
 * la fiche commune.
 */
const ELEMENTS = ['permis', 'routes', 'conseils', 'gc'];
/** La couche de la rubrique ouverte à gauche (ici, une rubrique porte le nom de sa couche) ; `null` au sommaire. */
const coucheAGauche = (st) => (st.s.panneau === SOMMAIRE ? null : st.s.panneau);
/** Les couches à onglet sans rubrique : choisir leur onglet ramène le panneau au sommaire. */
const SANS_RUBRIQUE = ['meteo'];
/**
 * Spécification : le panneau reste au sommaire et sur une rubrique de la même couche ; sinon, il suit `c`, ou revient
 * au sommaire quand `c` n'a pas de rubrique.
 */
const panneauAttendu = (a, c) =>
	!SUJET_UNIQUE || coucheAGauche(a) === null || coucheAGauche(a) === c ? a.s.panneau : SANS_RUBRIQUE.includes(c) ? SOMMAIRE : c;
/** Hors de sa précondition, le registre n'appelle pas la fonction : l'état revient tel quel. */
const si = (pre, apply) => (st) => (pre(st) ? apply(st) : st);
const meme = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const model = {
	name: `sujet à l'écran, ${COUCHES.length} couches, SUJET_UNIQUE ${SUJET_UNIQUE}`,
	assumptions: [
		"une seule fiche commune à la fois, ouverte ou non ; la fiche propre (Grand Conseil) n'est pas modélisée : sans fiche commune, la carte suit la rubrique",
		"un élément par couche à onglet, ouvert dans la fiche commune ; l'historique et l'adresse ne sont pas modélisés (vérifiés par les tests du registre)",
		"le panneau reçoit le sommaire, une rubrique à volet, ou la rubrique d'une couche sans onglet (liste) ; une valeur inconnue est donnée au sommaire par l'adresse avant d'arriver ici",
		"météo a un onglet sans rubrique : la choisir ne peut ouvrir aucune rubrique dans le panneau",
		'liveness sous équité forte : un pas toujours possible finit par être fait'
	],
	// Les fonctions de sujet.ts ne refusent rien : chaque pas est permis partout où sa précondition l'est.
	refuses: 'unchanged',
	pinned: "l'état est entièrement jugé par les invariants (dessinée, montrée) et par les postconditions de chaque pas",
	init: () => ({ commune: false, s: { panneau: SOMMAIRE, onglet: null, ouvert: null } }),
	terminal: () => false,
	actions: [
		...PANNEAUX.map((id) => ({
			name: `rubrique:${id}`,
			pre: (st) => st.s.panneau !== id,
			apply: si((st) => st.s.panneau !== id, (st) => ({ ...st, s: choisirRubrique(COUCHES, st.s, id, st.commune) })),
			post: [
				(a, b) => b.s.panneau === id || 'le panneau ouvre la rubrique choisie',
				(a, b) => {
					const c = ongletDeLaRubrique(COUCHES, id);
					if (!a.commune || c === null) return (b.s.onglet === a.s.onglet && b.s.ouvert === a.s.ouvert) || "sans fiche commune ni onglet, l'onglet et l'élément ne bougent pas";
					return b.s.onglet === c || "la fiche commune passe sur l'onglet de la rubrique";
				},
				(a, b) => {
					const c = ongletDeLaRubrique(COUCHES, id);
					if (!a.commune || c === null) return true;
					return (a.s.ouvert?.couche === c ? b.s.ouvert === a.s.ouvert : b.s.ouvert === null) || "l'élément d'une autre couche se ferme, celui de la couche reste";
				},
				(a, b) => (id === SOMMAIRE || ongletDeLaRubrique(COUCHES, id) === null ? true : dessinee(b) === id) || 'la carte dessine la rubrique choisie',
				(a, b) => b.commune === a.commune || 'la fiche commune reste ouverte'
			]
		})),
		...ONGLETS.map((id) => ({
			name: `onglet:${id}`,
			pre: (st) => st.commune,
			apply: si((st) => st.commune, (st) => ({ ...st, s: choisirOnglet(COUCHES, st.s, id) })),
			post: [
				(a, b) => b.s.onglet === id || "l'onglet choisi",
				(a, b) => (a.s.ouvert?.couche === id ? b.s.ouvert === a.s.ouvert : b.s.ouvert === null) || "l'élément d'une autre couche se ferme",
				(a, b) => b.s.panneau === panneauAttendu(a, id) || "le panneau reste au sommaire et sur la même couche, sinon suit l'onglet",
				(a, b) => dessinee(b) === id || "la carte dessine l'onglet choisi"
			]
		})),
		...ELEMENTS.map((e) => ({ e, c: element(e).couche })).map(({ e, c }) => ({
			name: `element:${e}`,
			pre: (st) => st.commune && !meme(st.s.ouvert, element(e)),
			apply: si((st) => st.commune && !meme(st.s.ouvert, element(e)), (st) => ({ ...st, s: choisirElement(COUCHES, st.s, element(e)) })),
			post: [
				(a, b) => meme(b.s.ouvert, element(e)) || "l'élément est ouvert",
				(a, b) => b.s.onglet === c || "l'élément tient l'onglet de sa couche",
				(a, b) => {
					const vers = e === 'gc' ? SOMMAIRE : c;
					const attendu = coucheAGauche(a) === null || coucheAGauche(a) === c ? a.s.panneau : vers;
					return b.s.panneau === attendu || "le panneau reste au sommaire et sur la même couche, sinon suit la rubrique de l'élément";
				},
				(a, b) => dessinee(b) === c || "la carte dessine la couche de l'élément"
			]
		})),
		...[undefined, ...ONGLETS].map((demande) => ({
			name: `commune:${demande ?? 'sans-onglet'}`,
			pre: () => true,
			apply: (st) => ({ commune: true, s: ouvrirCommune(COUCHES, st.s, demande) }),
			post: [
				(a, b) => (b.commune && b.s.ouvert === null) || 'une fiche commune ouverte, sans élément',
				(a, b) => b.s.onglet === (demande ?? sujetAGauche(a) ?? a.s.onglet) || "l'onglet demandé, sinon celui de la rubrique ouverte, sinon l'ancien",
				(a, b) => b.s.panneau === (demande ? panneauAttendu(a, demande) : a.s.panneau) || "sans onglet demandé le panneau reste ; avec, il suit comme pour un onglet choisi"
			]
		})),
		{
			// L'interrupteur à `false` : l'onglet choisi ne fait jamais suivre le panneau. Ce pas sort de la spécification
			// (deux sujets à l'écran) : il est jugé depuis chaque état, sans entrer dans les états explorés.
			name: 'onglet-sans-suivre:routes',
			pre: (st) => st.commune,
			apply: (st) => st,
			post: [
				(a) => {
					const r = choisirOnglet(COUCHES, a.s, 'routes', false);
					return (r.panneau === a.s.panneau && r.onglet === 'routes') || "sans SUJET_UNIQUE, l'onglet change et le panneau reste";
				}
			]
		},
		{
			name: 'fermer-element',
			pre: (st) => st.s.ouvert !== null,
			apply: si((st) => st.s.ouvert !== null, (st) => ({ ...st, s: { ...st.s, ouvert: null } })),
			post: [(a, b) => (b.s.ouvert === null && b.s.onglet === a.s.onglet && b.s.panneau === a.s.panneau) || "seul l'élément se ferme, sur l'onglet de sa couche"]
		},
		{
			name: 'fermer-commune',
			pre: (st) => st.commune,
			apply: si((st) => st.commune, (st) => ({ commune: false, s: { ...st.s, ouvert: null } })),
			post: [(a, b) => (!b.commune && b.s.ouvert === null && b.s.panneau === a.s.panneau) || 'la fiche se ferme, le panneau reste']
		}
	],
	invariants: [
		{
			// Le cœur : avec une fiche commune ouverte, une rubrique à volet ouverte à gauche est le sujet que la carte
			// dessine et que montre la fiche. Jamais deux sujets à l'écran.
			name: 'un-seul-sujet',
			holds: (st) => {
				if (!SUJET_UNIQUE || !st.commune) return true;
				const gauche = sujetAGauche(st);
				if (gauche === null) return true;
				return (montre(st) === gauche && dessinee(st) === gauche) || `la rubrique ${gauche} est ouverte, la fiche montre ${montre(st)}, la carte dessine ${dessinee(st)}`;
			}
		},
		{
			name: 'la-carte-montre-la-fiche',
			holds: (st) => !st.commune || dessinee(st) === montre(st) || "la carte dessine autre chose que l'onglet de la fiche"
		},
		{
			name: 'sans-fiche-la-rubrique',
			holds: (st) => st.commune || dessinee(st) === (sujetAGauche(st) ?? (st.s.panneau === 'liste' ? 'liste' : null)) || 'sans fiche commune, la carte ne dessine pas la rubrique ouverte'
		},
		{
			name: 'element-dans-son-onglet',
			holds: (st) => st.s.ouvert === null || !st.commune || montre(st) === st.s.ouvert.couche || "l'élément ouvert n'est pas dans l'onglet montré"
		},
		{
			name: 'valeurs',
			holds: (st) =>
				(PANNEAUX.includes(st.s.panneau) && (st.s.onglet === null || ONGLETS.includes(st.s.onglet))) || `état hors du modèle : ${JSON.stringify(st.s)}`
		}
	],
	liveness: [
		{
			// Depuis tout état avec une fiche commune et deux sujets possibles, le choix d'une rubrique les accorde.
			name: 'toute-rubrique-se-revele',
			from: (st) => st.commune && st.s.panneau !== 'routes',
			to: (st) => st.s.panneau === 'routes' && dessinee(st) === 'routes'
		}
	]
};

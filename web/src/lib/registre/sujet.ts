// Le sujet à l'écran : la rubrique ouverte dans le panneau et l'onglet de la fiche commune s'accordent, pour que la
// carte dessine toujours le dernier sujet que le visiteur a choisi, à gauche comme à droite (ADR 0018, amendé en
// décembre 2026). Fonctions pures : le registre les appelle, le modèle de `verify/sujet.mjs` les vérifie.
import { rubriqueAVolet } from './rubriques.js';
import type { CoucheInscrite, Ouvert } from './types.js';
import { panneauDeLElement, SOMMAIRE } from './url.js';

/**
 * Interrupteur. `true` : choisir un onglet de la fiche commune, ou un élément d'une autre couche, fait suivre la
 * rubrique ouverte dans le panneau, et l'écran ne montre qu'un sujet. `false` : seule la rubrique choisie fait suivre
 * l'onglet ; le panneau ne bouge pas quand on change d'onglet.
 */
export const SUJET_UNIQUE = true;

/** Ce que le visiteur choisit : la rubrique du panneau, l'onglet de la fiche commune, l'élément ouvert. */
export interface Sujet {
	panneau: string;
	onglet: string | null;
	ouvert: Ouvert | null;
}

/** La couche d'une rubrique à volet, quand elle a un onglet dans la fiche commune ; `null` au sommaire ou sans onglet. */
export function ongletDeLaRubrique(couches: readonly CoucheInscrite[], panneau: string): string | null {
	const c = rubriqueAVolet(couches, panneau)?.couche;
	return c?.composants.Onglet ? c.id : null;
}

/** La rubrique à volet d'une couche ; le sommaire si elle n'en a pas. */
export const rubriqueDeLaCouche = (couches: readonly CoucheInscrite[], id: string): string =>
	couches.find((c) => c.id === id)?.rubriques?.find((r) => !r.fiche)?.id ?? SOMMAIRE;

/**
 * Le panneau ouvre une rubrique (ou revient au sommaire). Une fiche commune ouverte passe sur l'onglet de sa couche,
 * et l'élément ouvert d'une autre couche se ferme : il tenait l'onglet, et la carte avec lui. Le sommaire, une
 * rubrique sans onglet ou l'absence de fiche commune ne touchent ni l'onglet ni l'élément.
 */
export function choisirRubrique(
	couches: readonly CoucheInscrite[],
	s: Sujet,
	panneau: string,
	communeOuverte: boolean
): Sujet {
	const onglet = communeOuverte ? ongletDeLaRubrique(couches, panneau) : null;
	if (onglet === null) return { ...s, panneau };
	return { panneau, onglet, ouvert: s.ouvert?.couche === onglet ? s.ouvert : null };
}

/**
 * Le panneau après le choix d'un sujet dans la fiche (son onglet, ou un élément de cette couche) : avec `unique`, une
 * rubrique à volet d'une autre couche devient `rubrique`, celle du sujet (le sommaire si sa couche n'en a pas) ; une
 * rubrique de la même couche et le sommaire restent.
 */
export function panneauQuiSuit(
	couches: readonly CoucheInscrite[],
	panneau: string,
	couche: string,
	unique = SUJET_UNIQUE,
	rubrique = rubriqueDeLaCouche(couches, couche)
): string {
	const ouverte = rubriqueAVolet(couches, panneau);
	if (!unique || ouverte === null || ouverte.couche.id === couche) return panneau;
	return rubrique;
}

/** Un onglet choisi dans la fiche commune : l'onglet change, le panneau suit (`panneauQuiSuit`). */
export function choisirOnglet(
	couches: readonly CoucheInscrite[],
	s: Sujet,
	onglet: string,
	unique = SUJET_UNIQUE
): Sujet {
	return {
		panneau: panneauQuiSuit(couches, s.panneau, onglet, unique),
		onglet,
		ouvert: s.ouvert?.couche === onglet ? s.ouvert : null
	};
}

/** Un élément ouvert : il tient l'onglet de sa couche, et le panneau suit, vers la rubrique de l'élément. */
export function choisirElement(
	couches: readonly CoucheInscrite[],
	s: Sujet,
	o: Ouvert,
	unique = SUJET_UNIQUE
): Sujet {
	const rubrique = panneauDeLElement(couches, o);
	return { panneau: panneauQuiSuit(couches, s.panneau, o.couche, unique, rubrique), onglet: o.couche, ouvert: o };
}

/**
 * L'onglet d'une fiche commune qu'on ouvre : celui que demande l'ouverture, sinon celui de la rubrique ouverte dans le
 * panneau (on regardait ce sujet), sinon celui qu'on avait.
 */
export const ongletALOuverture = (
	couches: readonly CoucheInscrite[],
	s: Sujet,
	demande: string | null | undefined
): string | null => demande ?? ongletDeLaRubrique(couches, s.panneau) ?? s.onglet;

/**
 * Une fiche commune qu'on ouvre, sans élément : sur l'onglet `ongletALOuverture` ; un onglet demandé (la marque d'un
 * Incident) fait suivre la rubrique ouverte, comme un onglet choisi.
 */
export function ouvrirCommune(
	couches: readonly CoucheInscrite[],
	s: Sujet,
	demande: string | null | undefined,
	unique = SUJET_UNIQUE
): Sujet {
	const onglet = ongletALOuverture(couches, s, demande);
	return { panneau: demande ? panneauQuiSuit(couches, s.panneau, demande, unique) : s.panneau, onglet, ouvert: null };
}

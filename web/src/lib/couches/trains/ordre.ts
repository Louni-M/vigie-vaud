import type { Zone } from '#lib/types.js';

/**
 * L'ordre de la liste des Gares de la rubrique Trains (Profondeur, choix de goût) : `proximite`, la plus proche du
 * centre de la zone affichée d'abord, ou `nom`, l'ordre alphabétique de la première version. La proximité est
 * l'ordre par défaut : la liste suit la carte, et zoomer sur un quartier met ses Gares en tête ; l'ordre alphabétique
 * reste plus commode pour qui cherche un nom, ce que fait aussi la recherche.
 *
 * Pour couper : mettre `nom` ici (ou supprimer ce fichier et son appel dans `Volet.svelte`).
 */
export type Ordre = 'proximite' | 'nom';
export const ORDRE_LISTE: Ordre = 'proximite' as Ordre;

type Placee = { nom: string; position: [number, number] };

/** Distance au carré, en degrés de latitude, d'une position au centre de la zone : les longitudes sont ramenées à la
 *  latitude du centre (à 46,5° nord, un degré de longitude vaut 0,69 degré de latitude). */
function eloignement([lon, lat]: [number, number], zone: Zone): number {
	const [o, s, e, n] = zone;
	const clat = (s + n) / 2;
	const dx = (lon - (o + e) / 2) * Math.cos((clat * Math.PI) / 180);
	const dy = lat - clat;
	return dx * dx + dy * dy;
}

/**
 * Les Gares déjà triées par nom, dans l'ordre de la liste : par proximité du centre de la zone (à égalité, l'ordre
 * par nom reste), ou telles quelles. Sans zone (tout le canton), l'ordre par nom.
 */
export function ordonner<G extends Placee>(parNom: readonly G[], zone: Zone | null, ordre: Ordre = ORDRE_LISTE): G[] {
	if (ordre === 'nom' || !zone) return [...parNom];
	return parNom
		.map((g, i) => ({ g, i, d: eloignement(g.position, zone) }))
		.sort((a, b) => a.d - b.d || a.i - b.i)
		.map(({ g }) => g);
}

/** La phrase sous le compte de la liste, qui dit son ordre. */
export const inviteListe = (zone: Zone | null, ordre: Ordre = ORDRE_LISTE) =>
	ordre === 'proximite' && zone
		? 'Les plus proches du centre de la carte d’abord. Choisissez une gare pour voir ses prochains départs.'
		: 'Choisissez une gare pour voir ses prochains départs.';

import type { Zone } from '#lib/types.js';

/**
 * Règles pures sur les Gares : celles de la zone affichée, celles d'une commune, la recherche par nom. Les
 * composants et le compte du sommaire les appellent, pour qu'une Gare compte et se liste de la même façon partout.
 */

type GareListee = { id: number; nom: string; position: [number, number]; commune: { slug: string } };

/** La Gare est dans la zone (bords compris) ; sans zone, tout le canton. */
export const dansZone = (g: Pick<GareListee, 'position'>, zone: Zone | null) => {
	if (!zone) return true;
	const [o, s, e, n] = zone;
	const [lon, lat] = g.position;
	return lon >= o && lon <= e && lat >= s && lat <= n;
};

const comparer = new Intl.Collator('fr-CH', { sensitivity: 'base', numeric: true }).compare;

/** Les Gares de la zone, par nom. */
export const garesDeLaZone = <G extends GareListee>(gares: readonly G[], zone: Zone | null): G[] =>
	gares.filter((g) => dansZone(g, zone)).sort((a, b) => comparer(a.nom, b.nom));

/** Les Gares d'une commune, par nom. */
export const garesDeLaCommune = <G extends GareListee>(gares: readonly G[], slug: string): G[] =>
	gares.filter((g) => g.commune.slug === slug).sort((a, b) => comparer(a.nom, b.nom));

/** Minuscules sans accents ni ponctuation, pour comparer un nom tapé à celui d'une Gare. */
export const sansAccents = (s: string) =>
	s
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();

/**
 * Le nom d'une Gare tel qu'on le cherche : sans accents, « Saint » et « Sainte » abrégés comme Didok les écrit
 * (« St-Saphorin »), et sans le mot « gare » en tête, que le site écrit devant chaque nom (« Gare de Lausanne »).
 */
export const nomCherche = (s: string) =>
	sansAccents(s)
		.replace(/\bsainte\b/g, 'ste')
		.replace(/\bsaint\b/g, 'st')
		.replace(/^gare (de |du |des |d )?(?=\S)/, '')
		.replace(/(?<=\S) gare$/, '');

/** N° Didok de l'élément `?g=`, ou `null` si ce n'en est pas un (sept chiffres, 85… en Suisse). */
export const idGare = (element: string) => (/^85\d{5}$/.test(element) ? Number(element) : null);

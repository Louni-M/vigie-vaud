/*
 * Limites de la carte. SWISSIMAGE s'arrête à l'ouest entre 4,57° et 4,68° E, et ses tuiles y sont blanches : la carte
 * ne montre rien au-delà de `LIMITES`, dont l'ouest reste en deçà.
 *
 * MapLibre n'applique `maxBounds` qu'à la partie de la carte hors de ses marges (`padding`) : la bande sous le panneau
 * posé à gauche passait au-delà de l'ouest, et le blanc des tuiles se voyait sous le panneau quand on dézoomait.
 * `contraindre` remplace sa règle : la carte entière, marges comprises, reste dans les limites.
 */

/** Ouest, sud, est, nord (degrés). Largeur inchangée depuis la première limite : le dézoom maximal reste celui-là. */
export const LIMITES: [number, number, number, number] = [4.7, 45.5, 8.7, 47.6];

/** Largeur (px) du monde au zoom 0, celle de MapLibre. */
const TUILE = 512;

const xDeLng = (lng: number) => (180 + lng) / 360;
const yDeLat = (lat: number) => (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
const lngDeX = (x: number) => x * 360 - 180;
const latDeY = (y: number) => (360 / Math.PI) * Math.atan(Math.exp(((180 - y * 360) * Math.PI) / 180)) - 90;
const borne = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

export interface Ecran {
	/** Taille de la carte (px). */
	largeur: number;
	hauteur: number;
	/** Marges de MapLibre (px), 0 si absentes : le centre de la vue est celui de ce qui reste. */
	marges: { top?: number; right?: number; bottom?: number; left?: number };
	zoomMin: number;
	zoomMax: number;
}

/**
 * Le centre et le zoom les plus proches de ceux demandés pour lesquels la carte entière, marges comprises, reste dans
 * `limites` : le zoom monte jusqu'à ce que les limites couvrent la carte, puis le centre se déplace juste assez.
 */
export function contraindre(
	ecran: Ecran,
	lng: number,
	lat: number,
	zoom: number,
	limites: readonly [number, number, number, number] = LIMITES
): { lng: number; lat: number; zoom: number } {
	const [ouest, sud, est, nord] = limites;
	const { largeur, hauteur } = ecran;
	const { top = 0, right = 0, bottom = 0, left = 0 } = ecran.marges;
	const x0 = xDeLng(ouest);
	const x1 = xDeLng(est);
	const y0 = yDeLat(nord);
	const y1 = yDeLat(sud);

	const zoomCouvrant = Math.log2(Math.max(largeur / (x1 - x0), hauteur / (y1 - y0)) / TUILE);
	const z = Math.max(borne(zoom, ecran.zoomMin, ecran.zoomMax), zoomCouvrant);
	const monde = TUILE * 2 ** z;

	// Du centre de la vue (milieu de ce qui reste hors des marges) au coin haut gauche de la carte entière.
	const versGauche = left + (largeur - left - right) / 2;
	const versHaut = top + (hauteur - top - bottom) / 2;
	const gauche = borne(xDeLng(lng) * monde - versGauche, x0 * monde, x1 * monde - largeur);
	const haut = borne(yDeLat(lat) * monde - versHaut, y0 * monde, y1 * monde - hauteur);

	return { lng: lngDeX((gauche + versGauche) / monde), lat: latDeY((haut + versHaut) / monde), zoom: z };
}

/** Longitude du bord gauche de la carte entière, pour une vue donnée (les tests s'en servent). */
export function ouestVisible(ecran: Ecran, lng: number, zoom: number): number {
	const monde = TUILE * 2 ** zoom;
	const { left = 0, right = 0 } = ecran.marges;
	const versGauche = left + (ecran.largeur - left - right) / 2;
	return lngDeX((xDeLng(lng) * monde - versGauche) / monde);
}

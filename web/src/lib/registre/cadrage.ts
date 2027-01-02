import type { Centre, Emprise } from '#lib/types.js';
import { coordonnee } from './url.js';

/** Ordonnée de Mercator d'une latitude (degrés), celle de la carte : la symétrie se fait à l'écran, pas en degrés. */
const versY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const versLat = (y: number) => (Math.atan(Math.exp(y)) * 360) / Math.PI - 90;

/**
 * L'emprise qui contient `cadre` et dont `centre` [lon, lat] est le milieu : cadrée, elle montre toute la commune avec
 * son hôtel de ville au centre de la vue. Chaque côté s'étend jusqu'à l'écart le plus grand entre le centre et un bord
 * de `cadre`.
 */
export function cadreAutourDe(cadre: Emprise, [lon, lat]: [number, number]): Emprise {
	const [ouest, sud, est, nord] = cadre;
	const dx = Math.max(lon - ouest, est - lon, 0);
	const y = versY(lat);
	const dy = Math.max(y - versY(sud), versY(nord) - y, 0);
	return [lon - dx, versLat(y - dy), lon + dx, versLat(y + dy)];
}

type Point = Pick<Centre, 'lon' | 'lat'>;

/** Rayon (m) autour de la position de l'appareil où le centre d'une vue dirait encore où elle est. */
export const RAYON_PRIVE = 200;
/** Mètres par degré de latitude : une valeur ronde, et la Terre prise pour une sphère. `MARGE` couvre l'écart (0,3 m). */
const DEGRE = 111_320;
const MARGE = 1;

/** Une vue centrée sur `centre`, telle que l'adresse l'écrirait, serait à moins de `RAYON_PRIVE` de `position`. */
export function autourDe(position: Point, centre: Point): boolean {
	const dLat = Number(coordonnee(centre.lat)) - position.lat;
	const dLon = (Number(coordonnee(centre.lon)) - position.lon) * Math.cos((position.lat * Math.PI) / 180);
	return Math.hypot(dLat, dLon) * DEGRE < RAYON_PRIVE + MARGE;
}

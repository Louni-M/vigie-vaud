import type { Map as MlMap } from 'maplibre-gl';

/**
 * Le pictogramme d'une Gare (Profondeur) : un avant de train, encre sur le disque blanc de la Gare, dessiné à partir
 * du zoom 14, quand le disque est assez grand pour le porter. Il distingue une Gare du disque plein d'un hôtel de
 * ville, surtout sur la vue aérienne, où deux disques se confondent. Le calque ne reçoit aucun clic : le disque
 * dessous reste la cible.
 *
 * Pour couper : supprimer ce fichier et ses deux appels dans `Carte.svelte` (`ajouterPicto`, `PICTO` dans le
 * nettoyage et le fondu).
 */

export const IMAGE = 'trains-picto';
export const PICTO = 'trains-gares-picto';
/** À partir de ce zoom, le pictogramme est dessiné dans le disque. */
export const ZOOM_PICTO = 14;

/** L'avant d'un train, 32 × 32 px pour un affichage à 16 px (pixelRatio 2). */
function dessiner(encre: string): ImageData {
	const c = document.createElement('canvas');
	c.width = c.height = 32;
	const g = c.getContext('2d')!;
	g.fillStyle = encre;
	g.strokeStyle = encre;
	g.lineWidth = 2.5;
	g.lineCap = 'round';
	// Caisse.
	g.beginPath();
	g.roundRect(8, 3, 16, 21, 5);
	g.fill();
	// Pare-brise et phares, évidés.
	g.globalCompositeOperation = 'destination-out';
	g.beginPath();
	g.roundRect(11, 7, 10, 7, 2);
	g.fill();
	for (const x of [12.5, 19.5]) {
		g.beginPath();
		g.arc(x, 19, 1.8, 0, 2 * Math.PI);
		g.fill();
	}
	g.globalCompositeOperation = 'source-over';
	// Rails.
	g.beginPath();
	g.moveTo(11, 25);
	g.lineTo(8, 29.5);
	g.moveTo(21, 25);
	g.lineTo(24, 29.5);
	g.stroke();
	return g.getImageData(0, 0, 32, 32);
}

/** Ajoute l'image (une fois par carte) et le calque du pictogramme, au-dessus du disque `dessus`. */
export function ajouterPicto(map: MlMap, source: string, avant: string | undefined, encre: string, fondu: number) {
	if (!map.hasImage(IMAGE)) map.addImage(IMAGE, dessiner(encre), { pixelRatio: 2 });
	map.addLayer(
		{
			id: PICTO,
			type: 'symbol',
			source,
			minzoom: ZOOM_PICTO,
			layout: {
				'icon-image': IMAGE,
				'icon-size': ['interpolate', ['linear'], ['zoom'], ZOOM_PICTO, 0.6, 17, 0.85],
				// Toutes les Gares portent leur pictogramme, même serrées : aucune ne doit disparaître de la carte.
				'icon-allow-overlap': true,
				'icon-ignore-placement': true
			},
			paint: { 'icon-opacity': 0, 'icon-opacity-transition': { duration: fondu, delay: 0 } }
		},
		avant
	);
}

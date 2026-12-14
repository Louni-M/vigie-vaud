<script lang="ts">
	/*
	 * Carte de la couche Conseils : le seul marqueur du Grand Conseil, une épingle sarcelle, au Parlement. Aux petits
	 * zooms, il est décalé à l'écran vers le nord-est, pour qu'on puisse cliquer aussi sur l'hôtel de ville de Lausanne
	 * tout proche ; le décalage s'annule vers le zoom 14. C'est un calque de la carte, et non un marqueur HTML : les
	 * hôtels de ville, dessinés au-dessus de toutes les couches, restent ainsi au-dessus de lui. Il est
	 * toujours dessiné, quelle que soit la couche dessinée : il apparaît en fondu à l'arrivée.
	 * Un clic sur le marqueur ouvre la fiche du Grand Conseil, sauf si un hôtel de ville, au-dessus, est sous le clic.
	 */
	import { onMount, untrack } from 'svelte';
	import type { ExpressionSpecification, MapLayerMouseEvent } from 'maplibre-gl';
	import type { Contexte } from '#lib/registre/types.js';
	import { retirerDeLaCarte } from '#lib/socle/carte.js';
	import { FICHE_GRAND_CONSEIL } from './cles.js';
	import { imageGrandConseil, MARGE } from './marqueur.js';
	import { COULEUR_CONSEILS, PARLEMENT, type ParametresConseils } from './index.js';

	let { ctx }: { ctx: Contexte<ParametresConseils> } = $props();

	const map = untrack(() => ctx.map);
	const avant = untrack(() => ctx.avant);
	const SOURCE = 'conseils-grand-conseil';
	const MARQUEUR = 'conseils-grand-conseil';
	const IMAGE = 'conseils-grand-conseil';
	const FONDU = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 350;

	/** Décalage à l'écran (px), du zoom du canton au zoom 14 où il s'annule : une quinzaine de pixels vers le nord-est. */
	const DECALAGE: ExpressionSpecification = [
		'interpolate',
		['linear'],
		['zoom'],
		8,
		['literal', [11, -11]],
		14,
		['literal', [0, 0]]
	];

	// L'épingle du Parlement, pointe sur le bâtiment (`marqueur.ts`, et son interrupteur `DESSIN_GRAND_CONSEIL`).
	const image = imageGrandConseil(COULEUR_CONSEILS);
	const marge = MARGE;
	map.addImage(IMAGE, image, { pixelRatio: 2 });
	map.addSource(SOURCE, {
		type: 'geojson',
		data: {
			type: 'FeatureCollection',
			features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: PARLEMENT }, properties: {} }]
		}
	});
	map.addLayer(
		{
			id: MARQUEUR,
			type: 'symbol',
			source: SOURCE,
			layout: {
				'icon-image': IMAGE,
				// La pointe de l'épingle sur le Parlement (sans la marge de l'ombre).
				'icon-anchor': 'bottom',
				'icon-offset': [0, marge],
				'icon-allow-overlap': true,
				'icon-ignore-placement': true
			},
			paint: {
				'icon-translate': DECALAGE,
				'icon-translate-anchor': 'viewport',
				'icon-opacity': 0,
				'icon-opacity-transition': { duration: FONDU, delay: 0 }
			}
		},
		avant
	);

	// Fondu à l'arrivée : le marqueur est ajouté transparent, puis apparaît.
	map.setPaintProperty(MARQUEUR, 'icon-opacity', 1);

	/** Le marqueur ouvre la fiche du Grand Conseil ; l'hôtel de ville de Lausanne, dessiné au-dessus, l'emporte. */
	function clic(e: MapLayerMouseEvent) {
		if (ctx.recouvert([e.point.x, e.point.y])) return;
		ctx.ouvrir({ fiche: FICHE_GRAND_CONSEIL });
	}
	const pointeur = () => (map.getCanvas().style.cursor = 'pointer');
	const sansPointeur = () => (map.getCanvas().style.cursor = '');
	map.on('click', MARQUEUR, clic);
	map.on('mouseenter', MARQUEUR, pointeur);
	map.on('mouseleave', MARQUEUR, sansPointeur);

	onMount(() => () => {
		map.off('click', MARQUEUR, clic);
		map.off('mouseenter', MARQUEUR, pointeur);
		map.off('mouseleave', MARQUEUR, sansPointeur);
		retirerDeLaCarte(map, [MARQUEUR], [SOURCE]);
		if (map.style && map.hasImage(IMAGE)) map.removeImage(IMAGE);
	});
</script>

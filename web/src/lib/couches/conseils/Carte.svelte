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
	import type { ExpressionSpecification, MapLayerMouseEvent, Popup } from 'maplibre-gl';
	import type { Contexte } from '#lib/registre/types.js';
	import { retirerDeLaCarte } from '#lib/socle/carte.js';
	import { FICHE_GRAND_CONSEIL } from './cles.js';
	import { HAUTEUR_EPINGLE, imageGrandConseil, MARGE } from './marqueur.js';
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

	/** Taille de l'épingle quand la fiche du Grand Conseil est ouverte : plus grande, comme l'hôtel de ville ouvert. */
	const OUVERT = 1.25;
	const ouvert = $derived(ctx.fiche?.id === FICHE_GRAND_CONSEIL);
	// L'épingle grandit autour de sa pointe (`icon-anchor` : bottom), qui reste sur le Parlement.
	$effect(() => void map.setLayoutProperty(MARQUEUR, 'icon-size', ouvert ? OUVERT : 1));

	/** Le marqueur ouvre la fiche du Grand Conseil ; l'hôtel de ville de Lausanne, dessiné au-dessus, l'emporte. */
	function clic(e: MapLayerMouseEvent) {
		if (ctx.recouvert([e.point.x, e.point.y])) return;
		ctx.ouvrir({ fiche: FICHE_GRAND_CONSEIL });
	}

	/** Le décalage du marqueur au zoom courant (`DECALAGE`), en pixels. */
	function decalage(): [number, number] {
		const t = Math.min(1, Math.max(0, (map.getZoom() - 8) / 6));
		return [11 * (1 - t), -11 * (1 - t)];
	}

	onMount(() => {
		let detruit = false;
		let bulle: Popup | undefined;

		/**
		 * Au survol, une bulle nomme le marqueur, qui ne porte plus de lettres : « Grand Conseil », et où il siège.
		 * L'hôtel de ville de Lausanne, au-dessus, garde la sienne.
		 */
		function survol(e: MapLayerMouseEvent) {
			if (ctx.recouvert([e.point.x, e.point.y])) return quitter();
			map.getCanvas().style.cursor = 'pointer';
			if (!bulle || bulle.isOpen()) return;
			const contenu = document.createElement('div');
			contenu.className = 'bulle-grand-conseil';
			const titre = document.createElement('strong');
			titre.textContent = 'Grand Conseil';
			const lieu = document.createElement('span');
			lieu.textContent = 'Le Parlement vaudois, à Lausanne';
			contenu.append(titre, lieu);
			const [dx, dy] = decalage();
			bulle
				.setOffset([dx, dy - HAUTEUR_EPINGLE * (ouvert ? OUVERT : 1)])
				.setLngLat(PARLEMENT)
				.setDOMContent(contenu)
				.addTo(map);
		}
		function quitter() {
			map.getCanvas().style.cursor = '';
			bulle?.remove();
		}

		import('maplibre-gl').then(({ Popup }) => {
			if (!detruit) bulle = new Popup({ closeButton: false, closeOnClick: false, anchor: 'bottom' });
		});
		map.on('click', MARQUEUR, clic);
		map.on('mousemove', MARQUEUR, survol);
		map.on('mouseleave', MARQUEUR, quitter);
		map.on('movestart', quitter);

		return () => {
			detruit = true;
			bulle?.remove();
			map.off('click', MARQUEUR, clic);
			map.off('mousemove', MARQUEUR, survol);
			map.off('mouseleave', MARQUEUR, quitter);
			map.off('movestart', quitter);
			retirerDeLaCarte(map, [MARQUEUR], [SOURCE]);
			if (map.style && map.hasImage(IMAGE)) map.removeImage(IMAGE);
		};
	});
</script>

<style>
	:global(.bulle-grand-conseil) {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 13px;
	}
	:global(.bulle-grand-conseil span) {
		color: var(--color-muted);
	}
</style>

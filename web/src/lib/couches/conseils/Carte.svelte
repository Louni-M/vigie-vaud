<script lang="ts">
	/*
	 * Carte de la couche Conseils : le seul marqueur du Grand Conseil, une plaque sarcelle, au Parlement. Aux petits
	 * zooms, il est décalé à l'écran vers le nord-est, pour qu'on puisse cliquer aussi sur l'hôtel de ville de Lausanne
	 * tout proche ; le décalage s'annule vers le zoom 16. C'est un calque de la carte, et non un marqueur HTML : les
	 * hôtels de ville, dessinés au-dessus de toutes les couches, restent ainsi au-dessus de lui. Il est
	 * toujours dessiné, quelle que soit la couche dessinée : il apparaît en fondu à l'arrivée.
	 * Un clic sur le marqueur ouvre la fiche du Grand Conseil, sauf si un hôtel de ville, au-dessus, est sous le clic.
	 */
	import { onMount, untrack } from 'svelte';
	import type { ExpressionSpecification, MapLayerMouseEvent, Popup } from 'maplibre-gl';
	import type { Contexte } from '#lib/registre/types.js';
	import { retirerDeLaCarte } from '#lib/socle/carte.js';
	import { FICHE_GRAND_CONSEIL } from './cles.js';
	import { geometrie, imageGrandConseil, MARGE } from './marqueur.js';
	import { COULEUR_CONSEILS, PARLEMENT, type ParametresConseils } from './index.js';

	let { ctx }: { ctx: Contexte<ParametresConseils> } = $props();

	const map = untrack(() => ctx.map);
	const avant = untrack(() => ctx.avant);
	const SOURCE = 'conseils-grand-conseil';
	const MARQUEUR = 'conseils-grand-conseil';
	const IMAGE = 'conseils-grand-conseil';
	const FONDU = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 350;

	/**
	 * Décalage à l'écran (px) selon le zoom, en paliers interpolés : plein sud aux zooms du canton, où les hôtels de
	 * ville se serrent partout autour de Lausanne sauf sur le lac ; puis par l'ouest, hors de l'hôtel de ville de
	 * Lausanne et de la marque de ses Incidents (au sud-ouest du Parlement, à quelques pixels), jusqu'au nord-ouest aux
	 * zooms de la ville, hors de l'étiquette « LAUSANNE » à l'est ; nul au zoom 16, sur le Parlement.
	 */
	const PALIERS: [number, [number, number]][] = [
		[8, [0, 30]],
		[9.5, [0, 30]],
		[10.25, [-54, 6]],
		[11.5, [-34, -32]],
		[16, [0, 0]]
	];
	const DECALAGE: ExpressionSpecification = [
		'interpolate',
		['linear'],
		['zoom'],
		...PALIERS.flatMap(([z, d]): [number, ExpressionSpecification] => [z, ['literal', d]])
	];

	// La plaque du Parlement (`marqueur.ts`, et ses interrupteurs `FORME_GRAND_CONSEIL` et `DESSIN_GRAND_CONSEIL`).
	const image = imageGrandConseil(COULEUR_CONSEILS);
	const { ancre, dessus } = geometrie();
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
				// Le centre de la plaque, ou la pointe d'une épingle, sur le Parlement (sans la marge de l'ombre).
				'icon-anchor': ancre,
				'icon-offset': [0, ancre === 'bottom' ? MARGE : 0],
				'icon-allow-overlap': true,
				'icon-ignore-placement': true,
				// Son nom, à gauche, dès les zooms de la ville : au doigt, il n'y a pas de survol. Il cède la place aux
				// noms du fond de carte plutôt que de les couvrir, et la plaque reste sans lui.
				'text-field': 'Grand Conseil',
				'text-font': ['Frutiger Neue Condensed Bold'],
				'text-size': 13,
				'text-anchor': 'right',
				'text-offset': [-1.3, 0],
				'text-optional': true
			},
			paint: {
				'icon-translate': DECALAGE,
				'icon-translate-anchor': 'viewport',
				'text-translate': DECALAGE,
				'text-translate-anchor': 'viewport',
				'text-color': COULEUR_CONSEILS,
				'text-halo-color': '#fff',
				'text-halo-width': 1.5,
				'text-opacity': 0,
				'icon-opacity': 0,
				'icon-opacity-transition': { duration: FONDU, delay: 0 }
			}
		},
		avant
	);

	/**
	 * Opacité du marqueur quand la couche dessinée réclame ses éléments (Incidents, Trains) : il s'estompe comme les
	 * hôtels de ville et lui cède le clic ; le sujet de la carte, ce sont ses marques. Sa fiche ouverte, il reste plein.
	 */
	const OPACITE_ESTOMPEE = 0.35;
	// Fondu à l'arrivée (le marqueur est ajouté transparent, puis apparaît), et quand la couche dessinée change.
	/** Zoom dès lequel la plaque porte son nom : celui où elle a quitté le lac pour l'ouest de Lausanne. */
	const ZOOM_NOM = 10;
	$effect(() => {
		const o = ctx.estompee && !ouvert ? OPACITE_ESTOMPEE : 1;
		map.setPaintProperty(MARQUEUR, 'icon-opacity', o);
		// Estompée, elle se tait : son nom à côté des marques demandées ne serait qu'un reste illisible.
		map.setPaintProperty(MARQUEUR, 'text-opacity', ['step', ['zoom'], 0, ZOOM_NOM, o < 1 ? 0 : 1]);
	});

	/** Taille du marqueur quand la fiche du Grand Conseil est ouverte : plus grand, comme l'hôtel de ville ouvert. */
	const OUVERT = 1.25;
	const ouvert = $derived(ctx.fiche?.id === FICHE_GRAND_CONSEIL);
	// Le marqueur grandit autour de son ancre, qui reste sur le Parlement.
	$effect(() => void map.setLayoutProperty(MARQUEUR, 'icon-size', ouvert ? OUVERT : 1));

	/** Le marqueur ouvre la fiche du Grand Conseil ; l'hôtel de ville de Lausanne, dessiné au-dessus, l'emporte. */
	function clic(e: MapLayerMouseEvent) {
		if (ctx.recouvert([e.point.x, e.point.y]) || ctx.cede([e.point.x, e.point.y])) return;
		ctx.ouvrir({ fiche: FICHE_GRAND_CONSEIL });
	}

	/** Le décalage du marqueur au zoom courant (`DECALAGE`), en pixels. */
	function decalage(): [number, number] {
		const z = Math.min(PALIERS.at(-1)![0], Math.max(PALIERS[0][0], map.getZoom()));
		const i = Math.max(1, PALIERS.findIndex(([zi]) => zi >= z));
		const [[z0, [x0, y0]], [z1, [x1, y1]]] = [PALIERS[i - 1], PALIERS[i]];
		const t = (z - z0) / (z1 - z0);
		return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
	}

	onMount(() => {
		let detruit = false;
		let bulle: Popup | undefined;

		/**
		 * Au survol, une bulle nomme le marqueur, qui ne porte plus de lettres : « Grand Conseil », et où il siège.
		 * L'hôtel de ville de Lausanne, au-dessus, garde la sienne.
		 */
		function survol(e: MapLayerMouseEvent) {
			if (ctx.recouvert([e.point.x, e.point.y]) || ctx.cede([e.point.x, e.point.y])) return quitter();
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
				.setOffset([dx, dy - dessus * (ouvert ? OUVERT : 1)])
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

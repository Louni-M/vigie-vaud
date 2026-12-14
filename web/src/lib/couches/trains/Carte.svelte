<script lang="ts">
	/*
	 * Carte de la couche Trains : une Gare par point d'arrêt, en disque blanc cerclé d'encre comme sur les plans
	 * de ligne, distinct du disque plein d'un hôtel de ville, avec dès le zoom 14 un avant de train dedans (picto.ts) ;
	 * la Gare ouverte plus grande, cerclée de la couleur
	 * d'accent. Au survol, une bulle donne son nom et son exploitant ; un clic ouvre sa fiche (la carte vole vers
	 * elle). Rien d'autre n'est lu que le fichier des Gares : aucun départ n'est demandé tant qu'aucune Gare n'est
	 * ouverte. Fondu quand la couche est dessinée ou cesse de l'être.
	 */
	import { onMount, untrack } from 'svelte';
	import type { ExpressionSpecification, GeoJSONSource, MapLayerMouseEvent, MapMouseEvent, Popup } from 'maplibre-gl';
	import { typographier } from '#lib/almanach/typographie.js';
	import type { Contexte } from '#lib/registre/types.js';
	import { retirerDeLaCarte } from '#lib/socle/carte.js';
	import { trains, type Gare } from './donnees.svelte.js';
	import { gareOuverte, ouvrirGare } from './index.js';
	import { ajouterPicto, PICTO } from './picto.js';

	let { ctx }: { ctx: Contexte<undefined> } = $props();

	const map = untrack(() => ctx.map);
	const avant = untrack(() => ctx.avant);
	const SOURCE = 'trains-gares';
	const GARES = 'trains-gares';
	const ENCRE = '#1b2433';
	const ACCENT = '#c8471f';
	/** Demi-côté du carré où un clic cherche une Gare : 44 px de côté, la cible d'un doigt. */
	const TOLERANCE_PX = 22;
	/**
	 * Rayon où une Gare réclame le clic même sous un hôtel de ville : son disque au zoom du canton (3,5 px et son
	 * trait), plus la marge d'un doigt. Au-delà, l'hôtel de ville garde son clic.
	 */
	const RAYON_RECLAME_PX = 10;
	const FONDU = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 350;

	function versGeoJSON(gares: readonly Gare[]) {
		return {
			type: 'FeatureCollection' as const,
			features: gares.map((g) => ({
				type: 'Feature' as const,
				id: g.id,
				geometry: { type: 'Point' as const, coordinates: g.position },
				properties: { id: g.id, nom: g.nom, exploitant: g.exploitant, commune: g.commune.nom }
			}))
		};
	}

	map.addSource(SOURCE, { type: 'geojson', data: versGeoJSON(untrack(() => trains.gares)) });
	map.addLayer(
		{
			id: GARES,
			type: 'circle',
			source: SOURCE,
			paint: {
				'circle-color': '#ffffff',
				'circle-opacity': 0,
				'circle-stroke-opacity': 0,
				'circle-opacity-transition': { duration: FONDU, delay: 0 },
				'circle-stroke-opacity-transition': { duration: FONDU, delay: 0 }
			}
		},
		avant
	);

	ajouterPicto(map, SOURCE, avant, ENCRE, FONDU);

	trains.charger().catch(() => {});
	$effect(() => {
		(map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(versGeoJSON(trains.gares));
	});

	// Fondu : pleine quand la couche est dessinée, transparente (et sans clic) sinon.
	$effect(() => {
		const o = ctx.dessinee ? 1 : 0;
		map.setPaintProperty(GARES, 'circle-opacity', o);
		map.setPaintProperty(GARES, 'circle-stroke-opacity', o);
		map.setPaintProperty(PICTO, 'icon-opacity', o);
	});

	// La Gare ouverte, plus grande et cerclée d'accent, sans calque à part (tout calque reçoit le clic).
	$effect(() => {
		const ouverte: ExpressionSpecification = ['==', ['get', 'id'], gareOuverte(ctx.ouvert) ?? -1];
		const selon = (zooms: [number, number, number][]) =>
			['interpolate', ['linear'], ['zoom'], ...zooms.flatMap(([z, o, n]) => [z, ['case', ouverte, o, n]])] as ExpressionSpecification;
		// Dès le zoom 14, le disque grandit pour porter le pictogramme (picto.ts).
		// Au zoom du canton, une Gare reste plus grande qu'une tête d'épingle : le doigt doit la trouver.
		map.setPaintProperty(GARES, 'circle-radius', selon([[8, 6, 3.5], [11, 8, 5], [14, 11, 8], [17, 14, 11]]));
		map.setPaintProperty(GARES, 'circle-stroke-width', selon([[8, 3, 2], [11, 3.5, 2.5], [14, 4, 2.5], [17, 4.5, 3]]));
		map.setPaintProperty(GARES, 'circle-stroke-color', ['case', ouverte, ACCENT, ENCRE] as ExpressionSpecification);
	});

	/**
	 * La Gare dessinée dont le centre est à moins de `RAYON_RECLAME_PX` du point (pixels), la plus proche : celle que
	 * le clic vise, même sous un hôtel de ville. `null` quand la couche n'est pas dessinée.
	 */
	function gareSous([x, y]: [number, number]): Gare | null {
		if (!ctx.dessinee) return null;
		let meilleure: Gare | null = null;
		let ecart = RAYON_RECLAME_PX;
		for (const g of trains.gares) {
			const p = map.project(g.position);
			const d = Math.hypot(p.x - x, p.y - y);
			if (d <= ecart) {
				ecart = d;
				meilleure = g;
			}
		}
		return meilleure;
	}

	onMount(() => {
		let detruit = false;
		let bulle: Popup | undefined;
		let survolee: number | null = null;

		function survol(e: MapLayerMouseEvent) {
			if (!ctx.dessinee || !bulle) return;
			if (ctx.recouvert([e.point.x, e.point.y]) && !gareSous([e.point.x, e.point.y])) return quitter();
			// La bulle nomme la Gare que le clic ouvrirait : la plus proche du pointeur, pas la première dessinée.
			const proche = gareSous([e.point.x, e.point.y]);
			const f = e.features?.[0];
			if (!f && !proche) return;
			const { id, nom, exploitant, commune } = proche
				? { id: proche.id, nom: proche.nom, exploitant: proche.exploitant, commune: proche.commune.nom }
				: (f!.properties as { id: number; nom: string; exploitant: string; commune: string });
			if (id === survolee) return;
			survolee = id;
			const contenu = document.createElement('div');
			contenu.className = 'bulle-gare';
			const titre = document.createElement('strong');
			titre.textContent = `Gare ${typographier(nom)}`;
			const ligne = document.createElement('span');
			ligne.textContent = `${exploitant} · ${typographier(commune)}`;
			contenu.append(titre, ligne);
			map.getCanvas().style.cursor = 'pointer';
			bulle
				.setLngLat(proche ? proche.position : (f!.geometry as { coordinates: [number, number] }).coordinates)
				.setDOMContent(contenu)
				.addTo(map);
		}

		function quitter() {
			if (survolee === null) return;
			survolee = null;
			map.getCanvas().style.cursor = '';
			bulle?.remove();
		}

		/**
		 * Un clic ou un doigt ouvre la Gare la plus proche dans un carré de 44 px autour du point : un disque de
		 * quelques pixels ne se touche pas du premier coup. Un hôtel de ville, dessiné au-dessus, l'emporte sous le clic.
		 */
		function clic(e: MapMouseEvent) {
			if (!ctx.dessinee) return;
			// Une Gare sous le doigt l'emporte, même sous le disque d'un hôtel de ville (qui cède : `ctx.reclamer`).
			const sous = gareSous([e.point.x, e.point.y]);
			if (sous) {
				quitter();
				return ouvrirGare(ctx, sous);
			}
			if (ctx.recouvert([e.point.x, e.point.y])) return;
			const proches = map.queryRenderedFeatures(
				[
					[e.point.x - TOLERANCE_PX, e.point.y - TOLERANCE_PX],
					[e.point.x + TOLERANCE_PX, e.point.y + TOLERANCE_PX]
				],
				{ layers: [GARES] }
			);
			const ecart = (id: number) => {
				const g = trains.gares.find((x) => x.id === id);
				if (!g) return Infinity;
				const p = map.project(g.position);
				return Math.hypot(p.x - e.point.x, p.y - e.point.y);
			};
			const id = proches.map((f) => Number(f.properties?.id)).sort((a, b) => ecart(a) - ecart(b))[0];
			const g = trains.gares.find((x) => x.id === id);
			quitter();
			if (g) ouvrirGare(ctx, g);
		}

		ctx.reclamer((p) => gareSous(p) !== null);

		import('maplibre-gl').then(({ Popup }) => {
			if (!detruit) bulle = new Popup({ closeButton: false, closeOnClick: false, offset: 10 });
		});
		map.on('mousemove', GARES, survol);
		map.on('mouseleave', GARES, quitter);
		map.on('click', clic);
		map.on('movestart', quitter);

		return () => {
			ctx.reclamer(null);
			detruit = true;
			bulle?.remove();
			map.off('mousemove', GARES, survol);
			map.off('mouseleave', GARES, quitter);
			map.off('click', clic);
			map.off('movestart', quitter);
			retirerDeLaCarte(map, [PICTO, GARES], [SOURCE]);
		};
	});
</script>

<style>
	:global(.bulle-gare) {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 13px;
	}
	:global(.bulle-gare span) {
		color: var(--color-muted);
	}
</style>

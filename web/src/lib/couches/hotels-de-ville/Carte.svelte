<script lang="ts">
	/*
	 * Carte de la couche Hôtels de ville : un marqueur par commune actuelle (les anciennes communes n'en ont pas),
	 * celui de la commune ouverte plus grand. Au survol, une bulle donne le nom et l'adresse (sans adresse pour
	 * une position approximative), construite une fois par marqueur survolé, et non à chaque mouvement de la souris ;
	 * un clic ouvre la fiche de la commune.
	 */
	import { onMount, untrack } from 'svelte';
	import type {
		ExpressionSpecification,
		GeoJSONSourceSpecification,
		MapLayerMouseEvent,
		Popup
	} from 'maplibre-gl';
	import { typographier } from '#lib/almanach/typographie.js';
	import type { Contexte } from '#lib/registre/types.js';
	import { retirerDeLaCarte } from '#lib/socle/carte.js';
	import type { Commune } from '#lib/types.js';

	let { ctx }: { ctx: Contexte<undefined> } = $props();

	const map = untrack(() => ctx.map);
	const avant = untrack(() => ctx.avant);
	const SOURCE = 'hotels-de-ville';
	const MARQUEURS = 'hotels-de-ville';
	const COULEUR = '#1f3a5f';
	/** Opacité d'un hôtel de ville quand la couche dessinée réclame ses éléments. */
	const OPACITE_ESTOMPEE = 0.25;

	function versGeoJSON(communes: readonly Commune[]): GeoJSONSourceSpecification['data'] {
		return {
			type: 'FeatureCollection',
			features: communes.map((c) => ({
				type: 'Feature',
				id: c.bfs,
				geometry: { type: 'Point', coordinates: c.hotel },
				properties: { slug: c.slug, nom: c.nom, adresse: c.adresse }
			}))
		};
	}

	map.addSource(SOURCE, { type: 'geojson', data: versGeoJSON(untrack(() => ctx.communes)) });
	map.addLayer(
		{
			id: MARQUEURS,
			type: 'circle',
			source: SOURCE,
			paint: { 'circle-color': COULEUR, 'circle-stroke-color': '#fff' }
		},
		avant
	);

	/*
	 * Le marqueur de la commune ouverte est plus grand, sans calque à part : tout ce que ce calque dessine reçoit
	 * le clic, et un anneau autour du marqueur rendrait inaccessibles les dossiers voisins.
	 */
	$effect(() => {
		const ouvert: ExpressionSpecification = ['==', ['get', 'slug'], ctx.commune?.slug ?? ''];
		/** Par niveau de zoom : [zoom, valeur pour la commune ouverte, valeur pour les autres]. */
		const selon = (zooms: [number, number, number][]) =>
			[
				'interpolate',
				['linear'],
				['zoom'],
				...zooms.flatMap(([z, o, n]) => [z, ['case', ouvert, o, n]])
			] as ExpressionSpecification;
		map.setPaintProperty(MARQUEURS, 'circle-radius', selon([[8, 6, 4], [13, 10, 7], [17, 13, 10]]));
		map.setPaintProperty(MARQUEURS, 'circle-stroke-width', selon([[8, 2.5, 1.5], [13, 3.5, 2.5], [17, 3.5, 2.5]]));
		// Une couche qui réclame ses éléments (Trains) est le sujet de la carte : les hôtels de ville, dessinés
		// au-dessus, s'estompent pour laisser voir ses Gares ; celui de la commune ouverte reste plein.
		const opacite = ctx.estompee ? (['case', ouvert, 1, OPACITE_ESTOMPEE] as ExpressionSpecification) : 1;
		map.setPaintProperty(MARQUEURS, 'circle-opacity', opacite);
		map.setPaintProperty(MARQUEURS, 'circle-stroke-opacity', opacite);
	});

	onMount(() => {
		let detruit = false;
		let bulle: Popup | undefined;
		/** Slug du marqueur dont la bulle est affichée, ou `null`. */
		let survole: string | null = null;

		function survol(e: MapLayerMouseEvent) {
			// Sous une Gare que la couche dessinée réclame, la bulle est la sienne, pas celle de la commune.
			if (ctx.cede([e.point.x, e.point.y])) {
				if (survole !== null) quitter();
				return;
			}
			const f = e.features?.[0];
			if (!f || !bulle) return;
			const { slug, nom, adresse } = f.properties as { slug: string; nom: string; adresse: string };
			// La souris bouge sur le même marqueur : la bulle est déjà la bonne.
			if (slug === survole) return;
			survole = slug;
			const contenu = document.createElement('div');
			contenu.className = 'bulle-hotel';
			const titre = document.createElement('strong');
			titre.textContent = typographier(nom);
			contenu.append(titre);
			if (adresse) {
				const ligne = document.createElement('span');
				ligne.textContent = typographier(adresse);
				contenu.append(ligne);
			}
			map.getCanvas().style.cursor = 'pointer';
			bulle
				.setLngLat((f.geometry as { coordinates: [number, number] }).coordinates)
				.setDOMContent(contenu)
				.addTo(map);
		}

		function quitter() {
			survole = null;
			map.getCanvas().style.cursor = '';
			bulle?.remove();
		}

		function clic(e: MapLayerMouseEvent) {
			// La couche dessinée réclame ce point (une Gare sous le disque) : elle l'ouvre, pas la commune.
			if (ctx.cede([e.point.x, e.point.y])) return;
			const slug = e.features?.[0]?.properties?.slug;
			quitter();
			// Trains ouverte, la commune s'ouvre sur son onglet Trains : on regardait les Gares, pas les permis.
			if (typeof slug === 'string') ctx.ouvrir(ctx.sujet ? { commune: slug, onglet: ctx.sujet } : { commune: slug });
		}

		import('maplibre-gl').then(({ Popup }) => {
			if (!detruit) bulle = new Popup({ closeButton: false, closeOnClick: false, offset: 10 });
		});
		map.on('mousemove', MARQUEURS, survol);
		map.on('mouseleave', MARQUEURS, quitter);
		map.on('click', MARQUEURS, clic);
		// La carte qui vole vers une commune emporte le marqueur sous la souris sans `mouseleave`.
		map.on('movestart', quitter);

		return () => {
			detruit = true;
			bulle?.remove();
			map.off('mousemove', MARQUEURS, survol);
			map.off('mouseleave', MARQUEURS, quitter);
			map.off('click', MARQUEURS, clic);
			map.off('movestart', quitter);
			retirerDeLaCarte(map, [MARQUEURS], [SOURCE]);
		};
	});
</script>

<style>
	:global(.bulle-hotel) {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 13px;
	}
	:global(.bulle-hotel span) {
		color: var(--color-muted);
	}
</style>

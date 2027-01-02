<script lang="ts">
	/*
	 * Carte de la couche Incidents : une marque par commune nommée par un communiqué de la police, posée sur son hôtel
	 * de ville (le flux ne donne aucun lieu plus précis), qui porte leur nombre et prend la teinte de l'âge du plus
	 * récent. Les marques sont dessinées au-dessus des hôtels de ville estompés, qui ne les coupent plus, et les
	 * récentes, puis les plus nombreuses, devant les autres. Au survol, une bulle nomme la commune et son dernier communiqué ; un clic ouvre l'onglet Incidents de sa
	 * fiche, ou le communiqué lui-même quand il est seul. Sur un écran tactile, sans survol, un tap ouvre toujours le
	 * dernier communiqué : son aperçu dit ce que la bulle dirait. Les hôtels de ville, dessous, s'estompent et cèdent le
	 * clic dans le rayon de clic d'une marque, 22 px au moins (`ctx.reclamer`). Fondu quand la couche est dessinée ou
	 * cesse de l'être.
	 */
	import { onMount, untrack } from 'svelte';
	import type { GeoJSONSource, GeoJSONSourceSpecification, MapLayerMouseEvent, MapMouseEvent, Popup } from 'maplibre-gl';
	import { typographier } from '#lib/almanach/typographie.js';
	import { midiDe } from '#lib/dates.js';
	import { aujourdhui } from '#lib/horloge.svelte.js';
	import type { Contexte } from '#lib/registre/types.js';
	import { retirerDeLaCarte } from '#lib/socle/carte.js';
	import type { Commune } from '#lib/types.js';
	import { incidents } from './donnees.svelte.js';
	import { auDessusDesCouches } from '#lib/registre/recouvrement.js';
	import { depuis, marques, marqueSous, ordreDeDessin, type Age } from './incidents.js';
	import { coucheIncidents, ouvrirIncident } from './index.js';
	import { diametre, image } from './marqueur.js';

	let { ctx }: { ctx: Contexte<undefined> } = $props();

	const map = untrack(() => ctx.map);
	// Au-dessus de toutes les couches, hôtels de ville compris : leurs disques estompés ne coupent plus les nombres.
	const avant = auDessusDesCouches(map.getStyle().layers.map((l) => l.id));
	const SOURCE = 'incidents-communes';
	const MARQUES = 'incidents-communes';
	/** Un écran tactile, sans bulle au survol : le tap doit donner le communiqué. */
	const sansSurvol = matchMedia('(hover: none)').matches;
	const FONDU = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 350;

	interface Point {
		commune: Commune;
		nombre: number;
		age: Age;
		id: string;
		titre: string;
		date: string;
	}

	/** L'âge des marques se compte en jours civils à Lausanne : n'importe quel instant du jour le donne. */
	const jour = $derived(midiDe(aujourdhui()));

	/** Les marques de la carte, avec leur commune ; une commune inconnue de l'index (fusion récente) est sautée. */
	const points = $derived(
		marques(incidents.incidents, jour).flatMap<Point>((m) => {
			const commune = incidents.communes.get(m.bfs);
			return commune ? { commune, nombre: m.nombre, age: m.age, id: m.dernier.id, titre: m.dernier.titre, date: m.dernier.date } : [];
		})
	);

	function versGeoJSON(liste: readonly Point[]): GeoJSONSourceSpecification['data'] {
		return {
			type: 'FeatureCollection',
			features: liste.map((p) => ({
				type: 'Feature',
				id: p.commune.bfs,
				geometry: { type: 'Point', coordinates: p.commune.hotel },
				properties: { bfs: p.commune.bfs, image: image(map, p.age, p.nombre), ordre: ordreDeDessin(p.age, p.nombre) }
			}))
		};
	}

	map.addSource(SOURCE, { type: 'geojson', data: versGeoJSON([]) });
	map.addLayer(
		{
			id: MARQUES,
			type: 'symbol',
			source: SOURCE,
			layout: {
				'icon-image': ['get', 'image'],
				'icon-allow-overlap': true,
				'icon-ignore-placement': true,
				'symbol-sort-key': ['get', 'ordre']
			},
			paint: { 'icon-opacity': 0, 'icon-opacity-transition': { duration: FONDU, delay: 0 } }
		},
		avant
	);

	incidents.charger().catch(() => {});
	$effect(() => {
		(map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData(versGeoJSON(points));
	});

	$effect(() => {
		map.setPaintProperty(MARQUES, 'icon-opacity', ctx.dessinee ? 1 : 0);
	});

	// La marque de la commune ouverte un peu plus grande.
	$effect(() => {
		const bfs = ctx.commune?.bfs ?? -1;
		map.setLayoutProperty(MARQUES, 'icon-size', ['case', ['==', ['get', 'bfs'], bfs], 1.25, 1]);
	});

	/** Le point de la marque sous le point (pixels), dans son rayon de clic (`rayonDeClic`), ou `null`. */
	function pointSous(point: [number, number]): Point | null {
		if (!ctx.dessinee) return null;
		const projetes = points.map((p) => {
			const q = map.project(p.commune.hotel);
			return { p, x: q.x, y: q.y, diametre: diametre(p.nombre), ordre: ordreDeDessin(p.age, p.nombre) };
		});
		return marqueSous(projetes, point)?.p ?? null;
	}

	const pluriel = (n: number) => (n > 1 ? `${n} communiqués` : 'Un communiqué');

	onMount(() => {
		let detruit = false;
		let bulle: Popup | undefined;
		let survolee: number | null = null;

		function quitter() {
			if (survolee === null) return;
			survolee = null;
			map.getCanvas().style.cursor = '';
			bulle?.remove();
		}

		function survol(e: MapMouseEvent) {
			if (!bulle) return;
			const p = pointSous([e.point.x, e.point.y]);
			if (!p) return quitter();
			if (p.commune.bfs === survolee) return;
			survolee = p.commune.bfs;
			const contenu = document.createElement('div');
			contenu.className = 'bulle-incidents';
			const titre = document.createElement('strong');
			titre.textContent = typographier(p.commune.nom);
			const compte = document.createElement('span');
			compte.textContent = `${pluriel(p.nombre)} · le dernier ${depuis(p.date, Date.now())}`;
			const dernier = document.createElement('span');
			dernier.className = 'dernier';
			dernier.textContent = typographier(p.titre);
			contenu.append(titre, compte, dernier);
			map.getCanvas().style.cursor = 'pointer';
			bulle.setLngLat(p.commune.hotel).setDOMContent(contenu).addTo(map);
		}

		function clic(e: MapMouseEvent | MapLayerMouseEvent) {
			const p = pointSous([e.point.x, e.point.y]);
			if (!p) return;
			quitter();
			if (p.nombre === 1 || sansSurvol) ouvrirIncident(ctx, p.id);
			else ctx.ouvrir({ commune: p.commune.slug, onglet: coucheIncidents.id });
		}

		ctx.reclamer((p) => pointSous(p) !== null);

		import('maplibre-gl').then(({ Popup }) => {
			if (!detruit) bulle = new Popup({ closeButton: false, closeOnClick: false, offset: 14, maxWidth: '280px' });
		});
		map.on('mousemove', survol);
		map.on('click', clic);
		map.on('movestart', quitter);

		return () => {
			ctx.reclamer(null);
			detruit = true;
			bulle?.remove();
			map.off('mousemove', survol);
			map.off('click', clic);
			map.off('movestart', quitter);
			retirerDeLaCarte(map, [MARQUES], [SOURCE]);
		};
	});
</script>

<style>
	:global(.bulle-incidents) {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: 13px;
	}
	:global(.bulle-incidents span) {
		color: var(--color-muted);
	}
	:global(.bulle-incidents .dernier) {
		color: var(--color-ink-2);
	}
</style>

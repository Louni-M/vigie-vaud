<script lang="ts" module>
	/** Calque du repère, au-dessus de tout : le registre range les couches juste en dessous. */
	export const CALQUE_REPERE = 'repere';
</script>

<script lang="ts">
	/*
	 * Carte du socle : fond (plan swisstopo et SWISSIMAGE), vue, zone visible et repère. Elle ne connaît
	 * aucune couche : celles-ci reçoivent la carte MapLibre (`onpret`) et y ajoutent leurs propres calques.
	 */
	import { onMount } from 'svelte';
	import 'maplibre-gl/dist/maplibre-gl.css';
	// MapLibre 6 calcule l'URL de son worker à l'exécution : Vite ne le copie pas dans le build.
	// On l'importe explicitement comme fichier, sinon les cartes restent vides en production.
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
	import type {
		AttributionControl,
		GeoJSONSource,
		GeoJSONSourceSpecification,
		LngLatBoundsLike,
		Map as MlMap
	} from 'maplibre-gl';
	import type { Centre, Emprise, Zone } from '#lib/types.js';
	import { contraindre, LIMITES } from './limites.js';
	import { bandeEtroite } from './marge.js';

	/** Emprise du canton : vue de départ, et retour par le logo. */
	const CANTON: Emprise = [5.9, 46.18, 7.25, 46.99];
	/** Durée (ms) d'un vol vers un point hors de la vue, et vers un point déjà visible. */
	const DUREE_VOL = 1500;
	const DUREE_VOL_PROCHE = 900;

	interface Props {
		/** Adresse cherchée ou position « autour de moi » : reste dans le navigateur, jamais dans l'URL. */
		repere?: [number, number] | null;
		/** Attributions en HTML, dans l'ordre d'affichage (fond de carte d'abord). */
		attribution?: string[];
		bounds?: LngLatBoundsLike;
		interactive?: boolean;
		/** La carte MapLibre est chargée, fond compris : les couches peuvent y ajouter leurs calques. */
		onpret?: (map: MlMap) => void;
		/**
		 * Fin d'un déplacement. `parDefaut` : la vue du canton (au chargement, ou rétablie par `vueCanton`),
		 * qui n'est pas un choix du visiteur ; un déplacement du visiteur ne l'est jamais.
		 */
		onvue?: (zone: Zone, centre: Centre, parDefaut: boolean) => void;
		/**
		 * La carte ne peut pas s'afficher : le navigateur n'a pas WebGL, ou son code ou le style du fond n'a pas pu être
		 * chargé. `zone` : le canton, qu'aucune vue ne remplacera. `reessayer` redemande le style ; absent quand seul un
		 * rechargement de la page y peut quelque chose. Appelé à chaque échec ; `onpret` suit un essai qui réussit.
		 */
		onechec?: (zone: Zone, reessayer?: () => void) => void;
		/**
		 * Largeur (px) couverte à gauche de la carte par le panneau posé dessus. Le centre de la carte est celui de la
		 * partie qu'on voit : un point vers lequel elle vole, une emprise qu'elle cadre et le centre écrit dans l'adresse
		 * s'y rapportent.
		 */
		marge?: number;
	}

	let {
		repere = null,
		attribution = [],
		bounds = CANTON,
		interactive = true,
		onpret,
		onvue,
		onechec,
		marge = 0
	}: Props = $props();

	let container: HTMLDivElement;
	let map: MlMap | undefined = $state();
	let pret = $state(false);
	/** Vue demandée avant que la carte soit prête (lien partagé, retour arrière). */
	let enAttente: Centre | null = null;
	let cadreEnAttente: LngLatBoundsLike | null = null;
	/** Le cadre en attente mène à une vue par défaut. */
	let cadreParDefaut = false;
	/** La vue en attente (`enAttente`) n'est pas un choix du visiteur : fiche propre qu'on vient d'ouvrir. */
	let vueParDefaut = false;
	let maplibre: typeof import('maplibre-gl') | undefined;
	let controle: AttributionControl | undefined;
	/**
	 * La vue de la carte est une vue par défaut (canton, commune cadrée), qui n'entre pas dans l'adresse. Chaque
	 * déplacement demandé à la carte la fixe ; un geste du visiteur rend la vue sienne ; un changement de taille de la
	 * carte (colonne de la fiche ouverte ou fermée, fenêtre tournée) la laisse telle qu'elle était.
	 */
	let actuelleParDefaut = false;
	/** Pendant `preparer` et la relance d'un déplacement (`sansSignal`), les fins de déplacement ne sont pas signalées. */
	let muette = false;
	/**
	 * Le déplacement demandé en cours. MapLibre fixe au départ le point de l'écran où il mène : si la carte change de
	 * taille en route (la colonne de la fiche s'ouvre pendant le vol vers un élément), il est relancé vers le point qui
	 * est maintenant le centre de ce qu'on voit.
	 */
	let enCours: (() => void) | null = null;
	/** Instant du dernier tour de molette (`performance.now()`) : voir l'écoute de `movestart`. */
	let molette = -Infinity;

	const STYLE = 'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.lightbasemap.vt/style.json';
	const SWISSIMAGE = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg';

	function unPoint(p: [number, number] | null): GeoJSONSourceSpecification['data'] {
		return {
			type: 'FeatureCollection',
			features: p ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: {} }] : []
		};
	}

	const marges = (gauche: number) => ({ top: 0, right: 0, bottom: 0, left: gauche });

	function emitView(parLaPersonne = false) {
		if (!map || !onvue || muette) return;
		if (parLaPersonne) actuelleParDefaut = false;
		const b = map.getBounds();
		const c = map.getCenter();
		onvue(
			[b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
			{ lon: c.lng, lat: c.lat, zoom: map.getZoom() },
			actuelleParDefaut
		);
	}

	/**
	 * Avant un déplacement demandé : arrête celui en cours et relit la taille de la carte, sans signaler la vue qu'on
	 * quitte. Signalée, elle entrerait dans l'adresse avant que la carte ait bougé : après le précédent, l'adresse où
	 * l'on revient prendrait un instant la vue de la fiche qu'on quitte, ou la perdrait. Le déplacement demandé
	 * signale la sienne en finissant ; `parDefaut` : elle n'entrera pas dans l'adresse. Un tour de molette juste
	 * avant n'en fait pas un geste du visiteur.
	 */
	function preparer(m: MlMap, parDefaut: boolean) {
		molette = -Infinity;
		sansSignal(() => {
			m.stop();
			m.resize();
		});
		actuelleParDefaut = parDefaut;
	}

	function sansSignal(f: () => void) {
		muette = true;
		try {
			f();
		} finally {
			muette = false;
		}
	}

	/** Lance un déplacement demandé, après `preparer`, et le garde pour le relancer si la carte change de taille. */
	function deplacer(m: MlMap, parDefaut: boolean, mouvement: () => void) {
		preparer(m, parDefaut);
		enCours = mouvement;
		mouvement();
		// Un cadrage impossible (emprise qui ne tient pas dans la carte) ne bouge pas et ne finit donc jamais.
		if (!m.isMoving()) enCours = null;
	}

	/**
	 * Centre la carte sur un point (recherche d'adresse, géolocalisation, sélection), en un vol souple :
	 * dézoom léger puis approche. `decalage` (px) remonte le point au-dessus d'un aperçu en bas de carte.
	 * MapLibre remplace l'animation par un saut si le visiteur a demandé moins d'animations. `parDefaut` : la vue
	 * obtenue n'est pas un choix du visiteur (fiche propre qu'on vient d'ouvrir).
	 */
	export function voler(lon: number, lat: number, zoom = 16, decalage = 0, parDefaut = false) {
		if (!map) {
			aller({ lon, lat, zoom });
			vueParDefaut = parDefaut;
			return;
		}
		const m = map;
		const cible = Math.max(m.getZoom(), zoom);
		// Durée fixe plutôt qu'une vitesse : entre deux points lointains au zoom de la rue, la vitesse donnait des vols de
		// 6 s, qui montaient haut et demandaient près de 500 tuiles en route. Un arc bas garde le dézoom léger.
		const proche = m.getBounds().contains([lon, lat]);
		deplacer(m, parDefaut, () =>
			m.flyTo({
				center: [lon, lat],
				zoom: cible,
				offset: [0, -decalage],
				curve: 1.2,
				duration: proche ? DUREE_VOL_PROCHE : DUREE_VOL,
				easing: (t) => 1 - Math.pow(1 - t, 3)
			})
		);
	}

	/*
	 * `cadrer`, `vueCanton` et `aller` suivent l'adresse : la fiche commune vient peut-être d'ouvrir ou de fermer
	 * sa colonne, et la carte relit sa taille avant de bouger (`preparer`), sans attendre son observateur de taille.
	 */

	/**
	 * Cadre une emprise. `parDefaut` : la vue obtenue n'est pas un choix du visiteur (commune qu'on vient
	 * d'ouvrir).
	 */
	export function cadrer(b: LngLatBoundsLike, anime = true, parDefaut = false) {
		if (!map) {
			cadreEnAttente = b;
			cadreParDefaut = parDefaut;
			enAttente = null;
			return;
		}
		const m = map;
		deplacer(m, parDefaut, () => cadrerEmprise(m, b, { padding: 40, duration: anime ? 600 : 0 }));
	}

	/**
	 * Cadre une emprise dans ce qu'on voit de la carte. Quand le panneau n'en laisse qu'une bande étroite (tablette,
	 * fiche ouverte), l'emprise s'y centre, au zoom qu'elle aurait sur toute la carte : son milieu reste en vue, et elle
	 * ne dézoome pas.
	 */
	function cadrerEmprise(m: MlMap, b: LngLatBoundsLike, { padding: bord, duration }: { padding: number; duration: number }) {
		if (!marge || !bandeEtroite(m.getContainer().clientWidth, marge)) return void m.fitBounds(b, { padding: bord, duration });
		const entiere = m.cameraForBounds(b, { padding: { top: bord, right: bord, bottom: bord, left: bord - marge } });
		const centre = m.cameraForBounds(b, { padding: 0 })?.center;
		if (entiere && centre) m.flyTo({ center: centre, zoom: entiere.zoom, duration });
	}

	/** Revient à la vue d'ensemble du canton, en un vol souple. */
	export function vueCanton() {
		if (!map) return cadrer(CANTON, false, true);
		const m = map;
		deplacer(m, true, () =>
			m.fitBounds(CANTON, { padding: 20, duration: 1200, easing: (t) => 1 - Math.pow(1 - t, 3) })
		);
	}

	/** Rétablit une vue précise (URL, retour arrière) ; gardée pour le chargement si la carte n'est pas prête. */
	export function aller(c: Centre, anime = true) {
		if (!map) {
			enAttente = c;
			vueParDefaut = false;
			cadreEnAttente = null;
			return;
		}
		const m = map;
		deplacer(m, false, () => m.easeTo({ center: [c.lon, c.lat], zoom: c.zoom, duration: anime ? 500 : 0 }));
	}

	onMount(() => {
		let disposed = false;
		const demarrer = async () => {
			const maplibregl = await import('maplibre-gl');
			if (disposed) return;
			maplibregl.setWorkerUrl(workerUrl);
			maplibre = maplibregl;

			const m = new maplibregl.Map({
				container,
				style: STYLE,
				...(enAttente
					? { center: [enAttente.lon, enAttente.lat] as [number, number], zoom: enAttente.zoom }
					: { bounds: cadreEnAttente ?? bounds, fitBoundsOptions: { padding: 20 } }),
				interactive,
				attributionControl: false,
				locale: {
					'Map.Title': 'Carte',
					'NavigationControl.ZoomIn': 'Zoom avant',
					'NavigationControl.ZoomOut': 'Zoom arrière',
					'AttributionControl.ToggleAttribution': 'Afficher ou masquer les sources'
				},
				// Les limites de `contraindre`, ci-dessous : MapLibre ne s'en sert plus pour contraindre la vue.
				maxBounds: LIMITES
			});
			// La carte entière, sous le panneau compris, reste dans les limites (`limites.ts`) : la règle de MapLibre
			// laissait la bande sous le panneau passer à l'ouest de SWISSIMAGE, en blanc.
			m.setTransformConstrain((lngLat, zoom) => {
				const c = m.getContainer();
				const v = contraindre(
					{
						largeur: c.clientWidth,
						hauteur: c.clientHeight,
						marges: m.getPadding(),
						zoomMin: m.getMinZoom(),
						zoomMax: m.getMaxZoom()
					},
					lngLat.lng,
					lngLat.lat,
					zoom ?? m.getZoom()
				);
				return { center: new maplibregl.LngLat(v.lng, v.lat), zoom: v.zoom };
			});
			// La marge du panneau, avant la première image : la vue de départ se place dans la partie visible.
			if (marge) {
				m.setPadding(marges(marge));
				if (enAttente) m.jumpTo({ center: [enAttente.lon, enAttente.lat], zoom: enAttente.zoom });
				else cadrerEmprise(m, cadreEnAttente ?? bounds, { padding: 20, duration: 0 });
			}
			if (interactive) m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

			// Sans le style du fond, `load` ne vient jamais. Une fois le style lu, une tuile ou une icône qui manque
			// n'empêche pas la carte de s'afficher.
			let styleLu = false;
			m.on('style.load', () => (styleLu = true));
			m.on('error', () => {
				if (!styleLu) onechec?.(CANTON, () => m.setStyle(STYLE));
			});

			m.on('load', () => {
				// Fond aérien (SWISSIMAGE) toujours affiché, sous les étiquettes du fond swisstopo.
				const premierSymbole = m.getStyle().layers.find((l: { type: string }) => l.type === 'symbol')?.id;
				m.addSource('swissimage', { type: 'raster', tiles: [SWISSIMAGE], tileSize: 256, maxzoom: 20 });
				m.addLayer({ id: 'swissimage', type: 'raster', source: 'swissimage' }, premierSymbole);

				m.addSource(CALQUE_REPERE, { type: 'geojson', data: unPoint(repere) });
				m.addLayer({
					id: CALQUE_REPERE,
					type: 'circle',
					source: CALQUE_REPERE,
					paint: {
						'circle-radius': 7,
						'circle-color': '#1f6feb',
						'circle-stroke-width': 3,
						'circle-stroke-color': '#fff'
					}
				});

				// MapLibre joint l'évènement du navigateur aux déplacements faits par le visiteur, pas aux vols demandés
				// ni aux changements de taille. Il l'omet parfois pour la molette : un tour de molette juste avant compte.
				let geste = false;
				container.addEventListener('wheel', () => (molette = performance.now()), { capture: true, passive: true });
				m.on('movestart', (e) => (geste = !!e.originalEvent || performance.now() - molette < 500));
				m.on('moveend', (e) => {
					if (!muette) enCours = null;
					emitView(geste || !!e.originalEvent);
				});
				// Relancé, le déplacement arrête celui qui court sans signaler la vue où il s'arrête.
				m.on('resize', () => {
					if (enCours && m.isMoving()) sansSignal(enCours);
				});
				map = m;
				// Vue demandée pendant le chargement du style.
				// Une vue demandée (lien partagé) est un choix du visiteur : elle reste dans l'adresse.
				actuelleParDefaut = enAttente ? vueParDefaut : !cadreEnAttente || cadreParDefaut;
				if (enAttente) m.jumpTo({ center: [enAttente.lon, enAttente.lat], zoom: enAttente.zoom });
				else if (cadreEnAttente) cadrerEmprise(m, cadreEnAttente, { padding: 40, duration: 0 });
				enAttente = cadreEnAttente = null;
				if (import.meta.env.DEV) (window as unknown as { __carte: MlMap }).__carte = m;
				pret = true;
				onpret?.(m);
				emitView();
			});
		};
		demarrer().catch((e: unknown) => {
			if (disposed) return;
			console.error(e);
			onechec?.(CANTON);
		});
		return () => {
			disposed = true;
			map?.remove();
		};
	});

	// Contrôle d'attribution, refait quand la liste change (une autre couche dessinée).
	$effect(() => {
		const textes = attribution;
		if (!pret || !map || !maplibre) return;
		if (controle) map.removeControl(controle);
		controle = new maplibre.AttributionControl({ compact: true, customAttribution: textes });
		map.addControl(controle);
		// MapLibre déplie les sources jusqu'au premier glissement : elles passeraient sous les liens, l'aperçu ou le
		// volet. Elles restent derrière le bouton « i », comme après un glissement.
		map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
	});

	$effect(() => {
		if (!pret || !map) return;
		(map.getSource(CALQUE_REPERE) as GeoJSONSource).setData(unPoint(repere));
	});

	// Le panneau change de largeur (fenêtre, passage au téléphone) : le centre de la vue reste au milieu de ce qu'on voit.
	$effect(() => {
		const gauche = marge;
		if (!pret || !map || map.getPadding().left === gauche) return;
		const m = map;
		// Poser la marge arrête le déplacement en cours : il est relancé, sans signaler la vue où il s'est arrêté.
		const relance = enCours && m.isMoving() ? enCours : null;
		if (!relance) return void m.setPadding(marges(gauche));
		sansSignal(() => {
			m.setPadding(marges(gauche));
			relance();
		});
	});
</script>

<svelte:head>
	<!-- Fond de carte et géocodage de swisstopo, données des permis : connexions ouvertes dès l'arrivée. -->
	<link rel="preconnect" href="https://vectortiles.geo.admin.ch" crossorigin="anonymous" />
	<link rel="preconnect" href="https://api3.geo.admin.ch" crossorigin="anonymous" />
	<link rel="preconnect" href="https://www.ogc.vd.ch" crossorigin="anonymous" />
	<!-- L'image aérienne n'est chargée qu'à la demande : résolution du nom seule. -->
	<link rel="dns-prefetch" href="https://wmts.geo.admin.ch" />
</svelte:head>

<div class="carte" bind:this={container}></div>

<style>
	.carte {
		position: absolute;
		inset: 0;
	}
	:global(.maplibregl-ctrl-attrib) {
		font-size: 11px;
	}
	/* Les boutons de zoom : à angle droit, sans ombre, un filet d'encre en tête ; au survol, posés sur le papier, aussi
	   sur un écran tactile avec souris. */
	.carte :global(.maplibregl-ctrl-group) {
		border-top: var(--rule-bar) solid var(--color-rule-2);
		border-radius: 0;
		box-shadow: none;
	}
	.carte :global(.maplibregl-ctrl-group button:not(:disabled):hover) {
		background-color: var(--color-paper-2);
	}
	/* Boutons de zoom d'au moins 44 px au doigt (29 px par défaut). */
	@media (pointer: coarse), (max-width: 760px) {
		:global(.maplibregl-ctrl-group button) {
			width: 44px;
			height: 44px;
		}
	}
	/* Les sources ouvertes par le bouton « i » passent devant les liens, le volet et l'aperçu, le temps de les lire. */
	:global(.maplibregl-ctrl-bottom-right:has(.maplibregl-compact-show)) {
		z-index: 5;
	}
</style>

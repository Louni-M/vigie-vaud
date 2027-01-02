<script lang="ts">
	/*
	 * Fiche ouverte, rendue par le registre en colonne à droite de la carte : celle d'une commune ou une fiche propre,
	 * jamais les deux.
	 *
	 * Fiche commune : en-tête (nom de la commune, adresse de son hôtel de ville ou « position approximative »,
	 * anciennes communes et anciens noms), puis un onglet par couche inscrite qui a un `Onglet`, dessinée ou non. La barre d'onglets est affichée même s'il n'y
	 * a qu'un onglet ; sous la barre, les badges de fraîcheur des seules sources de l'onglet choisi qui concernent la
	 * commune (`sourcesDeLOnglet`). Pour une commune que la couche ne couvre pas, « Non couvert » passe en tête de
	 * l'onglet, qui reste rendu. L'onglet choisi est tenu par le registre (`ouvrir({ commune, onglet })` le choisit) :
	 * changer de commune remplace le contenu sur place, l'onglet choisi reste et son contenu est remonté.
	 *
	 * Fiche propre : en-tête (nom et sous-titre que déclare sa couche), puis le seul onglet de sa couche, rendu avec
	 * `ctx.fiche`, sous lequel les badges des sources qui portent sur tout le canton.
	 *
	 * L'élément ouvert s'affiche dans l'onglet de sa couche, sous le fil « Permis › n° 248845 » : l'`Onglet` reste
	 * monté, caché, pour retrouver sa place quand on ferme l'élément ; le focus revient alors sur l'onglet. « Permis »
	 * est un lien vers la fiche sans l'élément : un clic simple le ferme sur place.
	 *
	 * L'onglet choisi est dans l'adresse (`onglet=conseils`), sauf le premier : le registre le lit à l'arrivée.
	 */
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { insecables } from '#lib/almanach/typographie.js';
	import BadgeFraicheur from '#lib/components/BadgeFraicheur.svelte';
	import { couvertureCourante } from '#lib/couverture-courante.svelte.js';
	import { SOURCES } from '#lib/sources.js';
	import type { Commune } from '#lib/types.js';
	import { deNom } from './elision.js';
	import { enteteFiche } from './entete.js';
	import type { FicheDeCouche } from './fiches.js';
	import { clicSimple } from './liens.js';
	import { messageNonCouvert, nomOnglet, ongletCourant, ongletsDeLaFiche, sourcesDeLOnglet } from './onglet.js';
	import type { Registre } from './registre.svelte.js';

	let { registre, ouverte }: { registre: Registre; ouverte: Commune | FicheDeCouche } = $props();

	const commune = $derived('bfs' in ouverte ? ouverte : null);
	const propre = $derived('bfs' in ouverte ? null : ouverte);
	const nom = $derived(commune?.nom ?? propre!.fiche.nom);
	/** Ce qui distingue la fiche, pour remonter l'onglet quand elle change. */
	const cle = $derived(commune ? `commune:${commune.slug}` : `fiche:${propre!.fiche.id}`);
	const entete = $derived(commune ? enteteFiche(commune) : null);
	/** « Fermer la fiche d’Yverdon-les-Bains » ; une fiche propre est nommée telle quelle, sans en supposer le genre. */
	const fermerLibelle = $derived(commune ? `Fermer la fiche ${deNom(nom)}` : `Fermer la fiche : ${nom}`);

	const onglets = $derived(ongletsDeLaFiche(registre.couches, propre?.couche ?? null));
	/** Couche de l'élément ouvert, quand elle a un onglet et une `Fiche` pour l'y afficher. */
	const avecFiche = $derived(
		onglets.find((c) => c.id === registre.ouvert?.couche && c.composants.Fiche) ?? null
	);
	/** L'onglet montré : celui que tient le registre pour une fiche commune (la carte le dessine), le seul d'une fiche propre. */
	const courant = $derived(
		commune
			? onglets.find((c) => c.id === registre.ongletCourant)
			: ongletCourant(onglets, registre.onglet, registre.ouvert)
	);
	const element = $derived(avecFiche === courant ? registre.ouvert : null);
	const couvert = $derived(!courant || !commune || couvertureCourante().couvre(courant.id, commune.bfs));
	// L'onglet de l'élément ouvert devient l'onglet choisi : fermer l'élément (fil d'Ariane, croix) y ramène, même quand
	// on est arrivé par un lien. Le retour du navigateur rend l'onglet de l'entrée où il ramène.
	$effect(() => {
		if (avecFiche) registre.onglet = avecFiche.id;
	});

	// La barre défile de côté quand les noms n'y tiennent pas (un petit téléphone) : l'onglet choisi y reste en vue, quand
	// il change comme quand la barre change de largeur (téléphone tourné, fenêtre redimensionnée).
	// La barre est positionnée : `offsetLeft` d'un onglet s'y compte déjà depuis son bord.
	$effect(() => {
		if (!courant) return;
		const b = document.getElementById(`onglet-${courant.id}`);
		const barre = b?.parentElement;
		if (!b || !barre) return;
		const montrer = () => {
			if (barre.scrollWidth <= barre.clientWidth) return;
			const gauche = b.offsetLeft;
			if (gauche < barre.scrollLeft || gauche + b.offsetWidth > barre.scrollLeft + barre.clientWidth)
				barre.scrollLeft = Math.max(0, gauche - (barre.clientWidth - b.offsetWidth) / 2);
		};
		montrer();
		const observateur = new ResizeObserver(montrer);
		observateur.observe(barre);
		return () => observateur.disconnect();
	});

	/**
	 * Ce qui défile : le contenu de l'onglet, sous l'en-tête et la barre, ou la fiche entière sur un écran bas (un
	 * téléphone couché), où l'en-tête prendrait toute la place. La feuille de style en décide.
	 */
	let corps: HTMLElement | undefined = $state();
	let section: HTMLElement | undefined = $state();
	const defileur = () => (corps && getComputedStyle(corps).overflowY === 'visible' ? section : corps);
	/** Défilement quand l'élément s'ouvre, rétabli quand il se ferme. */
	let defilement = 0;
	let precedent: string | null = null;
	$effect.pre(() => {
		const cle = element ? `${element.couche}:${element.element}` : null;
		if (cle && !precedent) defilement = defileur()?.scrollTop ?? 0;
		const ferme = precedent !== null && cle === null;
		precedent = cle;
		if (!ferme || !courant) return;
		const id = courant.id;
		// Fermer l'élément : retour à sa place dans l'onglet, focus sur le titre de l'onglet.
		tick().then(() => {
			const d = defileur();
			if (d) d.scrollTop = defilement;
			document.getElementById(`onglet-${id}`)?.focus();
		});
	});

	/** Flèches gauche et droite : d'un onglet à l'autre, comme le veut le motif « tabs » de l'ARIA. */
	function clavier(e: KeyboardEvent) {
		const pas = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
		if (!pas || !courant) return;
		e.preventDefault();
		const i = (onglets.indexOf(courant) + pas + onglets.length) % onglets.length;
		// Comme un clic : l'élément ouvert se ferme, la rubrique du panneau suit ; mais sans une entrée d'historique par
		// onglet parcouru.
		registre.choisirOnglet(onglets[i].id, element !== null, true);
		document.getElementById(`onglet-${onglets[i].id}`)?.focus();
	}

	/** Choisir un autre onglet ferme l'élément ouvert ; le sien ramène à son contenu. */
	function choisir(id: string) {
		registre.choisirOnglet(id, element !== null);
	}

	/** Le fil d'Ariane : un clic simple ferme l'élément sur place ; avec une touche, le navigateur suit le lien. */
	function retourOnglet(e: MouseEvent) {
		if (!clicSimple(e)) return;
		e.preventDefault();
		registre.fermer();
	}
</script>

<section class="fiche" class:avec-element={element !== null} aria-labelledby="fiche-titre" bind:this={section}>
	<div class="entete">
		<h2 id="fiche-titre" tabindex="-1">{nom}</h2>
		<button class="fermer" type="button" aria-label={fermerLibelle} onclick={registre.fermerFiche}>
			×
		</button>
	</div>
	<div class="infos">
		{#if propre}
			<p>{propre.fiche.sousTitre}</p>
		{:else if entete?.siege}
			<p>Hôtel de ville&nbsp;: {entete.siege}</p>
		{:else}
			<p class="approximative">Hôtel de ville&nbsp;: position approximative</p>
		{/if}
		{#each entete?.anciens ?? [] as ligne (ligne)}<p>{ligne}</p>{/each}
	</div>

	<!-- svelte-ignore a11y_interactive_supports_focus -->
	<div class="onglets" role="tablist" aria-label="Sujets de la fiche" tabindex="-1" onkeydown={clavier}>
		<!-- Seul l'onglet choisi a son contenu dans la page : les autres ne désignent aucun panneau. -->
		{#each onglets as c (c.id)}
			<button
				type="button"
				role="tab"
				id="onglet-{c.id}"
				aria-selected={c === courant}
				aria-controls={c === courant ? `panneau-${c.id}` : undefined}
				tabindex={c === courant ? 0 : -1}
				onclick={() => choisir(c.id)}
			>
				{nomOnglet(c, propre?.fiche.id ?? null)}
			</button>
		{/each}
	</div>
	{#if courant}
		{@const sources = sourcesDeLOnglet(courant, SOURCES, commune?.bfs ?? null)}
		{#if sources.length}
			<p class="sources">{#each sources as s (s.id)}<BadgeFraicheur source={s} />{/each}</p>
		{/if}
	{/if}

	{#if courant}
		<div class="corps" role="tabpanel" id="panneau-{courant.id}" aria-labelledby="onglet-{courant.id}" bind:this={corps}>
			{#key `${courant.id}:${cle}`}
				<div class="contenu" hidden={element !== null}>
					{#if !couvert && commune}
						{@const message = messageNonCouvert(courant, commune)}
						<p class="non-couvert">
							{insecables(message.texte)}
							{#if message.lien}<a href={message.lien.url} target="_blank" rel="noopener">{message.lien.texte}</a>{/if}
							<a href={resolve('/couverture')}>Sources par commune</a>
						</p>
					{/if}
					{#await registre.composant(courant, 'Onglet') then module}
						{#if module}<module.default ctx={registre.contexte(courant)} />{/if}
					{:catch}
						<p class="erreur">L’onglet n’a pas pu être chargé. Rechargez la page.</p>
					{/await}
				</div>
			{/key}
			{#if element}
				<nav class="fil" aria-label="Fil d’Ariane">
					<a class="lien" href={registre.adresseSansElement} onclick={retourOnglet}>{nomOnglet(courant, propre?.fiche.id ?? null)}</a>
					<span aria-hidden="true">›</span>
					<span aria-current="page">{courant.libelle?.(element.element) ?? `n° ${element.element}`}</span>
				</nav>
				{#key `${element.couche}:${element.element}`}
					{#await registre.composant(courant, 'Fiche') then module}
						{#if module}<module.default ctx={registre.contexte(courant)} />{/if}
					{:catch}
						<p class="erreur">La fiche n’a pas pu être chargée. Rechargez la page.</p>
					{/await}
				{/key}
			{/if}
		</div>
	{/if}
</section>

<style>
	/* La fiche ouverte, à droite : du papier, le titre en grand, l'onglet courant souligné d'orange. */
	.fiche {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-width: 0;
		background: var(--color-paper);
		border-left: var(--rule-bar) solid var(--color-rule-2);
	}
	.entete {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 12px 14px 6px;
	}
	.infos {
		padding: 0 14px 8px;
		font-size: 13px;
		color: var(--color-muted);
	}
	.infos p {
		margin: 2px 0 0;
	}
	/* Mention discrète : le marqueur n'est pas sur le siège de l'administration. */
	.approximative {
		font-style: italic;
	}
	h2 {
		flex: 1;
		margin: 0;
		font-size: 1.75rem;
		font-weight: 600;
		letter-spacing: -0.03em;
		line-height: 1.1;
		color: var(--color-ink);
	}
	h2:focus {
		outline: none;
	}
	/* 44 px sous le doigt ; les marges négatives laissent le nom et les bords où ils étaient avec une croix de 36 px. */
	.fermer {
		flex: none;
		width: 44px;
		height: 44px;
		margin: -4px;
		border: 0;
		background: none;
		font-size: 22px;
		line-height: 1;
		color: var(--color-muted);
		cursor: pointer;
	}
	.fermer:hover {
		background: var(--color-paper-2);
		color: var(--color-ink);
	}
	/* Quand la barre défile, une ombre au bord dit qu'il y a d'autres onglets de ce côté : le fond couleur papier,
	   attaché au contenu (`local`), la recouvre quand on est au bout. */
	.onglets {
		position: relative;
		flex: none;
		display: flex;
		padding: 0 4px;
		border-bottom: 1px solid var(--color-rule);
		overflow-x: auto;
		scrollbar-width: none;
		background:
			linear-gradient(to right, var(--color-paper) 40%, transparent) left / 28px 100% local no-repeat,
			linear-gradient(to left, var(--color-paper) 40%, transparent) right / 28px 100% local no-repeat,
			linear-gradient(to right, rgb(0 0 0 / 0.16), transparent) left / 14px 100% scroll no-repeat,
			linear-gradient(to left, rgb(0 0 0 / 0.16), transparent) right / 14px 100% scroll no-repeat,
			var(--color-paper);
	}
	/* Les onglets se partagent la largeur de la fiche ; un nom long passe à la ligne entre deux mots, jamais au milieu
	   d'un mot (chaque onglet garde la largeur de son plus long mot). Quand même cela n'y tient pas (un petit
	   téléphone), la barre défile de côté. Les marges sont au plus juste et la place en trop s'y ajoute. Avec une
	   police système large (DejaVu Sans sous Linux, Verdana), les six onglets dépassent la fiche de bureau d'une
	   quarantaine de pixels : la barre défile, l'onglet choisi en vue (cinq y tenaient, et des marges de 7 px les
	   faisaient défiler de 28 px). */
	.onglets button {
		flex: 1 1 auto;
		min-width: min-content;
		min-height: 44px;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		text-align: left;
		gap: 1px;
		padding: 8px 4px 6px;
		border: 0;
		border-bottom: var(--rule-bar) solid transparent;
		background: none;
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		color: var(--color-muted);
		cursor: pointer;
	}
	/* Les badges de fraîcheur des sources de l'onglet choisi, sur une ligne sous la barre : sous chaque onglet, des
	   colonnes de badges coupés au milieu des mots prenaient plus de 200 px dès le cinquième onglet. */
	.sources {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 12px;
		margin: 0;
		padding: 6px 14px 0;
		font-size: 13px;
	}
	/*
	 * Un élément ouvert (une Gare, un dossier) sur un téléphone, debout ou couché : l'adresse de l'hôtel de ville et les
	 * badges des onglets cèdent la place, pour que l'élément paraisse sur le premier écran. Le nom de la commune et les
	 * onglets restent ; les badges reviennent quand l'élément se ferme.
	 */
	@media (max-width: 700px), (max-height: 500px) {
		.avec-element .infos {
			display: none;
		}
	}
	/* Jusqu'à la tablette, la ligne des badges cède la place à l'élément ouvert, qui dit sa propre fraîcheur. */
	@media (max-width: 1100px), (max-height: 500px) {
		.avec-element .sources {
			display: none;
		}
	}
	/* Couché, l'écran n'a que quelques lignes : la barre d'onglets cède aussi la place. Le fil d'Ariane de l'élément
	   (« Trains › Gare ») ramène à l'onglet, et la fermeture de l'élément rend la barre. */
	@media (max-height: 500px) {
		.avec-element .onglets {
			display: none;
		}
	}
	.onglets button:hover {
		color: var(--color-ink);
		background: var(--color-paper-2);
	}
	.onglets button[aria-selected='true'] {
		color: var(--color-ink);
		border-bottom-color: var(--color-accent);
	}
	/*
	 * L'onglet change, souvent sous l'effet d'une rubrique choisie à gauche : le soulignement passe d'un coup à l'autre
	 * onglet et le contenu arrive, assez vite pour ne rien retarder, assez pour qu'on voie la fiche suivre.
	 */
	.contenu {
		animation: arrivee 200ms ease-out;
	}
	@keyframes arrivee {
		from {
			opacity: 0;
			transform: translateY(4px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.contenu {
			animation: none;
		}
	}
	.corps {
		flex: 1;
		overflow-y: auto;
		/* Arrivé en bas de l'onglet, le défilement ne passe pas à la page. */
		overscroll-behavior: contain;
		padding: 12px 14px 32px;
		font-size: 14px;
	}
	/* Écran bas (téléphone couché) : l'en-tête d'une commune fusionnée prend plusieurs lignes. La fiche défile entière, et
	   la barre d'onglets reste en haut. */
	@media (max-height: 500px) {
		.fiche {
			overflow-y: auto;
			overscroll-behavior: contain;
		}
		.onglets {
			position: sticky;
			top: 0;
			z-index: 1;
		}
		/* Ici, les noms tiennent souvent sur une ligne : au milieu de leurs 44 px. */
		.onglets button {
			justify-content: center;
		}
		.corps {
			flex: none;
			overflow-y: visible;
		}
	}
	.non-couvert {
		margin: 0 0 12px;
		color: var(--color-muted);
	}
	.fil {
		display: flex;
		align-items: baseline;
		gap: 6px;
		margin: 0 0 12px;
		font-size: 14px;
		color: var(--color-muted);
	}
	.lien {
		color: var(--color-rule-2);
		text-decoration: underline;
	}
	.lien:hover {
		color: var(--color-ink);
		text-decoration-thickness: 2px;
	}
</style>

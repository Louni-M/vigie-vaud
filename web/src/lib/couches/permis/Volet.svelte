<script lang="ts">
	/*
	 * La rubrique Permis de construire : puces de statut (qui servent de légende), nature, tri, historique et curseur
	 * d'années, puis le compte et la liste des dossiers de la zone visible. Le registre rend en tête le lien de retour
	 * et le nom de la rubrique, et ses sources après la liste.
	 */
	import { nombre } from '#lib/almanach/typographie.js';
	import DossierCarte from '#lib/components/DossierCarte.svelte';
	import { anneeDe } from '#lib/dates.js';
	import EchecSource from '#lib/components/EchecSource.svelte';
	import { NATURES, PROCEDURE_PERMIS, STATUTS } from '#lib/labels.js';
	import type { Contexte } from '#lib/registre/types.js';
	import type { Dossier, PointHisto, Statut } from '#lib/types.js';
	import { permis, visibles as dossiersVisibles, type Parametres } from './donnees.svelte.js';
	import { phraseCompte } from '#lib/registre/rubriques.js';
	import { ANNEE_MIN, couchePermis, dossierOuvert, ouvrirDossier, statutsProposes } from './index.js';

	let { ctx }: { ctx: Contexte<Parametres> } = $props();

	const ANNEE_COURANTE = anneeDe(new Date());
	/** La rubrique qu'ouvre ce volet : sa phrase de compte est celle du sommaire. */
	const rubrique = couchePermis.rubriques![0];
	/** Dossiers listés au plus : au-delà, on invite à zoomer. */
	const LISTE_MAX = 150;

	const p = $derived(ctx.parametres);
	const proposes = $derived(statutsProposes(p.historique));
	const actifs = $derived(permis.actifs);
	const visibles = $derived(ctx.listee ? dossiersVisibles(ctx.zone, p, permis) : []);

	/* ---- Chargement des dossiers en cours ; un échec est porté par l'état de la source, que « Réessayer » recharge. ---- */

	$effect(() => {
		if (ctx.listee) permis.chargerActifs().catch(() => {});
	});

	/* ---- Fiches complètes des dossiers d'historique en tête de liste, chargées quand la carte s'arrête ---- */

	let fichesHisto: Record<number, Dossier> = $state.raw({});
	/** Fiche complète d'un élément de la liste, ou `undefined` tant qu'elle n'est pas chargée. */
	const fiche = (d: Dossier | PointHisto): Dossier | undefined => ('slug' in d ? d : fichesHisto[d.id]);

	$effect(() => {
		const manquants = visibles
			.slice(0, LISTE_MAX)
			.filter((d) => !fiche(d))
			.map((d) => d.id);
		if (!manquants.length) return;
		// Suivi, pour que « Réessayer », qui lève l'erreur de la source, redemande les fiches manquées.
		void permis.source.erreur;
		const ctrl = new AbortController();
		const t = setTimeout(
			() =>
				permis.fiches(manquants, ctrl.signal).then(
					(ds) => (fichesHisto = { ...fichesHisto, ...Object.fromEntries(ds.map((d) => [d.id, d])) }),
					() => {}
				),
			200
		);
		return () => {
			clearTimeout(t);
			ctrl.abort();
		};
	});

	/* ---- Réglages ---- */

	function basculerStatut(s: Statut) {
		ctx.regler({ statuts: p.statuts.includes(s) ? p.statuts.filter((x) => x !== s) : [...p.statuts, s] });
	}

	/** Les statuts proposés changent avec l'historique : on repart de ceux par défaut. */
	function basculerHistorique(historique: boolean) {
		ctx.regler({ historique, statuts: [...statutsProposes(historique)] });
	}

	/**
	 * Année que montre le curseur pendant qu'on le fait glisser, ou `null` quand il est au repos sur la valeur réglée.
	 * Le libellé la suit en direct ; la liste, l'adresse et le chargement attendent qu'on lâche le curseur (`change`),
	 * pour ne pas filtrer ni réécrire l'adresse à chaque cran. Au clavier, chaque flèche lâche aussitôt le curseur.
	 */
	let glisse = $state<number | null>(null);
	const depuisAffiche = $derived(glisse ?? p.depuis);

	function suivre(e: Event) {
		const v = Number((e.currentTarget as HTMLInputElement).value);
		// Revenu à la valeur réglée, le curseur n'émettra pas de `change` : il n'y a rien à régler.
		glisse = v === p.depuis ? null : v;
	}

	function depuis(e: Event) {
		glisse = null;
		ctx.regler({ depuis: Number((e.currentTarget as HTMLInputElement).value) });
	}

	/** L'historique est demandé, les dossiers en cours sont là : son chargement ou son échec s'annonce à part. */
	const suiviHisto = $derived(p.historique && actifs.length > 0);

	/** Un dossier de la liste s'ouvre dans l'onglet Permis de sa commune ; la carte vole vers lui. */
	function vers(d: Dossier) {
		ouvrirDossier(ctx, d.id, [d.lon, d.lat]);
	}
	const ouvert = $derived(dossierOuvert(ctx.ouvert));
</script>

<EchecSource
	source="camac-permis"
	message={actifs.length ? 'Une partie des permis n’a pas pu être chargée' : 'Les permis n’ont pas pu être chargés'}
/>

<div class="reglages">
	<div class="puces" role="group" aria-label="Statuts affichés (légende de la carte)">
		{#each proposes as s (s)}
			<button
				type="button"
				class="puce"
				class:off={!p.statuts.includes(s)}
				aria-pressed={p.statuts.includes(s)}
				style:--c={STATUTS[s].couleur}
				onclick={() => basculerStatut(s)}
			>
				<span></span>{STATUTS[s].court}
			</button>
		{/each}
	</div>

	<div class="ligne">
		<select value={p.nature} onchange={(e) => ctx.regler({ nature: e.currentTarget.value })} aria-label="Nature des travaux">
			<option value="">Toutes natures</option>
			{#each Object.entries(NATURES) as [k, v] (k)}
				<option value={k}>{v}</option>
			{/each}
		</select>
		<select
			value={p.tri}
			onchange={(e) => ctx.regler({ tri: e.currentTarget.value === 'fin' ? 'fin' : 'recent' })}
			aria-label="Ordre de la liste"
		>
			<option value="recent">Publication récente d’abord</option>
			<option value="fin">Fin d’enquête la plus proche</option>
		</select>
	</div>

	<label class="bascule">
		<input type="checkbox" checked={p.historique} onchange={(e) => basculerHistorique(e.currentTarget.checked)} />
		Historique
	</label>
	{#if p.historique}
		<label class="annee">
			<span>Depuis <strong>{depuisAffiche}</strong></span>
			<input type="range" min={ANNEE_MIN} max={ANNEE_COURANTE} value={p.depuis} oninput={suivre} onchange={depuis} />
		</label>
	{/if}
</div>

{#if ctx.listee}
	<div class="zone">
		<div class="tete">
			<p class="compte">
				{#if !actifs.length && permis.source.erreur}
					Dossiers en cours non chargés.
				{:else if !actifs.length}
					Chargement des dossiers en cours auprès du canton…
				{:else if p.historique}
					<strong>{nombre.format(visibles.length)}</strong>&nbsp;dossier{visibles.length > 1 ? 's' : ''} dans la zone
					affichée, historique depuis {p.depuis} compris
				{:else}
					{@const c = phraseCompte(rubrique, visibles.length)}
					{#if c.nombre}<strong>{c.nombre}</strong>{/if}{c.texte}
				{/if}
			</p>
			<!--
				Chargement et échec de l'historique : une zone d'état toujours présente, pour que les lecteurs d'écran
				l'annoncent quand elle se remplit. Le compte, lui, change à chaque mouvement de la carte : il ne s'annonce pas.
			-->
			<div class="etat-histo">
				<p role="status">
					{#if suiviHisto && permis.histoChargement}<span class="muted">Chargement de l’historique…</span>{/if}
					{#if suiviHisto && permis.histoEchec}
						<span class="erreur">Historique partiel&nbsp;: une partie n’a pas pu être chargée.</span>
					{/if}
				</p>
				<!-- Tant que la source est en erreur, le « Réessayer » du haut recharge aussi les années manquées. -->
				{#if suiviHisto && permis.histoEchec && !permis.source.erreur}
					<button class="bouton secondaire petit" type="button" onclick={() => permis.chargerHisto(p.depuis)}>Réessayer</button>
				{/if}
			</div>
		</div>
		{#if actifs.length && !visibles.length && !permis.histoChargement}
			<p class="muted vide">
				{#if !p.statuts.length}
					Aucun statut n’est sélectionné&nbsp;: activez-en au moins un pour afficher la liste.
				{:else}
					Aucun dossier ne correspond à ces filtres dans la zone affichée. Dézoomez la carte ou choisissez
					«&nbsp;Toutes natures&nbsp;».
				{/if}
			</p>
		{/if}
		<ul class="liste">
			{#each visibles.slice(0, LISTE_MAX) as d (d.id)}
				{@const f = fiche(d)}
				<li data-id={d.id}>
					{#if f}
						<DossierCarte d={f} actif={f.id === ouvert} enListe onclick={() => vers(f)} />
					{:else}
						<div class="carte-attente" aria-busy="true">
							<span class="barre-s" style:width="45%"></span>
							<span class="barre-s" style:width="90%"></span>
							<span class="barre-s" style:width="30%"></span>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
		{#if visibles.length > LISTE_MAX}
			<p class="muted">… et {nombre.format(visibles.length - LISTE_MAX)}&nbsp;autres&nbsp;: zoomez pour affiner.</p>
		{/if}
	</div>
{/if}

<p class="source">
	Dossiers consultés en direct depuis votre navigateur&nbsp;; ce site ne les stocke pas. Sans foi publique&nbsp;: seule la
	<a href="https://www.vd.ch/territoire-et-construction/permis-de-construire/faq/avis-denquete/publication-fao" target="_blank" rel="noopener">FAO</a>
	fait foi. <a href={PROCEDURE_PERMIS} target="_blank" rel="noopener">L’enquête publique&nbsp;: ce que prévoit la loi</a>
</p>

<style>
	.reglages,
	.zone {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.puces,
	.ligne {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.puce {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 5px 10px;
		border-radius: var(--radius-pill);
		border: 1px solid var(--c);
		background: var(--color-sheet);
		font: inherit;
		font-size: 13px;
		color: inherit;
		cursor: pointer;
	}
	.puce:hover {
		background: color-mix(in oklab, var(--c) 12%, var(--color-sheet));
	}
	.puce.off:hover {
		border-color: var(--color-muted);
		color: inherit;
	}
	.puce span {
		width: 9px;
		height: 9px;
		border-radius: 50%;
		background: var(--c);
	}
	.puce.off {
		border-color: var(--color-rule);
		color: var(--color-muted);
	}
	.puce.off span {
		background: transparent;
		box-shadow: inset 0 0 0 1.5px var(--c);
	}
	/* Des listes déroulantes sans cadre arrondi : un filet d'encre dessous. */
	select {
		min-height: 40px;
		padding: 7px 8px;
		border: 0;
		border-bottom: var(--rule-bar) solid var(--color-rule-2);
		border-radius: 0;
		background-color: var(--color-paper);
		font: inherit;
		font-size: 13.5px;
		color: var(--color-ink);
		max-width: 100%;
	}
	.bascule {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13.5px;
		cursor: pointer;
	}
	.bascule input {
		width: 18px;
		height: 18px;
		margin: 0;
		accent-color: var(--color-ink);
	}
	.annee {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
		min-width: 0;
	}
	.annee span {
		white-space: nowrap;
	}
	.annee input {
		flex: 1;
		min-width: 80px;
		accent-color: var(--color-ink);
	}
	.zone {
		margin-top: var(--space-2xs);
		padding-top: var(--space-sm);
		border-top: var(--rule-bar) solid var(--color-rule-2);
	}
	.compte {
		margin: 0;
		font-size: 14px;
		color: var(--color-ink-2);
	}
	.compte strong {
		font-family: var(--font-outlier);
		font-weight: 500;
		font-variant-numeric: tabular-nums;
		color: var(--color-ink);
	}
	/*
	 * La zone d'état suit le compte dans le même bloc : vide, elle ne prend pas de place (le paragraphe n'a pas de
	 * hauteur, le bouton n'est pas rendu) et n'ajoute pas d'écart à la colonne.
	 */
	.etat-histo {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 8px;
		font-size: 13.5px;
	}
	.etat-histo p {
		margin: 0;
	}
	.etat-histo p span {
		display: block;
		padding-top: 4px;
	}
	.etat-histo .bouton {
		margin-top: 4px;
	}
	.petit {
		padding: 6px 10px;
		font-size: 13px;
	}
	.vide {
		margin: 0;
		font-size: 14px;
		line-height: 1.45;
	}
	.liste {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0;
	}
	.liste > li + li {
		border-top: var(--rule-hair) solid var(--color-rule);
	}
	/*
	 * Jusqu'à LISTE_MAX cartes : le navigateur ne rend que celles à l'écran. Le confinement est posé sur la carte et non
	 * sur l'élément de liste : il rogne ce qui déborde des descendants, pas l'anneau de focus ni le contour de survol que
	 * la carte trace elle-même hors de sa boîte.
	 */
	.liste > li > :global(*) {
		content-visibility: auto;
		contain-intrinsic-size: auto 120px;
	}
	.carte-attente {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: var(--space-sm) var(--space-xs) var(--space-sm) var(--space-sm);
		min-height: 92px;
	}
	/* Le reflet est un calque qui glisse sur la barre (transform, sans repeindre le fond à chaque image). */
	.barre-s {
		position: relative;
		display: block;
		height: 12px;
		background: var(--color-rule);
		overflow: hidden;
	}
	.barre-s::after {
		content: '';
		position: absolute;
		inset: 0;
		background: linear-gradient(90deg, transparent 0%, var(--color-paper) 50%, transparent 100%);
		transform: translateX(-100%);
		animation: reflet 1.2s ease-in-out infinite;
	}
	@keyframes reflet {
		from {
			transform: translateX(-100%);
		}
		to {
			transform: translateX(100%);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.barre-s::after {
			animation: none;
			display: none;
		}
	}
	.source {
		margin: 4px 0 0;
	}
	/* Les liens soulignés : au survol, le soulignement s'épaissit. */
	.source a:hover {
		text-decoration-thickness: var(--rule-bar, 2px);
	}
	@media (pointer: coarse) {
		.petit,
		.puce,
		.bascule {
			min-height: 44px;
		}
	}
</style>

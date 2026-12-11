<script lang="ts">
	/*
	 * Onglet Trains de la fiche commune : les Gares de la commune, chacune un lien vers ses prochains départs, ou une
	 * phrase quand elle n'en a pas. Une commune sans gare est couverte et vide, jamais « non couverte ». Le registre a
	 * déjà rendu l'en-tête, la barre d'onglets et les badges ; il remonte l'onglet pour une autre commune.
	 */
	import { untrack } from 'svelte';
	import { typographier } from '#lib/almanach/typographie.js';
	import { deNom } from '#lib/registre/elision.js';
	import type { Contexte } from '#lib/registre/types.js';
	import type { Commune } from '#lib/types.js';
	import { trains } from './donnees.svelte.js';
	import { garesDeLaCommune } from './gares.js';
	import { gareOuverte } from './index.js';
	import ListeGares from './ListeGares.svelte';
	import { ordonner } from './ordre.js';

	let { ctx }: { ctx: Contexte<undefined> } = $props();

	const commune = untrack(() => ctx.commune) as Commune;

	let echec = $state(false);
	function charger() {
		echec = false;
		trains.charger().catch(() => (echec = true));
	}
	charger();

	const VOISINES = 3;
	const gares = $derived(garesDeLaCommune(trains.gares, commune.slug));
	/** Sans gare sur son territoire, les trois plus proches de son hôtel de ville : une issue plutôt qu'une impasse. */
	const voisines = $derived(
		gares.length ? [] : ordonner(trains.gares, [commune.hotel[0], commune.hotel[1], commune.hotel[0], commune.hotel[1]], 'proximite').slice(0, VOISINES)
	);
</script>

{#if echec}
	<p class="erreur" role="alert">
		La liste des gares n’a pas pu être chargée.
		<button class="bouton secondaire petit" type="button" onclick={charger}>Réessayer</button>
	</p>
{:else if !trains.chargees}
	<div role="status">
		<span class="lecteur-seul">Chargement des gares…</span>
		<div class="attente" aria-hidden="true"></div>
	</div>
{:else if gares.length}
	<h3>{gares.length > 1 ? `${gares.length} gares` : 'Une gare'}</h3>
	<ListeGares {ctx} {gares} ouverte={gareOuverte(ctx.ouvert)} />
{:else}
	<p class="muted vide">Aucune gare sur le territoire {deNom(typographier(commune.nom))}.</p>
	{#if voisines.length}
		<h3>Les plus proches</h3>
		<ListeGares {ctx} gares={voisines} ouverte={gareOuverte(ctx.ouvert)} avecCommune />
	{/if}
{/if}

<p class="source">
	Gares de toutes les compagnies, trains à crémaillère compris (répertoire Didok). Une gare ouverte montre ses prochains
	départs, lus en direct&nbsp;; les perturbations du réseau ne sont pas affichées.
</p>

<style>
	h3 {
		font-size: 16px;
		margin: 8px 0;
	}
	.vide {
		margin: 8px 0;
	}
	.attente {
		min-height: 88px;
		border-radius: 4px;
		background: var(--color-rule);
		opacity: 0.6;
	}
	.source {
		margin-top: 24px;
	}
</style>

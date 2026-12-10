<script lang="ts">
	/*
	 * La rubrique Trains : le compte et la liste des Gares de la zone affichée, chacune un lien vers sa fiche et ses
	 * prochains départs. Rien n'est lu que le fichier des Gares : les départs ne sont demandés qu'à l'ouverture d'une
	 * Gare. Le registre rend en tête le lien de retour et le nom de la rubrique, et ses sources après la liste.
	 */
	import { nombre } from '#lib/almanach/typographie.js';
	import type { Contexte } from '#lib/registre/types.js';
	import { phraseCompte } from '#lib/registre/rubriques.js';
	import { trains } from './donnees.svelte.js';
	import { garesDeLaZone } from './gares.js';
	import { coucheTrains, gareOuverte } from './index.js';
	import ListeGares from './ListeGares.svelte';
	import { inviteListe, ORDRE_LISTE, ordonner, type Ordre } from './ordre.js';

	let { ctx }: { ctx: Contexte<undefined> } = $props();

	/** Gares listées au plus : au-delà, on invite à zoomer. */
	const LISTE_MAX = 60;
	const rubrique = coucheTrains.rubriques![0];

	let echec = $state(false);
	function charger() {
		echec = false;
		trains.charger().catch(() => (echec = true));
	}
	charger();

	const dansLaZone = $derived(ctx.listee ? garesDeLaZone(trains.gares, ctx.zone) : []);
	/*
	 * Plus de gares que la liste n'en montre (le canton, une région) : « la plus proche du centre » y désigne une halte
	 * au hasard. L'ordre par nom, avec l'invite à zoomer ou à chercher, s'y lit mieux ; la proximité revient au zoom.
	 */
	const nombreuses = $derived(dansLaZone.length > LISTE_MAX);
	const ordre = $derived<Ordre>(nombreuses ? 'nom' : ORDRE_LISTE);
	const visibles = $derived(ordonner(dansLaZone, ctx.zone, ordre));
</script>

{#if ctx.listee}
	<div class="zone">
		{#if echec}
			<p class="erreur" role="alert">
				La liste des gares n’a pas pu être chargée.
				<button class="bouton secondaire petit" type="button" onclick={charger}>Réessayer</button>
			</p>
		{:else if !trains.chargees}
			<p class="compte muted">Chargement des gares…</p>
		{:else}
			{@const c = phraseCompte(rubrique, visibles.length)}
			<p class="compte">{#if c.nombre}<strong>{c.nombre}</strong>{/if}{c.texte}</p>
			{#if visibles.length}
				<p class="muted invite">
					{nombreuses ? 'Par nom. Zoomez sur la carte, ou cherchez une gare par son nom ; choisissez-en une pour voir ses prochains départs.' : inviteListe(ctx.zone, ordre)}
				</p>
				<ListeGares {ctx} gares={visibles.slice(0, LISTE_MAX)} ouverte={gareOuverte(ctx.ouvert)} avecCommune />
				{#if visibles.length > LISTE_MAX}
					<p class="muted">… et {nombre.format(visibles.length - LISTE_MAX)}&nbsp;autres&nbsp;: zoomez pour affiner.</p>
				{/if}
			{:else}
				<p class="muted">Aucune gare dans la zone affichée. Dézoomez la carte.</p>
			{/if}
		{/if}
	</div>
{/if}

<p class="source">
	Gares de toutes les compagnies (CFF, MOB, LEB, TPC…), trains à crémaillère compris&nbsp;; ni métro, ni bus, ni bateau.
	Les départs sont lus en direct, à l’ouverture d’une gare. Les perturbations du réseau ne sont pas affichées.
</p>

<style>
	.zone {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.compte,
	.invite {
		margin: 0;
	}
	.source {
		margin-top: 20px;
	}
</style>

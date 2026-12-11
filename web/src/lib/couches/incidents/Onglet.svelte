<script lang="ts">
	/*
	 * Onglet Incidents de la fiche commune : les communiqués de la police des 90 derniers jours qui nomment la commune
	 * dans leur titre, chacun un lien vers sa fiche, ou une phrase quand il n'y en a aucun. Toutes les communes sont
	 * couvertes : la police publie pour tout le canton. Le registre a déjà rendu l'en-tête, les onglets et les badges.
	 */
	import { resolve } from '$app/paths';
	import { untrack } from 'svelte';
	import { typographier } from '#lib/almanach/typographie.js';
	import type { Contexte } from '#lib/registre/types.js';
	import type { Commune } from '#lib/types.js';
	import { incidents } from './donnees.svelte.js';
	import { deLaCommune, FENETRE_JOURS } from './incidents.js';
	import { incidentOuvert } from './index.js';
	import ListeIncidents from './ListeIncidents.svelte';

	let { ctx }: { ctx: Contexte<undefined> } = $props();

	const commune = untrack(() => ctx.commune) as Commune;

	function charger() {
		incidents.charger().catch(() => {});
	}
	charger();

	const liste = $derived(deLaCommune(incidents.incidents, commune.bfs));
</script>

{#if incidents.etat.etat === 'echec'}
	<p class="erreur" role="alert">
		Les communiqués n’ont pas pu être chargés.
		<button class="bouton secondaire petit" type="button" onclick={charger}>Réessayer</button>
	</p>
{:else if incidents.etat.etat === 'chargement'}
	<div role="status">
		<span class="lecteur-seul">Chargement des communiqués…</span>
		<div class="attente" aria-hidden="true"></div>
	</div>
{:else if incidents.etat.etat === 'absent'}
	<p class="muted vide">
		Les communiqués de la police n’ont pas encore été importés&nbsp;: ils le seront au prochain passage de la
		surveillance.
	</p>
{:else if liste.length}
	<h3>{liste.length > 1 ? `${liste.length} communiqués` : 'Un communiqué'} ces {FENETRE_JOURS}&nbsp;derniers jours</h3>
	<ListeIncidents {ctx} incidents={liste} ouvert={incidentOuvert(ctx.ouvert)} />
{:else}
	<p class="muted vide">
		Aucun communiqué de la police ne nomme {typographier(commune.nom)} ces {FENETRE_JOURS}&nbsp;derniers jours.
	</p>
{/if}

<p class="source">
	Les communiqués de la Police cantonale vaudoise dont le titre nomme la commune, publiés après coup&nbsp;: rien n’y
	est en direct. Un communiqué qui ne nomme qu’un hameau ou une route n’y figure pas.
	<a class="plus" href="{resolve('/a-propos')}#incidents">Ce que la couche ne dit pas</a>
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
	/* Un lien seul sur sa ligne, assez haut pour le doigt. */
	.plus {
		display: flex;
		align-items: center;
		min-height: 44px;
	}
</style>

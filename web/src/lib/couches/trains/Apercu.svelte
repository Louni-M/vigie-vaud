<script lang="ts">
	/*
	 * Aperçu de la Gare ouverte, en bas de la carte sur téléphone : son nom et ses deux prochains départs, avec
	 * « Voir la fiche › » qui mène à la vue Fiche. L'aperçu et la fiche suivent la même Gare : le module de données
	 * n'en suit qu'une, et la vue de l'un vaut pour l'autre.
	 */
	import { onDestroy, untrack } from 'svelte';
	import { typographier } from '#lib/almanach/typographie.js';
	import type { Contexte } from '#lib/registre/types.js';
	import { heure } from './departs.js';
	import { trains, type Gare } from './donnees.svelte.js';
	import Tableau from './Tableau.svelte';

	let { ctx, voir }: { ctx: Contexte<undefined>; voir: () => void } = $props();

	const id = Number(untrack(() => ctx.ouvert?.element));
	let gare = $state.raw<Gare | null>(null);
	trains.gare(id).then(
		(g) => (gare = g),
		() => {}
	);
	const suivi = trains.suivre(id);
	onDestroy(() => suivi.arreter());
	const v = $derived(suivi.vue);
</script>

<button class="apercu" type="button" onclick={voir}>
	<span class="tete">
		<strong>Gare {gare ? typographier(gare.nom) : ''}</strong>
		{#if v.etat === 'lu'}
			<span class="etat" class:alerte={!v.actuel}
				>{v.departs.length === 0
					? v.actuel
						? `Lu à ${heure(v.consulteA!)}`
						: `Non actualisé depuis ${heure(v.consulteA!)}`
					: v.actuel
						? `En direct · ${heure(v.consulteA!)}`
						: `Non actualisé depuis ${heure(v.consulteA!)} : heures de l’horaire`}</span
			>
		{/if}
	</span>
	{#if v.etat === 'chargement'}
		<span class="etat">Lecture des prochains départs…</span>
	{:else if v.etat === 'echec'}
		<span class="alerte">Départs non lus&nbsp;: la fiche permet de réessayer.</span>
	{:else if v.departs.length}
		<Tableau departs={v.departs.slice(0, 2)} actuel={v.actuel} maintenant={suivi.maintenant} compact />
	{:else if v.actuel}
		<span class="etat">Aucun départ de train annoncé.</span>
	{:else}
		<span class="etat">Les départs lus à {heure(v.consulteA!)} sont tous passés.</span>
	{/if}
	<span class="voir">Voir la fiche&nbsp;<span aria-hidden="true">›</span></span>
</button>

<style>
	.apercu {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 6px;
		width: 100%;
		padding: 10px 12px;
		border: 1px solid var(--color-rule);
		border-radius: 10px;
		background: var(--color-sheet);
		font: inherit;
		text-align: left;
		cursor: pointer;
		color: inherit;
	}
	.tete {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 4px 10px;
	}
	.etat {
		font-size: 13px;
		color: var(--color-muted);
	}
	.alerte {
		color: var(--color-erreur);
	}
	.voir {
		font-size: 14px;
		font-weight: 600;
		color: var(--color-rule-2);
	}
</style>

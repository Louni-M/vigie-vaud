<script lang="ts">
	/*
	 * « Séances passées » d'un conseil, lues dans `conseils/<cle>/seances.json` : les 4 dernières d'avant
	 * aujourd'hui (à Lausanne), puis « Toutes les séances (n) », qui disparaît au clic : le focus va à la première
	 * ligne nouvellement affichée.
	 */
	import { tick, untrack } from 'svelte';
	import { aujourdhui } from '#lib/horloge.svelte.js';
	import { nombre } from '#lib/almanach/typographie.js';
	import type { ConseilIndexe, LigneSeance } from '#lib/schema.js';
	import { conseils } from './donnees.js';
	import { focaliserLigne } from './focus.js';
	import LigneSeanceC from './LigneSeance.svelte';
	import { seancesPassees } from './lignes.js';

	let {
		conseil,
		ouvrir,
		niveau = 4
	}: {
		conseil: ConseilIndexe;
		ouvrir?: (cle: string) => void;
		/** Niveau du titre « Séances passées » : 3 dans la fiche du Grand Conseil, où aucun h3 ne le précède. */
		niveau?: 3 | 4;
	} = $props();

	/** Séances montrées d'emblée. */
	const DERNIERES = 4;

	let lues = $state.raw<LigneSeance[] | null>(null);
	const jour = $derived(aujourdhui());
	const passees = $derived(lues && seancesPassees(lues, jour));
	let echec = $state(false);
	let toutes = $state(false);

	function charger() {
		echec = false;
		conseils.seances(conseil.cle).then(
			(l) => (lues = l.seances),
			() => (echec = true)
		);
	}
	untrack(charger);

	let liste = $state<HTMLElement>();

	async function toutMontrer() {
		toutes = true;
		await tick();
		focaliserLigne(liste, DERNIERES);
	}
</script>

<section aria-labelledby="seances-{conseil.cle}">
	<svelte:element this={`h${niveau}`} class="titre-section" id="seances-{conseil.cle}">Séances passées</svelte:element>
	{#if echec}
		<p class="erreur" role="alert">
			Les séances n’ont pas pu être chargées.
			<button class="bouton secondaire petit" type="button" onclick={charger}>Réessayer</button>
		</p>
	{:else if !passees}
		<p class="note" aria-busy="true">Lecture des séances…</p>
	{:else if passees.length === 0}
		<p class="note">Aucune séance passée.</p>
	{:else}
		<ul bind:this={liste}>
			{#each toutes ? passees : passees.slice(0, DERNIERES) as seance (seance.cle)}
				<LigneSeanceC {seance} {ouvrir} />
			{/each}
		</ul>
		{#if !toutes && passees.length > DERNIERES}
			<button class="plus" type="button" onclick={toutMontrer}>
				Toutes les séances ({nombre.format(passees.length)})
			</button>
		{/if}
	{/if}
</section>

<style>
	.titre-section {
		margin: 18px 0 2px;
		font-size: 12px;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--color-muted);
	}
	ul {
		margin: 0;
		padding: 0;
	}
	.note {
		margin: 4px 0 0;
		font-size: 13px;
		color: var(--color-muted);
	}
	.erreur {
		margin: 4px 0 0;
	}
	.petit {
		margin-left: 6px;
		padding: 6px 10px;
		font-size: 13px;
	}
	.plus {
		margin-top: 6px;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		font-size: 13px;
		color: var(--color-rule-2);
		cursor: pointer;
	}
	.plus:hover {
		text-decoration: underline;
	}
	@media (pointer: coarse) {
		.plus,
		.petit {
			min-height: 44px;
		}
	}
</style>

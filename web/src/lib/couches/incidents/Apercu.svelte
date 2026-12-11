<script lang="ts">
	/*
	 * Aperçu de l'Incident ouvert, en bas de la carte sur téléphone : le titre du communiqué et depuis quand il est
	 * publié, avec « Voir la fiche › » qui mène à la vue Fiche et à son lien vers vd.ch.
	 */
	import { untrack } from 'svelte';
	import { typographier } from '#lib/almanach/typographie.js';
	import type { Contexte } from '#lib/registre/types.js';
	import type { Incident } from '#lib/schema.js';
	import { incidents } from './donnees.svelte.js';
	import { dateCourte, depuis } from './incidents.js';

	let { ctx, voir }: { ctx: Contexte<undefined>; voir: () => void } = $props();

	const id = untrack(() => ctx.ouvert?.element) ?? '';
	let incident = $state.raw<Incident | null>(null);
	incidents.incident(id).then(
		(i) => (incident = i),
		() => {}
	);
</script>

<button class="apercu" type="button" onclick={voir}>
	<span class="meta">
		Communiqué de la police{#if incident}&nbsp;· {dateCourte(incident.date)}, {depuis(incident.date, Date.now())}{/if}
	</span>
	<strong class="titre">{incident ? typographier(incident.titre) : 'Communiqué'}</strong>
	<span class="voir">Voir la fiche&nbsp;<span aria-hidden="true">›</span></span>
</button>

<style>
	.apercu {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 4px;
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
	.meta {
		font-size: 13px;
		color: var(--color-muted);
	}
	.titre {
		line-height: 1.3;
	}
	.voir {
		font-size: 14px;
		font-weight: 600;
		color: var(--color-rule-2);
	}
</style>

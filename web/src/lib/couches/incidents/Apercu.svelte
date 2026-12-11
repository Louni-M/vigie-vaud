<script lang="ts">
	/*
	 * Aperçu de l'Incident ouvert, en bas de la carte sur téléphone : le titre du communiqué, depuis quand il est
	 * publié (après coup : rien n'y est en direct), et combien de communiqués nomment la commune de la fiche, ce que
	 * la bulle dit au survol sur ordinateur. « Voir la fiche › » mène à la vue Fiche et à son lien vers vd.ch.
	 */
	import { untrack } from 'svelte';
	import { typographier } from '#lib/almanach/typographie.js';
	import type { Contexte } from '#lib/registre/types.js';
	import type { Incident } from '#lib/schema.js';
	import { incidents } from './donnees.svelte.js';
	import { dateCourte, deLaCommune, depuis, FENETRE_JOURS } from './incidents.js';

	let { ctx, voir }: { ctx: Contexte<undefined>; voir: () => void } = $props();

	const id = untrack(() => ctx.ouvert?.element) ?? '';
	const commune = untrack(() => ctx.commune);
	/** Les communiqués qui nomment la commune de la fiche, celui-ci compris. */
	const nombre = $derived(commune ? deLaCommune(incidents.incidents, commune.bfs).length : 0);
	const quand = (i: Incident) => `${dateCourte(i.date)}, ${depuis(i.date, Date.now())}`;
	let incident = $state.raw<Incident | null>(null);
	incidents.incident(id).then(
		(i) => (incident = i),
		() => {}
	);
</script>

<button class="apercu" type="button" onclick={voir}>
	{#if commune && nombre > 1}
		<span class="meta">{nombre} communiqués nomment {typographier(commune.nom)} en {FENETRE_JOURS} jours</span>
	{/if}
	<span class="meta">
		Communiqué de la police, publié après coup{#if incident}&nbsp;· {quand(incident)}{/if}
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

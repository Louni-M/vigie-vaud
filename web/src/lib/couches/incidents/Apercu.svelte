<script lang="ts">
	/*
	 * Aperçu de l'Incident ouvert, en bas de la carte sur téléphone : le titre du communiqué, depuis quand il est
	 * publié (après coup : rien n'y est en direct), et que la marque est sur l'hôtel de ville, pas sur le lieu des
	 * faits. « Voir la fiche › » mène à la vue Fiche. Dessous, deux raccourcis : le communiqué sur vd.ch, et, quand
	 * plusieurs nomment la commune de la fiche, leur liste dans son onglet Incidents.
	 */
	import { untrack } from 'svelte';
	import { typographier } from '#lib/almanach/typographie.js';
	import { maintenant } from '#lib/horloge.svelte.js';
	import type { Contexte } from '#lib/registre/types.js';
	import type { Incident } from '#lib/schema.js';
	import { incidents } from './donnees.svelte.js';
	import { dateCourte, deLaCommune, depuis } from './incidents.js';

	let { ctx, voir }: { ctx: Contexte<undefined>; voir: () => void } = $props();

	const id = untrack(() => ctx.ouvert?.element) ?? '';
	const commune = untrack(() => ctx.commune);
	/** Les communiqués qui nomment la commune de la fiche, celui-ci compris. */
	const nombre = $derived(commune ? deLaCommune(incidents.incidents, commune.bfs).length : 0);
	const quand = (i: Incident) => `${dateCourte(i.date)}, ${depuis(i.date, maintenant().getTime())}`;
	let incident = $state.raw<Incident | null>(null);
	incidents.incident(id).then(
		(i) => (incident = i),
		() => {}
	);

	/**
	 * La liste des communiqués de la commune, dans son onglet Incidents, en vue Fiche : l'élément ouvert est un
	 * communiqué de cet onglet, le fermer y ramène. La vue Fiche est choisie d'abord, pour que la fermeture la garde.
	 */
	function voirTous() {
		voir();
		ctx.fermer();
	}
</script>

<div class="carte">
	<button class="apercu" type="button" onclick={voir}>
		<span class="meta">
			Communiqué de la police, publié après coup{#if incident}&nbsp;· {quand(incident)}{/if}
		</span>
		<strong class="titre">{incident ? typographier(incident.titre) : 'Communiqué'}</strong>
		<span class="meta">Lieu exact&nbsp;: dans le communiqué, pas sur la carte</span>
		<span class="voir">Voir la fiche&nbsp;<span aria-hidden="true">›</span></span>
	</button>
	{#if incident || (commune && nombre > 1)}
		<p class="raccourcis">
			{#if incident}
				<a href={incident.lien} rel="external noopener" target="_blank"
					>Lire sur vd.ch&nbsp;<span aria-hidden="true">↗</span></a
				>
			{/if}
			{#if commune && nombre > 1}
				<button type="button" onclick={voirTous}
					>Les {nombre} communiqués de {typographier(commune.nom)}&nbsp;<span aria-hidden="true">›</span></button
				>
			{/if}
		</p>
	{/if}
</div>

<style>
	.carte {
		border: 1px solid var(--color-rule);
		border-radius: 10px;
		background: var(--color-sheet);
	}
	.apercu {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 4px;
		width: 100%;
		padding: 10px 12px;
		border: 0;
		border-radius: 10px;
		background: transparent;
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
		overflow-wrap: anywhere;
	}
	.raccourcis {
		display: flex;
		flex-wrap: wrap;
		margin: 0;
		border-top: 1px solid var(--color-rule);
	}
	.raccourcis > * {
		flex: 1 1 auto;
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding: 0 12px;
		border: 0;
		background: none;
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		color: var(--color-rule-2);
		text-decoration: none;
		cursor: pointer;
	}
	.raccourcis > * + * {
		border-left: 1px solid var(--color-rule);
	}
	.voir {
		font-size: 14px;
		font-weight: 600;
		color: var(--color-rule-2);
	}
</style>

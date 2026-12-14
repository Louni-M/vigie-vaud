<script lang="ts">
	/*
	 * Une liste de Gares, chacune un lien vers sa fiche (`?g=<n° Didok>`) : un clic simple l'ouvre par le registre,
	 * Cmd/Ctrl-clic ou le clic du milieu dans un nouvel onglet. Partagée par le volet et l'onglet d'une commune.
	 */
	import { typographier } from '#lib/almanach/typographie.js';
	import { clicSimple, lienElement } from '#lib/registre/liens.js';
	import type { Contexte } from '#lib/registre/types.js';
	import type { Gare } from './donnees.svelte.js';
	import { coucheTrains, ouvrirGare } from './index.js';

	let {
		ctx,
		gares,
		ouverte = null,
		avecCommune = false
	}: { ctx: Contexte<undefined>; gares: Gare[]; ouverte?: number | null; avecCommune?: boolean } = $props();
</script>

<ul class="gares">
	{#each gares as g (g.id)}
		<li>
			<!-- eslint-disable svelte/no-navigation-without-resolve -- l'adresse vient du registre (lienElement), qui la construit avec resolve -->
			<a
				class="gare"
				class:actif={g.id === ouverte}
				aria-current={g.id === ouverte ? 'true' : undefined}
				href={lienElement(coucheTrains.id, String(g.id))}
				onclick={(e) => {
					if (!clicSimple(e)) return;
					e.preventDefault();
					ouvrirGare(ctx, g);
				}}
			>
				<span class="disque" aria-hidden="true"></span>
				<span class="nom">{typographier(g.nom)}</span>
				<span class="meta">{g.exploitant}{#if avecCommune}&nbsp;· {typographier(g.commune.nom)}{/if}</span>
				<span class="fleche" aria-hidden="true">›</span>
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		</li>
	{/each}
</ul>

<style>
	.gares {
		list-style: none;
		margin: 0;
		padding: 0;
		border-top: var(--rule-hair) solid var(--color-rule);
	}
	.gare {
		display: grid;
		/* Le nom de la Gare passe d'abord ; l'exploitant et la commune prennent ce qui reste, et se coupent avant lui. */
		grid-template-columns: 14px minmax(0, max-content) minmax(0, 1fr) 10px;
		align-items: center;
		gap: 10px;
		min-height: 44px;
		padding: 6px 4px;
		border-bottom: var(--rule-hair) solid var(--color-rule);
		color: var(--color-ink);
		text-decoration: none;
	}
	.gare:hover .nom {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.gare.actif {
		background: var(--color-accent-wash);
	}
	.disque {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: #fff;
		border: 2.5px solid #1b2433;
	}
	.actif .disque {
		border-color: #c8471f;
	}
	.nom {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.meta {
		font-size: 13px;
		color: var(--color-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		text-align: right;
	}
	.fleche {
		color: var(--color-muted);
	}
</style>

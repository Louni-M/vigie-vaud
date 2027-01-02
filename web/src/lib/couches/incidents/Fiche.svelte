<script lang="ts">
	/*
	 * Fiche d'un Incident ouvert (`?i=<guid>`), dans l'onglet Incidents de sa commune : le registre a rendu le fil
	 * « Incidents › Communiqué » au-dessus, et la remonte pour un autre. Le titre du communiqué, l'heure de sa
	 * publication (pas celle des faits, que seul le communiqué donne), les communes qu'il nomme, et le lien vers le
	 * communiqué sur vd.ch : le site n'en garde pas le texte (ADR 0006).
	 */
	import { resolve } from '$app/paths';
	import { untrack } from 'svelte';
	import { typographier } from '#lib/almanach/typographie.js';
	import BadgeFraicheur from '#lib/components/BadgeFraicheur.svelte';
	import { maintenant } from '#lib/horloge.svelte.js';
	import { clicSimple, lienCommune } from '#lib/registre/liens.js';
	import type { Contexte } from '#lib/registre/types.js';
	import type { Incident } from '#lib/schema.js';
	import { source } from '#lib/sources.js';
	import { incidents } from './donnees.svelte.js';
	import { datePublication, depuis } from './incidents.js';
	import { coucheIncidents } from './index.js';

	let { ctx }: { ctx: Contexte<undefined> } = $props();

	const id = untrack(() => ctx.ouvert?.element) ?? '';
	let incident = $state.raw<Incident | null>(null);
	let lu = $state(false);
	incidents.incident(id).then(
		(i) => {
			incident = i;
			lu = true;
		},
		() => (lu = true)
	);

	const communes = $derived(
		incident ? incident.communes.flatMap((bfs) => incidents.communes.get(bfs) ?? []) : []
	);
</script>

<header class="tete">
	<p class="sur-titre">Communiqué de la police cantonale</p>
	{#if incident}
		<h3>{typographier(incident.titre)}</h3>
	{/if}
</header>

{#if incident}
	<p class="quand">
		Publié le <time datetime={incident.date}>{datePublication(incident.date)}</time>
		<span class="muted">({depuis(incident.date, maintenant().getTime())})</span>
	</p>
	{#if communes.length > 1}
		<p class="communes">
			Nomme
			<!-- eslint-disable svelte/no-navigation-without-resolve -- l'adresse vient du registre (lienCommune), qui la construit avec resolve -->
			{#each communes as c, n (c.bfs)}{n ? (n === communes.length - 1 ? ' et ' : ', ') : ' '}<a
					href={lienCommune(c.slug, coucheIncidents.id)}
					onclick={(e) => {
						if (!clicSimple(e)) return;
						e.preventDefault();
						ctx.ouvrir({ commune: c.slug, onglet: coucheIncidents.id });
					}}>{typographier(c.nom)}</a
				>{/each}.
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		</p>
	{/if}
	<p>
		<a class="bouton" href={incident.lien} rel="external noopener" target="_blank"
			>Lire le communiqué sur vd.ch&nbsp;<span aria-hidden="true">↗</span></a
		>
	</p>
{:else if lu}
	<p class="muted">Ce communiqué n’est plus dans les 90 derniers jours.</p>
{:else}
	<div role="status">
		<span class="lecteur-seul">Chargement du communiqué…</span>
		<div class="attente" aria-hidden="true"></div>
	</div>
{/if}

<p class="source">
	Le site ne garde que le titre, la date et le lien du communiqué&nbsp;; les faits, leur heure et leur lieu exact sont
	dans le communiqué. Publié après coup&nbsp;: rien n’y est en direct.
	<a href="{resolve('/a-propos')}#incidents">Ce que la couche ne dit pas</a>
</p>
<!-- Là où la fiche commune montre déjà la ligne des badges de l'onglet (un grand écran), le badge n'est pas répété. -->
<p class="fraicheur"><BadgeFraicheur source={source('polcant-incidents')} /></p>

<style>
	.fraicheur {
		margin: 0;
	}
	@media (min-width: 1101px) and (min-height: 501px) {
		.fraicheur {
			display: none;
		}
	}
	.tete {
		margin: 4px 0 10px;
	}
	.sur-titre {
		margin: 0;
		font-size: 13px;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--color-muted);
	}
	h3 {
		margin: 4px 0 0;
		font-size: 21px;
		line-height: 1.25;
		letter-spacing: var(--tracking-display);
		overflow-wrap: anywhere;
	}
	.quand,
	.communes {
		margin: 0 0 10px;
	}
	.attente {
		min-height: 120px;
		border-radius: 4px;
		background: var(--color-rule);
		opacity: 0.6;
	}
	.source {
		margin-top: 22px;
	}
</style>

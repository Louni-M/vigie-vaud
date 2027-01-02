<script lang="ts">
	/*
	 * Une liste d'Incidents, du plus récent au plus ancien : la date, le titre du communiqué, et ses communes quand la
	 * liste couvre le canton. Un Incident qui nomme une commune est un lien vers sa fiche (`?i=<guid>`), qui s'ouvre
	 * dans celle de sa commune ; un clic simple passe par le registre, Cmd/Ctrl-clic ouvre un nouvel onglet. Un
	 * Incident du fil du canton, qu'aucune fiche ne porte, mène au communiqué sur vd.ch. Partagée par le volet et
	 * l'onglet d'une commune.
	 */
	import { typographier } from '#lib/almanach/typographie.js';
	import { midiDe } from '#lib/dates.js';
	import { aujourdhui } from '#lib/horloge.svelte.js';
	import { clicSimple, lienElement } from '#lib/registre/liens.js';
	import type { Contexte } from '#lib/registre/types.js';
	import type { Incident } from '#lib/schema.js';
	import { incidents as donnees } from './donnees.svelte.js';
	import { ageDe, dateCourte } from './incidents.js';
	import { coucheIncidents, ouvrirIncident } from './index.js';
	import { TEINTES } from './marqueur.js';

	let {
		ctx,
		incidents,
		ouvert = null,
		avecCommunes = false
	}: { ctx: Contexte<undefined>; incidents: Incident[]; ouvert?: string | null; avecCommunes?: boolean } = $props();

	/** L'âge se compte en jours civils à Lausanne : n'importe quel instant du jour le donne. */
	const jour = $derived(midiDe(aujourdhui()));

	const nomsDesCommunes = (i: Incident) =>
		i.communes
			.flatMap((bfs) => donnees.communes.get(bfs)?.nom ?? [])
			.map(typographier)
			.join(', ');
</script>

<ul class="incidents">
	{#each incidents as i (i.id)}
		{@const actif = i.id === ouvert}
		{@const communes = avecCommunes ? nomsDesCommunes(i) : ''}
		<li>
			{#if i.communes.length}
				<!-- eslint-disable svelte/no-navigation-without-resolve -- l'adresse vient du registre (lienElement), qui la construit avec resolve -->
				<a
					class="incident"
					class:actif
					aria-current={actif ? 'true' : undefined}
					href={lienElement(coucheIncidents.id, i.id)}
					onclick={(e) => {
						if (!clicSimple(e)) return;
						e.preventDefault();
						ouvrirIncident(ctx, i.id);
					}}
				>
					<span class="pastille" style:background={TEINTES[ageDe(i.date, jour)].fond} aria-hidden="true"></span>
					<span class="corps">
						<span class="meta"><time datetime={i.date}>{dateCourte(i.date)}</time>{#if communes}&nbsp;· {communes}{/if}</span>
						<span class="titre">{typographier(i.titre)}</span>
					</span>
					<span class="fleche" aria-hidden="true">›</span>
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			{:else}
				<a class="incident" href={i.lien} rel="external noopener" target="_blank">
					<span class="pastille canton" aria-hidden="true"></span>
					<span class="corps">
						<span class="meta"><time datetime={i.date}>{dateCourte(i.date)}</time>{#if avecCommunes}&nbsp;· aucune commune nommée{/if}</span>
						<span class="titre">{typographier(i.titre)}</span>
					</span>
					<span class="fleche" aria-hidden="true">↗</span>
					<span class="lecteur-seul">(communiqué sur vd.ch, nouvel onglet)</span>
				</a>
			{/if}
		</li>
	{/each}
</ul>

<style>
	.incidents {
		list-style: none;
		margin: 0;
		padding: 0;
		border-top: var(--rule-hair) solid var(--color-rule);
	}
	.incident {
		display: grid;
		grid-template-columns: 12px minmax(0, 1fr) 12px;
		align-items: start;
		gap: 10px;
		min-height: 44px;
		padding: 8px 4px;
		border-bottom: var(--rule-hair) solid var(--color-rule);
		color: var(--color-ink);
		text-decoration: none;
	}
	.incident:hover .titre {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	.incident.actif {
		background: var(--color-accent-wash);
	}
	.pastille {
		width: 10px;
		height: 10px;
		margin-top: 5px;
		border-radius: 50%;
		/* Cerclée d'encre : la teinte pâle (« jusqu'à 90 jours ») se voit sur le blanc. */
		box-shadow: 0 0 0 1px var(--color-ink);
	}
	.pastille.canton {
		background: transparent;
		border: 2px solid var(--color-muted);
		box-shadow: none;
	}
	.corps {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.meta {
		font-size: 13px;
		color: var(--color-muted);
	}
	.titre {
		font-weight: 600;
		line-height: 1.3;
		overflow-wrap: anywhere;
	}
	.fleche {
		color: var(--color-muted);
		margin-top: 2px;
	}
</style>

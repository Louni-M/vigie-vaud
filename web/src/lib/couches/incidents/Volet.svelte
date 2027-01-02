<script lang="ts">
	/*
	 * La rubrique Incidents : les communiqués de la police des 90 derniers jours, pour tout le canton. D'abord ceux qui
	 * nomment une commune, avec la légende des teintes de la carte, puis le fil du canton (aucune commune nommée). Le
	 * registre rend en tête le lien de retour et le nom de la rubrique, et ses sources après la liste.
	 */
	import { resolve } from '$app/paths';
	import type { Contexte } from '#lib/registre/types.js';
	import { phraseCompte } from '#lib/registre/rubriques.js';
	import { incidents } from './donnees.svelte.js';
	import { AGES, duCanton, FENETRE_JOURS } from './incidents.js';
	import { coucheIncidents, incidentOuvert } from './index.js';
	import ListeIncidents from './ListeIncidents.svelte';
	import { TEINTES } from './marqueur.js';

	let { ctx }: { ctx: Contexte<undefined> } = $props();

	const rubrique = coucheIncidents.rubriques![0];

	function charger() {
		incidents.charger().catch(() => {});
	}
	charger();

	const tous = $derived(incidents.incidents);
	const rattaches = $derived(tous.filter((i) => i.communes.length));
	const canton = $derived(duCanton(tous));
</script>

{#if ctx.listee}
	<div class="zone">
		{#if incidents.etat.etat === 'echec'}
			<p class="erreur" role="alert">
				Les communiqués n’ont pas pu être chargés.
				<button class="bouton secondaire petit" type="button" onclick={charger}>Réessayer</button>
			</p>
		{:else if incidents.etat.etat === 'chargement'}
			<p class="compte muted">Chargement des communiqués…</p>
		{:else if incidents.etat.etat === 'absent'}
			<p class="muted">
				Les communiqués de la police n’ont pas encore été importés&nbsp;: ils le seront au prochain passage de la
				surveillance.
			</p>
		{:else}
			{#if tous.length}
				{@const c = phraseCompte(rubrique, tous.length)}
				<p class="compte">{#if c.nombre}<strong>{c.nombre}</strong>{/if}{c.texte}, ces {FENETRE_JOURS}&nbsp;derniers jours.</p>
				<!-- Le fil du canton vient après toute la liste : la ligne dit d'emblée qu'il existe, et y mène. -->
				<!-- Ce qui n'est pas repris y est aussi, avec un lien vers ce qui l'explique : une omission n'est pas muette. -->
				<p class="repartition muted">
					<!-- Chaque « · » reste avec ce qu'il annonce : une ligne coupée ne finit jamais sur un séparateur. -->
					{rattaches.length}&nbsp;{rattaches.length === 1 ? 'nomme' : 'nomment'} une commune {#if canton.length}<span class="suite">·&nbsp;<a href="#incidents-canton">{canton.length}&nbsp;sans commune&nbsp;<span aria-hidden="true">↓</span></a></span>{/if} {#if incidents.etat.etat === 'lu' && incidents.etat.nonRepris > 0}<span class="suite">·&nbsp;<a href="{resolve('/a-propos')}#incidents">{incidents.etat.nonRepris}&nbsp;non repris</a></span>{/if}
				</p>
			{/if}
			{#if rattaches.length}
				<ul class="legende" aria-label="Teinte des marques : date du dernier communiqué">
					{#each AGES as a (a.age)}
						<li>
							<span class="pastille {a.age}" style:--teinte={TEINTES[a.age].fond} aria-hidden="true"></span>{a.libelle}
						</li>
					{/each}
				</ul>
				<ListeIncidents {ctx} incidents={rattaches} ouvert={incidentOuvert(ctx.ouvert)} avecCommunes />
			{/if}
			{#if canton.length}
				<h3 id="incidents-canton" tabindex="-1">Sans commune nommée <span class="muted">({canton.length})</span></h3>
				<p class="muted invite">Le titre ne nomme aucune commune&nbsp;: une région, une autoroute, tout le canton.</p>
				<ListeIncidents {ctx} incidents={canton} />
			{/if}
			{#if !tous.length}
				<p class="muted">Aucun communiqué de la police ces {FENETRE_JOURS}&nbsp;derniers jours.</p>
			{/if}
		{/if}
	</div>
{/if}

<p class="source">
	Les communiqués que la Police cantonale vaudoise publie, après coup&nbsp;: rien n’y est en direct, et tout ce
	qu’elle fait n’y est pas. Une marque est posée sur l’hôtel de ville de la commune que nomme le titre, pas sur le lieu
	des faits. Les avis de disparition reconnus ne sont pas repris, ni un communiqué dont le titre pourrait nommer
	quelqu’un.
	{#if incidents.etat.etat === 'lu' && incidents.etat.nonRepris > 0}
		{@const { lus, nonRepris } = incidents.etat}
		<span class="non-repris"
			>{#if lus === 1}Le dernier communiqué du flux n’est pas repris.{:else}Sur les {lus}&nbsp;derniers communiqués du flux, {nonRepris}&nbsp;{nonRepris >
				1
					? 'ne sont pas repris'
					: 'n’est pas repris'}.{/if}</span
		>
	{/if}
	<a class="plus" href="{resolve('/a-propos')}#incidents">Ce que la couche ne dit pas</a>
</p>

<style>
	.zone {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.compte,
	.repartition,
	.invite {
		margin: 0;
	}
	.suite {
		white-space: nowrap;
	}
	/* Sous le doigt, les liens de la ligne de répartition font 44 px de haut, comme les autres liens du volet. */
	@media (hover: none) {
		.repartition a {
			display: inline-flex;
			align-items: center;
			min-height: 44px;
		}
	}
	h3:focus {
		outline: none;
	}
	h3 {
		font-size: 16px;
		margin: 14px 0 0;
	}
	.legende {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: 13px;
		color: var(--color-muted);
	}
	.legende li {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	/* Cerclée d'encre : la teinte pâle se voit sur le blanc du panneau. La semaine a en plus l'anneau de sa marque. */
	.pastille {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--teinte);
		box-shadow: 0 0 0 1px var(--color-ink);
	}
	.pastille.semaine {
		box-shadow:
			0 0 0 1px #fff,
			0 0 0 3px var(--teinte);
	}
	.source {
		margin-top: 20px;
	}
	/* Un lien seul sur sa ligne, assez haut pour le doigt. */
	.plus {
		display: flex;
		align-items: center;
		min-height: 44px;
	}
</style>

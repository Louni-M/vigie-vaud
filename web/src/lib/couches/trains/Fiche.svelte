<script lang="ts">
	/*
	 * Fiche d'une Gare ouverte (`?g=<n° Didok>`), dans l'onglet Trains de sa commune : le registre a rendu le fil
	 * « Trains › Gare » au-dessus, et la remonte pour une autre Gare. Son nom et son exploitant, l'état du tableau
	 * (« En direct · consulté à 17 h 23 », ou depuis quand il n'est plus à jour, avec « Réessayer »), puis ses
	 * prochains départs. Le tableau est suivi tant que la fiche est montée : une relecture par minute, page visible.
	 */
	import { onDestroy, untrack } from 'svelte';
	import { typographier } from '#lib/almanach/typographie.js';
	import BadgeFraicheur from '#lib/components/BadgeFraicheur.svelte';
	import type { Contexte } from '#lib/registre/types.js';
	import { source } from '#lib/sources.js';
	import { FENETRE_PASSEE_MIN, heure } from './departs.js';
	import { trains, type Gare } from './donnees.svelte.js';
	import Tableau from './Tableau.svelte';

	let { ctx }: { ctx: Contexte<undefined> } = $props();

	const id = Number(untrack(() => ctx.ouvert?.element));
	let gare = $state.raw<Gare | null>(null);
	trains.gare(id).then(
		(g) => (gare = g),
		() => {}
	);

	const suivi = trains.suivre(id);
	onDestroy(() => suivi.arreter());
	const v = $derived(suivi.vue);

	// Pour les lecteurs d'écran (Profondeur) : le passage à « non actualisé » ou à l'échec est dit par son alerte ; le
	// retour au direct, lui, n'avait pas de voix. Il est dit une fois, au passage, jamais à chaque relecture.
	// Pour couper : supprimer ce bloc et le paragraphe `role="status"` qui suit l'en-tête.
	let enPanne = false;
	let retour = $state('');
	$effect(() => {
		const direct = v.etat === 'lu' && v.actuel;
		if (!direct && v.etat !== 'chargement') {
			enPanne = true;
			retour = '';
		} else if (direct && enPanne) {
			enPanne = false;
			retour = 'Départs de nouveau en direct.';
		}
	});
</script>

{#snippet reessayer()}
	<button class="bouton secondaire petit" type="button" disabled={suivi.lecture} onclick={() => suivi.relire()}
		>{suivi.lecture ? 'Nouvelle lecture…' : 'Réessayer'}</button
	>
{/snippet}

<header class="tete">
	<p class="sur-titre">Gare{#if gare}&nbsp;· {gare.exploitant}{/if}</p>
	<h3>{gare ? typographier(gare.nom) : 'Gare'}</h3>
</header>
<p class="lecteur-seul" role="status">{retour}</p>

{#if v.etat === 'chargement'}
	<div role="status">
		<span class="lecteur-seul">Chargement des prochains départs…</span>
		<div class="attente" aria-hidden="true"></div>
	</div>
{:else if v.etat === 'echec'}
	<p class="alerte" role="alert">
		<span>Les départs n’ont pas pu être lus{v.cause === 'hors_ligne' ? ' : vous semblez hors ligne' : ' : le service ne répond pas'}.</span>
		{@render reessayer()}
	</p>
{:else}
	{#if v.actuel}
		<p class="etat direct"><span class="pastille" aria-hidden="true"></span>En direct · consulté à {heure(v.consulteA!)}</p>
	{:else}
		<p class="etat alerte" role="alert">
			<span
				>Retards non actualisés depuis {heure(v.consulteA!)}{v.cause === 'hors_ligne' ? ' : vous semblez hors ligne' : ''}. Les heures et
				les voies sont celles de l’horaire{#if v.departs.some((d) => d.prevu < suivi.maintenant)}&nbsp;; un train dont l’heure est passée
					était en retard à la dernière lecture{/if}.</span
			>
			{@render reessayer()}
		</p>
	{/if}
	{#if v.departs.length}
		<Tableau departs={v.departs} actuel={v.actuel} maintenant={suivi.maintenant} />
	{:else}
		<p class="muted">Aucun départ de train annoncé à cette gare.</p>
	{/if}
{/if}

<p class="source">
	Départs lus en direct auprès de transport.opendata.ch depuis votre navigateur, une fois par minute tant que la fiche est
	ouverte&nbsp;; ce site ne les conserve pas. « Sans temps réel »&nbsp;: aucun retard n’est annoncé pour ce train, parce que
	l’exploitant n’en publie pas ou que le départ est encore lointain. Un train en retard de plus de
	{FENETRE_PASSEE_MIN}&nbsp;minutes peut manquer. Les trains supprimés ne sont pas signalés, ni les perturbations du
	réseau&nbsp;: les annonces en gare font foi.
</p>
<BadgeFraicheur source={source('transport-departs')} />

<style>
	.tete {
		margin: 4px 0 12px;
	}
	.sur-titre {
		margin: 0;
		font-size: 13px;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--color-muted);
	}
	h3 {
		margin: 2px 0 0;
		font-size: 22px;
		letter-spacing: var(--tracking-display);
	}
	.etat {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 10px;
		margin: 0 0 10px;
		font-size: 14px;
	}
	.direct {
		color: var(--color-ink-2);
	}
	.pastille {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: oklch(58% 0.15 150);
		box-shadow: 0 0 0 3px oklch(58% 0.15 150 / 0.2);
	}
	.alerte {
		color: var(--color-erreur);
	}
	.attente {
		min-height: 220px;
		border-radius: 4px;
		background: var(--color-rule);
		opacity: 0.6;
	}
	.source {
		margin-top: 22px;
	}
</style>

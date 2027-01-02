<script lang="ts">
	/*
	 * Une ligne de Séance : pastille cerclée, sa date et son nombre de points, puis son nom composé (« Séance du
	 * mardi 6 octobre 2026 », avec l'heure si elle est connue). Avec `ouvrir`, la ligne est un lien vers la Séance,
	 * comme celle d'un Objet : un clic simple l'ouvre par `ouvrir`, Cmd/Ctrl-clic ou le clic du milieu dans un nouvel
	 * onglet ; sans, elle n'est pas cliquable.
	 * Une Séance sans points montre ses documents en lien à la place du nombre de points ; un lien ne pouvant en
	 * contenir un autre, c'est alors son nom qui mène à la Séance.
	 */
	import { typographier } from '#lib/almanach/typographie.js';
	import type { LigneSeance } from '#lib/schema.js';
	import { clicSimple, lienElement } from '#lib/registre/liens.js';
	import { COULEUR_CONSEILS, coucheConseils } from './index.js';
	import { dateSeance, detailSeance, nomSeance } from './lignes.js';

	let { seance, ouvrir }: { seance: LigneSeance; ouvrir?: (cle: string) => void } = $props();

	const detail = $derived(detailSeance(seance));
	const lien = $derived(lienElement(coucheConseils.id, seance.cle));

	/** Un clic simple ouvre la Séance par `ouvrir` ; avec une touche ou un autre bouton, le navigateur suit le lien. */
	function clic(e: MouseEvent) {
		if (!ouvrir || !clicSimple(e)) return;
		e.preventDefault();
		ouvrir(seance.cle);
	}
</script>

<li style:--c={COULEUR_CONSEILS}>
	{#if 'documents' in detail}
		<div class="ligne">
			<span class="meta">
				<span class="pastille" aria-hidden="true"></span>{dateSeance(seance.date)}
				{#each detail.documents as d, i (i)}
					<span>· <a href={d.lien} target="_blank" rel="noopener">{typographier(d.texte)}</a></span>
				{/each}
			</span>
			{#if ouvrir}
				<a class="titre nom" href={lien} onclick={clic}>{nomSeance(seance.date)}</a>
			{:else}
				<span class="titre">{nomSeance(seance.date)}</span>
			{/if}
		</div>
	{:else if ouvrir}
		<a class="ligne" href={lien} onclick={clic}>{@render contenu(detail.points)}</a>
	{:else}
		<div class="ligne">{@render contenu(detail.points)}</div>
	{/if}
</li>

{#snippet contenu(points: string)}
	<span class="meta"><span class="pastille" aria-hidden="true"></span>{dateSeance(seance.date)} · {points}</span>
	<span class="titre">{nomSeance(seance.date)}</span>
{/snippet}

<style>
	li {
		list-style: none;
		border-bottom: 1px solid var(--color-rule);
	}
	.ligne {
		display: grid;
		gap: 2px;
		width: 100%;
		box-sizing: border-box;
		padding: 7px 4px;
		border: 0;
		background: none;
		font: inherit;
		text-align: left;
		color: inherit;
		text-decoration: none;
	}
	a.ligne:hover {
		background: var(--color-paper);
	}
	a.ligne:hover .titre {
		text-decoration: underline;
	}
	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		font-size: 12px;
		font-weight: 600;
		color: var(--c);
	}
	.meta a {
		color: var(--color-rule-2);
	}
	.pastille {
		flex: none;
		width: 10px;
		height: 10px;
		box-sizing: border-box;
		border-radius: 50%;
		border: 2px solid var(--c);
	}
	.titre {
		font-size: 14px;
	}
	.nom {
		justify-self: start;
		color: inherit;
		text-decoration: none;
	}
	.nom:hover {
		text-decoration: underline;
	}
</style>

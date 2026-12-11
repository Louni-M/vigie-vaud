<script lang="ts">
	/*
	 * Bandeau de la carte sur téléphone, sous la recherche : ce que montre la carte quand une rubrique est ouverte et
	 * que sa liste est dans une autre vue. Son nom et son nombre (ou « Nombre indisponible »), sa phrase, et la clé
	 * des teintes de ses marques. Seule une rubrique qui déclare cette clé (`Rubrique.cle`) l'a : ses marques ne se
	 * lisent pas sans elle (les Incidents, ADR 0021, exception à l'ADR 0018 qui retire la légende de la carte).
	 */
	import type { Commune } from '#lib/types.js';
	import type { Registre } from './registre.svelte.js';
	import { etatDuCompte, phraseCompte } from './rubriques.js';
	import type { Rubrique } from './types.js';

	let { registre, rubrique: r, communes }: { registre: Registre; rubrique: Rubrique; communes: readonly Commune[] } =
		$props();
</script>

<section class="bandeau" aria-label="Sur la carte">
	<p class="tete">
		<strong>{r.nom}</strong> ·
		{#await registre.compteur(r)}
			<span class="attente">Chargement du nombre…</span>
		{:then compter}
			{@const e = etatDuCompte(r, compter, registre.zone, communes)}
			{#if e.etat === 'nombre'}
				{@const p = phraseCompte(r, e.nombre)}
				{#if p.nombre}{p.nombre}{/if}{p.texte}
			{:else if e.etat === 'chargement'}
				<span class="attente">Chargement du nombre…</span>
			{:else}
				<span class="indisponible">Nombre indisponible pour le moment</span>
			{/if}
		{:catch}
			<span class="indisponible">Nombre indisponible pour le moment</span>
		{/await}
	</p>
	<p class="phrase">{r.phrase}</p>
	{#if r.cle?.length}
		<!-- La clé ne vient qu'avec des marques : sans données ou sans aucune, elle ne dirait rien de la carte. -->
		{#await registre.compteur(r) then compter}
			{@const e = etatDuCompte(r, compter, registre.zone, communes)}
			{#if e.etat === 'nombre' && e.nombre > 0}
				<ul class="cle" aria-label="Teinte des marques">
					{#each r.cle as c (c.libelle)}
						<li><span class="pastille" style:background={c.teinte} aria-hidden="true"></span>{c.libelle}</li>
					{/each}
				</ul>
			{/if}
		{/await}
	{/if}
</section>

<style>
	.bandeau {
		margin-top: 6px;
		padding: 6px 10px;
		border: 1px solid var(--color-rule);
		border-radius: 8px;
		background: var(--color-sheet);
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.15);
		font-size: 13px;
		line-height: 1.35;
	}
	p {
		margin: 0;
	}
	.phrase,
	.attente,
	.indisponible {
		color: var(--color-muted);
	}
	.cle {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 12px;
		margin: 4px 0 0;
		padding: 0;
		list-style: none;
		color: var(--color-muted);
	}
	.cle li {
		display: flex;
		align-items: center;
		gap: 5px;
	}
	.pastille {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		box-shadow: 0 0 0 1px var(--color-ink);
	}
</style>

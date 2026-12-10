<script lang="ts">
	/*
	 * Le tableau des départs d'une Gare, tel que la fiche et l'aperçu le montrent : une ligne par train, heure prévue,
	 * ligne, destination, voie et retard. Les retards n'y sont présentés comme actuels que si la vue le dit
	 * (`tableau.ts`) ; sinon, la colonne se tait et l'en-tête dit depuis quand le tableau n'est plus à jour.
	 */
	import { typographier } from '#lib/almanach/typographie.js';
	import { heure, libelleRetard, type Depart } from './departs.js';

	let { departs, actuel, compact = false }: { departs: Depart[]; actuel: boolean; compact?: boolean } = $props();
</script>

<ol class="tableau" class:compact class:fige={!actuel}>
	{#each departs as d, i (`${d.prevu}-${d.ligne}-${d.destination}-${i}`)}
		<li>
			<time class="heure" datetime={new Date(d.prevu).toISOString()}>{heure(d.prevu)}</time>
			<span class="ligne" data-categorie={d.categorie}>{d.ligne}</span>
			<span class="destination">{typographier(d.destination)}</span>
			{#if !compact}
				<span class="voie">
					{#if d.voie}<span class="lecteur-seul">voie </span><span class:changee={d.voieChangee}>{d.voie}</span>{#if d.voieChangee}<span
								class="lecteur-seul"> (changée)</span
							>{/if}{/if}
				</span>
			{/if}
			<span class="retard" class:en-retard={actuel && (d.retard ?? 0) > 0} class:inconnu={actuel && d.retard === null}>
				{#if actuel}{libelleRetard(d.retard)}{/if}
			</span>
		</li>
	{/each}
</ol>

<style>
	.tableau {
		list-style: none;
		margin: 0;
		padding: 0;
		border-top: var(--rule-bar) solid var(--color-ink);
		font-family: var(--font-display);
	}
	li {
		display: grid;
		grid-template-columns: 4.2em 3.6em minmax(0, 1fr) 2.6em 6.4em;
		align-items: baseline;
		gap: 0 10px;
		padding: 9px 2px;
		border-bottom: var(--rule-hair) solid var(--color-rule);
	}
	.compact li {
		grid-template-columns: 4.2em 3.6em minmax(0, 1fr) 6.4em;
		padding: 6px 0;
	}
	.heure {
		font-family: var(--font-outlier);
		font-variant-numeric: tabular-nums;
		font-size: 15px;
		font-weight: 600;
		color: var(--color-ink);
	}
	.ligne {
		justify-self: start;
		padding: 1px 5px;
		border-radius: var(--radius-pill);
		background: var(--color-ink);
		color: var(--color-sheet);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.02em;
		white-space: nowrap;
	}
	/* Les trains grandes lignes en accent, les trains régionaux en encre. */
	.ligne:is([data-categorie='IC'], [data-categorie='IR'], [data-categorie='EC'], [data-categorie='ICE'], [data-categorie='TGV']) {
		background: var(--color-accent-2);
		color: var(--color-accent-ink);
	}
	.destination {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 15px;
	}
	.voie {
		font-family: var(--font-outlier);
		font-size: 13px;
		color: var(--color-muted);
		text-align: right;
	}
	.changee {
		color: var(--color-accent-2);
		font-weight: 700;
	}
	.retard {
		font-size: 13px;
		color: var(--color-muted);
		text-align: right;
		white-space: nowrap;
	}
	.en-retard {
		color: var(--color-accent-2);
		font-weight: 700;
	}
	.inconnu {
		font-style: italic;
	}
	.fige .heure,
	.fige .destination {
		color: var(--color-muted);
	}
</style>

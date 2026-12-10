<script lang="ts">
	/*
	 * Le tableau des départs d'une Gare, tel que la fiche et l'aperçu le montrent : une ligne par train, heure prévue,
	 * ligne et destination, puis à droite le retard et la voie. Les retards n'y sont présentés comme actuels que si la
	 * vue le dit (`tableau.ts`) ; sinon, ils se taisent et l'en-tête de la fiche dit depuis quand le tableau n'est plus
	 * à jour. Trois colonnes, dont celle du milieu prend la place qui reste : la destination ne s'écrase jamais.
	 */
	import { typographier } from '#lib/almanach/typographie.js';
	import { heure, libelleRetard, type Depart } from './departs.js';

	let { departs, actuel, compact = false }: { departs: Depart[]; actuel: boolean; compact?: boolean } = $props();

	/** Les trains grandes lignes, en accent ; les autres en encre. */
	const GRANDES_LIGNES = new Set(['IC', 'ICN', 'IR', 'EC', 'ICE', 'TGV', 'RJX', 'EN', 'NJ']);
</script>

<ol class="tableau" class:compact class:fige={!actuel}>
	{#each departs as d, i (`${d.prevu}-${d.ligne}-${d.destination}-${i}`)}
		<li>
			<time class="heure" datetime={new Date(d.prevu).toISOString()}>{heure(d.prevu)}</time>
			<span class="milieu">
				<span class="ligne" class:grande={GRANDES_LIGNES.has(d.categorie)}>{d.ligne}</span>
				<span class="destination">{typographier(d.destination)}</span>
			</span>
			<span class="droite">
				{#if actuel}
					<span class="retard" class:en-retard={(d.retard ?? 0) > 0} class:inconnu={d.retard === null}>{libelleRetard(d.retard)}</span>
				{/if}
				{#if d.voie && !compact}
					<span class="voie" class:changee={d.voieChangee}>voie&nbsp;{d.voie}{#if d.voieChangee}<span class="lecteur-seul"> (changée)</span>{/if}</span>
				{/if}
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
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: baseline;
		gap: 0 12px;
		padding: 9px 2px;
		border-bottom: var(--rule-hair) solid var(--color-rule);
	}
	.compact li {
		padding: 6px 0;
	}
	.heure {
		min-width: 4.6em;
		font-family: var(--font-outlier);
		font-variant-numeric: tabular-nums;
		font-size: 15px;
		font-weight: 600;
		color: var(--color-ink);
	}
	.milieu {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
	}
	.ligne {
		flex: none;
		padding: 1px 5px;
		border-radius: var(--radius-pill);
		background: var(--color-ink);
		color: var(--color-sheet);
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.02em;
		white-space: nowrap;
	}
	.ligne.grande {
		background: var(--color-accent-2);
		color: var(--color-accent-ink);
	}
	.destination {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 15px;
	}
	.droite {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 1px;
		text-align: right;
		white-space: nowrap;
	}
	.retard {
		font-size: 13px;
		color: var(--color-muted);
	}
	.en-retard {
		color: var(--color-accent-2);
		font-weight: 700;
	}
	.inconnu {
		font-style: italic;
	}
	.voie {
		font-size: 12px;
		color: var(--color-muted);
	}
	.changee {
		color: var(--color-accent-2);
		font-weight: 700;
	}
	.fige .heure,
	.fige .destination {
		color: var(--color-muted);
	}
</style>

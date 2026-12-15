<script lang="ts">
	/*
	 * Le pictogramme du ciel d'une heure : soleil ou lune, nuages, pluie, neige, éclair, brouillard. Il est décoratif :
	 * le mot du ciel est écrit à côté, et les lecteurs d'écran ne lisent que lui.
	 */
	import type { Pictogramme } from './prevision.js';

	let { p, taille = 24 }: { p: Pictogramme; taille?: number } = $props();

	const RAYONS = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4);
	/** Les dessins où l'astre est caché derrière un nuage. */
	const AVEC_ASTRE_CACHE = new Set(['nuageux', 'averses', 'averses-neige']);
	/** Les dessins dont le nuage laisse tomber quelque chose : il remonte pour lui faire de la place. */
	const NUAGE_HAUT = new Set(['bruine', 'pluie-verglacante', 'pluie', 'neige', 'averses', 'averses-neige', 'orage']);
</script>

<!-- Un nuage, en bas de la case quand rien n'en tombe, plus haut sinon. -->
{#snippet nuage(classe: string, dx = 0, dy = 0, echelle = 1)}
	<path
		class={classe}
		transform="translate({dx} {dy}) scale({echelle})"
		d="M8.5 23h15.3a4.6 4.6 0 0 0 .5-9.15 6.6 6.6 0 0 0-12.7-1.4A5.3 5.3 0 0 0 8.5 23z"
	/>
{/snippet}

{#snippet soleil(cx: number, cy: number, r: number)}
	<g class="soleil">
		{#each RAYONS as angle (angle)}
			<line
				x1={cx + Math.cos(angle) * (r + 2)}
				y1={cy + Math.sin(angle) * (r + 2)}
				x2={cx + Math.cos(angle) * (r + 4.5)}
				y2={cy + Math.sin(angle) * (r + 4.5)}
			/>
		{/each}
		<circle {cx} {cy} {r} />
	</g>
{/snippet}

{#snippet lune(cx: number, cy: number, r: number)}
	<path
		class="lune"
		d="M{cx + r * 0.35} {cy - r}a{r} {r} 0 1 0 {r * 0.65} {r * 1.75}A{r * 0.85} {r * 0.85} 0 0 1 {cx + r * 0.35} {cy - r}z"
	/>
{/snippet}

{#snippet astre(cx: number, cy: number, r: number)}
	{#if p.nuit}{@render lune(cx, cy, r)}{:else}{@render soleil(cx, cy, r)}{/if}
{/snippet}

<svg
	class="pictogramme"
	width={taille}
	height={taille}
	viewBox="0 0 32 32"
	aria-hidden="true"
	focusable="false"
	data-dessin={p.dessin}
	data-nuit={p.nuit}
>
	{#if p.dessin === 'degage'}
		{@render astre(16, 16, p.nuit ? 8 : 6)}
	{:else if p.dessin === 'peu-nuageux'}
		{@render astre(12, 11, p.nuit ? 6.5 : 5)}
		{@render nuage('nuage', 6, 5, 0.8)}
	{:else if p.dessin === 'brouillard'}
		<g class="brume">
			<line x1="6" y1="11" x2="26" y2="11" />
			<line x1="4" y1="16" x2="24" y2="16" />
			<line x1="8" y1="21" x2="28" y2="21" />
		</g>
	{:else}
		<!-- Derrière un astre, le nuage rétrécit vers la gauche pour que l'astre dépasse en haut à droite. -->
		{@const cache = AVEC_ASTRE_CACHE.has(p.dessin)}
		{#if cache}{@render astre(24, 7, p.nuit ? 5.5 : 4)}{/if}
		{@render nuage(
			p.dessin === 'couvert' || p.dessin === 'orage' ? 'nuage sombre' : 'nuage',
			cache ? -1.5 : 0,
			(NUAGE_HAUT.has(p.dessin) ? -5 : 0) + (cache ? 1.5 : 0),
			cache ? 0.9 : 1
		)}
		{#if p.dessin === 'bruine'}
			<g class="pluie">
				<circle cx="11" cy="24" r="1.1" /><circle cx="16" cy="26.5" r="1.1" /><circle cx="21" cy="24" r="1.1" />
			</g>
		{:else if p.dessin === 'pluie' || p.dessin === 'averses'}
			<g class="pluie trait">
				<line x1="11.5" y1="21" x2="10" y2="25.5" /><line x1="16.5" y1="21" x2="15" y2="25.5" /><line
					x1="21.5"
					y1="21"
					x2="20"
					y2="25.5"
				/>
			</g>
		{:else if p.dessin === 'pluie-verglacante'}
			<g class="pluie trait"><line x1="12" y1="21" x2="10.5" y2="25.5" /><line x1="20" y1="21" x2="18.5" y2="25.5" /></g>
			<g class="neige"><circle cx="15.5" cy="26.5" r="1.4" /></g>
		{:else if p.dessin === 'neige' || p.dessin === 'averses-neige'}
			<g class="neige"><circle cx="11" cy="23" r="1.4" /><circle cx="16" cy="26.5" r="1.4" /><circle cx="21" cy="23" r="1.4" /></g>
		{:else if p.dessin === 'orage'}
			<path class="eclair" d="M17 17.5l-4 6.5h3.5l-1.5 5.5 5.5-7.5h-3.6l1.6-4.5z" />
		{/if}
	{/if}
</svg>

<style>
	.pictogramme {
		flex: none;
		overflow: visible;
	}
	.soleil circle {
		fill: oklch(84% 0.15 85);
		stroke: oklch(68% 0.16 62);
		stroke-width: 1.4;
	}
	.soleil line {
		stroke: oklch(70% 0.16 65);
		stroke-width: 1.6;
		stroke-linecap: round;
	}
	.lune {
		fill: oklch(90% 0.05 95);
		stroke: oklch(58% 0.04 257);
		stroke-width: 1.3;
		stroke-linejoin: round;
	}
	.nuage {
		fill: oklch(97% 0.006 255);
		stroke: oklch(55% 0.025 257);
		stroke-width: 1.4;
		stroke-linejoin: round;
	}
	.nuage.sombre {
		fill: oklch(80% 0.018 257);
		stroke: oklch(45% 0.03 257);
	}
	.pluie {
		fill: oklch(58% 0.14 245);
	}
	.pluie.trait line {
		stroke: oklch(58% 0.14 245);
		stroke-width: 1.8;
		stroke-linecap: round;
	}
	.neige circle {
		fill: oklch(96% 0.02 230);
		stroke: oklch(60% 0.09 235);
		stroke-width: 1.1;
	}
	.eclair {
		fill: oklch(84% 0.16 88);
		stroke: oklch(62% 0.15 65);
		stroke-width: 1.1;
		stroke-linejoin: round;
	}
	.brume line {
		stroke: oklch(62% 0.02 257);
		stroke-width: 2;
		stroke-linecap: round;
	}
</style>

<script lang="ts">
	/*
	 * Onglet Météo de la fiche commune : la prévision du modèle ICON-CH1 de MétéoSuisse à l'hôtel de ville, lue sur
	 * Open-Meteo tant que l'onglet est monté, et relue tous les quarts d'heure. De haut en bas : pour quel point vaut la
	 * prévision, « Maintenant » (ou, à sa place, pourquoi il n'est pas montré, avec « Réessayer »), les 24 prochaines
	 * heures, puis le lien vers les dangers de MétéoSuisse, dont les avertissements ne sont pas ici. Le registre a déjà
	 * rendu l'en-tête, les onglets et le badge (l'heure du calcul du modèle). Toutes les communes sont couvertes.
	 */
	import { resolve } from '$app/paths';
	import { untrack } from 'svelte';
	import { heureDe } from '#lib/dates.js';
	import type { CauseEchec } from '#lib/fraicheur.js';
	import type { Contexte } from '#lib/registre/types.js';
	import { meteo, type SuiviMeteo } from './donnees.svelte.js';
	import Pictogramme from './Pictogramme.svelte';
	import { affichage } from './prevision.js';

	let { ctx }: { ctx: Contexte<undefined> } = $props();

	/** La page des dangers météorologiques de MétéoSuisse, où sont ses avertissements officiels. */
	const DANGERS = 'https://www.meteosuisse.admin.ch/meteo/dangers.html';

	// La prévision de la commune de la fiche est suivie tant que l'onglet est monté ; une autre commune arrête la
	// précédente et suit la nouvelle. Le suivi lit son propre état en partant : hors de `untrack`, chaque lecture
	// relancerait l'effet, qui arrêterait le suivi pour en lancer un autre, sans fin.
	let suivi = $state.raw<SuiviMeteo | null>(null);
	$effect(() => {
		const commune = ctx.commune;
		if (!commune) return;
		const s = untrack(() => meteo.suivre(commune));
		suivi = s;
		return () => s.arreter();
	});

	const etat = $derived(suivi?.etat ?? { etat: 'chargement' as const });
	/** Ce que montre la prévision lue, à l'heure de l'onglet ; `null` quand aucune heure à venir ne reste. */
	const vue = $derived(
		etat.etat === 'lu' && suivi && ctx.commune
			? affichage(etat.lecture.prevision, ctx.commune, etat.lecture.luA, suivi.maintenant)
			: null
	);
	/** La cause du dernier échec, quand la dernière lecture a échoué. */
	const echec = $derived<CauseEchec | null>(etat.etat === 'echec' ? etat.cause : etat.etat === 'lu' ? etat.echec : null);
	/** L'heure de la dernière lecture réussie. */
	const luA = $derived(etat.etat === 'lu' ? etat.lecture.luA : null);
	const pourquoi = (cause: CauseEchec | null) =>
		cause === 'hors_ligne' ? '\u00a0: vous semblez hors ligne' : cause ? '\u00a0: le service ne répond pas' : '';
	const majuscule = (texte: string) => texte.charAt(0).toUpperCase() + texte.slice(1);
</script>

{#snippet reessayer()}
	<button class="bouton secondaire petit" type="button" disabled={!suivi || suivi.lecture} onclick={() => suivi?.relire()}
		>{suivi?.lecture ? 'Nouvelle lecture…' : 'Réessayer'}</button
	>
{/snippet}

{#if etat.etat === 'chargement'}
	<div role="status">
		<span class="lecteur-seul">Chargement de la prévision…</span>
		<div class="attente" aria-hidden="true"></div>
	</div>
{:else if !vue}
	<!-- Rien n'a été lu, ou la prévision lue n'a plus d'heure à venir. -->
	<p class="etat alerte" role="alert">
		<span>La prévision n’a pas pu être lue{pourquoi(echec ?? 'indisponible')}.</span>
		{@render reessayer()}
	</p>
{:else}
	<p class="lieu">
		{vue.lieu} Ce n’est pas une mesure&nbsp;: le temps peut différer ailleurs dans la commune.
	</p>

	{#if vue.perimee}
		<p class="etat alerte" role="alert">
			<span>{majuscule(vue.perimee)}{pourquoi(echec)}.</span>
			{@render reessayer()}
		</p>
	{:else if vue.maintenant}
		{#if echec}
			<p class="etat alerte" role="alert">
				<span>La dernière relecture a échoué{pourquoi(echec)}. La prévision affichée a été lue à {heureDe(luA!)}.</span>
				{@render reessayer()}
			</p>
		{/if}
		<section class="maintenant" aria-labelledby="meteo-maintenant">
			<h3 id="meteo-maintenant">Maintenant</h3>
			<p class="principal">
				{#if vue.maintenant.pictogramme}<Pictogramme p={vue.maintenant.pictogramme} taille={48} />{/if}
				<span class="temperature">{vue.maintenant.temperature}</span>
				<span class="ciel">{vue.maintenant.ciel}</span>
			</p>
			<dl>
				<div><dt>Précipitations</dt><dd>{vue.maintenant.precipitation} dans l’heure en cours</dd></div>
				<div><dt>Vent</dt><dd>{vue.maintenant.vent}, rafales {vue.maintenant.rafales}</dd></div>
			</dl>
		</section>
	{/if}

	<h3 id="meteo-heures">Prochaines heures</h3>
	<ol class="heures" aria-labelledby="meteo-heures">
		{#each vue.lignes as l (l.a)}
			<li>
				<span class="heure"
					>{#if l.jour}<span class="jour">{`${l.jour} `}</span>{/if}<time datetime={new Date(l.a).toISOString()}>{l.heure}</time></span
				>
				<span class="picto">{#if l.pictogramme}<Pictogramme p={l.pictogramme} taille={28} />{/if}</span>
				<span class="temperature">{l.temperature}</span>
				<span class="ciel">{l.ciel}</span>
				<span class="details">
					<span>précipitations {l.precipitation}</span>
					<span>vent {l.vent}, rafales {l.rafales}</span>
				</span>
			</li>
		{/each}
	</ol>
	{#if vue.fin}<p class="muted fin">{majuscule(vue.fin)}.</p>{/if}
{/if}

<p class="source">
	Les avertissements officiels de MétéoSuisse ne figurent pas dans cet onglet&nbsp;: tempêtes, orages et fortes pluies
	sont annoncés sur <a href={DANGERS} target="_blank" rel="noopener">la page des dangers météorologiques de MétéoSuisse</a>.
	<a class="plus" href="{resolve('/a-propos')}#meteo">Ce que la prévision ne dit pas</a>
</p>

<style>
	h3 {
		font-size: 16px;
		margin: 16px 0 8px;
	}
	.lieu {
		margin: 8px 0 12px;
		font-size: 14px;
		color: var(--color-muted);
	}
	.etat {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 10px;
		margin: 8px 0 12px;
		font-size: 14px;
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
	.maintenant h3 {
		margin-top: 0;
	}
	.principal {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 12px;
		margin: 0 0 6px;
	}
	.principal .temperature {
		font-family: var(--font-display);
		font-size: 2rem;
		font-weight: 600;
		line-height: 1.1;
		color: var(--color-ink);
	}
	.principal .ciel {
		font-size: 17px;
		color: var(--color-ink);
	}
	dl {
		margin: 0;
		font-size: 14px;
	}
	dl div {
		display: flex;
		flex-wrap: wrap;
		gap: 0 6px;
	}
	dt {
		color: var(--color-muted);
	}
	dt::after {
		content: '\00a0:';
	}
	dd {
		margin: 0;
	}
	/* Une heure par ligne : l'heure, le pictogramme, la température et le ciel (qui prend la place qui reste), puis
	   dessous les précipitations et le vent, nommés : la fiche est étroite, sur bureau comme sur téléphone. */
	.heures {
		list-style: none;
		margin: 0;
		padding: 0;
		border-top: var(--rule-bar) solid var(--color-ink);
		font-family: var(--font-display);
		font-variant-numeric: tabular-nums;
	}
	.heures li {
		display: grid;
		grid-template-columns: 4.6em 28px 3.8em minmax(0, 1fr);
		align-items: baseline;
		gap: 0 8px;
		padding: 7px 2px;
		border-bottom: var(--rule-hair) solid var(--color-rule);
		font-size: 15px;
	}
	.heure {
		grid-row: span 2;
		font-weight: 600;
		color: var(--color-ink);
	}
	.jour {
		display: block;
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--color-muted);
	}
	.picto {
		display: flex;
		align-self: center;
	}
	.heures .temperature {
		font-weight: 600;
		color: var(--color-ink);
	}
	.heures .ciel {
		overflow-wrap: break-word;
	}
	/* Les précipitations, puis le vent : le vent passe à la ligne entier plutôt que d'être coupé. */
	.details {
		grid-column: 2 / -1;
		display: flex;
		flex-wrap: wrap;
		gap: 0 12px;
		font-size: 13px;
		color: var(--color-muted);
	}
	.fin {
		margin: 8px 0 0;
		font-size: 14px;
	}
	.source {
		margin-top: 24px;
	}
	/* Un lien seul sur sa ligne, assez haut pour le doigt. */
	.plus {
		display: flex;
		align-items: center;
		min-height: 44px;
	}
</style>

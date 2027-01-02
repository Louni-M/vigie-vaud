<script lang="ts">
	/*
	 * Onglet Permis de la fiche commune : chiffres par statut, dossiers à l'enquête et en attente de décision,
	 * histogramme par année et historique (« tout charger »). Le registre a déjà rendu l'en-tête et la barre
	 * d'onglets ; il remonte l'onglet quand on change de commune. Tout est lu en direct sur le service du canton.
	 */
	import { untrack } from 'svelte';
	import { nombre } from '#lib/almanach/typographie.js';
	import DossierCarte from '#lib/components/DossierCarte.svelte';
	import EchecSource from '#lib/components/EchecSource.svelte';
	import { PROCEDURE_PERMIS, STATUTS, STATUTS_ORDRE } from '#lib/labels.js';
	import type { Contexte } from '#lib/registre/types.js';
	import type { Commune, Dossier } from '#lib/types.js';
	import { permis, SOURCE, type ChiffresCommune, type Parametres } from './donnees.svelte.js';
	import { ouvrirDossier } from './index.js';

	let { ctx }: { ctx: Contexte<Parametres> } = $props();

	/** Dossiers d'historique chargés d'emblée ; les autres, sur demande. */
	const RECENTS = 60;

	// Le registre ne monte l'onglet que pour une commune ouverte, et le remonte pour une autre.
	const commune = untrack(() => ctx.commune) as Commune;

	/** Les dossiers en cours de la commune, au jour qu'il est ; `null` tant qu'ils ne sont pas lus. */
	const actifs = $derived(permis.actifsLus ? permis.actifs.filter((d) => d.slug === commune.slug) : null);
	let chiffres = $state.raw<ChiffresCommune | null>(null);
	/** Son historique, au même jour : une procédure qui sort des dossiers en cours y entre. */
	const historique = $derived(chiffres?.historique ?? null);
	let recents = $state<Dossier[] | null>(null);
	/** Les fiches de l'historique récent n'ont pas pu être chargées (la source, elle, a répondu). */
	let echecRecents = $state(false);

	const enquetes = $derived(actifs?.filter((d) => d.statut === 'enquete') ?? []);
	const attente = $derived(actifs?.filter((d) => d.statut === 'procedure') ?? []);

	/** Une lecture de la source a échoué : plus rien n'est en attente, « Réessayer » la relance. */
	const enEchec = $derived(permis.source.erreur !== null);

	/** Nombre de chargements demandés : chacun redemande aussi les fiches de l'historique. */
	let demandes = $state(0);

	/** Un échec des dossiers en cours ou des chiffres est porté par l'état de la source (message et « Réessayer »). */
	function charger() {
		demandes++;
		permis.chargerActifs().catch(() => {});
		permis.chiffres(commune).then(
			(r) => (chiffres = r),
			() => {}
		);
	}
	// Les fiches de l'historique, à chaque chargement demandé et quand le changement de jour le modifie.
	$effect(() => {
		void demandes;
		if (!historique) return;
		echecRecents = false;
		const ids = historique.slice(0, RECENTS).map((d) => d.id);
		let actuel = true;
		untrack(() => {
			permis.fiches(ids).then(
				(ds) => actuel && (recents = ds),
				() => actuel && (echecRecents = true)
			);
			if (tout) void chargerTout();
		});
		return () => (actuel = false);
	});
	// Au montage, même si la source est en erreur (une fiche ou une année manquée ailleurs ne dit rien de cette commune),
	// et de nouveau quand l'erreur est levée (« Réessayer », ici ou dans le volet).
	let monte = false;
	$effect(() => {
		if (enEchec && monte) return;
		monte = true;
		untrack(charger);
	});

	let tout = $state<Dossier[] | null>(null);
	let chargement = $state(false);
	let echecTout = $state(false);

	async function chargerTout() {
		chargement = true;
		echecTout = false;
		try {
			tout = await permis.fiches(historique?.map((d) => d.id) ?? []);
		} catch {
			echecTout = true;
		} finally {
			chargement = false;
		}
	}

	const annees = $derived(Object.entries(chiffres?.parAnnee ?? {}).sort().slice(-12));
	const maxAnnee = $derived(Math.max(1, ...annees.map(([, n]) => n)));
	const resumeAnnees = $derived(annees.map(([a, n]) => `${a} : ${nombre.format(n)}`).join(', '));
	const totalHisto = $derived(historique?.length ?? 0);

	/** Un dossier choisi s'ouvre par le registre, ici même sous le fil ; la carte vole vers lui. */
	function ouvrir(d: Dossier) {
		ouvrirDossier(ctx, d.id, [d.lon, d.lat]);
	}
</script>

<EchecSource
	source="camac-permis"
	message={actifs && chiffres ? 'Une partie des permis n’a pas pu être chargée' : 'Les permis n’ont pas pu être chargés'}
/>

<div class="chiffres" aria-busy={!enEchec && (!chiffres || !actifs)}>
	{#each STATUTS_ORDRE as s (s)}
		<div style:--c={STATUTS[s].couleur}>
			<strong>
				<!-- En cours : comptés sur les listes ci-dessous (dossiers rattachés à la commune, procédures récentes). -->
				{#if s === 'enquete'}{actifs ? nombre.format(enquetes.length) : '…'}
				{:else if s === 'procedure'}{actifs ? nombre.format(attente.length) : '…'}
				{:else}{chiffres ? nombre.format(chiffres.statuts[s]) : '…'}{/if}
			</strong>
			<span>{STATUTS[s].court}</span>
		</div>
	{/each}
</div>

<h3>À l’enquête en ce moment{actifs ? ` (${nombre.format(enquetes.length)})` : ''}</h3>
{#if !actifs}
	<ul class="grille" aria-busy={!enEchec}><li class="attente"></li><li class="attente"></li></ul>
{:else if enquetes.length}
	<ul class="grille">
		{#each enquetes as d (d.id)}<li><DossierCarte {d} enListe onclick={() => ouvrir(d)} /></li>{/each}
	</ul>
{:else}
	<p class="muted">Aucune demande de permis à l’enquête publique actuellement.</p>
{/if}

{#if attente.length}
	<h3>Enquête terminée, décision attendue ({nombre.format(attente.length)})</h3>
	<ul class="grille">
		{#each attente as d (d.id)}<li><DossierCarte {d} enListe onclick={() => ouvrir(d)} /></li>{/each}
	</ul>
{/if}

<h3>Demandes par année</h3>
{#if chiffres}
	<div class="barres" role="img" aria-label="Demandes de permis par année – {resumeAnnees}">
		{#each annees as [annee, n] (annee)}
			<div class="barre" title="{nombre.format(n)}&nbsp;demande{n > 1 ? 's' : ''} en {annee}">
				<span style:height="{(n / maxAnnee) * 100}%"></span>
				<small>{annee.slice(2)}</small>
			</div>
		{/each}
	</div>
{:else}
	<div class="barres attente" aria-busy={!enEchec}></div>
{/if}

<h3>Historique</h3>
{#if tout}
	<p class="muted">{nombre.format(tout.length)}&nbsp;dossier{tout.length > 1 ? 's' : ''} depuis 1999, hors dossiers en cours listés plus haut.</p>
	<ul class="grille">
		{#each tout as d (d.id)}<li><DossierCarte {d} enListe onclick={() => ouvrir(d)} /></li>{/each}
	</ul>
{:else if echecRecents}
	<p class="erreur" role="alert">
		L’historique n’a pas pu être chargé.
		<button class="bouton secondaire petit" type="button" onclick={charger}>Réessayer</button>
	</p>
{:else if !recents || !actifs}
	<ul class="grille" aria-busy={!enEchec}><li class="attente"></li><li class="attente"></li><li class="attente"></li></ul>
{:else}
	<ul class="grille">
		{#each recents as d (d.id)}<li><DossierCarte {d} enListe onclick={() => ouvrir(d)} /></li>{/each}
	</ul>
	{#if totalHisto > recents.length}
		<p>
			<button class="bouton secondaire" type="button" onclick={chargerTout} disabled={chargement}>
				{chargement ? 'Chargement…' : `Tout charger (${nombre.format(totalHisto)}\u00a0dossiers depuis 1999)`}
			</button>
		</p>
		{#if echecTout}
			<p class="erreur" role="alert">L’historique n’a pas pu être chargé. Réessayez dans un instant.</p>
		{/if}
	{/if}
{/if}

<p class="source">
	{SOURCE} depuis votre navigateur&nbsp;; ce site ne les stocke pas. Sans foi publique&nbsp;: seule la FAO fait foi.
	Rattachement aux communes actuelles (limites swisstopo).
	<a href={PROCEDURE_PERMIS} target="_blank" rel="noopener">L’enquête publique&nbsp;: ce que prévoit la loi</a>
</p>

<style>
	h3 {
		font-size: 16px;
		margin: 22px 0 8px;
		text-wrap: balance;
	}
	.chiffres {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
		gap: 6px;
	}
	.chiffres div {
		background: var(--color-sheet);
		border: 1px solid var(--color-rule);
		border-top: 3px solid var(--c);
		border-radius: 8px;
		padding: 6px 10px;
		display: grid;
	}
	.chiffres strong {
		font-size: 19px;
		font-variant-numeric: tabular-nums;
	}
	.chiffres span {
		font-size: 12.5px;
		color: var(--color-muted);
	}
	.grille {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 8px;
	}
	/*
	 * L'historique complet peut compter des centaines de cartes : le navigateur ne rend que celles à l'écran. Le
	 * confinement est posé sur la carte et non sur l'élément de liste : il rogne ce qui déborde des descendants, pas
	 * l'anneau de focus ni le contour de survol que la carte trace elle-même hors de sa boîte.
	 */
	.grille > li > :global(*) {
		content-visibility: auto;
		contain-intrinsic-size: auto 120px;
	}
	.barres {
		display: flex;
		align-items: flex-end;
		gap: 5px;
		height: 110px;
	}
	.barre {
		flex: 1;
		height: 100%;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		align-items: center;
		gap: 4px;
	}
	.barre span {
		width: 100%;
		background: var(--color-rule-2);
		border-radius: 3px 3px 0 0;
		min-height: 2px;
	}
	.barre small {
		font-size: 11px;
		color: var(--color-muted);
	}
	.erreur {
		margin: 0 0 10px;
	}
	.source {
		margin-top: 28px;
	}
	/* Les liens soulignés : au survol, le soulignement s'épaissit. */
	.source a:hover {
		text-decoration-thickness: var(--rule-bar, 2px);
	}
	.attente {
		min-height: 92px;
		border-radius: 10px;
		background: var(--color-rule);
		opacity: 0.6;
	}
	.barres.attente {
		min-height: 0;
	}
</style>

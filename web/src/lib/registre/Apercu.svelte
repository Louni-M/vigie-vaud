<script lang="ts">
	/*
	 * Aperçu de ce qui est ouvert, en bas de la carte sur téléphone : il laisse choisir avant d'ouvrir la fiche.
	 * Le registre rend celui de la fiche ouverte, d'une commune ou propre (« Pully · Voir la fiche › », « Grand
	 * Conseil · Voir la fiche › », sans résumé par couche) ; l'`Apercu` de la couche rend celui de l'élément ouvert.
	 * La croix ferme la fiche, et l'aperçu avec elle.
	 */
	import { deNom } from './elision.js';
	import { rubriquesDuSommaire } from './rubriques.js';
	import type { Registre } from './registre.svelte.js';
	import type { Chargeur } from './types.js';

	/** `nom` : celui de la fiche ouverte (« Pully », « Grand Conseil »). */
	let { registre, nom, onvoir }: { registre: Registre; nom: string; onvoir: () => void } = $props();

	const couche = $derived(
		registre.couches.find((c) => c.id === registre.ouvert?.couche && c.composants.Apercu) ?? null
	);
	/** « Fermer l’aperçu d’Yverdon-les-Bains » pour une commune ; une fiche propre est nommée telle quelle. */
	/**
	 * Le sujet que la carte dessine, nommé comme sa rubrique (« Pully · Incidents · Voir la fiche › ») : sur téléphone,
	 * la liste qui le dit est sur un autre écran.
	 */
	const sujet = $derived(
		registre.commune
			? rubriquesDuSommaire(registre.couches).find((x) => !x.rubrique.fiche && x.couche.id === registre.dessinee)
					?.rubrique.nom
			: undefined
	);
	const fermerLibelle = $derived(registre.commune ? `Fermer l’aperçu ${deNom(nom)}` : `Fermer l’aperçu : ${nom}`);
	const chargerApercu = (c: NonNullable<typeof couche>) =>
		registre.composant(c, 'Apercu') as ReturnType<Chargeur<unknown, { voir: () => void }>>;
</script>

<div class="apercu">
	{#if couche && registre.ouvert}
		{#key `${registre.ouvert.couche}:${registre.ouvert.element}`}
			{#await chargerApercu(couche) then module}
				<module.default ctx={registre.contexte(couche)} voir={onvoir} />
			{:catch}
				<button class="commune" type="button" onclick={onvoir}>
					<strong>{nom}</strong> · <span>Voir la fiche&nbsp;<span aria-hidden="true">›</span></span>
				</button>
			{/await}
		{/key}
	{:else}
		<button class="commune" type="button" onclick={onvoir}>
			<strong>{nom}</strong>{#if sujet}&nbsp;· {sujet}{/if} · <span>Voir la fiche&nbsp;<span aria-hidden="true">›</span></span>
		</button>
	{/if}
	<button class="fermer" type="button" aria-label={fermerLibelle} onclick={registre.fermerFiche}>
		×
	</button>
</div>

<style>
	.apercu {
		position: relative;
		border-radius: 10px;
		box-shadow: 0 4px 16px rgb(0 0 0 / 0.2);
	}
	/* Place pour la croix, en haut à droite. */
	.apercu > :global(:first-child) {
		padding-right: 48px;
	}
	.commune {
		display: block;
		width: 100%;
		min-height: 52px;
		padding: 12px 14px;
		border: 0;
		border-radius: 10px;
		background: var(--color-sheet);
		font: inherit;
		font-size: 15px;
		text-align: left;
		color: var(--color-muted);
		cursor: pointer;
	}
	.commune strong {
		font-size: 17px;
		color: var(--color-ink);
	}
	.commune > span {
		color: var(--color-rule-2);
		font-weight: 600;
	}
	.fermer {
		position: absolute;
		top: 0;
		right: 0;
		width: 44px;
		height: 44px;
		border: 0;
		background: none;
		font-size: 24px;
		line-height: 1;
		color: var(--color-muted);
		cursor: pointer;
	}
</style>

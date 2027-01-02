<script lang="ts">
	import { untrack } from 'svelte';
	import { normaliser } from '#lib/labels.js';
	import type { Commune, Resultat } from '#lib/types.js';
	import { typographier } from '#lib/almanach/typographie.js';
	import {
		adresseCherchable,
		ancienEtActuelle,
		avecAdresses,
		chercherAdresses,
		clesDesResultats,
		resultatsLocaux
	} from './recherche.js';
	import { derniereSaisie } from './saisie.js';

	/*
	 * Recherche flottante du socle : communes, résultats des couches (fiches propres et `chercher`), adresses et
	 * lieux swisstopo, dans cet ordre, et « Autour de moi ». La position du visiteur n'est envoyée à personne : elle n'est rendue qu'à `onchoix`.
	 *
	 * Une attente n'écrase pas un choix plus récent : la position demandée et l'Entrée qui attend les adresses sont
	 * abandonnées dès que le visiteur choisit autre chose, ici ou ailleurs (`choix`), reprend sa saisie, presse Échap ou
	 * ferme la Recherche plein écran ; l'Entrée, aussi dès que la liste se ferme parce que le focus est parti.
	 *
	 * Sur téléphone, toucher le champ demande la Recherche plein écran (`onouvrir`), que la coquille ouvre en
	 * passant `plein` : le champ en haut avec « Annuler », puis, avant toute saisie, « Autour de moi » et une ligne
	 * d'aide, et ensuite les résultats sur tout l'écran. Rien de ce qu'on tape n'est retenu.
	 */
	let {
		communes,
		onchoix,
		chercherCouches = () => [],
		texte = $bindable(''),
		choix = 0,
		plein = false,
		onouvrir,
		onannuler
	}: {
		communes: Commune[];
		onchoix: (r: Resultat) => void;
		/** Résultats des couches pour une saisie, synchrones : fiches propres, puis éléments (n° de dossier…). */
		chercherCouches?: (texte: string) => Resultat[];
		texte?: string;
		/** Numéro du dernier choix du visiteur, où qu'il l'ait fait : il change à chacun d'eux. */
		choix?: number;
		/** Recherche plein écran (téléphone). */
		plein?: boolean;
		/** Le champ est touché, tapé ou reçoit le focus : la coquille ouvre la Recherche plein écran, sur téléphone. */
		onouvrir?: () => void;
		/** « Annuler » ou Échap, en plein écran. */
		onannuler?: () => void;
	} = $props();

	let localisation = $state(false);
	let erreur = $state('');
	/** Numéros de la dernière position demandée et de la dernière Entrée : une réponse à une autre est ignorée. */
	let demandePosition = 0;
	let validation = 0;

	function abandonnerLesAttentes() {
		demandePosition++;
		validation++;
		localisation = false;
	}
	$effect(() => {
		void choix;
		untrack(abandonnerLesAttentes);
	});

	function autourDeMoi() {
		erreur = '';
		if (!navigator.geolocation) {
			erreur = 'La géolocalisation n’est pas disponible dans ce navigateur. Cherchez plutôt une adresse.';
			return;
		}
		localisation = true;
		const n = ++demandePosition;
		navigator.geolocation.getCurrentPosition(
			(p) => {
				if (n !== demandePosition) return;
				localisation = false;
				onchoix({ type: 'adresse', categorie: 'Position', libelle: 'Votre position', lon: p.coords.longitude, lat: p.coords.latitude });
			},
			(e) => {
				if (n !== demandePosition) return;
				localisation = false;
				erreur =
					e.code === e.PERMISSION_DENIED
						? 'Position refusée : autorisez la localisation pour ce site, ou cherchez une adresse.'
						: 'Position indisponible pour le moment. Cherchez plutôt une adresse.';
			},
			{ timeout: 15_000, maximumAge: 60_000 }
		);
	}

	let ouvert = $state(false);
	let liste: HTMLUListElement | undefined = $state();
	let champ: HTMLInputElement | undefined = $state();
	let timer: ReturnType<typeof setTimeout> | undefined;
	let fermeture: ReturnType<typeof setTimeout> | undefined;
	let requete = 0;
	let garderFerme = false;
	/** Texte cherché : celui de `resultats`. */
	let cherche = $state('');
	/** Adresses et lieux trouvés pour `cherche`, une fois `repondu`. */
	let adresses = $state.raw<Resultat[]>([]);
	let repondu = $state(false);
	/** La recherche d'adresses en cours ; ne rejette jamais. */
	let enCours: Promise<void> = Promise.resolve();

	/** Avant toute saisie, en plein écran : « Autour de moi » et la ligne d'aide. */
	const accueil = $derived(plein && !texte);
	/** En plein écran, les résultats remplissent l'écran tant qu'il y a une saisie. */
	const deroule = $derived((ouvert || plein) && !accueil);

	/**
	 * Communes actuelles, anciennes communes et anciens noms (« Cully → Bourg-en-Lavaux »), puis les couches, puis les
	 * adresses. Dérivés : ce qu'une couche cherche dans des données chargées plus tard (les Gares) s'y ajoute quand
	 * elles arrivent, quel que soit ce qui les a chargées.
	 */
	const resultats = $derived(avecAdresses(resultatsLocaux(communes, cherche, chercherCouches), adresses));
	const cles = $derived(clesDesResultats(resultats));
	const vide = $derived(repondu && !resultats.length);

	/** Les adresses n'ont pas pu être cherchées pour la dernière saisie : dit sous le champ, à la place de « Aucun résultat ». */
	let erreurAdresses = $state('');

	function chercher(q: string) {
		const n = ++requete;
		cherche = q;
		adresses = [];
		repondu = false;
		erreurAdresses = '';
		enCours = Promise.resolve();
		if (normaliser(q).length < 3) return;
		if (!adresseCherchable(q)) return void (repondu = true);
		enCours = chercherAdresses(fetch, q, communes).then(
			(trouvees) => {
				if (n !== requete) return;
				adresses = trouvees;
				repondu = true;
			},
			() => {
				// Hors ligne, trop lent ou en erreur : les résultats locaux restent, et le visiteur sait qu'il manque les
				// adresses.
				if (n === requete)
					erreurAdresses = 'La recherche d’adresses est indisponible pour le moment. Réessayez dans un instant.';
			}
		);
	}

	function saisie() {
		onouvrir?.();
		ouvert = true;
		abandonnerLesAttentes();
		clearTimeout(timer);
		timer = setTimeout(() => chercher(texte), 200);
	}

	function choisir(r: Resultat) {
		// Choix au clavier dans la liste : le focus revient au champ.
		if (liste?.contains(document.activeElement)) focusSansRouvrir();
		// « Cully → Bourg-en-Lavaux » : le champ garde le nom de la commune actuelle, dont la fiche s'ouvre.
		texte = r.type === 'commune' ? r.commune.nom : r.libelle;
		fermerListe();
		onchoix(r);
	}

	/** La liste fermée, une Entrée qui attend encore les adresses ne choisit plus rien. */
	function fermerListe() {
		ouvert = false;
		validation++;
	}

	/** Le focus revient au champ sans rouvrir la liste (`entree`). */
	function focusSansRouvrir() {
		garderFerme = true;
		champ?.focus();
	}

	function entree() {
		if (!garderFerme) {
			ouvert = resultats.length > 0;
			onouvrir?.();
		}
		garderFerme = false;
	}

	/** Hauteur et haut de la partie visible de l'écran, au-dessus du clavier, en plein écran. */
	let visible: { hauteur: number; haut: number } | null = $state(null);
	$effect(() => {
		const vv = window.visualViewport;
		if (!plein || !vv) return;
		const suivre = () => (visible = { hauteur: vv.height, haut: vv.offsetTop });
		suivre();
		vv.addEventListener('resize', suivre);
		vv.addEventListener('scroll', suivre);
		return () => {
			vv.removeEventListener('resize', suivre);
			vv.removeEventListener('scroll', suivre);
			visible = null;
		};
	});

	let pleinAvant = false;
	$effect(() => {
		const p = plein;
		untrack(() => {
			if (p && !pleinAvant) ouvrirPlein();
			else if (!p && pleinAvant) fermerPlein();
			pleinAvant = p;
		});
	});

	/** À l'ouverture du plein écran, les résultats suivent le texte du champ, que la coquille vient de vider. */
	function ouvrirPlein() {
		ouvert = true;
		if (cherche !== texte) {
			clearTimeout(timer);
			chercher(texte);
		}
	}

	/**
	 * Rend le focus au champ, sans rouvrir la liste ni la Recherche plein écran. Après un toucher, le champ le quitte
	 * plutôt, pour que le clavier de l'écran se ferme sur la carte : renvoie alors `false`.
	 */
	export function rendreFocus(): boolean {
		if (derniereSaisie() === 'toucher') {
			champ?.blur();
			return false;
		}
		if (document.activeElement !== champ) focusSansRouvrir();
		return true;
	}

	/** À la fermeture du plein écran, le focus revient au champ de la carte (`rendreFocus`), et plus rien n'est attendu. */
	function fermerPlein() {
		ouvert = false;
		abandonnerLesAttentes();
		rendreFocus();
	}

	const boutons = () => [...(liste?.querySelectorAll('button') ?? [])];

	async function clavierChamp(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			const n = ++validation;
			// Entrée avant la fin du délai de saisie : on lance la recherche tout de suite.
			if (cherche !== texte) {
				clearTimeout(timer);
				chercher(texte);
			}
			// Le premier résultat local le reste quand les adresses arrivent : on ne les attend que s'il n'y en a pas.
			if (!resultats.length) await enCours;
			if (n === validation && resultats[0]) choisir(resultats[0]);
		} else if (e.key === 'ArrowDown' && deroule && resultats.length) {
			e.preventDefault();
			boutons()[0]?.focus();
		} else if (e.key === 'Escape' && plein) {
			e.preventDefault();
			onannuler?.();
		} else if (e.key === 'Escape') {
			// Premier Échap : ferme la liste ; le suivant vide le champ (comportement natif).
			if (ouvert) e.preventDefault();
			ouvert = false;
			abandonnerLesAttentes();
		}
	}

	function clavierListe(e: KeyboardEvent) {
		const liste = boutons();
		const i = liste.indexOf(document.activeElement as HTMLButtonElement);
		if (i < 0) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			liste[Math.min(i + 1, liste.length - 1)].focus();
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (i === 0) champ?.focus();
			else liste[i - 1].focus();
		} else if (e.key === 'Escape') {
			if (plein) return onannuler?.();
			ouvert = false;
			abandonnerLesAttentes();
			focusSansRouvrir();
		}
	}

	// La liste reste ouverte tant que le focus est dans le composant (clavier) ; le délai
	// laisse passer le clic sur un résultat dans les navigateurs qui ne donnent pas le focus aux boutons.
	function sortie(e: FocusEvent) {
		if (plein) return;
		const cible = e.relatedTarget as Node | null;
		if (cible && (e.currentTarget as HTMLElement).contains(cible)) return;
		clearTimeout(fermeture);
		fermeture = setTimeout(fermerListe, 150);
	}
</script>

<div
	class="recherche"
	class:plein
	style:height={visible ? `${visible.hauteur}px` : undefined}
	style:translate={visible?.haut ? `0 ${visible.haut}px` : undefined}
	onfocusout={sortie}
	onfocusin={() => clearTimeout(fermeture)}
>
	<div class="ligne">
		<div class="champ">
			<input
				bind:this={champ}
				type="search"
				name="q"
				placeholder="Adresse, commune, n°&nbsp;de dossier…"
				aria-label="Rechercher une adresse, une commune, un numéro de dossier ou d’objet"
				autocomplete="off"
				spellcheck="false"
				bind:value={texte}
				oninput={saisie}
				onfocus={entree}
				onclick={() => onouvrir?.()}
				onkeydown={clavierChamp}
			/>
			{#if !plein}
				<button
					class="autour"
					type="button"
					onclick={autourDeMoi}
					disabled={localisation}
					title="Autour de moi"
					aria-label={localisation ? 'Localisation en cours' : 'Autour de moi'}
				>
					<span aria-hidden="true">◎</span>
				</button>
			{/if}
		</div>
		{#if plein}
			<button class="annuler" type="button" onclick={() => onannuler?.()}>Annuler</button>
		{/if}
	</div>
	{#if accueil}
		<div class="accueil">
			<button class="autour-large" type="button" onclick={autourDeMoi} disabled={localisation}>
				<span aria-hidden="true">◎</span>
				{localisation ? 'Localisation en cours…' : 'Autour de moi'}
			</button>
			<p class="aide">Une adresse, une commune, un n°&nbsp;de dossier ou d’objet</p>
		</div>
	{:else if deroule && resultats.length}
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<ul bind:this={liste} aria-label="Résultats de recherche" onkeydown={clavierListe}>
			{#each resultats as r, i (cles[i])}
				{@const ancien = ancienEtActuelle(r)}
				<li>
					<button type="button" onclick={() => choisir(r)}>
						<span class="type">{r.type === 'commune' ? 'Commune' : r.type === 'adresse' ? r.categorie : r.nomRubrique}</span>
						{#if ancien}
							<span
								>{ancien[0]}<span aria-hidden="true">&nbsp;→ </span><span class="lecteur-seul"
									>, aujourd’hui </span
								>{ancien[1]}</span
							>
						{:else}
							<span>{typographier(r.libelle)}</span>
						{/if}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
	<p class="annonce" aria-live="polite">
		{#if deroule && resultats.length}
			{resultats.length}&nbsp;résultat{resultats.length > 1 ? 's' : ''}, flèche bas pour les parcourir.
		{:else if deroule && vide}
			Aucun résultat. Essayez un nom de commune, une adresse ou un n°&nbsp;de dossier.
		{/if}
	</p>
	{#if deroule && vide && !resultats.length}
		<p class="aucun">
			Aucun résultat pour cette recherche. Essayez un nom de commune, une adresse ou un n°&nbsp;de dossier.
		</p>
	{/if}
	<p class="erreur" role="status">{erreur || (deroule ? erreurAdresses : '')}</p>
</div>

<style>
	.recherche {
		position: relative;
	}
	.ligne {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	/* Le champ : une feuille, un filet d'encre dessous, comme celui de la page Couverture. */
	.champ {
		flex: 1;
		min-width: 0;
		display: flex;
		border-bottom: var(--rule-bar) solid var(--color-rule-2);
		background: var(--color-sheet);
	}
	input {
		flex: 1;
		min-width: 0;
		min-height: 44px;
		padding: 10px 12px;
		font-family: var(--font-body);
		font-size: 16px;
		border: 0;
		border-radius: 0;
		background: none;
		color: var(--color-ink);
	}
	input::placeholder {
		color: var(--color-muted);
	}
	.autour {
		flex: none;
		width: 44px;
		justify-content: center;
		align-items: center;
		border-left: 1px solid var(--color-rule);
		border-radius: 0;
		font-size: 18px;
		color: var(--color-ink);
	}
	.autour:disabled {
		cursor: progress;
		opacity: 0.6;
	}
	.erreur {
		margin: 4px 0 0;
		padding: 6px 10px;
		border-radius: 8px;
		background: var(--color-sheet);
		font-size: 13px;
	}
	/* Région annoncée par les lecteurs d'écran : vide, elle ne doit pas créer d'espace. */
	.erreur:empty {
		position: absolute;
		padding: 0;
	}
	ul,
	.aucun {
		position: absolute;
		z-index: 20;
		left: 0;
		right: 0;
		top: calc(100% + 4px);
		margin: 0;
		padding: 4px;
		list-style: none;
		background: var(--color-sheet);
		border-top: var(--rule-bar) solid var(--color-rule-2);
	}
	/* La liste tient dans la partie visible (clavier ouvert sur téléphone) et défile au-delà. */
	ul {
		max-height: calc(100dvh - 180px);
		overflow-y: auto;
	}
	li + li {
		border-top: var(--rule-hair) solid var(--color-rule);
	}
	.aucun {
		padding: 10px 12px;
		font-size: 14px;
		color: var(--color-muted);
	}
	button {
		display: flex;
		align-items: baseline;
		gap: 8px;
		width: 100%;
		min-height: 40px;
		text-align: left;
		padding: 8px 10px;
		border: 0;
		background: none;
		font: inherit;
		font-size: 14px;
		color: inherit;
		border-radius: 6px;
		cursor: pointer;
	}
	li button {
		border-radius: 0;
	}
	button:hover,
	button:focus-visible {
		background: var(--color-paper);
	}
	.type {
		flex: none;
		width: 64px;
		color: var(--color-muted);
		font-family: var(--font-outlier);
		font-size: var(--text-xs);
	}
	.annuler {
		flex: none;
		width: auto;
		min-height: 44px;
		padding: 8px;
		font-size: 16px;
		font-weight: 600;
		color: var(--color-rule-2);
	}
	.accueil {
		margin-top: 12px;
	}
	.autour-large {
		align-items: center;
		gap: 10px;
		min-height: 48px;
		font-size: 16px;
		font-weight: 600;
		color: var(--color-rule-2);
	}
	.autour-large:disabled {
		cursor: progress;
		opacity: 0.6;
	}
	.aide {
		margin: 4px 10px 0;
		font-size: 14px;
		color: var(--color-muted);
	}

	/* Plein écran (téléphone) : le champ en haut, puis les résultats jusqu'au clavier, qui défilent. */
	.plein {
		display: flex;
		flex-direction: column;
		height: 100%;
		padding: 8px 8px 0 12px;
		padding-top: max(8px, env(safe-area-inset-top));
		background: var(--color-sheet);
	}
	.plein ul,
	.plein .aucun {
		position: static;
		margin-top: 8px;
		padding: 0 0 8px;
	}
	.plein ul {
		flex: 1 1 auto;
		/* Arrivée en bas de la liste, le défilement ne passe pas à la page dessous. */
		overscroll-behavior: contain;
		min-height: 0;
		max-height: none;
	}
	.plein li button {
		min-height: 48px;
		font-size: 16px;
		align-items: center;
	}
	.plein .type {
		width: 72px;
	}
	.annonce {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>

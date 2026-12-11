<script lang="ts">
	/*
	 * Badge de fraîcheur d'une source (« consulté il y a 2 min · CAMAC »), rendu par le registre sous le nom de
	 * chaque onglet et dans le volet de la couche. L'état vient du code d'accès de la source ; tant que celui-ci
	 * n'est pas chargé, la source n'a encore rien donné. Le message d'échec et « Réessayer » sont rendus à côté
	 * (EchecSource), pas dans le badge : sous le nom d'un onglet, un bouton ne peut pas en contenir un autre.
	 */
	import { dernierSucces } from '#lib/couverture-courante.svelte.js';
	import { etatExecution, libelleBadge } from '#lib/fraicheur.js';
	import { dernierImport } from '#lib/imports-conseils.js';
	import { importsCourants } from '#lib/imports-courants.svelte.js';
	import type { Source } from '#lib/schema.js';

	let { source }: { source: Source } = $props();

	// Une source `import` date du dernier import réussi du cron : lu dans `conseils/import.json` pour un conseil, dans
	// `etat-sources.json` pour une autre (les Incidents).
	const etat = $derived(
		source.fraicheur === 'import'
			? { derniere: source.conseil ? dernierImport(importsCourants(), source) : dernierSucces(source.id), erreur: null }
			: (etatExecution(source.id) ?? { derniere: null, erreur: null })
	);

	/** L'âge affiché suit l'heure : relu toutes les 30 s. */
	let maintenant = $state(new Date());
	$effect(() => {
		const t = setInterval(() => (maintenant = new Date()), 30_000);
		return () => clearInterval(t);
	});

	/**
	 * Un nom de service (« transport.opendata.ch ») peut passer à la ligne après un point, entre deux lettres, plutôt
	 * qu'au milieu d'un mot : une espace sans largeur y est glissée.
	 */
	const coupable = (texte: string) => texte.replace(/(?<=\p{L})\.(?=\p{L})/gu, '.​');
</script>

<span class="badge" class:muted={!etat.erreur} class:erreur={etat.erreur} title={source.nom}
	>{coupable(libelleBadge(source, etat, maintenant))}</span
>

<style>
	/* La couleur vient de `.muted`, ou de `.erreur` en cas d'échec (almanach.css). */
	.badge {
		font-size: 12px;
		font-weight: 400;
		white-space: nowrap;
	}
</style>

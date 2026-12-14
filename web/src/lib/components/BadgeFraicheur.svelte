<script lang="ts">
	/*
	 * Badge de fraîcheur d'une source (« consulté il y a 2 min · CAMAC »), rendu par le registre sous la barre
	 * d'onglets, pour l'onglet choisi, et dans le volet de la couche. L'état vient du code d'accès de la source ; tant
	 * que celui-ci n'est pas chargé, la source n'a encore rien donné. Le message d'échec et « Réessayer » sont rendus
	 * à côté (EchecSource), pas dans le badge.
	 */
	import { dernierSucces, enPanneDepuis } from '#lib/couverture-courante.svelte.js';
	import { etatExecution, libelleBadge, libelleBadgeEnPanne } from '#lib/fraicheur.js';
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

	/** Une source que le cron lit sans conseil et qu'il n'arrive plus à lire : le badge le dit, teinté. */
	const panne = $derived(source.fraicheur === 'import' && !source.conseil ? enPanneDepuis(source.id) : null);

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

<span class="badge" class:muted={!etat.erreur && !panne} class:erreur={etat.erreur || panne} title={source.nom}
	>{coupable(
		panne ? libelleBadgeEnPanne(source, panne, etat.derniere instanceof Date ? etat.derniere : null, maintenant) : libelleBadge(source, etat, maintenant)
	)}</span
>

<style>
	/*
	 * La couleur vient de `.muted`, ou de `.erreur` en cas d'échec (almanach.css). Un badge passe à la ligne seulement
	 * s'il ne tient pas seul sur la sienne : « prévision du calcul de 19 h · MétéoSuisse par Open-Meteo » dépassait la
	 * fiche à 320 px avec une police large. Les heures (« 19 h ») ont des espaces insécables.
	 */
	.badge {
		font-size: 12px;
		font-weight: 400;
	}
</style>

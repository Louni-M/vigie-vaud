import { createSubscriber } from 'svelte/reactivity';
import type { Contexte, Couche, Ouvert } from '#lib/registre/types.js';
import { typographier } from '#lib/almanach/typographie.js';
import { dansZone, idGare, nomCherche } from './gares.js';

/**
 * Les Gares déjà chargées, pour la recherche, synchrone : vide tant que le module de données ne l'est pas. Tout ce
 * qui charge ce module (le compte du sommaire, dès l'arrivée ; une Gare ouverte ; une première frappe) le branche.
 */
let pourLaRecherche: (() => readonly { id: number; nom: string; commune: { nom: string } }[]) | null = null;
/** Une recherche affichée avant ce branchement se refait quand il arrive, puis quand les Gares sont chargées. */
let prevenir = () => {};
const suivreLeBranchement = createSubscriber((refaire) => {
	prevenir = refaire;
	return () => (prevenir = () => {});
});
async function donnees() {
	const module = await import('./donnees.svelte.js');
	if (!pourLaRecherche) {
		pourLaRecherche = () => module.trains.gares;
		prevenir();
	}
	return module;
}
function preparerLaRecherche() {
	donnees().then(({ trains }) => trains.charger().catch(() => {}));
}

/** Résultats de la recherche au plus. */
const RESULTATS = 5;

/**
 * La couche Trains : les Gares du canton (fichier préparé depuis Didok, pipeline/gares.py) et, pour la Gare ouverte
 * seulement (`?g=<n° Didok>`), ses prochains départs et leurs retards, lus en direct auprès de transport.opendata.ch.
 * Les Perturbations n'en font pas partie (le flux des CFF est figé depuis le 17 novembre 2026). Sans réglage.
 */
export const coucheTrains: Couche<undefined> = {
	id: 'trains',
	nom: 'Trains',
	sources: ['didok-gares', 'transport-departs'],
	permanente: false,
	cleElement: 'g',
	async localiser(element) {
		const id = idGare(element);
		if (id === null) return null;
		const { trains } = await donnees();
		const g = await trains.gare(id);
		return g && { fiches: [{ commune: g.commune.slug }], position: g.position };
	},
	introuvable: () => 'Aucune gare vaudoise sous ce numéro.',
	nonCherche: () => 'La gare n’a pas pu être cherchée : vérifiez votre connexion, puis réessayez.',
	chercher(texte) {
		const t = nomCherche(texte);
		if (t.length < 3) return [];
		suivreLeBranchement();
		const gares = pourLaRecherche?.() ?? [];
		if (!gares.length) preparerLaRecherche();
		return gares
			.filter((g) => nomCherche(g.nom).includes(t))
			// Celles dont le nom commence par le texte d'abord, puis par nom.
			.map((g) => ({ g, debut: nomCherche(g.nom).startsWith(t) }))
			.sort((a, b) => Number(b.debut) - Number(a.debut) || a.g.nom.localeCompare(b.g.nom, 'fr-CH'))
			.map(({ g }) => g)
			.slice(0, RESULTATS)
			.map((g) => ({ couche: 'trains', element: String(g.id), libelle: typographier(`Gare ${g.nom} · ${g.commune.nom}`).replace(/'/g, '’') }));
	},
	libelle: () => 'Gare',
	titre: (_, nomDeLaFiche) => `Gare – ${nomDeLaFiche} – Vigie Vaud`,
	resume: 'les gares et leurs prochains départs, avec les retards en direct',
	rubriques: [
		{
			id: 'trains',
			nom: 'Trains',
			phrase: 'Gares et prochains départs, avec les retards en direct.',
			rang: 35,
			unite: { un: 'gare', plusieurs: 'gares', feminin: true },
			portee: 'zone',
			async compteur() {
				const { trains } = await donnees();
				trains.charger().catch(() => {});
				return (zone) => {
					if (trains.chargees) return { etat: 'nombre', nombre: trains.gares.filter((g) => dansZone(g, zone)).length };
					return trains.echecGares ? { etat: 'indisponible' } : { etat: 'chargement' };
				};
			}
		}
	],
	composants: {
		Carte: () => import('./Carte.svelte'),
		Volet: () => import('./Volet.svelte'),
		Onglet: () => import('./Onglet.svelte'),
		Fiche: () => import('./Fiche.svelte'),
		Apercu: () => import('./Apercu.svelte')
	}
};

/** Ouvre une Gare par le registre, dans la fiche de sa commune ; la carte vole tout de suite vers elle. */
export function ouvrirGare(ctx: Pick<Contexte, 'ouvrir'>, g: { id: number; position: [number, number] }) {
	ctx.ouvrir({ couche: coucheTrains.id, element: String(g.id), position: g.position });
}

/** N° Didok de la Gare ouverte, ou `null` si ce qui est ouvert n'en est pas une. */
export const gareOuverte = (o: Ouvert | null) => (o?.couche === coucheTrains.id ? idGare(o.element) : null);

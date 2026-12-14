import type { Contexte, Couche, Ouvert } from '#lib/registre/types.js';
import { AGES } from './incidents.js';
import { TEINTES } from './marqueur.js';

/** Le module de données, chargé à la demande comme celui des autres couches. */
const donnees = () => import('./donnees.svelte.js');

/** Un identifiant d'Incident tel que le cron l'écrit (le `guid` du flux, « news-26822 »), ou `null`. */
export const idIncident = (element: string): string | null => (/^[A-Za-z0-9_-]{1,64}$/.test(element) ? element : null);

/**
 * La couche Incidents : les communiqués de la Police cantonale vaudoise, lus par le cron dans leur flux RSS et
 * rattachés aux communes que nomme leur titre (ADR 0021). Une marque par commune sur la carte, teintée par l'âge de
 * son dernier communiqué ; un Incident s'ouvre (`?i=<guid>`) dans la fiche de sa première commune. Ceux qui ne
 * nomment aucune commune vont au fil du canton, dans le volet. Publiés après coup : rien n'y est « en direct ».
 */
export const coucheIncidents: Couche<undefined> = {
	id: 'incidents',
	nom: 'Incidents',
	sources: ['polcant-incidents'],
	permanente: false,
	cleElement: 'i',
	async localiser(element) {
		const id = idIncident(element);
		if (id === null) return null;
		const { incidents } = await donnees();
		const i = await incidents.incident(id);
		if (!i) return null;
		const communes = i.communes.flatMap((bfs) => incidents.communes.get(bfs) ?? []);
		if (!communes.length) return null;
		// Sans position : le registre cadre la commune. Le communiqué ne situe pas les faits plus précisément, et un
		// zoom sur l'hôtel de ville laisserait croire que c'est là qu'ils ont eu lieu.
		return { fiches: communes.map((c) => ({ commune: c.slug })) };
	},
	introuvable: () =>
		'Ce communiqué n’est plus dans les 90 derniers jours, ou ne nomme aucune commune : la liste des Incidents les donne tous.',
	nonCherche: () => 'Le communiqué n’a pas pu être cherché : vérifiez votre connexion, puis réessayez.',
	libelle: () => 'Communiqué',
	titre: (_, nomDeLaFiche) => `Incident – ${nomDeLaFiche} – Vigie Vaud`,
	resume: 'les communiqués de la police cantonale qui la nomment',
	rubriques: [
		{
			id: 'incidents',
			nom: 'Incidents',
			phrase: 'Les communiqués de la police cantonale, commune par commune, publiés après coup.',
			rang: 38,
			// Un nombre de communiqués : la couche s'appelle Incidents, mais une campagne de prévention en est un aussi.
			unite: { un: 'communiqué', plusieurs: 'communiqués' },
			cle: AGES.map((a) => ({ teinte: TEINTES[a.age].fond, libelle: a.libelle })),
			portee: 'canton',
			async compteur() {
				const { incidents } = await donnees();
				incidents.charger().catch(() => {});
				return () => {
					const e = incidents.etat;
					if (e.etat === 'lu') return { etat: 'nombre', nombre: e.incidents.length };
					// Avant le premier import, « aucun incident » serait faux : le nombre n'est pas connu.
					return e.etat === 'chargement' ? { etat: 'chargement' } : { etat: 'indisponible' };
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

/** Ouvre un Incident par le registre, dans la fiche de sa première commune, que la carte cadre. */
export function ouvrirIncident(ctx: Pick<Contexte, 'ouvrir'>, id: string) {
	ctx.ouvrir({ couche: coucheIncidents.id, element: id });
}

/** Identifiant de l'Incident ouvert, ou `null` si ce qui est ouvert n'en est pas un. */
export const incidentOuvert = (o: Ouvert | null) => (o?.couche === coucheIncidents.id ? idIncident(o.element) : null);

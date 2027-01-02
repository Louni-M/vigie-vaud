import { createContext, untrack } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { browser } from '$app/env';
import { resolve } from '$app/paths';
import type { Map as MlMap } from 'maplibre-gl';
import type { Commune, Centre, Emprise, Zone } from '#lib/types.js';
import type { Chargeur, Cible, Compter, Contexte, CoucheInscrite, Fiche, Lecteur, Lieu, Ouvert, Rubrique } from './types.js';
import { ecrireUrl, lireUrl, panneauDeLElement, SOMMAIRE, type EtatUrl } from './url.js';
import { coucheDessinee, toujoursSurLaCarte } from './dessin.js';
import { rubriqueAVolet } from './rubriques.js';
import { ongletCourant as ongletMontre, ongletsDeLaFiche } from './onglet.js';
import {
	choisirElement,
	choisirOnglet as sujetDeLOnglet,
	choisirRubrique,
	panneauQuiSuit,
	ouvrirCommune,
	ongletDeLaRubrique,
	SUJET_UNIQUE,
	type Sujet
} from './sujet.js';
import {
	affichageApres,
	affichageArrivee,
	affichageDeLAdresse,
	affichageOuverture,
	type Affichage,
	type Ouverture
} from '#lib/socle/telephone.js';
import {
	corrigerChemin,
	creerNavigations,
	fermeture,
	memeElement,
	memeFiche,
	mouvement,
	type Adresse
} from './navigation.js';
import { ficheDuChemin, fichePropre } from './fiches.js';
import { autourDe, cadreAutourDe } from './cadrage.js';
import { cheminFiche } from './liens.js';
import { titreFiche } from './tete.js';
import { avisIntrouvable, avisNonCherche } from './avis.js';
import { ancre, calquesAuDessus } from './recouvrement.js';
import type { Navigateur, OptionsNavigation } from './navigateur.js';
import { memoPromesse } from '#lib/chargement.js';

export { SOMMAIRE };

/** Ce que le registre demande à la carte du socle quand l'adresse change sous lui. */
export interface VueCarte {
	aller(c: Centre, anime?: boolean): void;
	/** Vol souple vers un point, au moins à ce zoom ; `parDefaut` : la vue obtenue n'entre pas dans l'adresse. */
	voler(lon: number, lat: number, zoom?: number, parDefaut?: boolean): void;
	vueCanton(): void;
	/** Cadre une emprise ; `parDefaut` : la vue obtenue n'entre pas dans l'adresse. */
	cadrer(emprise: Emprise, anime?: boolean, parDefaut?: boolean): void;
}

/** Route de la fiche commune : la commune ouverte est dans le chemin (ADR 0012). */
const ROUTE_COMMUNE = '/(carte)/commune/[slug]' as const;
/** Route d'une fiche propre : son chemin, d'un seul segment, est celui que déclare sa couche (`/grand-conseil`). */
const ROUTE_FICHE = '/(carte)/[fiche]' as const;

/** Zoom auquel un élément ouvert est montré. */
const ZOOM_ELEMENT = 16;

type NomComposant = keyof CoucheInscrite['composants'];

/** L'état que porte l'adresse, avant d'en retirer les valeurs par défaut : la vue du téléphone y est toujours. */
type Etat = Omit<EtatUrl, 'affichage'> & { affichage: Affichage };

/** Ce qui est ouvert, comme le décrit `telephone` (« commune:pully », « permis:248845 »). */
const ouvertureDe = (f: Fiche | null, o: Ouvert | null): Ouverture => ({
	fiche: !f ? null : 'commune' in f ? `commune:${f.commune}` : `fiche:${f.fiche}`,
	element: o ? `${o.couche}:${o.element}` : null
});

/**
 * Le registre des couches à l'exécution : fiche ouverte (commune ou fiche propre), panneau (le sommaire ou une
 * rubrique), couche dessinée, paramètres des couches, vue, élément ouvert, vue du téléphone et onglet de la fiche
 * commune. Il est le seul maître de l'adresse : `brancherAdresse` synchronise son état avec la requête (`replace` pour
 * la vue, les réglages et l'onglet seul, `push` pour l'ouverture d'un élément ou d'une fiche, d'une rubrique, d'un
 * onglet qui fait suivre la rubrique, ou d'une vue du téléphone).
 * `communes` donne l'index des communes, connu dès le rendu de la page pré-générée. `navigateur` est son seul accès
 * à la navigation, à l'adresse et à l'historique : celui de SvelteKit sur le site (`navigateurSvelteKit`).
 */
export function creerRegistre(
	couches: readonly CoucheInscrite[],
	communes: () => readonly Commune[],
	navigateur: Navigateur
) {
	const { page } = navigateur;
	const depart = lireUrl(couches, new URLSearchParams());

	let parametres = $state.raw<Record<string, unknown>>(depart.parametres);
	let vue = $state<Centre | null>(null);
	/**
	 * Dernier centre de la carte, même quand c'est une vue par défaut (canton, commune cadrée) ; `null` avant le premier
	 * déplacement, ou sur la position de l'appareil.
	 */
	let centre: Centre | null = null;
	let zone = $state.raw<Zone | null>(null);
	let ouvert = $state<Ouvert | null>(null);
	let map = $state.raw<MlMap | null>(null);
	/**
	 * Ce que montre le panneau : le sommaire (à l'arrivée), ou une seule rubrique à volet à la fois. Dans l'adresse
	 * (`volet=routes`), sauf quand c'est celui que donne l'élément ouvert.
	 */
	let panneau = $state<string>(depart.panneau);
	/**
	 * Onglet choisi dans la fiche commune (l'id de sa couche) ; `null` : le premier. Il reste quand on change de
	 * commune, et entre dans l'adresse de la fiche commune (`onglet=conseils`), sauf le premier et celui de l'élément
	 * ouvert.
	 */
	let onglet = $state<string | null>(null);
	/** Premier onglet de la fiche commune, celui qu'on n'écrit pas. */
	const premierOnglet = couches.find((c) => c.composants.Onglet)?.id ?? null;
	/** Message près de la recherche : élément introuvable (« Aucun dossier n° … ») ou impossible à localiser. */
	let avis = $state<string | null>(null);
	/**
	 * Couches dont la `Carte` est montée : dès l'arrivée celles qui dessinent toujours, puis chaque couche dessinée une
	 * fois, dont la `Carte` reste montée pour le fondu quand une autre la remplace.
	 */
	const montees = new SvelteSet<string>(couches.filter(toujoursSurLaCarte).map((c) => c.id));

	/** Slug de la commune dont la fiche est ouverte, lu dans le chemin. */
	const slug = $derived(page.route.id === ROUTE_COMMUNE ? (page.params.slug ?? null) : null);
	/** Fiche propre ouverte, et la couche qui la déclare, lue dans le chemin. */
	const propre = $derived(
		page.route.id === ROUTE_FICHE && page.params.fiche ? ficheDuChemin(couches, `/${page.params.fiche}`) : null
	);
	/** Fiche ouverte, lue dans le chemin : celle d'une commune ou une fiche propre, jamais les deux. */
	const fiche = $derived<Fiche | null>(
		slug !== null ? { commune: slug } : propre ? { fiche: propre.fiche.id } : null
	);
	const commune = $derived(slug === null ? null : (communes().find((c) => c.slug === slug) ?? null));
	/** L'onglet montré dans la fiche commune ouverte (l'id de sa couche) ; `null` sans fiche commune. */
	const ongletCourant = $derived(
		slug === null ? null : (ongletMontre(ongletsDeLaFiche(couches, null), onglet, ouvert)?.id ?? null)
	);
	/** La couche que la carte dessine, en plus de celles qui le sont toujours (`coucheDessinee`). */
	const dessinee = $derived(coucheDessinee(couches, { panneau, ongletCommune: ongletCourant }));

	/** Le téléphone, branché par `brancherAdresse` : sur bureau, sa vue n'entre pas dans l'adresse. */
	let telephone: () => boolean = () => false;
	/**
	 * Vue plein écran du téléphone. Elle suit l'adresse (`affichage=carte`), et sinon celle de l'arrivée : la fiche
	 * quand une fiche est ouverte, la carte quand un élément ou une vue de la carte l'est, le panneau sinon.
	 */
	let affichage = $state<Affichage>(untrack(() => affichageArrivee(ouvertureDe(fiche, null), false)));
	/** La dernière vue autre que la fiche : celle où ramène la fermeture d'une fiche. */
	let origine: Affichage = 'panneau';

	/**
	 * L'adresse de l'état, pour la fiche `f` du chemin, avec `changes` : la vue du téléphone et l'onglet n'y sont
	 * que s'ils diffèrent de ceux que donnerait la lecture de l'adresse entière, vue de la carte comprise.
	 */
	function adresse(f: Fiche | null, changes: Partial<Etat> = {}): EtatUrl {
		const e: Etat = { vue, ouvert, parametres, panneau, affichage, onglet, ...changes };
		const vueDeLAdresse = affichageArrivee(ouvertureDe(f, e.ouvert), e.vue !== null);
		return {
			...e,
			affichage: telephone() && e.affichage !== vueDeLAdresse ? e.affichage : null,
			onglet:
				f && 'commune' in f && e.onglet !== premierOnglet && e.ouvert?.couche !== e.onglet ? e.onglet : null
		};
	}
	const requete = $derived(ecrireUrl(couches, adresse(fiche)));

	/**
	 * Vue du téléphone quand la personne ouvre ou ferme une fiche, ou ouvre un élément (`affichageApres`) ; sur bureau,
	 * celle de l'arrivée sur le nouveau chemin.
	 */
	function vueApres(f: Fiche | null, o: Ouvert | null): Affichage {
		const apres = ouvertureDe(f, o);
		return telephone()
			? affichageApres(affichage, ouvertureDe(fiche, ouvert), apres, origine)
			: affichageArrivee(apres, false);
	}
	/** Titre du document quand une fiche est ouverte ; il suit l'élément ouvert. */
	const nomFiche = $derived(commune?.nom ?? propre?.fiche.nom ?? null);
	const titre = $derived(nomFiche === null ? null : titreFiche(nomFiche, ouvert, couches));

	/**
	 * Le panneau d'une adresse, accordé au sujet de sa fiche : une adresse écrite avant la règle du sujet unique, ou
	 * composée à la main (`?d=…&volet=incidents`, `?volet=routes&onglet=conseils`, `/grand-conseil?volet=routes`),
	 * ouvre la rubrique de l'élément, sinon de l'onglet, et le sommaire sous une fiche propre.
	 */
	function accorder(e: EtatUrl): string {
		if (!SUJET_UNIQUE || !fiche) return e.panneau;
		if (!('commune' in fiche)) return rubriqueAVolet(couches, e.panneau) ? SOMMAIRE : e.panneau;
		const couche = e.ouvert?.couche ?? e.onglet;
		return couche ? panneauQuiSuit(couches, e.panneau, couche) : e.panneau;
	}

	function appliquer(e: EtatUrl) {
		parametres = e.parametres;
		ouvert = e.ouvert;
		// Un élément fermé par `fermer` garde le panneau, la vue et l'onglet qu'on avait : l'entrée où l'on revient
		// ne les connaît pas.
		const g = garde;
		garde = null;
		panneau = g ? g.panneau : accorder(e);
		affichage = g ? g.affichage : affichageDeLAdresse(e.affichage, ouvertureDe(fiche, e.ouvert), e.vue !== null);
		// Sur la carte seule ou une fiche propre, l'onglet de la fiche commune reste celui d'avant. Une adresse qui ne
		// nomme pas l'onglet, sans élément, ouvre celui de la rubrique du panneau : l'écran ne montre qu'un sujet.
		if (fiche && 'commune' in fiche)
			onglet = g
				? g.onglet
				: (e.onglet ?? (SUJET_UNIQUE && !e.ouvert ? ongletDeLaRubrique(couches, panneau) : null));
	}

	/* ---- Composants, importés une seule fois chacun, à la demande ---- */

	const charges = memoPromesse<string>();
	/** L'`Apercu` reçoit aussi `voir` : celui qui le rend lui donne ce type. */
	function composant(c: CoucheInscrite, nom: NomComposant) {
		const chargeur = c.composants[nom] as Chargeur<unknown> | undefined;
		if (!chargeur) return null;
		return charges(`${c.id}:${nom}`, chargeur);
	}

	/**
	 * La fonction de compte d'une rubrique, importée une seule fois ; réimportée si l'import a échoué. Hors du navigateur
	 * (pré-génération des pages), elle n'est jamais lancée : le compte lirait une source pendant la construction du
	 * site, et la page pré-générée garde l'attente du nombre.
	 */
	const compteurs = memoPromesse<string>();
	const compteur = (r: Rubrique): Promise<Compter> =>
		browser ? compteurs(r.id, () => r.compteur()) : new Promise<Compter>(() => {});

	/* ---- Actions ---- */

	/**
	 * La prochaine écriture de l'adresse crée une entrée d'historique, avec cet état, au lieu de remplacer la courante :
	 * `element` pour un élément ouvert (`fermeture`), `pardessus()` pour une rubrique ou une vue du téléphone.
	 */
	let nouvelleEntree: App.PageState | null = null;
	/**
	 * Un élément ouvert depuis le panneau du téléphone a déjà mené à la carte : l'adresse attend qu'il soit
	 * localisé, pour n'écrire qu'une entrée d'historique.
	 */
	let retenue = $state(false);
	/** Panneau, vue et onglet au moment où `fermer` remonte l'historique : ils l'emportent sur ceux de l'entrée où l'on revient. */
	let garde: { panneau: string; affichage: Affichage; onglet: string | null } | null = null;

	/**
	 * L'état d'une entrée poussée par-dessus la courante (rubrique, vue du téléphone) : un élément que l'application a
	 * ouvert reste refermable par le retour arrière, d'une entrée de plus.
	 */
	const pardessus = (): App.PageState => {
		const el = page.state.element;
		return el ? { element: { ...el, pas: (el.pas ?? 1) + 1 } } : {};
	};

	/**
	 * Recherche plein écran du téléphone, ouverte dans sa propre entrée d'historique, à la même adresse : le précédent
	 * la referme sans rien fermer d'autre ni quitter la page. Elle se referme à tout changement d'entrée (`popstate`)
	 * plutôt qu'au changement de `page.state` : la carte qui finit un déplacement réécrit l'adresse, et SvelteKit
	 * abandonne alors la mise à jour de la page. Le suivant ne la rouvre pas.
	 */
	let recherche = $state(false);

	function ouvrirRecherche() {
		if (recherche) return;
		recherche = true;
		const { pathname, search } = navigateur.emplacement;
		navigateur.goto(`${pathname}${search}`, { shallow: true, state: pardessus() });
	}

	/** Retire l'entrée de la Recherche : elle se referme au retour, une fois l'entrée retirée. */
	function fermerRecherche() {
		if (recherche) navigateur.reculer(1);
	}

	/** Change la vue du téléphone, dans une nouvelle entrée d'historique. */
	function montrer(a: Affichage) {
		if (a === affichage) return;
		affichage = a;
		nouvelleEntree = pardessus();
	}

	function regler(id: string, partiel: object) {
		parametres = { ...parametres, [id]: { ...(parametres[id] as object), ...partiel } };
	}

	/** Carte du socle, branchée par `brancherAdresse`. */
	let carteSocle: () => VueCarte | undefined = () => undefined;

	/**
	 * La carte montre une fiche : la commune entière, cadrée sur sa partie terrestre (`cadre`) et non sur son
	 * emprise lac compris, son hôtel de ville au centre de la vue ; ou la position d'une fiche propre, au zoom d'un
	 * élément. Ces vues n'entrent pas dans l'adresse.
	 */
	function cadrerFiche(f: Fiche, anime: boolean) {
		if ('commune' in f) {
			const c = communes().find((c) => c.slug === f.commune);
			if (c) carteSocle()?.cadrer(cadreAutourDe(c.cadre, c.hotel), anime, true);
			return;
		}
		const position = fichePropre(couches, f.fiche)?.fiche.position;
		if (position) carteSocle()?.voler(position[0], position[1], ZOOM_ELEMENT, true);
	}

	/** Change de page ; tant que la navigation n'a pas abouti, l'état n'écrit pas l'adresse (`creerNavigations`). */
	const navigations = creerNavigations(navigateur.goto);
	const naviguer = (url: string, options: OptionsNavigation) => void navigations.naviguer(url, options);

	/**
	 * Ouvrir une fiche, commune ou propre, crée une entrée d'historique. La nouvelle adresse garde les couches et
	 * les réglages, mais ni la vue (la carte va cadrer la fiche) ni l'élément ouvert.
	 */
	function ouvrirFiche(f: Fiche) {
		if (memeFiche(f, fiche)) return revenirALaFiche(f);
		// La vue du téléphone change tout de suite ; l'adresse de la page qu'on quitte n'est plus écrite.
		const a = vueApres(f, null);
		const q = ecrireUrl(couches, adresse(f, { vue: null, ouvert: null, affichage: a }));
		naviguer(`${cheminFiche(couches, f)}${q}`, { reset: false });
		affichage = a;
	}

	/**
	 * La fiche choisie est déjà ouverte : elle s'affiche comme si l'on venait de l'ouvrir. L'élément ouvert se ferme,
	 * dans une entrée que le précédent défait, et la carte cadre la fiche ; sur téléphone, depuis le panneau, la vue
	 * Fiche.
	 */
	function revenirALaFiche(f: Fiche) {
		const a = telephone() && affichage === 'panneau' ? 'fiche' : affichage;
		if (ouvert) {
			affichage = a;
			passerAuSujet({ panneau, onglet, ouvert: null });
			return;
		}
		montrer(a);
		cadrerFiche(f, true);
	}

	/**
	 * Fermer la fiche, commune ou propre, ramène à « / », sans bouger la carte ; `canton` : la carte revient au canton
	 * (une rubrique choisie à gauche remplace une fiche propre).
	 */
	function fermerFiche() {
		fermerLaFiche(false);
	}
	/** La prochaine adresse que suit le registre ne bouge pas la carte. */
	let immobile = false;
	function fermerLaFiche(canton: boolean) {
		if (fiche === null) return;
		nouveauChoix();
		const a = vueApres(null, null);
		const v = canton ? null : (vue ?? centre);
		// Sans vue à écrire, l'adresse nue ramènerait la carte au canton (`mouvement`) : elle reste où elle est.
		immobile = !canton && v === null;
		const q = ecrireUrl(couches, adresse(null, { vue: v, ouvert: null, affichage: a }));
		naviguer(`${resolve('/(carte)')}${q}`, { reset: false });
		affichage = a;
	}

	/* ---- Élément ouvert : toujours dans l'une de ses fiches ---- */

	/** Ce que reflète l'adresse courante : fiche du chemin et élément de la requête. */
	let suivi: Pick<Adresse, 'fiche' | 'ouvert'> = { fiche: null, ouvert: null };
	/** Dernier élément demandé : une demande plus ancienne qui aboutit après lui est ignorée. */
	let demande: Ouvert | null = null;
	/**
	 * Numéro du dernier choix du visiteur : une destination (fiche, élément, adresse), un onglet, une rubrique, ou un
	 * parcours de l'historique. Ce qui attend une réponse (un élément à localiser, la position de l'appareil, des
	 * adresses) ne s'applique plus quand il a changé entre-temps.
	 */
	let choix = $state(0);

	/** Un choix vient d'être fait : l'élément qu'on localisait encore ne s'ouvrira pas par-dessus lui. */
	function nouveauChoix() {
		choix = untrack(() => choix) + 1;
		demande = null;
		retenue = false;
	}

	/**
	 * Montre l'élément ouvert dans la fiche `dans` : la carte va vers sa position (d'un saut si `saut`), ou cadre
	 * la fiche quand l'élément n'en a pas.
	 */
	function montrerElement(lieu: Lieu, dans: Fiche, saut: boolean) {
		if (lieu.position) {
			const [lon, lat] = lieu.position;
			if (saut) carteSocle()?.aller({ lon, lat, zoom: ZOOM_ELEMENT }, false);
			else carteSocle()?.voler(lon, lat, ZOOM_ELEMENT);
		} else cadrerFiche(dans, !saut);
	}

	/** Fiches et position de l'élément selon sa couche ; `echec` si la couche n'a pas pu le chercher. */
	async function localiser(o: Ouvert): Promise<Lieu | null | 'echec'> {
		const c = couches.find((c) => c.id === o.couche);
		if (!c?.localiser) return null;
		try {
			return await c.localiser(o.element);
		} catch {
			return 'echec';
		}
	}

	/**
	 * L'élément est introuvable : le message près de la recherche, et la fiche commune du chemin passe sur l'onglet
	 * de sa couche (`avisIntrouvable`).
	 */
	function introuvable(o: Ouvert) {
		const a = avisIntrouvable(couches, o, fiche);
		avis = a.avis;
		if (a.onglet) onglet = a.onglet;
	}

	/**
	 * Ouvre un élément dans l'une de ses fiches, trouvées par `localiser` : celle du chemin si elle en fait partie,
	 * sinon la première (`corrigerChemin`). Ouvrir un élément quand aucun n'est ouvert, ou dans une autre fiche, crée
	 * une entrée d'historique : le retour du navigateur ramène à la fiche précédente. Passer d'un élément à un autre
	 * dans la même fiche remplace l'entrée.
	 */
	async function ouvrirElement(cible: Ouvert & { position?: [number, number] }, rubrique: boolean) {
		const o: Ouvert = { couche: cible.couche, element: cible.element };
		avis = null;
		/**
		 * Le panneau passe à la rubrique de l'élément, avec lui : une fois trouvé, dans l'entrée qu'il écrit. Hors de la
		 * recherche, une rubrique d'une autre couche ouverte à gauche suit l'élément ouvert dans une fiche commune
		 * (`choisirElement`) : l'écran ne montre qu'un sujet.
		 */
		const suivreRubrique = (dans: Fiche | null) => {
			if (rubrique) panneau = panneauDeLElement(couches, o);
			else if (dans && 'commune' in dans) panneau = choisirElement(couches, { panneau, onglet, ouvert }, o).panneau;
		};
		if (cible.position) carteSocle()?.voler(cible.position[0], cible.position[1], ZOOM_ELEMENT);
		// Téléphone : depuis le panneau, la carte tout de suite, pour l'aperçu.
		const quitte = telephone() && affichageOuverture(affichage) !== affichage;
		if (memeElement(ouvert, o)) {
			suivreRubrique(fiche);
			if (quitte) montrer(affichageOuverture(affichage));
			return;
		}
		demande = o;
		// L'adresse attend l'élément, pour n'écrire qu'une entrée.
		if (quitte) {
			affichage = affichageOuverture(affichage);
			retenue = true;
		}
		const lieu = await localiser(o);
		if (demande !== o) return;
		demande = null;
		retenue = false;
		if (lieu === 'echec') return void (avis = avisNonCherche(couches, o));
		const k = corrigerChemin(fiche, lieu);
		if (k === 'retirer') return introuvable(o);
		suivreRubrique(k ?? fiche);
		if (!cible.position) montrerElement(lieu!, k ?? fiche!, false);
		if (k === null) {
			// Même fiche : l'adresse suit l'état (entrée poussée si rien n'était ouvert, ou si l'on a quitté le panneau du
			// téléphone, que le retour arrière doit retrouver).
			nouvelleEntree = ouvert === null ? { element: { depuis: fiche } } : quitte ? pardessus() : null;
			ouvert = o;
			return;
		}
		// Autre fiche : une nouvelle entrée, sans la vue (la carte vole vers l'élément). L'état suivra l'adresse,
		// et la carte ne bougera pas une seconde fois.
		const depuis = fiche;
		const chemin = cheminFiche(couches, k);
		suivi = { fiche: k, ouvert: o };
		const q = ecrireUrl(couches, adresse(k, { vue: null, ouvert: o, affichage: vueApres(k, o) }));
		naviguer(`${chemin}${q}`, {
			reset: false,
			state: { element: { depuis } }
		});
	}

	/**
	 * L'adresse porte un élément qu'on n'a pas ouvert soi-même (lien partagé, précédent ou suivant du navigateur) :
	 * on corrige son chemin vers l'une de ses fiches, ou on retire l'élément introuvable, et la fiche du chemin
	 * s'ouvre sur l'onglet de sa couche. `montrer` : la carte va
	 * vers lui, d'un saut à l'arrivée sur le site.
	 */
	async function corriger(o: Ouvert, montrer: boolean, initial: boolean) {
		demande = o;
		const lieu = await localiser(o);
		if (demande !== o || !memeElement(ouvert, o)) return;
		demande = null;
		if (lieu === 'echec') return void (avis = avisNonCherche(couches, o));
		const k = corrigerChemin(fiche, lieu);
		if (k === 'retirer') {
			introuvable(o);
			ouvert = null;
			return;
		}
		if (montrer) montrerElement(lieu!, k ?? fiche!, initial);
		if (k === null) return;
		const chemin = cheminFiche(couches, k);
		suivi = { fiche: k, ouvert: o };
		// Sur téléphone, `/?d=…` mené à la fiche du dossier reste sur la carte, avec son aperçu.
		const a = vueApres(k, o);
		naviguer(`${chemin}${ecrireUrl(couches, adresse(k, { affichage: a }))}`, {
			replace: true,
			reset: false,
			state: page.state
		});
		affichage = a;
	}

	/**
	 * `rubrique` : l'élément ouvert vient de la recherche, et le panneau passe à sa rubrique (le sommaire si elle n'a
	 * pas de volet) une fois l'élément trouvé, dans l'entrée d'historique qu'il écrit ; introuvable, rien ne change.
	 */
	function ouvrir(cible: Cible, { rubrique = false }: { rubrique?: boolean } = {}) {
		nouveauChoix();
		if ('commune' in cible) {
			// Sans onglet demandé, la fiche s'ouvre sur le sujet de la rubrique ouverte : on regardait celui-là ; un onglet
			// demandé fait suivre la rubrique (`ouvrirCommune`). L'élément ouvert, lui, se ferme avec l'ancienne adresse.
			const s = ouvrirCommune(couches, { panneau, onglet, ouvert }, cible.onglet);
			panneau = s.panneau;
			onglet = s.onglet;
			return ouvrirFiche({ commune: cible.commune });
		}
		if ('fiche' in cible) {
			// Une fiche propre est un sujet à elle seule (sa rubrique est marquée au sommaire) : une rubrique à volet
			// d'une autre couche ouverte à gauche laisse la place au sommaire, dans la même entrée.
			if (SUJET_UNIQUE && rubriqueAVolet(couches, panneau)) panneau = SOMMAIRE;
			return ouvrirFiche({ fiche: cible.fiche });
		}
		ouvrirElement(cible, rubrique);
	}

	/**
	 * Fermer l'élément ramène à l'onglet de sa couche, sans bouger la carte : retour en arrière si l'application a
	 * poussé l'entrée depuis la même fiche (d'autant d'entrées qu'on en a poussé par-dessus, en gardant le panneau, la
	 * vue et l'onglet), sinon l'adresse est remplacée par le chemin de la fiche.
	 */
	function fermer() {
		if (!ouvert) return;
		nouveauChoix();
		if (fermeture(page.state, fiche) === 'retour') {
			garde = { panneau, affichage, onglet };
			navigateur.reculer(page.state.element?.pas ?? 1);
		} else ouvert = null;
	}

	/**
	 * Choisit un onglet de la fiche commune ; `fermerElement` : il ferme aussi l'élément ouvert, sur cet onglet. Une
	 * rubrique d'une autre couche ouverte dans le panneau suit (`panneauQuiSuit`), dans la même entrée d'historique que
	 * l'onglet. `parcours` : on passe d'un onglet à l'autre (flèches du clavier) ; la rubrique suit dans l'entrée
	 * courante, sauf quand un élément se ferme, que le précédent doit pouvoir rouvrir.
	 */
	function choisirOnglet(id: string, fermerElement: boolean, parcours = false) {
		nouveauChoix();
		const s = sujetDeLOnglet(couches, { panneau, onglet, ouvert }, id);
		// La rubrique de gauche change, ou l'onglet ferme l'élément d'une autre couche (le sommaire à gauche) : une entrée
		// d'historique, comme une rubrique choisie à gauche ; la carte quitte le zoom de l'élément pour cadrer la commune.
		const autre = fermerElement && ouvert !== null && ouvert.couche !== id;
		if (s.panneau !== panneau || autre)
			return passerAuSujet({ ...s, ouvert: fermerElement ? null : s.ouvert }, parcours);
		onglet = id;
		if (fermerElement) fermer();
	}

	/** Une rubrique à volet choisie sous une fiche propre (le Grand Conseil) ferme cette fiche. */
	const fermeLaFichePropre = (id: string) => propre !== null && rubriqueAVolet(couches, id) !== null;
	/** Le sujet à l'écran une fois ce panneau choisi. */
	const sujetDuPanneau = (id: string): Sujet =>
		choisirRubrique(couches, { panneau, onglet, ouvert }, id, slug !== null);

	/**
	 * Un sujet choisi (rubrique à gauche, onglet à droite) qui change le panneau, dans une nouvelle entrée d'historique.
	 * L'élément qu'il ferme reste dans l'entrée d'avant, que le précédent rouvre ; la carte quitte le zoom de l'élément
	 * pour cadrer la commune, et le suivant fait de même (`sujet`).
	 */
	function passerAuSujet(s: Sujet, parcours = false) {
		const ferme = s.ouvert === null ? ouvert : null;
		panneau = s.panneau;
		onglet = s.onglet;
		ouvert = s.ouvert;
		if (ferme === null) return void (nouvelleEntree = parcours ? null : pardessus());
		// L'entrée poussée ne porte ni l'élément fermé ni le zoom de l'élément.
		vue = null;
		nouvelleEntree = { sujet: { ferme } };
		if (fiche) cadrerFiche(fiche, true);
	}

	/**
	 * Contexte passé aux composants d'une couche ; ses valeurs suivent l'état du registre. `listee` : la couche est
	 * listée tant que vit le composant, quel que soit le panneau demandé (la feuille d'une rubrique sur bureau garde sa
	 * liste pendant qu'elle sort, ou qu'elle attend la suivante).
	 */
	/** Réclamations des couches (`Contexte.reclamer`), par couche. */
	const reclamations = new SvelteMap<string, (point: [number, number]) => boolean>();

	function contexte(c: CoucheInscrite, { listee = false }: { listee?: boolean } = {}): Contexte {
		return {
			get map() {
				if (!map) throw new Error('Carte pas encore prête');
				return map;
			},
			avant: ancre(c.id),
			get zone() {
				return zone;
			},
			get parametres() {
				return parametres[c.id];
			},
			regler: (partiel) => regler(c.id, partiel as object),
			get dessinee() {
				return c.permanente || c.id === dessinee;
			},
			get listee() {
				return listee || rubriqueAVolet(couches, panneau)?.couche === c;
			},
			get ouvert() {
				return ouvert;
			},
			get commune() {
				return commune;
			},
			get fiche() {
				return propre?.fiche ?? null;
			},
			get communes() {
				return communes();
			},
			recouvert(point) {
				if (!map) return false;
				const calques = calquesAuDessus(map.getStyle().layers.map((l) => l.id), ancre(c.id));
				return calques.length > 0 && map.queryRenderedFeatures(point, { layers: calques }).length > 0;
			},
			reclamer(test) {
				if (test) reclamations.set(c.id, test);
				else reclamations.delete(c.id);
			},
			get estompee() {
				const d = dessinee;
				return !!d && d !== c.id && reclamations.has(d);
			},
			get sujet() {
				const d = dessinee;
				return d && d !== c.id && reclamations.has(d) ? d : null;
			},
			cede(point) {
				const d = dessinee;
				if (!d || d === c.id) return false;
				return reclamations.get(d)?.(point) ?? false;
			},
			ouvrir,
			fermer
		};
	}

	/* ---- Carte du socle ---- */

	/** La carte est prête : un calque vide par couche, dans l'ordre du registre, sous le repère du socle. */
	function carte(m: MlMap, sous: string) {
		for (const c of couches)
			m.addLayer({ id: ancre(c.id), type: 'background', layout: { visibility: 'none' } }, sous);
		map = m;
	}

	/**
	 * Position de l'appareil (« Autour de moi »), pour la visite. Une vue centrée sur elle la dirait à l'hébergeur au
	 * rechargement, et à qui reçoit le lien : elle n'entre pas dans l'adresse, même quand le visiteur ne change que le
	 * zoom. `null` : aucune, ou le visiteur a depuis choisi une adresse, qu'il a nommée.
	 */
	let position: Pick<Centre, 'lon' | 'lat'> | null = null;
	function positionPrivee(p: Pick<Centre, 'lon' | 'lat'> | null) {
		position = p;
	}

	/** Fin d'un déplacement de la carte ; ni une vue par défaut, ni la position de l'appareil n'entrent dans l'adresse. */
	function deplacement(z: Zone, c: Centre, parDefaut: boolean) {
		zone = z;
		centre = position && autourDe(position, c) ? null : c;
		vue = parDefaut ? null : centre;
	}

	/** La carte n'a pas pu s'afficher : les rubriques comptent et listent cette zone, et la vue de l'adresse reste. */
	function sansCarte(z: Zone) {
		zone = z;
	}

	/* ---- Adresse ---- */

	/**
	 * Synchronise l'état et l'adresse, dans les deux sens. À appeler pendant l'initialisation de la coquille.
	 * Les pages sont pré-générées sans paramètres : l'adresse de départ est lue après le premier rendu.
	 */
	function brancherAdresse(carte: () => VueCarte | undefined, estTelephone: () => boolean) {
		carteSocle = carte;
		telephone = estTelephone;
		/** Chemin et requête déjà reflétés par l'état ; `null` tant que l'adresse de départ n'a pas été lue. */
		let synchro: string | null = null;
		/**
		 * L'adresse a changé sous le registre : l'état la suit, et la carte bouge s'il le faut. Un élément qu'on
		 * n'a pas ouvert soi-même est localisé, pour corriger son chemin et, s'il le faut, le montrer.
		 */
		function suivre(params: Lecteur, initial: boolean) {
			const e = lireUrl(couches, params);
			const avant = suivi;
			const m = immobile ? null : mouvement(suivi, { fiche, vue: e.vue, ouvert: e.ouvert }, initial);
			immobile = false;
			const nouveau = e.ouvert !== null && !memeElement(suivi.ouvert, e.ouvert);
			suivi = { fiche, ouvert: e.ouvert };
			// L'adresse l'emporte sur ce qu'on attendait : la vue choisie pour un élément, et l'élément lui-même.
			nouveauChoix();
			appliquer(e);
			// Une carte qui ne bouge pas garde sa vue : l'adresse sera réécrite avec elle.
			if (m !== null || initial) vue = e.vue;
			if (m === 'canton') carteSocle()?.vueCanton();
			else if (m && typeof m === 'object' && 'aller' in m) carteSocle()?.aller(m.aller, !initial);
			else if (m && typeof m === 'object') cadrerFiche(m.cadrer, !initial);
			// Le suivant vers un sujet choisi depuis l'élément qu'il avait fermé : la fiche est cadrée, comme à l'aller,
			// et l'adresse ne garde pas le zoom de l'élément, même si l'on va plus loin avant la fin du vol.
			else if (m === null && !e.ouvert && fiche && memeElement(avant.ouvert, page.state.sujet?.ferme ?? null)) {
				vue = null;
				cadrerFiche(fiche, !initial);
			}
			if (nouveau) corriger(e.ouvert!, m === 'element', initial);
		}

		// La vue d'où l'on ouvre une fiche est celle où ramène sa fermeture.
		$effect(() => {
			const a = affichage;
			if (a !== 'fiche') origine = a;
		});

		// Une couche dessinée une fois garde sa `Carte` montée, pour le fondu quand une autre la remplace.
		$effect(() => {
			const d = dessinee;
			if (d) untrack(() => montees.add(d));
		});

		// Précédent ou suivant : la Recherche plein écran est refermée (son entrée n'est plus la courante).
		$effect(() => navigateur.surParcours(() => (recherche = false)));

		navigateur.apresNavigation(() => {
			if (synchro !== null) return;
			const { pathname, search } = navigateur.emplacement;
			synchro = pathname + search;
			suivre(new URLSearchParams(search), true);
			// L'état lu peut différer de l'adresse (une adresse à deux sujets, accordée) : l'écriture la réécrit.
			ecrites++;
		});

		/**
		 * Une écriture de l'adresse n'a pas encore abouti (`goto` résout l'adresse avant de l'écrire) : la suivante
		 * l'attend, puis `ecrites` relance l'effet avec l'état le plus récent.
		 */
		let enVol = false;
		let ecrites = $state(0);

		// État → adresse. Les déplacements, les réglages et l'onglet remplacent l'entrée courante ; l'ouverture d'un
		// élément, d'un volet ou d'une vue du téléphone en pousse une.
		$effect(() => {
			const q = requete;
			void ecrites;
			if (retenue) return;
			untrack(() => {
				if (enVol) return;
				const push = nouvelleEntree;
				nouvelleEntree = null;
				const { pathname, search } = navigateur.emplacement;
				if (synchro === null || navigations.enCours || q === search) return;
				// L'adresse a changé sous le registre (précédent, suivant) sans avoir encore été relue : l'adresse →
				// état la suit d'abord. Sans cela, le changement de chemin, dont dépend `requete`, réécrirait l'état
				// d'avant (l'élément qu'on vient de quitter) par-dessus l'adresse où l'on revient.
				if (pathname + search !== synchro) return;
				synchro = pathname + q;
				suivi = { fiche, ouvert };
				enVol = true;
				navigateur.goto(`${pathname}${q}`, {
					shallow: true,
					replace: !push,
					state: push ?? page.state
				}).finally(() => {
					enVol = false;
					ecrites++;
				});
			});
		});

		// Adresse → état : fiche ouverte ou fermée, précédent et suivant du navigateur, logo et lien « Carte ».
		$effect(() => {
			const url = page.shallow?.url ?? page.url;
			const cle = url.pathname + url.search;
			untrack(() => {
				if (synchro === null || cle === synchro) return;
				synchro = cle;
				suivre(url.searchParams, false);
			});
		});
	}

	return {
		couches,
		get zone() {
			return zone;
		},
		get map() {
			return map;
		},
		get ouvert() {
			return ouvert;
		},
		/** Commune dont la fiche est ouverte. */
		get commune() {
			return commune;
		},
		/** Fiche ouverte, commune ou propre ; `null` : la carte seule. */
		get fiche() {
			return fiche;
		},
		/** Fiche propre ouverte et la couche qui la déclare. */
		get propre() {
			return propre;
		},
		/** Adresse de la fiche ouverte sans l'élément ouvert, sur l'onglet de sa couche (fil d'Ariane) ; `null` sans fiche. */
		get adresseSansElement() {
			return fiche && `${cheminFiche(couches, fiche)}${ecrireUrl(couches, adresse(fiche, { ouvert: null }))}`;
		},
		/**
		 * Adresse d'une ligne du sommaire ou du lien de retour, que Cmd/Ctrl-clic ouvre dans un nouvel onglet : celle où
		 * mène un clic simple, qui choisit ce panneau (`panneau = id`). Écrite avec l'onglet ou la fiche propre d'avant,
		 * elle montrerait deux sujets, et la lecture l'accorderait à l'ancien.
		 */
		adressePanneau(id: string) {
			if (fermeLaFichePropre(id))
				return `${resolve('/(carte)')}${ecrireUrl(couches, adresse(null, { panneau: id, vue: null, ouvert: null }))}`;
			const s = sujetDuPanneau(id);
			// Un élément que la rubrique ferme emporte son zoom (`passerAuSujet`).
			const v = ouvert && !s.ouvert ? null : vue;
			const chemin = fiche ? cheminFiche(couches, fiche) : resolve('/(carte)');
			return `${chemin}${ecrireUrl(couches, adresse(fiche, { ...s, vue: v }))}`;
		},
		/** Titre du document quand une fiche est ouverte (`null` sinon). */
		get titre() {
			return titre;
		},
		/** Numéro du dernier choix du visiteur : il change à chacun d'eux. */
		get choix() {
			return choix;
		},
		/** Un choix fait hors du registre : une adresse, la position de l'appareil. */
		nouveauChoix,
		/** Message près de la recherche (« Aucun dossier n° … »), jusqu'à la prochaine ouverture. */
		get avis() {
			return avis;
		},
		oublierAvis: () => (avis = null),
		/** Le sommaire (`SOMMAIRE`) ou la rubrique ouverte ; en changer crée une entrée d'historique. */
		get panneau() {
			return panneau;
		},
		/**
		 * Une rubrique choisie avec une fiche commune ouverte fait passer la fiche sur l'onglet de sa couche, et ferme
		 * l'élément d'une autre couche (`choisirRubrique`) : la carte dessine ce que le visiteur vient de choisir. Le
		 * précédent du navigateur rouvre l'élément.
		 */
		set panneau(id: string) {
			if (id === panneau) return;
			// Revenir au sommaire ne choisit pas de sujet (ADR 0018) : l'élément demandé s'ouvre encore.
			if (id !== SOMMAIRE) nouveauChoix();
			// Une fiche propre (le Grand Conseil) ne montre pas d'autre sujet : une rubrique à volet la ferme, et la
			// carte revient au canton, dans une entrée que le précédent défait.
			if (fermeLaFichePropre(id)) {
				panneau = id;
				fermerLaFiche(true);
				return;
			}
			passerAuSujet(sujetDuPanneau(id));
		},
		/** La couche que la carte dessine, en plus de celles qui le sont toujours ; `null` au sommaire. */
		get dessinee() {
			return dessinee;
		},
		/** L'onglet montré dans la fiche commune ouverte (l'id de sa couche) ; `null` sans fiche commune. */
		get ongletCourant() {
			return ongletCourant;
		},
		/** Vue plein écran du téléphone ; en changer crée une entrée d'historique. */
		get affichage() {
			return affichage;
		},
		set affichage(a: Affichage) {
			montrer(a);
		},
		/** Recherche plein écran du téléphone ouverte : son entrée d'historique est la courante. */
		get recherche() {
			return recherche;
		},
		ouvrirRecherche,
		fermerRecherche,
		/**
		 * Onglet choisi dans la fiche commune ; `null` : le premier. En changer remplace l'adresse ; `choisirOnglet`,
		 * lui, fait suivre la rubrique ouverte, dans une nouvelle entrée.
		 */
		get onglet() {
			return onglet;
		},
		set onglet(id: string | null) {
			onglet = id;
		},
		choisirOnglet,
		/** La `Carte` de cette couche doit être montée (elle dessine, ou a dessiné, quelque chose). */
		montee: (id: string) => montees.has(id) || id === dessinee,
		ouvrir,
		fermer,
		fermerFiche,
		composant,
		compteur,
		contexte,
		carte,
		sansCarte,
		positionPrivee,
		deplacement,
		brancherAdresse
	};
}

export type Registre = ReturnType<typeof creerRegistre>;

/** Le registre de la coquille, pour les pages du groupe de la carte (titre de la fiche ouverte). */
export const [registreCourant, fournirRegistre] = createContext<Registre>();

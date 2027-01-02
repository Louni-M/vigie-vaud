import { untrack } from 'svelte';
import { causeEchec, creerClientCanton, ErreurApi, retenterUneFois, sql, type Entite, type Requete } from '#lib/api.js';
import { memoPromesse } from '#lib/chargement.js';
import { anneeDe, jourDe, jourExiste } from '#lib/dates.js';
import { maintenant as heureActuelle } from '#lib/horloge.svelte.js';
import { inscrireEtat, type CauseEchec, type EtatSourceExecution } from '#lib/fraicheur.js';
import { getRattachement, type Rattachement } from '#lib/socle/communes.js';
import { masquerNoms, nettoyer } from '#lib/masquage.js';
import { source } from '#lib/sources.js';
import { typographier } from '#lib/almanach/typographie.js';
import type { Commune, Dossier, PointHisto, Statut, Zone } from '#lib/types.js';
import type { EtatCompte } from '#lib/registre/types.js';
import { couchePermis } from './index.js';

/**
 * Module de données de la couche Permis, partagé par ses composants : dossiers CAMAC lus en direct sur
 * le WMS du canton depuis le navigateur (`api.ts`). Les conversions reprennent `normalize` du script de la version
 * hébergée (étiquette `chantiers-hebergee`).
 */

type Fetch = typeof fetch;

/** « Source : … », l'espace insécable devant les deux-points, le nom de la source (sources.json) typographié. */
export const SOURCE = `Source\u00a0: ${typographier(source('camac-permis').attribution.texte)}, consultées en direct`;

/* ---- Conversion CAMAC → Dossier (privée) ---- */

const STATUT: Record<string, Statut> = {
	'Enquête publique en cours': 'enquete',
	'Procédure en cours': 'procedure',
	'Permis délivré': 'delivre',
	Réalisé: 'realise',
	'Abandonné/refusé': 'abandonne'
};
const ETAT = Object.fromEntries(Object.entries(STATUT).map(([k, v]) => [v, k])) as Record<Statut, string>;

const NATURE: Record<string, string> = {
	'Construction nouvelle': 'construction',
	Transformation: 'transformation',
	'Transformation(s)': 'transformation',
	Adjonction: 'adjonction',
	Agrandissement: 'agrandissement',
	'Changement ou nouvelle destination des locaux': 'changement',
	'Reconstruction après démolition': 'reconstruction',
	'Reconstruction après incendie': 'reconstruction_incendie',
	'Rénovation totale': 'renovation',
	'Démolition totale': 'demolition',
	'Démolition partielle': 'demolition_partielle'
};

/** Année de début d'enquête, en SQL : DATE_ENQUETE vaut toujours « Du jj.mm.aaaa au … ». */
const ANNEE_SQL = 'SUBSTRING(DATE_ENQUETE FROM 10 FOR 4)';
/** Comme dans la version hébergée : les « procédures en cours » plus anciennes ne sont jamais clôturées dans la couche. */
const ANNEES_PROCEDURE_EN_COURS = 3;

/**
 * « 17.01.2026 » ou « 17/01/2026 » → « 2026-01-17 », dans l'ordre du texte ; `undefined` à la place d'un jour qui
 * n'existe pas (« 31.02.2027 »), plutôt que le jour où `Date` le reporterait.
 */
const DATE_RE = /(\d{2})[./](\d{2})[./](\d{4})/g;
function dates(s: unknown): (string | undefined)[] {
	return [...String(s ?? '').matchAll(DATE_RE)]
		.map((m) => `${m[3]}-${m[2]}-${m[1]}`)
		.map((jour) => (jourExiste(jour) ? jour : undefined));
}

const texte = (v: unknown) => (v == null || v === '' ? undefined : String(v));
const statutDe = (etat: unknown) => STATUT[String(etat ?? '')] ?? 'autre';
const natureDe = (n: unknown) => NATURE[String(n ?? '')] ?? 'autre';

function versPoint({ attributes: a, geometry: g }: Entite): PointHisto {
	const [debut, fin] = dates(a.DATE_ENQUETE);
	return {
		id: Number(a.NO_CAMAC),
		statut: statutDe(a.ETAT),
		nature: natureDe(a.NATURE),
		debut,
		fin,
		lon: g.x,
		lat: g.y
	};
}

function versDossier(e: Entite, r: Rattachement): Dossier {
	const a = e.attributes;
	const p = versPoint(e);
	const c = r.communeDe(p.lon, p.lat);
	const d: Dossier = {
		...p,
		fao: texte(a.NO_FAO),
		description: texte(masquerNoms(nettoyer(texte(a.DESCRIPTION)))),
		decision: texte(a.DECISION_COMMUNALE),
		date_decision: dates(a.DATE_DECISION)[0],
		url: texte(a.URL),
		bfs: c.bfs,
		commune: c.nom,
		slug: c.slug
	};
	for (const k of Object.keys(d) as (keyof Dossier)[]) if (d[k] === undefined) delete d[k];
	return d;
}

/** N° au plus par requête de fiches. */
const LOT = 300;

/* ---- Module de données ---- */

export interface DonneesPermis {
	/**
	 * Dossiers en cours au jour qu'il est (vide tant qu'ils ne sont pas chargés), par n° croissant : une procédure qui
	 * passe ses trois ans pendant la visite en sort, sans relecture.
	 */
	readonly actifs: Dossier[];
	/** Les dossiers en cours ont été lus : une liste vide est alors un fait, plus une attente. */
	readonly actifsLus: boolean;
	/**
	 * Charge les dossiers en cours, une seule fois par visite. Un échec est retenté une fois au bout d'environ 5 s,
	 * puis la source passe en erreur ; un nouvel appel recommence.
	 */
	chargerActifs(): Promise<Dossier[]>;
	/** Points légers de l'historique déjà chargés, toutes années confondues (dossiers en cours compris). */
	readonly histo: PointHisto[];
	/** Des années de l'historique sont en cours de chargement. */
	readonly histoChargement: boolean;
	/** Une année au moins n'a pas pu être chargée au dernier appel de `chargerHisto` : historique partiel. */
	readonly histoEchec: boolean;
	/** Charge l'historique de l'année en cours jusqu'à `depuis`, sans redemander les années déjà obtenues. */
	chargerHisto(depuis: number): Promise<void>;
	/** Fiche complète d'un dossier, ou `undefined` si le canton ne la connaît pas. */
	fiche(id: number): Promise<Dossier | undefined>;
	/**
	 * Fiches complètes des n° demandés, dans le même ordre (n° inconnus omis) : déjà en mémoire,
	 * ou chargées par lots de 300 n°. `signal` interrompu : rejette, mais les fiches obtenues restent en mémoire.
	 */
	fiches(ids: number[], signal?: AbortSignal): Promise<Dossier[]>;
	/**
	 * Chiffres d'une commune, calculés dans le navigateur sur les points de son emprise,
	 * rattachés à la commune comme sur la carte : chiffres et listes concordent.
	 */
	chiffres(commune: Commune): Promise<ChiffresCommune>;
	/** État de la source CAMAC : heure de la dernière consultation réussie, échec, nouvel essai. */
	readonly source: EtatSourceExecution;
}

export interface ChiffresCommune {
	statuts: Record<Statut, number>;
	parAnnee: Record<string, number>;
	/** Dossiers hors dossiers en cours au jour qu'il est, publication la plus récente d'abord. */
	readonly historique: PointHisto[];
}

/** Marge autour de l'emprise : dossiers sur un lac, rattachés à la commune riveraine la plus proche. */
const MARGE = 0.01;

export interface Options {
	/** `fetch` du navigateur, pour le service du canton et les fichiers des communes. */
	fetch: Fetch;
	/** Horloge : « dossiers en cours » et année courante en dépendent ; par défaut celle du site. */
	maintenant?: () => Date;
}

/** Le fichier des limites des communes n'a pas pu être lu, alors que le canton a pu répondre. */
class EchecLimites extends Error {
	constructor(cause: unknown) {
		super(cause instanceof Error ? cause.message : String(cause), { cause });
		this.name = 'EchecLimites';
	}
}

export function creerDonneesPermis({ fetch: f, maintenant = heureActuelle }: Options): DonneesPermis {
	/* ---- État de la source : chaque réponse du canton date la consultation (pas une réponse tirée du cache). ---- */

	/** L'heure d'une lecture, sans que l'effet qui la demande suive l'horloge. */
	const aCetteHeure = () => untrack(maintenant);

	let derniere = $state.raw<Date | null>(null);
	/** Nombre de réponses du canton : une lecture qui n'en a fait arriver aucune n'a rien prouvé de la source. */
	let reponses = 0;
	const canton = creerClientCanton(async (entree, init) => {
		const r = await f(entree, init);
		if (r.ok) {
			derniere = aCetteHeure();
			reponses++;
		}
		return r;
	});

	/** L'échec du canton, et celui du fichier des limites : chacun n'est levé que par sa propre réussite. */
	let erreurCanton = $state<CauseEchec | null>(null);
	let erreurLimites = $state<CauseEchec | null>(null);
	const erreur = $derived(erreurCanton ?? erreurLimites);
	/**
	 * Une lecture de la source, quel que soit l'usage (dossiers en cours, chiffres d'une commune, fiche d'un lien,
	 * année d'historique) : son échec met la source en erreur ou hors ligne, sa réussite la rétablit. Une réussite tirée
	 * du cache ne dit rien du canton et laisse l'erreur.
	 */
	async function suivie<T>(lire: () => Promise<T>): Promise<T> {
		const avant = reponses;
		try {
			const r = await lire();
			if (reponses !== avant) {
				erreurCanton = null;
				// Le canton répond : on n'est plus hors ligne, mais les limites manquent toujours.
				if (erreurLimites) erreurLimites = 'limites';
			}
			return r;
		} catch (e) {
			const cause = causeEchec(e);
			if (e instanceof EchecLimites) erreurLimites = cause === 'hors_ligne' ? cause : 'limites';
			else erreurCanton = cause;
			throw e;
		}
	}
	/**
	 * Un chargement principal de la source (dossiers en cours, chiffres d'une commune) : un échec est retenté une
	 * seule fois, au bout d'environ 5 s, avant de mettre la source en erreur.
	 */
	const charge = <T>(g: () => Promise<T>): Promise<T> => suivie(() => retenterUneFois(g));

	/** Les limites des communes, un fichier du site : leur échec n'est pas celui du canton. */
	const rattachement = (): Promise<Rattachement> =>
		getRattachement(f).then(
			(r) => {
				erreurLimites = null;
				return r;
			},
			(e: unknown) => {
				throw new EchecLimites(e);
			}
		);

	async function dossiers(q: Requete): Promise<Dossier[]> {
		const [entites, r] = await Promise.all([canton.chercher(q), rattachement()]);
		return entites.map((e) => versDossier(e, r));
	}

	/* ---- Dossiers en cours ---- */

	/** L'année qu'il est à Lausanne. */
	const cetteAnnee = () => anneeDe(aCetteHeure());
	/**
	 * Date de début d'enquête au-delà de laquelle une « procédure en cours » compte comme en cours : le même jour, à
	 * Lausanne, trois ans plus tôt.
	 */
	const limiteProcedure = (d: Date) => `${anneeDe(d) - ANNEES_PROCEDURE_EN_COURS}${jourDe(d).slice(4)}`;
	/** La limite au jour qu'il est : une chaîne, pour que les listes ne soient refaites qu'au changement de jour. */
	const limite = $derived(limiteProcedure(maintenant()));
	const estEnCours = (d: PointHisto) => d.statut === 'enquete' || (d.statut === 'procedure' && (d.debut ?? '') >= limite);
	/** Dossiers en cours, au plus près côté serveur (année seulement) ; le jour exact est filtré ensuite. */
	const enCoursSql = (limite: string) =>
		`(ETAT = ${sql(ETAT.enquete)} OR (ETAT = ${sql(ETAT.procedure)} AND ${ANNEE_SQL} >= '${limite.slice(0, 4)}'))`;

	/** La réponse du canton, procédures trop anciennes comprises ; `null` avant la première lecture réussie. */
	let lus = $state.raw<Dossier[] | null>(null);
	const actifs = $derived((lus ?? []).filter(estEnCours));
	/** Le chargement des dossiers en cours, une fois par visite s'il réussit ; un échec est redemandé. */
	const chargementActifs = memoPromesse<void>();
	/**
	 * Les dossiers en cours, jamais vides : le canton en compte toujours des centaines, et le WMS rend une réponse vide,
	 * sans erreur, quand il refuse la clause (un champ renommé). Vide, la lecture échoue donc, plutôt que de laisser
	 * le compte de la rubrique en chargement.
	 */
	const enCours = () =>
		dossiers({
			where: enCoursSql(limiteProcedure(aCetteHeure())),
			siVide: 'Le service du canton n’a rendu aucun dossier en cours.'
		});
	const chargerActifs = (): Promise<Dossier[]> =>
		chargementActifs(undefined, () =>
			charge(enCours).then((ds) => {
				retenir(ds);
				lus = ds.sort((a, b) => a.id - b.id);
				return actifs;
			})
		);

	/* ---- Fiches : à l'unité, ou par lots pour les listes. ---- */

	const cache = new Map<number, Dossier>();
	/** Garde en mémoire des fiches déjà obtenues (dossiers en cours). */
	function retenir(ds: Dossier[]) {
		for (const d of ds) cache.set(d.id, d);
	}

	async function fiches(ids: number[], signal?: AbortSignal): Promise<Dossier[]> {
		const manquants = [...new Set(ids)].filter((id) => !cache.has(id) && Number.isInteger(id));
		const lots: number[][] = [];
		for (let i = 0; i < manquants.length; i += LOT) lots.push(manquants.slice(i, i + LOT));
		if (lots.length)
			await suivie(() =>
				Promise.all(lots.map(async (lot) => retenir(await dossiers({ where: `NO_CAMAC IN (${lot.join(',')})` }))))
			);
		signal?.throwIfAborted();
		return ids.flatMap((id) => cache.get(id) ?? []);
	}

	async function fiche(id: number): Promise<Dossier | undefined> {
		if (!cache.has(id)) await fiches([id]);
		return cache.get(id);
	}

	/*
	 * Historique de la carte : points lus une année à la fois, de l'année en cours jusqu'à
	 * « depuis ». Les fiches complètes ne sont chargées que pour les dossiers listés.
	 */

	let histo = $state.raw<PointHisto[]>([]);
	let histoEnCours = $state(0);
	let histoEchec = $state(false);
	const anneesDemandees = new Set<number>();
	/** La première année demandée au dernier appel : « Réessayer » reprend les années manquées jusqu'à elle. */
	let dernierDepuis: number | null = null;

	function chargerHisto(depuis: number): Promise<void> {
		histoEchec = false;
		dernierDepuis = depuis;
		const chargements: Promise<void>[] = [];
		const courante = cetteAnnee();
		for (let a = courante; a >= depuis; a--) {
			if (anneesDemandees.has(a)) continue;
			anneesDemandees.add(a);
			histoEnCours++;
			chargements.push(
				canton
					// Une année passée compte des milliers de dossiers : vide, sa lecture a échoué. L'année en cours peut
					// encore n'en compter aucun, les premiers jours de janvier.
					.chercher({
						where: `${ANNEE_SQL} = '${a}'`,
						siVide: a < courante ? `Aucun dossier rendu pour ${a}.` : undefined
					})
					.then(
						(es) => void (histo = histo.concat(es.map(versPoint))),
						(e: unknown) => {
							anneesDemandees.delete(a);
							histoEchec = true;
							throw e;
						}
					)
					.finally(() => histoEnCours--)
			);
		}
		if (!chargements.length) return Promise.resolve();
		// L'état de la source attend la fin de toutes les années : une seule manquée la met en erreur.
		return suivie(async () => {
			const echec = (await Promise.allSettled(chargements)).find((r) => r.status === 'rejected');
			if (echec) throw echec.reason;
		}).catch(() => {});
	}

	/* ---- Chiffres d'une commune ---- */

	async function chiffres(c: Commune): Promise<ChiffresCommune> {
		const [w, s, e, n] = c.bbox;
		// Toute commune vaudoise a des dossiers depuis 1999 : n'en avoir aucun est une panne, pas un zéro.
		const siVide = 'Le service du canton n’a rendu aucun dossier pour cette commune.';
		const q: Requete = { where: '1=1', enveloppe: [w - MARGE, s - MARGE, e + MARGE, n + MARGE], siVide };
		const points = await charge(async () => {
			const [entites, r] = await Promise.all([canton.chercher(q), rattachement()]);
			const ici = entites.map(versPoint).filter((p) => r.communeDe(p.lon, p.lat).slug === c.slug);
			if (ici.length) return ici;
			// La réponse n'avait que des dossiers voisins, pris dans la marge : la garder rendrait « Réessayer » sans effet.
			canton.oublier(q);
			throw new ErreurApi(siVide);
		});
		const statuts = { enquete: 0, procedure: 0, delivre: 0, realise: 0, abandonne: 0, autre: 0 };
		const parAnnee: Record<string, number> = {};
		for (const p of points) {
			statuts[p.statut]++;
			if (p.debut) parAnnee[p.debut.slice(0, 4)] = (parAnnee[p.debut.slice(0, 4)] ?? 0) + 1;
		}
		points.sort(parPublication);
		return {
			statuts,
			parAnnee,
			// La même limite que les dossiers en cours, au même jour : un dossier est dans une liste ou dans l'autre.
			get historique() {
				return points.filter((p) => !estEnCours(p));
			}
		};
	}

	return {
		get actifs() {
			return actifs;
		},
		get actifsLus() {
			return lus !== null;
		},
		chargerActifs,
		get histo() {
			return histo;
		},
		get histoChargement() {
			return histoEnCours > 0;
		},
		get histoEchec() {
			return histoEchec;
		},
		chargerHisto,
		fiche,
		fiches,
		chiffres,
		source: {
			get derniere() {
				return derniere;
			},
			get erreur() {
				return erreur;
			},
			/**
			 * Lève l'erreur, ce qui fait recharger les composants qui l'affichaient, et recharge les dossiers en
			 * cours s'ils manquent (avec, de nouveau, une seule nouvelle tentative automatique), puis les années
			 * d'historique manquées.
			 */
			recharger() {
				erreurCanton = erreurLimites = null;
				chargerActifs().catch(() => {});
				if (histoEchec && dernierDepuis !== null) void chargerHisto(dernierDepuis);
			}
		}
	};
}

export type { Zone };

/** Ordre de la liste : publication la plus récente d'abord, ou fin d'enquête la plus proche. */
export type Tri = 'recent' | 'fin';

/** Réglages de la couche Permis, tels que les porte l'URL. */
export interface Parametres {
	/** Statuts affichés, parmi ceux proposés (en cours, ou tous avec l'historique). */
	statuts: Statut[];
	/** Nature des travaux ; vide : toutes. */
	nature: string;
	historique: boolean;
	/** Première année de l'historique affiché. */
	depuis: number;
	tri: Tri;
}

/** Publication (début d'enquête) la plus récente d'abord. */
const parPublication = (a: PointHisto, b: PointHisto) => (b.debut ?? '').localeCompare(a.debut ?? '') || b.id - a.id;

/**
 * Dossiers de la zone visible qui passent les filtres, dans l'ordre de la liste.
 * Fonction pure : `dossiers` est d'ordinaire le module de données lui-même.
 */
export function visibles(
	zone: Zone | null,
	parametres: Parametres,
	dossiers: { actifs: Dossier[]; histo: PointHisto[] }
): (Dossier | PointHisto)[] {
	if (!zone) return [];
	const [w, s, e, n] = zone;
	const { statuts, nature } = parametres;
	const garde = (d: PointHisto) =>
		d.lon >= w && d.lon <= e && d.lat >= s && d.lat <= n &&
		statuts.includes(d.statut) && (!nature || d.nature === nature);
	const liste: (Dossier | PointHisto)[] = dossiers.actifs.filter(garde);
	// Comme sur la carte : l'historique est filtré par année, pas les dossiers en cours.
	if (parametres.historique) {
		const idsActifs = new Set(dossiers.actifs.map((d) => d.id));
		for (const d of dossiers.histo)
			if (!idsActifs.has(d.id) && annee(d) >= parametres.depuis && garde(d)) liste.push(d);
	}
	return liste.sort(parametres.tri === 'fin' ? parFin : parPublication);
}

/** Les réglages de la couche quand l'adresse n'en dit rien : ceux du compte de sa rubrique. */
const PAR_DEFAUT = couchePermis.codec!.lire(new URLSearchParams());

/**
 * Le nombre de la rubrique Permis de construire : les dossiers de la zone que montre la liste avec les réglages par
 * défaut, quels que soient ceux de l'adresse. Comme la liste, il attend les dossiers en cours, et il est indisponible
 * quand leur lecture a échoué ; une fois qu'ils sont lus, même s'il n'y en a aucun, l'échec d'une autre lecture (une
 * fiche, une année) n'y change rien.
 */
export function comptePermis(
	donnees: Pick<DonneesPermis, 'actifs' | 'actifsLus' | 'histo'> & { source: Pick<EtatSourceExecution, 'erreur'> },
	zone: Zone | null
): EtatCompte {
	if (!donnees.actifsLus) return { etat: donnees.source.erreur ? 'indisponible' : 'chargement' };
	return { etat: 'nombre', nombre: visibles(zone, PAR_DEFAUT, donnees).length };
}

/** Enquêtes en cours d'abord, la plus proche de sa fin en tête ; ensuite par publication. */
const parFin = (a: PointHisto, b: PointHisto) =>
	Number(b.statut === 'enquete') - Number(a.statut === 'enquete') ||
	(a.statut === 'enquete' ? (a.fin ?? '').localeCompare(b.fin ?? '') : 0) ||
	parPublication(a, b);

const annee = (d: PointHisto) => Number(d.debut?.slice(0, 4) ?? 0);

/** Le module de données de la couche Permis, créé une seule fois et partagé par la carte et les pages. */
export const permis = creerDonneesPermis({ fetch: (entree, init) => fetch(entree, init) });
inscrireEtat('camac-permis', permis.source);

/**
 * La carte et le volet ont chacun besoin de l'historique, même quand l'autre n'est pas monté.
 * On attend que le curseur s'arrête. Les années déjà demandées sont partagées par `chargerHisto`.
 */
export function suivreHistorique(depuis: () => number | null) {
	const premiere = $derived(depuis());
	const courante = $derived(anneeDe(heureActuelle()));
	$effect(() => {
		const annee = premiere;
		if (annee === null) return;
		// Le 1er janvier, la nouvelle année manque à l'historique déjà chargé.
		void courante;
		const t = setTimeout(() => permis.chargerHisto(annee), 250);
		return () => clearTimeout(t);
	});
}

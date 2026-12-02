/**
 * Une feuille du panneau sort en bulle : une révélation circulaire (`clip-path: circle()`) part de la ligne de sa
 * rubrique au sommaire et grandit jusqu'au coin le plus éloigné de la feuille, avec un léger rebond d'échelle. La
 * nouvelle feuille recouvre l'ancienne, qui se replie dessous jusqu'à sa taille. Revenir au sommaire fait rentrer la
 * feuille de la rubrique dans sa ligne, le sommaire déjà affiché dessous. Sans sommaire dans la page (passage d'une
 * rubrique à une autre), la bulle part du coin en haut à gauche de la feuille.
 *
 * Le cercle est recalculé à chaque image, d'après la taille de la feuille et la place de la ligne à cet instant : les
 * données que lit le Volet d'une couche (l'index des conseils) arrivent pendant la transition et font grandir la
 * feuille. Le module du Volet, lui, est déjà chargé : la feuille ne s'ouvre qu'ensuite (`panneauAffiche`, dans la mise
 * en page de la carte). Un rayon fixé au départ s'arrête avant le bas de la feuille, et le reste apparaît d'un coup à la
 * fin ; gonflé d'avance (jusqu'au bas de la carte), il découvre toute la feuille dans le premier tiers, et le navigateur
 * de Claude Desktop, à 30 images par seconde, n'en montre que six à-coups. Pour la même raison, la feuille animée fait
 * défiler elle-même son contenu : sa taille est celle de sa partie visible.
 *
 * Pas de View Transitions API : elle photographierait toute la page, carte MapLibre comprise, et figerait la carte
 * pendant l'animation. Une transition Svelte ne touche que la feuille.
 */
import { backOut, cubicIn, cubicInOut, sineOut } from 'svelte/easing';
import type { TransitionConfig } from 'svelte/transition';

/** Durée de l'ouverture, et du repli de l'ancienne feuille sous la nouvelle bulle (ms). */
export const DUREE_BULLE = 600;
/** Durée de la fermeture, la bulle qui rentre dans la ligne de sa rubrique (ms). */
const DUREE_FERMETURE = 300;
/** Marge (px) entre le centre de la bulle et le haut ou le bas de la feuille. */
const MARGE = 28;

export interface Taille {
	largeur: number;
	hauteur: number;
}

/** D'où part la bulle, dans le repère de la feuille : le centre de la ligne de la rubrique, et son rayon de départ. */
export interface Origine {
	x: number;
	y: number;
	rayon: number;
}

/** Le cercle de la bulle dans le repère de la feuille : son centre, son rayon de départ et son rayon final. */
export interface Cercle {
	x: number;
	y: number;
	r0: number;
	r1: number;
}

/**
 * Le cercle de la bulle d'une feuille : centré sur la ligne de sa rubrique, ramenée dans la hauteur de la feuille
 * quand elle est hors de sa partie visible, et assez grand à la fin pour couvrir le coin le plus éloigné. Sans ligne,
 * il part du coin en haut à gauche, d'un rayon nul.
 */
export function cercleDeBulle(feuille: Taille, origine: Origine | null): Cercle {
	const x = origine?.x ?? 0;
	const y = origine ? Math.min(Math.max(origine.y, MARGE), Math.max(MARGE, feuille.hauteur - MARGE)) : 0;
	const coins = [
		[0, 0],
		[feuille.largeur, 0],
		[0, feuille.hauteur],
		[feuille.largeur, feuille.hauteur]
	];
	const r1 = Math.max(...coins.map(([cx, cy]) => Math.hypot(cx - x, cy - y)));
	return { x, y, r0: origine?.rayon ?? 0, r1 };
}

/**
 * Rayon de la bulle à l'instant `t` (0 à 1). L'aire découverte croît comme le carré du rayon : l'accélération porte
 * sur l'aire, qui progresse ainsi régulièrement, sans image qui en découvre beaucoup plus que les autres.
 */
export const rayonDeBulle = (t: number, { r0, r1 }: Cercle) => Math.sqrt(r0 ** 2 + (r1 ** 2 - r0 ** 2) * sineOut(t));

/**
 * Repli de l'ancienne feuille sous la nouvelle bulle, à l'avancement `u` (0 à 1) : ce qu'on retire à sa droite et en
 * bas pour qu'elle finisse à la taille de la nouvelle. Sans repli, le bas d'une grande feuille (le sommaire, Permis)
 * restait visible sous une petite et disparaissait d'un coup quand on la retirait. Le repli finit un peu avant la fin,
 * quand la bulle a recouvert le haut de la feuille.
 */
export function repliSousLaBulle(u: number, ancienne: Taille, neuve: Taille | null): { droite: number; bas: number } {
	if (!neuve) return { droite: 0, bas: 0 };
	const e = cubicInOut(Math.min(1, Math.max(0, u) / 0.85));
	return {
		droite: Math.max(0, ancienne.largeur - neuve.largeur) * e,
		bas: Math.max(0, ancienne.hauteur - neuve.hauteur) * e
	};
}

/**
 * Avancement de l'ouverture d'après le temps brut de la transition. Monter le Volet d'une couche (la liste des Permis)
 * peut retarder la première image : l'horloge de la transition a déjà avancé, et la bulle partirait d'un bond.
 * L'avancement repart donc de la première image peinte. Svelte appelle d'abord la transition à 0, avant même de la
 * lancer : cet appel ne compte pas comme une image.
 */
export function avancementDeBulle(): (brut: number) => number {
	let premiere: number | null = null;
	return (brut) => {
		if (brut >= 1) return 1;
		if (brut <= 0) return 0;
		premiere ??= brut;
		return (brut - premiere) / (1 - premiere);
	};
}

const reduit = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fondu = (t: number) => `opacity: ${t}`;

/** La ligne de la rubrique au sommaire, quand il est dans la page (il sort, ou il entre dessous). */
const ligneDe = (id: string) => document.querySelector<HTMLElement>(`.sommaire [data-rubrique="${id}"]`);

/** Taille de mise en page de la feuille, sans l'échelle de l'animation. */
const tailleDe = (node: HTMLElement): Taille => ({ largeur: node.offsetWidth, hauteur: node.offsetHeight });

/** Le cercle de la bulle à cet instant, d'après la place de la ligne de la rubrique et la taille de la feuille. */
function cercleActuel(node: HTMLElement, id: string): Cercle {
	const taille = tailleDe(node);
	const f = node.getBoundingClientRect();
	const echelle = taille.largeur ? f.width / taille.largeur : 1;
	const l = ligneDe(id)?.getBoundingClientRect();
	const origine = l && {
		x: (l.left + l.width / 2 - f.left) / echelle,
		y: (l.top + l.height / 2 - f.top) / echelle,
		rayon: l.height / 2
	};
	return cercleDeBulle(taille, origine ?? null);
}

function poser(node: HTMLElement, { x, y }: Cercle, rayon: number, echelle: number) {
	node.style.clipPath = `circle(${rayon}px at ${x}px ${y}px)`;
	node.style.transform = `scale(${echelle})`;
	node.style.transformOrigin = `${x}px ${y}px`;
}

/** Retire de la feuille ce que la bulle et le repli y ont posé. */
const effacer = (node: HTMLElement) =>
	Object.assign(node.style, { clipPath: '', transform: '', transformOrigin: '', zIndex: '' });

/** Où en était une ouverture interrompue : la part du rayon final atteinte, et l'échelle. */
interface Ouverture {
	part: number;
	echelle: number;
}

/**
 * L'ouverture en cours de chaque feuille, et de quoi l'arrêter. Avec `in:` et `out:` séparés, Svelte n'arrête pas
 * l'entrée quand la feuille sort, et ne la termine pas quand une nouvelle entrée l'interrompt : sans arrêt, elle
 * continuerait d'écrire son cercle pendant la sortie, puis effacerait tout à la fin, et son liseré resterait.
 */
const ouvertures = new WeakMap<HTMLElement, () => Ouverture>();

/** Le nombre d'entrées de chaque feuille : une sortie s'arrête dès que la feuille est entrée de nouveau. */
const entrees = new WeakMap<HTMLElement, number>();

/** La feuille entre : ce qu'une sortie interrompue y a laissé (repli, niveau) est retiré. */
function entrer(node: HTMLElement) {
	entrees.set(node, (entrees.get(node) ?? 0) + 1);
	arreterOuverture(node);
	effacer(node);
}

function arreterOuverture(node: HTMLElement): Ouverture | null {
	const arreter = ouvertures.get(node);
	ouvertures.delete(node);
	return arreter?.() ?? null;
}

/**
 * Entrée d'une rubrique : la bulle grandit depuis la ligne de la rubrique, au-dessus de toute feuille encore affichée
 * (passée dessous par sa sortie).
 */
export function bulleEntree(node: HTMLElement, { id }: { id: string }): TransitionConfig {
	entrer(node);
	if (reduit()) return { duration: 120, css: fondu };
	// Le bord de la bulle : un disque de même rayon, ombré vers l'intérieur. Le clip-path coupe tout ce qui dépasse :
	// il ne reste qu'un liseré juste à l'intérieur du cercle, visible là où il passe sur l'ancienne feuille. Le disque
	// est bien plus grand que la feuille : un cadre à la taille de sa partie visible le coupe, sans quoi la feuille, qui
	// défile, prendrait des barres de défilement pendant l'ouverture.
	const cadre = document.createElement('div');
	Object.assign(cadre.style, {
		position: 'absolute',
		left: '0px',
		overflow: 'hidden',
		pointerEvents: 'none',
		zIndex: '1'
	});
	const bord = document.createElement('div');
	Object.assign(bord.style, {
		position: 'absolute',
		borderRadius: '50%',
		boxShadow: 'inset 0 0 0 1.5px rgb(0 0 0 / 0.10), inset 0 0 22px 2px rgb(0 0 0 / 0.20)'
	});
	cadre.append(bord);
	node.append(cadre);
	// Avant la première image : la feuille ne doit pas apparaître entière un instant.
	const depart = cercleActuel(node, id);
	poser(node, depart, depart.r0, 0.9);
	const avancement = avancementDeBulle();
	let ouverture: Ouverture = { part: 0, echelle: 0.9 };
	let arretee = false;
	// La sortie reprend le cercle là où il en est.
	ouvertures.set(node, () => {
		arretee = true;
		cadre.remove();
		return ouverture;
	});
	return {
		duration: DUREE_BULLE,
		tick: (brut) => {
			if (arretee) return;
			const t = avancement(brut);
			const c = cercleActuel(node, id);
			const r = rayonDeBulle(t, c);
			ouverture = { part: c.r1 > c.r0 ? (r - c.r0) / (c.r1 - c.r0) : 1, echelle: 0.9 + 0.1 * backOut(t) };
			poser(node, c, r, ouverture.echelle);
			// Le cadre suit la partie visible de la feuille, qui a pu défiler (une feuille rouverte garde son défilement).
			Object.assign(cadre.style, {
				top: `${node.scrollTop}px`,
				width: `${node.clientWidth}px`,
				height: `${node.clientHeight}px`
			});
			Object.assign(bord.style, { left: `${c.x - r}px`, top: `${c.y - r}px`, width: `${2 * r}px`, height: `${2 * r}px` });
			// Le liseré s'efface sur la fin, quand le cercle a presque couvert la feuille.
			bord.style.opacity = String(Math.min(1, (1 - t) * 3));
			if (t === 1) {
				ouvertures.delete(node);
				cadre.remove();
				effacer(node);
			}
		}
	};
}

/**
 * Entrée du sommaire : il est déjà là, sans animation, sous la feuille de la rubrique qui rentre dans sa ligne.
 * Revenu pendant son repli, il reprend sa taille.
 */
export function entreeDessous(node: HTMLElement): TransitionConfig {
	entrer(node);
	node.style.zIndex = '2';
	return {};
}

/**
 * La nouvelle feuille, sous laquelle l'ancienne se replie : une autre feuille du même parent qui n'est pas en train de
 * sortir (Svelte rend `inert` un élément qui sort). Après deux changements rapides, une feuille qui sort encore est là
 * aussi.
 */
export function feuilleNeuve(node: HTMLElement): HTMLElement | undefined {
	return [...(node.parentElement?.children ?? [])].find(
		(e): e is HTMLElement => e !== node && e.classList.contains('feuille') && !(e as HTMLElement).inert
	);
}

/**
 * Sortie : si une rubrique remplace la feuille (`ouvert()` n'est pas nul), elle se replie sous la nouvelle bulle ;
 * sinon, ou si son ouverture n'était pas finie, elle rentre dans la ligne de sa rubrique depuis là où elle en est. En
 * sortie, Svelte fait aller `t` de 1 à 0. La configuration est rendue par une fonction : Svelte garde celle d'une
 * sortie interrompue (la feuille rouverte) pour la sortie suivante, et une fonction est rappelée à chaque sortie, une
 * fois la nouvelle feuille montée.
 *
 * Rouverte pendant sa sortie, la feuille entre de nouveau, puis Svelte remet la sortie à son début (`reset`, un dernier
 * appel à `t` = 1) : la sortie n'écrit plus rien dès que la feuille est entrée, sans quoi elle apparaîtrait entière, ou
 * repliée, le temps d'une image.
 */
export function bulleSortie(
	node: HTMLElement,
	{ id, ouvert }: { id: string; ouvert: () => string | null }
): () => TransitionConfig {
	return () => {
		const interrompue = arreterOuverture(node);
		const remplace = ouvert() !== null;
		// Sous la nouvelle feuille.
		if (remplace) node.style.zIndex = '2';
		if (reduit()) return { duration: 120, css: fondu };
		const entree = entrees.get(node);
		const rouverte = () => entrees.get(node) !== entree;
		if (remplace && !interrompue) {
			return {
				duration: DUREE_BULLE,
				tick: (t) => {
					if (rouverte()) return;
					const n = feuilleNeuve(node);
					const { droite, bas } = repliSousLaBulle(1 - t, tailleDe(node), n ? tailleDe(n) : null);
					node.style.clipPath = `inset(0px ${droite}px ${bas}px 0px)`;
				}
			};
		}
		const { part, echelle } = interrompue ?? { part: 1, echelle: 1 };
		return {
			duration: DUREE_FERMETURE,
			tick: (t) => {
				if (rouverte()) return;
				const c = cercleActuel(node, id);
				poser(node, c, c.r0 + (c.r1 - c.r0) * part * cubicIn(t), 0.92 + (echelle - 0.92) * t);
			}
		};
	};
}

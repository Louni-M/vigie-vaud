import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { TransitionConfig } from 'svelte/transition';
import {
	avancementDeBulle,
	bulleEntree,
	bulleSortie,
	cercleDeBulle,
	DUREE_BULLE,
	entreeDessous,
	feuilleNeuve,
	rayonDeBulle,
	repliSousLaBulle
} from './bulle.js';

const PERMIS = { largeur: 360, hauteur: 604 };
const ROUTES = { largeur: 360, hauteur: 300 };
const LARGE = { largeur: 380, hauteur: 604 };

describe('cercle de la bulle d’une feuille', () => {
	it('part du centre de la ligne de la rubrique, avec la moitié de sa hauteur pour rayon', () => {
		const c = cercleDeBulle({ largeur: 360, hauteur: 600 }, { x: 180, y: 120, rayon: 30 });
		expect(c).toMatchObject({ x: 180, y: 120, r0: 30 });
	});
	it('finit assez grand pour couvrir le coin le plus éloigné de la feuille', () => {
		const c = cercleDeBulle(PERMIS, { x: -46, y: 46, rayon: 17 });
		expect(c.r1).toBeCloseTo(Math.hypot(360 + 46, 604 - 46));
	});
	it('ramène dans la hauteur de la feuille une ligne plus basse que sa partie visible', () => {
		const c = cercleDeBulle({ largeur: 360, hauteur: 222 }, { x: 180, y: 256, rayon: 30 });
		expect(c.y).toBe(222 - 28);
	});
	it('garde la hauteur d’une ligne qui est dans la feuille', () => {
		expect(cercleDeBulle(ROUTES, { x: 180, y: 256, rayon: 30 }).y).toBe(256);
	});
	it('part du coin en haut à gauche, d’un rayon nul, sans ligne dans la page', () => {
		const c = cercleDeBulle({ largeur: 360, hauteur: 600 }, null);
		expect(c).toMatchObject({ x: 0, y: 0, r0: 0 });
		expect(c.r1).toBeCloseTo(Math.hypot(360, 600));
	});
});

describe('rayon de la bulle pendant l’ouverture', () => {
	const c = cercleDeBulle(PERMIS, { x: -46, y: 46, rayon: 17 });
	it('va du rayon de départ au rayon final', () => {
		expect(rayonDeBulle(0, c)).toBeCloseTo(17);
		expect(rayonDeBulle(1, c)).toBeCloseTo(c.r1);
	});
	it('ne découvre jamais plus de 9 % du disque final d’une image à l’autre, à 30 images par seconde', () => {
		// 600 ms à 30 images par seconde : 18 images, comme dans le navigateur de Claude Desktop.
		const aire = (t: number) => rayonDeBulle(t, c) ** 2 / c.r1 ** 2;
		const pas = Array.from({ length: 18 }, (_, i) => aire((i + 1) / 18) - aire(i / 18));
		expect(Math.max(...pas)).toBeLessThan(0.09);
	});
});

describe('repli de l’ancienne feuille sous la nouvelle bulle', () => {
	it('ne bouge pas au départ', () => {
		expect(repliSousLaBulle(0, PERMIS, ROUTES)).toEqual({ droite: 0, bas: 0 });
	});
	it('finit à la taille de la nouvelle feuille, avant la fin', () => {
		expect(repliSousLaBulle(0.85, PERMIS, ROUTES)).toEqual({ droite: 0, bas: 304 });
		expect(repliSousLaBulle(1, PERMIS, ROUTES)).toEqual({ droite: 0, bas: 304 });
	});
	it('replie aussi par la droite une feuille plus large que la nouvelle', () => {
		expect(repliSousLaBulle(1, LARGE, PERMIS)).toEqual({ droite: 20, bas: 0 });
	});
	it('ne replie rien sous une feuille plus grande', () => {
		expect(repliSousLaBulle(1, ROUTES, PERMIS)).toEqual({ droite: 0, bas: 0 });
	});
});

describe('avancement de l’ouverture', () => {
	it('ne prend pas l’appel de Svelte à 0, avant la transition, pour la première image', () => {
		const avancement = avancementDeBulle();
		expect(avancement(0)).toBe(0);
		// Première image peinte en retard, à 40 % du temps : la bulle part de là, sans bond.
		expect(avancement(0.4)).toBe(0);
		expect(avancement(0.7)).toBeCloseTo(0.5);
		expect(avancement(1)).toBe(1);
	});
});

/** Un élément réduit à ce que touchent les transitions : style, classe, enfants, taille fixe. */
interface Faux {
	style: Record<string, string>;
	classList: { contains: (c: string) => boolean };
	inert: boolean;
	offsetWidth: number;
	offsetHeight: number;
	clientWidth: number;
	clientHeight: number;
	scrollTop: number;
	getBoundingClientRect: () => { left: number; top: number; width: number; height: number };
	children: Faux[];
	parentElement: Faux | null;
	append: (e: Faux) => void;
	remove: Mock;
}
function element(classes: string[] = []): Faux {
	const el: Faux = {
		style: {} as Record<string, string>,
		classList: { contains: (c: string) => classes.includes(c) },
		inert: false,
		offsetWidth: 360,
		offsetHeight: 604,
		clientWidth: 360,
		clientHeight: 604,
		scrollTop: 0,
		getBoundingClientRect: () => ({ left: 0, top: 0, width: 360, height: 604 }),
		children: [],
		parentElement: null,
		append(e) {
			el.children.push(e);
			e.parentElement = el;
		},
		remove: vi.fn()
	};
	return el;
}
const entree = (node: Faux) => bulleEntree(node as unknown as HTMLElement, { id: 'permis' });
const sortie = (node: Faux, ouvert: string | null) =>
	bulleSortie(node as unknown as HTMLElement, { id: 'permis', ouvert: () => ouvert })();
const dessous = (node: Faux) => entreeDessous(node as unknown as HTMLElement);
const tick = (config: TransitionConfig, t: number) => config.tick?.(t, 1 - t);

describe('transitions d’une feuille', () => {
	let reduit: boolean;
	/** Les lignes du sommaire dans la page, par sélecteur. */
	let lignes: Record<string, Faux>;
	beforeEach(() => {
		reduit = false;
		lignes = {};
		vi.stubGlobal('document', {
			querySelector: (s: string) => lignes[s] ?? null,
			createElement: () => element()
		});
		vi.stubGlobal('matchMedia', () => ({ matches: reduit }));
	});
	afterEach(() => vi.unstubAllGlobals());

	/** La ligne Permis du sommaire : 360 × 60, son centre à 120 px du haut de la feuille. */
	function lignePermis() {
		const ligne = element();
		ligne.getBoundingClientRect = () => ({ left: 0, top: 90, width: 360, height: 60 });
		lignes['.sommaire [data-rubrique="permis"]'] = ligne;
	}

	it('ouverte depuis le sommaire, la feuille sort en bulle de la ligne de sa rubrique', () => {
		lignePermis();
		const node = element(['feuille']);
		entree(node);
		expect(node.style.clipPath).toBe('circle(30px at 180px 120px)');
	});

	it('sans sommaire dans la page, la feuille sort du coin en haut à gauche', () => {
		const node = element(['feuille']);
		entree(node);
		expect(node.style.clipPath).toBe('circle(0px at 0px 0px)');
	});

	it('au retour au sommaire, la feuille rentre vers la ligne de sa rubrique', () => {
		const node = element(['feuille']);
		const ouverture = entree(node);
		tick(ouverture, 0);
		tick(ouverture, 1);
		lignePermis();
		const fermeture = sortie(node, null);
		expect(fermeture.duration).toBe(300);
		tick(fermeture, 0);
		expect(node.style.clipPath).toBe('circle(30px at 180px 120px)');
	});

	it('une sortie arrête l’ouverture en cours : elle n’écrit plus rien et son liseré est retiré', () => {
		const node = element(['feuille']);
		const ouverture = entree(node);
		tick(ouverture, 0);
		tick(ouverture, 0.3);
		const fermeture = sortie(node, null);
		expect(node.children[0].remove).toHaveBeenCalled();
		tick(fermeture, 0.5);
		const pendant = { ...node.style };
		// Svelte continue de faire avancer l'entrée, puis l'achève.
		tick(ouverture, 0.6);
		tick(ouverture, 1);
		expect(node.style).toEqual(pendant);
	});

	it('une ouverture interrompue par une autre rubrique rentre d’où elle venait, depuis là où elle en était', () => {
		const node = element(['feuille']);
		const ouverture = entree(node);
		tick(ouverture, 0);
		tick(ouverture, 0.3);
		const avant = { ...node.style };
		const fermeture = sortie(node, 'routes');
		expect(fermeture.duration).toBeLessThan(DUREE_BULLE);
		tick(fermeture, 1);
		expect(node.style).toMatchObject({ clipPath: avant.clipPath, transform: avant.transform });
		// Elle passe sous la nouvelle bulle.
		expect(node.style.zIndex).toBe('2');
	});

	it('une ouverture finie se replie sous la nouvelle bulle', () => {
		const node = element(['feuille']);
		const ouverture = entree(node);
		tick(ouverture, 0);
		tick(ouverture, 1);
		const repli = sortie(node, 'routes');
		expect(repli.duration).toBe(DUREE_BULLE);
		tick(repli, 0.5);
		expect(node.style.clipPath).toMatch(/^inset\(/);
		expect(node.style.zIndex).toBe('2');
	});

	it('une nouvelle entrée retire le liseré de celle qu’elle interrompt', () => {
		const node = element(['feuille']);
		tick(entree(node), 0.3);
		entree(node);
		expect(node.children[0].remove).toHaveBeenCalled();
		expect(node.children[1].remove).not.toHaveBeenCalled();
	});

	it('le liseré, coupé à la partie visible de la feuille, ne la fait pas défiler', () => {
		const node = element(['feuille']);
		node.scrollTop = 120;
		node.clientWidth = 345;
		const ouverture = entree(node);
		tick(ouverture, 0);
		tick(ouverture, 0.5);
		const cadre = node.children[0];
		expect(cadre.style).toMatchObject({ overflow: 'hidden', top: '120px', width: '345px', height: '604px' });
		// Le disque, bien plus grand que la feuille, est dans le cadre.
		expect(cadre.children[0].style.width).not.toBe('');
	});

	it('l’ouverture reste au niveau des feuilles', () => {
		const node = element(['feuille']);
		const ouverture = entree(node);
		tick(ouverture, 0);
		tick(ouverture, 0.5);
		expect(node.style.zIndex).toBe('');
	});

	it.each([
		['replié sous une autre rubrique', 'routes'],
		['en train de se fermer', null]
	])('rouverte alors qu’elle était %s, la feuille n’est plus touchée par la sortie que Svelte remet à son début', (_, ouvert) => {
		const node = element(['feuille']);
		const ouverture = entree(node);
		tick(ouverture, 0);
		tick(ouverture, 1);
		const fermeture = sortie(node, ouvert);
		tick(fermeture, 0.5);
		const reouverture = entree(node);
		tick(reouverture, 0);
		const avant = { ...node.style };
		expect(avant.clipPath).toMatch(/^circle\(/);
		expect(avant.zIndex).toBe('');
		tick(fermeture, 1);
		expect(node.style).toEqual(avant);
	});

	it('le sommaire revient dessous, sans animation, et reste sous la feuille qui sort', () => {
		const sommaire = element(['feuille']);
		expect(dessous(sommaire)).toEqual({});
		expect(sommaire.style.zIndex).toBe('2');
	});

	it('revenu pendant son repli, le sommaire n’est plus replié, et la sortie remise à son début n’y touche plus', () => {
		const sommaire = element(['feuille']);
		const repli = sortie(sommaire, 'permis');
		tick(repli, 0.5);
		expect(sommaire.style.clipPath).toMatch(/^inset\(/);
		dessous(sommaire);
		expect(sommaire.style.clipPath).toBe('');
		tick(repli, 1);
		expect(sommaire.style.clipPath).toBe('');
	});

	it('avec les mouvements réduits, l’ancienne feuille s’efface aussi en fondu quand une autre rubrique s’ouvre', () => {
		reduit = true;
		const repli = sortie(element(['feuille']), 'routes');
		expect(repli.tick).toBeUndefined();
		expect(repli.css?.(0.5, 0.5)).toBe('opacity: 0.5');
	});

	it('avec les mouvements réduits, la feuille entre et rentre en fondu court', () => {
		reduit = true;
		const node = element(['feuille']);
		const ouverture = entree(node);
		const fermeture = sortie(node, null);
		for (const config of [ouverture, fermeture]) {
			expect(config.duration).toBe(120);
			expect(config.css?.(0.5, 0.5)).toBe('opacity: 0.5');
		}
	});

	it('avec les mouvements réduits, une feuille rouverte pendant son fondu revient au niveau des feuilles', () => {
		reduit = true;
		const node = element(['feuille']);
		sortie(node, 'routes');
		expect(node.style.zIndex).toBe('2');
		entree(node);
		expect(node.style.zIndex).toBe('');
	});
});

describe('nouvelle feuille, sous laquelle l’ancienne se replie', () => {
	it('écarte une feuille qui sort encore, après deux changements rapides', () => {
		const parent = element();
		const ancienne = element(['feuille']);
		const sortante = element(['feuille']);
		const neuve = element(['feuille']);
		for (const e of [ancienne, sortante, neuve]) parent.append(e);
		ancienne.inert = sortante.inert = true;
		expect(feuilleNeuve(ancienne as unknown as HTMLElement)).toBe(neuve);
	});
});

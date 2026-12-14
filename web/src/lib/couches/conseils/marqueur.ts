/**
 * Le marqueur du Grand Conseil, posé sur le Parlement : une épingle sarcelle à liseré blanc, la pointe sur le
 * bâtiment, qui porte en blanc le dessin d'un parlement. L'épingle le distingue des disques ronds de la carte (hôtels
 * de ville, nombres des Incidents) : c'est un lieu, le seul de sa couche, pas un compte. Ni lettres ni armoiries :
 * l'emblème du canton n'est pas à nous. Dessiné sur un canvas au double de la résolution, pour les écrans denses.
 */

/** Le dessin dans l'épingle. `fronton` : l'ancien marqueur (une maison sarcelle « GC »), gardé pour revenir en arrière. */
export type DessinGrandConseil = 'colonnade' | 'hemicycle' | 'fronton';

/** Interrupteur : le dessin du marqueur sur la carte. */
export const DESSIN_GRAND_CONSEIL: DessinGrandConseil = 'colonnade';

/** Densité de l'image : dessinée au double, affichée à sa taille. */
const DENSITE = 2;

/** Marge autour du dessin (px), pour l'ombre ; la pointe reste sur le Parlement (`icon-offset`). */
export const MARGE = 4;

/** L'épingle : largeur et hauteur affichées (px), la pointe en bas, au milieu. */
const [L, H] = [30, 38];

/** Hauteur affichée de l'épingle (px), de la pointe au sommet : la bulle du survol se pose au-dessus. */
export const HAUTEUR_EPINGLE = H;

type Ctx = CanvasRenderingContext2D;

/** Contour de l'épingle : un disque de diamètre L, prolongé vers le bas en pointe. */
function epingle(g: Ctx) {
	const r = L / 2;
	const cy = r;
	// L'angle où les flancs quittent le cercle pour rejoindre la pointe (tangentes depuis la pointe).
	const d = H - cy;
	const a = Math.asin(r / d);
	g.beginPath();
	g.moveTo(r, H);
	g.arc(r, cy, r, Math.PI / 2 + a, Math.PI / 2 - a, false);
	g.closePath();
}

/** Colonnade : fronton, architrave, quatre colonnes et socle, dans un carré de `c` px centré en (x, y). */
function colonnade(g: Ctx, x: number, y: number, c: number) {
	const l = c;
	const gauche = x - l / 2;
	const haut = y - c / 2;
	g.fillStyle = '#fff';
	// Fronton.
	g.beginPath();
	g.moveTo(x, haut);
	g.lineTo(gauche + l, haut + c * 0.3);
	g.lineTo(gauche, haut + c * 0.3);
	g.closePath();
	g.fill();
	// Architrave.
	g.fillRect(gauche, haut + c * 0.34, l, c * 0.1);
	// Colonnes.
	const n = 4;
	const lc = l * 0.13;
	const pas = (l - lc) / (n - 1);
	for (let i = 0; i < n; i++) g.fillRect(gauche + i * pas, haut + c * 0.48, lc, c * 0.34);
	// Socle, sur deux marches.
	g.fillRect(gauche - l * 0.04, haut + c * 0.84, l * 1.08, c * 0.08);
	g.fillRect(gauche - l * 0.1, haut + c * 0.93, l * 1.2, c * 0.07);
}

/** Hémicycle : deux rangs de sièges en demi-cercle, coupés par des allées, et la tribune au centre. */
function hemicycle(g: Ctx, x: number, y: number, c: number) {
	g.strokeStyle = '#fff';
	g.fillStyle = '#fff';
	g.lineCap = 'butt';
	const base = y + c * 0.24;
	const epaisseur = c * 0.16;
	for (const [k, travees] of [
		[0.3, 3],
		[0.56, 4]
	] as const) {
		const r = c * k;
		// Les allées rayonnent depuis la tribune : une même largeur (px) à chaque rang.
		const allee = (c * 0.1) / r;
		for (let t = 0; t < travees; t++) {
			const debut = Math.PI + (t * Math.PI) / travees + allee / 2;
			const fin = Math.PI + ((t + 1) * Math.PI) / travees - allee / 2;
			g.beginPath();
			g.lineWidth = epaisseur;
			g.arc(x, base, r, debut, fin);
			g.stroke();
		}
	}
	// La tribune, face aux rangs.
	g.beginPath();
	g.arc(x, base, c * 0.09, 0, 2 * Math.PI);
	g.fill();
}

/** L'ancien fronton sarcelle « GC », 34 × 30 px. */
function fronton(g: Ctx, couleur: string) {
	const [l, h] = [34, 30];
	g.beginPath();
	g.moveTo(l / 2, 1);
	g.lineTo(l - 1, h * 0.3);
	g.lineTo(l - 1, h - 1);
	g.lineTo(1, h - 1);
	g.lineTo(1, h * 0.3);
	g.closePath();
	ombre(g);
	g.fillStyle = couleur;
	g.fill();
	g.shadowColor = 'transparent';
	g.lineJoin = 'round';
	g.lineWidth = 2;
	g.strokeStyle = '#fff';
	g.stroke();
	g.fillStyle = '#fff';
	g.font = '700 12px system-ui, sans-serif';
	g.textAlign = 'center';
	g.textBaseline = 'middle';
	g.fillText('GC', l / 2, h * 0.64);
}

function ombre(g: Ctx) {
	g.shadowColor = 'rgb(0 0 0 / 0.4)';
	g.shadowBlur = 4;
	g.shadowOffsetY = 1.5;
}

/** Taille affichée du dessin, marge comprise (px). */
export function taille(dessin: DessinGrandConseil): { largeur: number; hauteur: number } {
	const [l, h] = dessin === 'fronton' ? [34, 30] : [L, H];
	return { largeur: l + 2 * MARGE, hauteur: h + 2 * MARGE };
}

/** L'image du marqueur, au double de la résolution : à ajouter avec `pixelRatio: 2`. */
export function imageGrandConseil(couleur: string, dessin: DessinGrandConseil = DESSIN_GRAND_CONSEIL): ImageData {
	const { largeur, hauteur } = taille(dessin);
	const canvas = document.createElement('canvas');
	canvas.width = largeur * DENSITE;
	canvas.height = hauteur * DENSITE;
	const g = canvas.getContext('2d')!;
	g.scale(DENSITE, DENSITE);
	g.translate(MARGE, MARGE);
	if (dessin === 'fronton') {
		fronton(g, couleur);
	} else {
		epingle(g);
		ombre(g);
		g.fillStyle = couleur;
		g.fill();
		g.shadowColor = 'transparent';
		g.lineJoin = 'round';
		g.lineWidth = 2;
		g.strokeStyle = '#fff';
		g.stroke();
		const c = L * 0.56;
		if (dessin === 'colonnade') colonnade(g, L / 2, L / 2, c);
		else hemicycle(g, L / 2, L / 2, c * 1.12);
	}
	return g.getImageData(0, 0, canvas.width, canvas.height);
}

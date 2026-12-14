import type { Map as MlMap } from 'maplibre-gl';
import type { Age } from './incidents.js';

/**
 * La marque d'une commune sur la carte : un disque cerclé de blanc qui porte le nombre de ses Incidents, teinté par
 * l'âge du plus récent, du bleu nuit de la semaine au bleu pâle de la fin de la fenêtre. Le fond de carte n'a pas
 * toujours de glyphes (le banc d'essai n'en a aucun) : le nombre est donc dessiné dans l'image, une par âge et par
 * nombre, ajoutée à la carte au premier besoin.
 */

export const TEINTES: Record<Age, { fond: string; texte: string }> = {
	semaine: { fond: '#2442b8', texte: '#ffffff' },
	mois: { fond: '#5a72cf', texte: '#ffffff' },
	ancien: { fond: '#c5cfef', texte: '#1b2433' }
};

/** Densité des images : dessinées au double, affichées à leur taille. */
const DENSITE = 2;

/** Diamètre affiché (px) : la marque grandit un peu avec le nombre ; 32 px au moins, pour se voir sur le satellite. */
export function diametre(nombre: number): number {
	if (nombre >= 5) return 40;
	if (nombre >= 2) return 36;
	return 32;
}

/** Ce que la marque écrit : le nombre, plafonné à « 99+ ». */
export const chiffre = (nombre: number) => (nombre > 99 ? '99+' : String(nombre));

export const nomImage = (age: Age, nombre: number) => `incidents-${age}-${chiffre(nombre)}`;

/** Ajoute l'image de la marque à la carte si elle n'y est pas, et rend son nom. */
export function image(map: MlMap, age: Age, nombre: number): string {
	const nom = nomImage(age, nombre);
	if (map.hasImage(nom)) return nom;
	const d = diametre(nombre) * DENSITE;
	const c = document.createElement('canvas');
	c.width = c.height = d;
	const g = c.getContext('2d')!;
	const { fond, texte } = TEINTES[age];
	// La semaine a un second repère que la teinte : un anneau de sa couleur autour du cercle blanc.
	const anneau = age === 'semaine' ? 3 * DENSITE : 0;
	if (anneau) {
		g.beginPath();
		g.arc(d / 2, d / 2, d / 2 - DENSITE / 2, 0, 2 * Math.PI);
		g.fillStyle = fond;
		g.fill();
	}
	g.beginPath();
	g.arc(d / 2, d / 2, d / 2 - DENSITE - anneau, 0, 2 * Math.PI);
	g.fillStyle = fond;
	g.fill();
	g.lineWidth = 2 * DENSITE;
	g.strokeStyle = '#ffffff';
	g.stroke();
	const t = chiffre(nombre);
	g.fillStyle = texte;
	g.font = `700 ${(t.length > 2 ? 12 : 15) * DENSITE}px system-ui, -apple-system, "Segoe UI", sans-serif`;
	g.textAlign = 'center';
	g.textBaseline = 'middle';
	g.fillText(t, d / 2, d / 2 + DENSITE / 2);
	map.addImage(nom, g.getImageData(0, 0, d, d), { pixelRatio: DENSITE });
	return nom;
}

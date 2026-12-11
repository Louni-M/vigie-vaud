/** Préfixe des ancres que le registre pose sur la carte, une par couche, dans l'ordre du registre. */
export const PREFIXE_ANCRE = 'couche:';

/** Ancre de la couche `couche` : le calque vide sous lequel elle dessine les siens. */
export const ancre = (couche: string) => `${PREFIXE_ANCRE}${couche}`;

/**
 * Le calque sous lequel poser un calque pour qu'il passe au-dessus de toutes les couches, hôtels de ville compris,
 * mais sous le repère du socle : celui qui suit la dernière ancre, ou `undefined` (tout en haut) s'il n'y en a pas.
 * Pour les marques d'une couche qui doivent rester lisibles sur tout le reste (les Incidents).
 */
export function auDessusDesCouches(ordre: readonly string[]): string | undefined {
	const fin = ordre.findLastIndex((id) => id.startsWith(PREFIXE_ANCRE));
	return fin < 0 ? undefined : ordre[fin + 1];
}

/**
 * Calques des couches dessinées au-dessus de celle dont l'ancre est `ancre`, d'après l'ordre de dessin de la
 * carte (`ordre`, du dessous au dessus). Le repère du socle, au-dessus de la dernière ancre, n'en fait pas partie.
 */
export function calquesAuDessus(ordre: readonly string[], ancre: string): string[] {
	const debut = ordre.indexOf(ancre);
	const fin = ordre.findLastIndex((id) => id.startsWith(PREFIXE_ANCRE));
	return ordre.slice(debut + 1, fin).filter((id) => !id.startsWith(PREFIXE_ANCRE));
}

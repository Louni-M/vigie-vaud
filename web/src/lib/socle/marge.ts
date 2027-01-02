/** Largeur de carte (px) qu'il faut voir à côté du panneau pour qu'une emprise s'y cadre entière. */
export const LARGEUR_UTILE = 300;

/**
 * À côté du panneau posé sur la carte, dont le bord droit est à `bordPanneau` px du bord gauche de la carte, il reste
 * trop peu de carte pour y cadrer une emprise (tablette, fiche ouverte) : une commune tenue dans cette bande étroite
 * dézoomerait jusqu'au canton. La carte garde alors le zoom qu'elle aurait sans panneau, et centre dans la bande.
 */
export const bandeEtroite = (largeurCarte: number, bordPanneau: number) => largeurCarte - bordPanneau < LARGEUR_UTILE;

/**
 * Nettoyage des descriptions et masquage des noms de particuliers, côté navigateur.
 * Portage fidèle de `clean_text` et `mask_names` du script de la version hébergée (étiquette `chantiers-hebergee`).
 *
 * Différences d'expressions régulières entre Python et JavaScript : `\w` et `\b` n'y reconnaissent que
 * l'ASCII. On les remplace par des classes Unicode explicites (`L`, `nonL`) et le drapeau `u`.
 */

const W = String.raw`[\p{L}\p{N}_]`;
/** Équivalent de `\b` devant un mot (le mot qui suit commence toujours par une lettre). */
const B = String.raw`(?<!${W})`;

const C1_RE = /[\x80-\x9f]/g;
const cp1252 = new TextDecoder('windows-1252');

/** Corrige les caractères Windows-1252 mal décodés (ex. \x92 → ’) et les espaces superflus. */
export function nettoyer(s: string | null | undefined): string {
	const corrige = (s ?? '').replace(C1_RE, (c) => {
		const r = cp1252.decode(new Uint8Array([c.charCodeAt(0)]));
		// Octets non définis en cp1252 : Python lève une erreur et les supprime.
		return r === c ? '' : r;
	});
	return [...corrige]
		.filter((ch) => ch >= ' ' || ch === '\t' || ch === '\n')
		.join('')
		.split(/[\s\x1c-\x1f\x85]+/u)
		.filter(Boolean)
		.join(' ');
}

export const MASQUE = '[particulier]';

/** Les formes juridiques de deux ou trois lettres : une entité, sauf juste après une particule (« Maria de SA »). */
const FORMES_COURTES = String.raw`(?:S\.?A\.?|AG|SNC|SCI|Ltd|Inc|SI)(?!${W})`;
const MOTS_D_ENTITE =
	String.raw`(?:Sàrl|S\.à\.r\.l\.?|SARL|GmbH|` +
	String.raw`Swisscom|Sunrise|Salt|Orange|UPC|CFF|SBB|Migros|Coop|Banque|BCV|Raiffeisen|Poste|` +
	String.raw`Commune|Ville|Municipalit[ée]|[ÉE]tat|Canton|Conf[ée]d[ée]ration|Paroisse|[ÉE]glise|` +
	String.raw`Fondation|Association|Soci[ée]t[ée]|Coop[ée]rative|Communaut[ée]|PPE|Hoirie|Consortage|` +
	String.raw`Groupe|Holding|Immobili[eè]re?|Caisse|Assurances?|Fonds|Hôpital|H[ôo]pitaux|[ÉE]cole|Club|` +
	String.raw`Romande Energie|Services?|Infra|Syndicat|Entreprise|Cave|Domaine|Hôtel|Restaurant)(?!${W})`;
/** Des institutions dont le mot est aussi un nom de famille : une entité en tête du segment et suivies de « de ». */
const INSTITUTIONS =
	String.raw`(?:Mus[ée]e|Maison|Office|Institut|Centre|Universit[ée]|Coll[èe]ge|Gymnase|Biblioth[èe]que|Th[ée][âa]tre|` +
	String.raw`Conservatoire|Cr[èe]che|Garderie|Clinique|Hospice|F[ée]d[ée]ration|Union|R[ée]gie|Direction|D[ée]partement)(?!${W})`;
const ENTITE_RE = new RegExp(
	String.raw`${B}(?:${MOTS_D_ENTITE}|${FORMES_COURTES})|` +
		String.raw`^\s*(?:l(?:a|es?)\s+|l[’'´]\s*)?${INSTITUTIONS}\s+d(?:(?:e|u|es)\s|[’'´])`,
	'iu'
);
const CIVILITE = String.raw`(?:M\.|MM\.|Mme|Mmes|Mlle|Monsieur|Madame|Messieurs|Mesdames)`;
const CIVILITE_SEULE = new RegExp(CIVILITE, 'u');
const COMPTE_RE = new RegExp(
	String.raw`(pour\s+(?:le\s+)?compte\s+(?:de\s+(?:la\s+|l[’'´]\s*|de\s+)?|d[’'´]\s*|des\s+|du\s+))` +
		String.raw`([^.,;:()/\n]+?)(?=\s*(?:[.,;:()/]|\savec\s|\set\s(?:de\s|d[’'´])|$))`,
	'giu'
);
const NOM = String.raw`[A-ZÀ-Ý](?:\.(?:-[A-ZÀ-Ý]\.)?|[\p{L}\p{N}_’'´-]*)`;
/** Les particules d'un nom, la même liste qu'au cron, pour tous les contextes : un ou deux mots, à majuscule ou non. */
const PARTICULES = ['de', 'du', 'des', 'la', 'le', 'les', 'da', 'dos', 'di', 'del', 'della', 'von', 'van', 'der', 'den', 'dem'];
const MOT_DE_PARTICULE = String.raw`(?:${PARTICULES.map((p) => `[${p[0].toUpperCase()}${p[0]}]${p.slice(1)}`).join('|')})\s+`;
/** Ce qui suit une particule sans être un nom de famille : une entité ou l'organe de la personne, avec son article. */
const PAS_UN_NOM = String.raw`(?:${MOTS_D_ENTITE}|${INSTITUTIONS}|(?:Commissions?|Conseil|Parti|Entente)(?!${W}))`;
/** Une particule au début ou au milieu d'un nom (« M. de Montexemple », « Mme Anne De la Rivière »), comme au cron. */
const PARTICULE =
	String.raw`(?!(?:[Dd]e\s+)?(?:l(?:a|es?)\s+|l[’'´]\s*)${PAS_UN_NOM})` +
	String.raw`(?:${MOT_DE_PARTICULE}(?:${MOT_DE_PARTICULE})?(?:[Ll][’'´]\s*)?|[Dd][’'´])(?!${CIVILITE}\s)`;
/** Une fin de nom qui a l'air d'une entité : « de SA », « van den Poste ». */
const FIN_DE_NOM_RE = new RegExp(
	String.raw`${B}(?:${PARTICULE}(?:${FORMES_COURTES}|S[Aa](?!${W}))|(?=[VvDd](?:[ao]n|a|os|i|el|ella|er|en)\s)${PARTICULE}${NOM})`,
	'gu'
);
/** Juste après une civilité, un article seul n'est pas le début d'un nom (« Monsieur le Syndic »). */
const PARTICULE_APRES_CIVILITE = String.raw`(?![Ll](?:a|es?)\s)${PARTICULE}`;
const CIVILITE_RE = new RegExp(
	String.raw`${B}${CIVILITE}(?:\s+(?:et|&)\s+${CIVILITE})*\s+(?:${PARTICULE_APRES_CIVILITE})?${NOM}` +
		String.raw`(?:\s+(?:(?:et|&)\s+)?(?:${PARTICULE})?${NOM})*`,
	'gu'
);
const LIAISONS = new Set(['et', '&', ...PARTICULES]);
const DE_L_RE = new RegExp(String.raw`${B}(de\s+)l[’'´]\s*`, 'giu');

/** « d’ » ne compte comme une particule que pour une personne nommée avec une autre, et jamais dans une activité. */
const D_RE = new RegExp(String.raw`${B}d[’'´]`, 'giu');
const ACTIVITE_RE = new RegExp(String.raw`${B}(?:Ateliers?|Bureaux?|Cabinets?|[ÉE]tudes?|Galerie|Garage)(?!${W})`, 'iu');

const majuscule = (c: string) => c !== c.toLowerCase() && c === c.toUpperCase();

/**
 * Suite de 2 à 8 mots tous à majuscule initiale (hors liaisons), sans chiffre : « Occipinti Santo », « Alice de
 * l’Exemple ». « Atelier d’Architecture » n'en est pas un : sans civilité, « d’ » n'est pas une liaison, ni « de l’ » dans
 * le nom d'une activité (« Atelier de l’Architecture »).
 */
function ressembleAUnNom(segment: string): boolean {
	const mots = (ACTIVITE_RE.test(segment) ? segment : segment.replace(DE_L_RE, '$1')).split(/\s+/u).filter(Boolean);
	const noms = mots.filter((m) => !LIAISONS.has(m.toLowerCase()));
	// Une particule à majuscule compte pour atteindre les deux mots (« Di Stefano », « Van den Berg »).
	if (noms.length < 2) {
		for (const m of mots) if (majuscule(m[0]) && PARTICULES.includes(m.toLowerCase())) noms.push(m);
	}
	return noms.length >= 2 && noms.length <= 8 && !/\p{Nd}/u.test(segment) && noms.every((m) => majuscule(m[0]));
}

/** « Garage Exemple SA » est une entité, « Maria de SA » et « Jean van den Poste » non. */
const estUneEntite = (segment: string) => ENTITE_RE.test(segment.replace(FIN_DE_NOM_RE, ''));

export function masquerNoms(s: string): string {
	// Formes juridiques avec points (« S.A. », « A.G. », « S.à r.l. ») : sinon le point coupe le segment.
	s = s.replace(new RegExp(String.raw`${B}S\.\s?A\.?(?!${W})`, 'gu'), 'SA');
	s = s.replace(new RegExp(String.raw`${B}A\.\s?G\.?(?!${W})`, 'gu'), 'AG');
	s = s.replace(new RegExp(String.raw`${B}S\.?\s?à\s?r\.?\s?l\.?(?!${W})`, 'giu'), 'Sàrl');
	// Civilités d'abord (« M. Dupont ») : le point de « M. » couperait sinon le segment « pour le compte de ».
	s = s.replace(CIVILITE_RE, MASQUE);
	return s.replace(COMPTE_RE, (_, debut: string, cible: string) => {
		const parties = cible.split(/(\s-\s)/u);
		for (let i = 0; i < parties.length; i += 2) {
			const p = parties[i];
			if (CIVILITE_SEULE.test(p) || (!estUneEntite(p) && ressembleAUnNom(p))) parties[i] = MASQUE;
			else if (!estUneEntite(p) && !ACTIVITE_RE.test(p)) {
				// « Jean d’Orelli et Marie Dupont », « Marie Dupont et consorts » : chaque personne se juge seule.
				const noms = p.split(/(\s+(?:et|&)\s+)/u);
				if (noms.length > 1)
					parties[i] = noms.map((n, j) => (j % 2 === 0 && ressembleAUnNom(n.replace(D_RE, '')) ? MASQUE : n)).join('');
			}
		}
		return debut + parties.join('');
	});
}

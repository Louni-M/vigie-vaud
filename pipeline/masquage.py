"""Masquage des noms de particuliers par le cron (ADR 0007), avant tout commit dans le dépôt de données.

C'est la version du cron de `web/src/lib/masquage.ts` (`masquerNoms`), elle-même portage de `mask_names` (étiquette
`chantiers-hebergee`) : mêmes expressions, mêmes cas. Elle n'y ajoute que ces règles, pour tous les conseils (Grand
Conseil, Lausanne et Yverdon compris) :

- les **élu·e·s connu·e·s** du conseil, nommé·e·s en vertu de leur mandat, sont épargné·e·s. Une personne n'est
  épargnée que si son nom entier est celui d'un·e élu·e (à la casse et aux accents près) : un homonyme partiel est
  masqué, sauf le nom partiel en contexte d'élu·e (ci-dessous) ;
- les **auteur·e·s d'une pétition** sont masqué·e·s même sans civilité, comme Lausanne les nomme (« Pétition de
  Exemple Paul et crts », « Pétition déposée le 7 mai 2024 de Julie Modèle et crts : »), sauf élu·e connu·e ou entité ;
- les **pétitionnaires que la source connaît** (prénom et nom des contributeurs d'une pétition) sont masqué·e·s dans
  les textes de leur pétition sous toutes leurs formes : nom de fichier en snake_case
  (« 2025_08_rp_petition_paul_exemple_parc.pdf »), sans civilité ni « Pétition de » (« par Exemple Paul et crts »,
  « (Paul Exemple) »), nom de famille seul (« rapport pétition Exemple.pdf »), sauf élu·e connu·e ;
- un **nom partiel** après une civilité (« (Rapp. M. Exemple) », « Interpellation de M. C. Exemple ») reste quand
  un·e élu·e connu·e porte ce nom de famille, avec la même initiale s'il y en a une, et qu'un contexte d'élu·e le
  précède (« Rapp. », rapporteur·e, interpellation, postulat, motion, question, conseiller·ère, consorts) ; sinon,
  il est masqué : dans un village, un opposant porte souvent le nom d'un·e élu·e ;
- un nom **sans civilité** est masqué comme après une civilité, sauf entité ou élu·e connu·e, après un
  **déclencheur** : « succession de », « hoirie », « feu », « legs de », « opposition de », « acquéreur » ;
- les **coordonnées** deviennent « [coordonnées] » : tout téléphone suisse et tout courriel, partout, et l'adresse
  postale (voie et numéro, NPA et localité) qui suit un particulier masqué (« de [particulier] - Chemin des
  Lilas 46 - 1004 Lausanne - 079 … : »). Ailleurs, une adresse est celle d'une entité ou d'un immeuble, sujet de
  l'Objet (« Préavis N° 2023/44 - Chemin de la Colline 6-8 - Vente… ») : elle reste.

Approche prudente, comme sur le site : en cas de doute, on masque.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable

from schema import Objet

MASQUE = "[particulier]"
COORDONNEES = "[coordonnées]"
# Les formes juridiques de deux ou trois lettres : une entité, sauf juste après une particule (« Maria de SA » est un nom).
FORMES_COURTES = r"(?:S\.?A\.?|AG|SNC|SCI|Ltd|Inc|SI)(?!\w)"
MOTS_D_ENTITE = (
    r"(?:Sàrl|S\.à\.r\.l\.?|SARL|GmbH|"
    r"Swisscom|Sunrise|Salt|Orange|UPC|CFF|SBB|Migros|Coop|Banque|BCV|Raiffeisen|Poste|"
    r"Commune|Ville|Municipalit[ée]|[ÉE]tat|Canton|Conf[ée]d[ée]ration|Paroisse|[ÉE]glise|"
    r"Fondation|Association|Soci[ée]t[ée]|Coop[ée]rative|Communaut[ée]|PPE|Hoirie|Consortage|"
    r"Groupe|Holding|Immobili[eè]re?|Caisse|Assurances?|Fonds|Hôpital|H[ôo]pitaux|[ÉE]cole|Club|"
    r"Romande Energie|Services?|Infra|Syndicat|Entreprise|Cave|Domaine|Hôtel|Restaurant)(?!\w)"
)
# Des institutions dont le mot est aussi un nom de famille (« Jeanne Maison ») : une entité quand il ouvre le segment et
# que « de » le suit (« Musée de l’Elysée »), ou après une particule et son article (« de la Maison de l’Enfance »).
INSTITUTIONS = (
    r"(?:Mus[ée]e|Maison|Office|Institut|Centre|Universit[ée]|Coll[èe]ge|Gymnase|Biblioth[èe]que|Th[ée][âa]tre|"
    r"Conservatoire|Cr[èe]che|Garderie|Clinique|Hospice|F[ée]d[ée]ration|Union|R[ée]gie|Direction|D[ée]partement)(?!\w)"
)
ENTITE_RE = re.compile(
    rf"\b(?:{MOTS_D_ENTITE}|{FORMES_COURTES})|^\s*(?:l(?:a|es?)\s+|l[’'´]\s*)?{INSTITUTIONS}\s+d(?:(?:e|u|es)\s|[’'´])", re.I
)
CIVILITE = r"(?:M\.|MM\.|Mme|Mmes|Mlle|Monsieur|Madame|Messieurs|Mesdames)"
COMPTE_RE = re.compile(
    r"(pour\s+(?:le\s+)?compte\s+(?:de\s+(?:la\s+|l[’'´]\s*|de\s+)?|d[’'´]\s*|des\s+|du\s+))"
    r"([^.,;:()/\n]+?)(?=\s*(?:[.,;:()/]|\savec\s|\set\s(?:de\s|d[’'´])|$))",
    re.I,
)
NOM = r"[A-ZÀ-Ý](?:\.(?:-[A-ZÀ-Ý]\.)?|[\w’'´-]*)"  # « Dupont », « J. », « J.-P. »
# Les particules d'un nom, une seule liste pour tous les contextes (civilité, déclencheur, pétition, « pour le compte
# de »), la même que celle du site : un ou deux mots (« de », « della », « de la », « van den »), à majuscule ou non (« De
# la Rivière »), ou une élision (« de l’Exemple », « d’Exemple »).
PARTICULES = ("de", "du", "des", "la", "le", "les", "da", "dos", "di", "del", "della", "von", "van", "der", "den", "dem")
_MOT_DE_PARTICULE = rf"(?:{'|'.join(f'[{p[0].upper()}{p[0]}]{p[1:]}' for p in PARTICULES)})\s+"
# Ce qui suit une particule sans être un nom de famille : une entité (« M. Exemple de la Banque Cantonale »), ou l'organe
# de la personne (« de la Commission des finances »). Avec un article et dans leur casse ordinaire seulement : « Mme Alice
# de Ville » et « Mme Alice de La Poste » portent ce nom. Après « du » et « des », le masque emporte la suite : s'arrêter là laisserait lisible la
# personne suivante (« Alice Exemple du Centre et Paul Modèle »).
PAS_UN_NOM = rf"(?:{MOTS_D_ENTITE}|{INSTITUTIONS}|(?:Commissions?|Conseil|Parti|Entente)(?!\w))"
PARTICULE = (
    rf"(?!(?:[Dd]e\s+)?(?:l(?:a|es?)\s+|l[’'´]\s*){PAS_UN_NOM})"
    rf"(?:{_MOT_DE_PARTICULE}(?:{_MOT_DE_PARTICULE})?(?:[Ll][’'´]\s*)?|[Dd][’'´])(?!{CIVILITE}\s)"
)
# Juste après une civilité, un article seul n'est pas le début d'un nom : « Madame la Conseillère », « Monsieur le
# Syndic ».
PARTICULE_APRES_CIVILITE = rf"(?![Ll](?:a|es?)\s){PARTICULE}"
# Juste après un déclencheur, une particule étrangère commence un nom (« Succession de von der Exemple »). Une particule
# française aussi, mais pas à elle seule, sauf après « hoirie » : « acquéreur du Château de Vufflens » dit ce qui
# s'achète. Il y faut deux noms de suite (« de la Rive Jean »), ou une adresse après le nom ; et jamais après « du feu »,
# « au feu », qui est un signal ou un incendie.
PARTICULE_ETRANGERE = rf"(?=[VvDd](?:[ao]n|a|os|i|el|ella|er|en)\s){PARTICULE}"
# Une fin de nom qui a l'air d'une entité : « de SA », « van den Poste ».
FIN_DE_NOM_RE = re.compile(rf"(?<!\w)(?:{PARTICULE}(?i:{FORMES_COURTES})|{PARTICULE_ETRANGERE}{NOM})")
PARTICULE_FRANCAISE = rf"(?<!\b[Dd]u\sfeu\s)(?<!\b[Ll]e\sfeu\s)(?<!\b[Aa]u\sfeu\s)(?<!\b[Uu]n\sfeu\s)(?:{PARTICULE}|[Ll][’'´](?!{PAS_UN_NOM}))"
# La suite d'un nom composé écrit avec un tiret entre espaces, quand elle commence par une particule (« Zwart - Van
# Blooijs ») ; « Dupont - Rapport de la commission » n'en a pas, et s'arrête au tiret, comme « Dupont - Les vélos ».
SUITE_DE_NOM = rf"(?:\s+-\s+(?![DdLl]es\s|[Dd][’'´]){PARTICULE}{NOM}(?:\s+{NOM})*)?"
# Les correspondances de `CIVILITE_RE` du site, la ou les civilités (groupe 1) séparées des noms (groupe 2), et en plus
# la suite d'un nom composé (le site ne masque que les permis).
CIVILITE_RE = re.compile(
    rf"\b({CIVILITE}(?:\s+(?:et|&)\s+{CIVILITE})*\s+)"
    rf"((?:{PARTICULE_APRES_CIVILITE})?{NOM}(?:\s+(?:(?:et|&)\s+)?(?:{PARTICULE})?{NOM})*{SUITE_DE_NOM})"
)
# Ce qui suit le nom d'un·e élu·e peut commencer par une particule : sa commune (« M. Paul Exemple de La Tour-de-Peilz »).
AVANT_PARTICULE = re.compile(rf"\s+(?={PARTICULE})")
ENTRE_PERSONNES = re.compile(r"(\s+(?:et|&)\s+)")
LIAISONS = {"et", "&", *PARTICULES}
DE_L_RE = re.compile(r"\b(de\s+)l[’'´]\s*", re.I)
# « d’ » ne compte comme une particule, après « pour le compte de », que pour une personne nommée avec une autre (« Jean
# d’Orelli et Marie Dupont »), et jamais dans le nom d'une activité (« Bureau d’Ingénieurs et Géomètres »).
D_RE = re.compile(r"(?<!\w)d[’'´]", re.I)
ACTIVITE_RE = re.compile(r"\b(?:Ateliers?|Bureaux?|Cabinets?|[ÉE]tudes?|Galerie|Garage)(?!\w)", re.I)
# L'auteur·e d'une pétition, sans civilité : une suite de noms propres, les particules comprises (« Paul de
# Montexemple »), après « Pétition [au CC] [déposée le <date>] de » ; plusieurs auteur·e·s séparé·e·s par « et » ou une
# virgule. La suite n'est prise que si un séparateur la termine (« et crts », « : », « - », « déposée »…) : « Pétition
# de Montelly vit ! » n'est pas un nom.
PERSONNE = rf"(?!{CIVILITE}\s)(?:{PARTICULE_ETRANGERE})?{NOM}(?:\s+(?:{PARTICULE})?{NOM})*"
PERSONNE_A_PARTICULE = rf"{PARTICULE_FRANCAISE}{NOM}\s+{NOM}(?:\s+(?:{PARTICULE})?{NOM})*"
DATE = r"\d{1,2}(?:er)?\s+\w+\s+\d{4}"
PETITION_RE = re.compile(
    rf"(\b[Pp][ée]tition(?:\s+au\s+CC)?(?:\s+d[ée]pos[ée]e?\s+le\s+{DATE})?\s+de\s+)"
    rf"((?:{PERSONNE}|{PERSONNE_A_PARTICULE})(?:(?:\s+et|,)\s+(?:{PERSONNE}|{PERSONNE_A_PARTICULE}))*)"
    r"(?=\s+et\s+(?:crts|consorts)\b|\s*[-:,;.(«\"“]|\s+d[ée]pos[ée]e?\b|\s*$)"
)
ENTRE_PETITIONNAIRES = re.compile(r"((?:\s+et|,)\s+)")
# Les déclencheurs d'un nom sans civilité, masqué comme après une civilité : les préavis de succession, de legs, de
# vente et d'aménagement nomment des particuliers (« Succession de Paul Exemple », « Hoirie Exemple », « opposition de
# Exemple Paul et Modèle Zoé », « acquéreur : Paul Exemple »).
DECLENCHEUR = (
    r"(?i:\b(?:(?:successions?|legs|oppositions?)\s+(?:de\s+|d[’'])|hoiries?\s+(?:de\s+|d[’'])?"
    r"|feue?\s+|acqu[ée]r(?:eur|euse)(?:·euse)?(?:·?s)?\s*[:,]?\s*))"
)
# Un collectif qui signe une pétition reste nommé, comme une entité.
COLLECTIF_RE = re.compile(
    r"^(?:l(?:a|es?)\s+|l[’'´])?(?:Collectif|Comité|Habitant[e·]*s|Riverain[e·]*s|Parents|Amis|Groupement|Mouvement|Pro|"
    r"Jeunesses?|Jeunes|Amicale|Ligue|Section|Chambre|AVIVO)\b"
)
# Entre le prénom et le nom d'un·e pétitionnaire connu·e, ou dans un nom composé : espace, tiret ou souligné.
ENTRE_LES_NOMS = r"[\s_-]+"
# Le contexte d'élu·e qui permet de garder un nom partiel (« (Rapp. M. Exemple) », « Interpellation urgente de
# Mme Exemple ») : un de ces mots, puis rien que des mots en minuscules, des numéros ou de la ponctuation jusqu'à la
# civilité, jamais un autre nom. « et consorts » ou « et crts » après le nom en est un aussi, hors d'une pétition.
CONTEXTE_D_ELU = (
    r"(?i:\brapp\.|\b(?:rapporteur|rapporteuse|rapportrice|interpellation|postulat|motion|question|"
    r"conseill(?:er|[eè]re)(?:·[eè]re)?|consorts)s?(?!\w))"
)
CONTEXTE_AVANT_RE = re.compile(
    rf"{CONTEXTE_D_ELU}(?:\s*[:,(–-]|\s+(?:[a-zà-öø-ÿœ]+[’']?|[a-zà-öø-ÿœ]*\d[\w/.-]*|n[°o]))*\s*$"
)
CONSORTS_APRES_RE = re.compile(r"^\s+et\s+(?:consorts|crts)\b")
PETITION_AVANT_RE = re.compile(r"(?i:p[ée]tition)")
# Un nom partiel : des initiales (« J. », « J.-P. »), puis le nom de famille.
INITIALE_RE = re.compile(r"^[A-ZÀ-Ý]\.(?:-[A-ZÀ-Ý]\.)?$")
# Un nom de famille plus court n'est masqué qu'avec le prénom : seul, ce serait un mot (« Do », « Py »).
NOM_SEUL_MIN = 3
# Un téléphone suisse, sous toutes ses formes : « 079 000 00 00 », « 021/000.00.00 », « +41 79 000 00 00 », « 0041 21… ».
TELEPHONE_RE = re.compile(
    r"(?<![\d.])(?:(?:\+|00)\s?41\s?(?:\(0\)\s?)?\d{2}|0\d{2})\s?[/.-]?\s?\d{3}\s?[.-]?\s?\d{2}\s?[.-]?\s?\d{2}(?!\d)"
)
COURRIEL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
# Une partie d'adresse postale, que « - » ou une virgule séparent de la suivante : voie et numéro (« Chemin des
# Lilas 46 », « av. de la Gare 4b »), NPA et localité (« 1004 Lausanne »), case postale.
VOIE = (
    r"(?i:chemin|ch\.|rue|ruelle|avenue|av\.|route|rte|place|pl\.|boulevard|bd|quai|all[ée]e|sentier|impasse|"
    r"passage|promenade|escaliers|mont[ée]e|chauss[ée]e|esplanade|clos|square|faubourg|grand-rue)"
)
FIN_DE_PARTIE = r"(?=\s+[-–]\s|\s*[,:;«»()\"“]|\s*$)"
DANS_LA_PARTIE = r"(?:(?!\s[-–]\s)[^,:;«»()\"“])"
PARTIE_D_ADRESSE = (
    rf"(?:{VOIE}\s{DANS_LA_PARTIE}*?\d+\s?[a-zA-Z]?|(?:CH-?)?[1-9]\d{{3}}\s+[A-ZÀ-Ý]{DANS_LA_PARTIE}*?"
    rf"|(?i:case\s+postale|CP)\s+\d+){FIN_DE_PARTIE}"
)
# Après un déclencheur, une adresse n'est pas un nom de plus (« Opposition de Paul Exemple, Chemin des Lilas 2 »).
PERSONNE_HORS_VOIE = rf"(?!{VOIE}\s){PERSONNE}"
DECLENCHEUR_AVANT_RE = re.compile(rf"{DECLENCHEUR}$")
PREMIERE_PERSONNE = (
    rf"(?:{PERSONNE_HORS_VOIE}|{PERSONNE_A_PARTICULE}"
    rf"|{PARTICULE_FRANCAISE}{PERSONNE_HORS_VOIE}(?=\s*[-–,]\s*{PARTIE_D_ADRESSE}))"
)
DECLENCHEUR_RE = re.compile(rf"({DECLENCHEUR})({PREMIERE_PERSONNE}(?:(?:\s+et|,)\s+{PERSONNE_HORS_VOIE})*)")
HOIRIE_RE = re.compile(
    rf"((?i:\bhoiries?\s+(?:de\s+|d[’'])?))"
    rf"({PARTICULE_FRANCAISE}{PERSONNE}(?:(?:\s+et|,)\s+{PERSONNE_HORS_VOIE})*)"
)
# Les coordonnées qui suivent un particulier masqué : une ou plusieurs parties, réunies en une seule.
COORDONNEES_APRES_RE = re.compile(
    rf"({re.escape(MASQUE)}\s*[-–,]\s*)(?:{PARTIE_D_ADRESSE}|{re.escape(COORDONNEES)})"
    rf"(?:\s*[-–,]\s*(?:{PARTIE_D_ADRESSE}|{re.escape(COORDONNEES)}))*"
)


def masquer(titre: str, elus: Iterable[str] = (), petitionnaires: Iterable[tuple[str, str]] = ()) -> str:
    """`titre`, les noms de particuliers remplacés par « [particulier] ». Les noms de `elus` (noms complets, tels
    que les contributeurs des Objets les donnent, « Prénom Nom ») restent, et leurs noms de famille dans un contexte
    d'élu·e. `petitionnaires` (prénom, nom de famille) : les
    pétitionnaires que la source connaît, masqué·e·s où qu'ils ou elles soient nommé·e·s, sauf élu·e connu·e."""
    connus = {_cle(e) for e in elus if e.strip()}
    noms_de_famille = _noms_de_famille(connus)

    def personne(m: re.Match) -> str:
        parties = ENTRE_PERSONNES.split(m[2])
        en_contexte = _en_contexte_d_elu(m.string[: m.start()], m.string[m.end() :])

        def est_connu(nom: str) -> bool:
            return _cle(nom) in connus or (en_contexte and _nom_partiel_connu(nom, noms_de_famille))

        def est_garde(nom: str) -> bool:
            """Un·e élu·e connu·e, ou en contexte d'élu·e, suivi·e de sa commune."""
            avant = (nom[: p.start()] for p in AVANT_PARTICULE.finditer(nom)) if en_contexte else ()
            return est_connu(nom) or any(est_connu(a) for a in avant)

        garde = [est_garde(n) for n in parties[0::2]]
        if all(garde):
            return m[0]
        if not any(garde):
            return MASQUE
        return m[1] + "".join(p if i % 2 or garde[i // 2] else MASQUE for i, p in enumerate(parties))

    def compte(m: re.Match) -> str:
        parties = re.split(r"(\s-\s)", m[2])
        for i in range(0, len(parties), 2):
            p = parties[i]
            if _cle(p) in connus:
                continue
            if re.search(CIVILITE, p) or (not _est_une_entite(p) and _ressemble_a_un_nom(p)):
                parties[i] = MASQUE
            elif not (_est_une_entite(p) or ACTIVITE_RE.search(p)):
                # « Jean d’Orelli et Marie Dupont », « Marie Dupont et consorts » : chaque personne se juge seule.
                noms = ENTRE_PERSONNES.split(p)
                for j in range(0, len(noms) if len(noms) > 1 else 0, 2):
                    if _cle(noms[j]) not in connus and _ressemble_a_un_nom(D_RE.sub("", noms[j])):
                        noms[j] = MASQUE
                parties[i] = "".join(noms)
        return m[1] + "".join(parties)

    def sans_civilite(m: re.Match) -> str:
        parties = ENTRE_PETITIONNAIRES.split(m[2])
        garde = [_cle(p) in connus or _est_une_entite(p) or bool(COLLECTIF_RE.search(p)) for p in parties[0::2]]
        if not any(garde):
            return m[1] + MASQUE
        return m[1] + "".join(p if i % 2 or garde[i // 2] else MASQUE for i, p in enumerate(parties))

    s = TELEPHONE_RE.sub(COORDONNEES, titre)
    s = COURRIEL_RE.sub(COORDONNEES, s)
    # Formes juridiques avec points (« S.A. », « A.G. », « S.à r.l. ») : sinon le point coupe le segment.
    s = re.sub(r"\bS\.\s?A\.?(?!\w)", "SA", s)
    s = re.sub(r"\bA\.\s?G\.?(?!\w)", "AG", s)
    s = re.sub(r"\bS\.?\s?à\s?r\.?\s?l\.?(?!\w)", "Sàrl", s, flags=re.I)
    # Civilités d'abord (« M. Dupont ») : le point de « M. » couperait sinon le segment « pour le compte de ».
    s = CIVILITE_RE.sub(personne, s)
    s = PETITION_RE.sub(sans_civilite, s)
    s = HOIRIE_RE.sub(sans_civilite, s)
    s = DECLENCHEUR_RE.sub(sans_civilite, s)
    s = COMPTE_RE.sub(compte, s)
    s = _masquer_petitionnaires(s, petitionnaires, connus)
    return COORDONNEES_APRES_RE.sub(lambda m: m[1] + COORDONNEES, s)


def _masquer_petitionnaires(s: str, petitionnaires: Iterable[tuple[str, str]], connus: set[str]) -> str:
    """`s`, chaque pétitionnaire masqué·e : prénom et nom dans un ordre ou dans l'autre, puis nom de famille seul,
    à la casse et aux accents près. Un·e élu·e connu·e reste, et un nom de famille que porte un·e élu·e connu·e
    n'est masqué qu'avec le prénom."""
    mots_des_elus = {mot for e in connus for mot in re.split(r"[\s-]+", e)}
    motifs = []
    for prenom, nom in petitionnaires:
        if not nom.strip() or _cle(f"{prenom} {nom}") in connus:
            continue
        if prenom.strip():
            motifs += [_motif(f"{prenom} {nom}"), _motif(f"{nom} {prenom}")]
        mots = _cle(nom).replace("-", " ").split()
        if len("".join(mots)) >= NOM_SEUL_MIN and not mots_des_elus & set(mots):
            motifs.append(_motif(nom))
    if not motifs:
        return s
    # Le plus long d'abord : « Paul Exemple » avant « Exemple ». Un nom est entouré de non-lettres (« _ » compris).
    motif = re.compile(rf"(?<![^\W_])(?:{'|'.join(sorted(motifs, key=len, reverse=True))})(?![^\W_])")
    plie = _plier(s)
    morceaux, fin = [], 0
    for m in motif.finditer(plie):
        morceaux += [s[fin : m.start()], MASQUE]
        fin = m.end()
    return "".join(morceaux) + s[fin:]


def _en_contexte_d_elu(avant: str, apres: str) -> bool:
    """Un contexte d'élu·e entoure-t-il la civilité ? `avant` et `apres` : le texte qui la précède et celui qui suit
    ses noms. Jamais juste après un déclencheur : « opposition de M. Exemple et consorts » n'est pas le fait d'un·e élu·e."""
    if DECLENCHEUR_AVANT_RE.search(avant[-120:]):
        return False
    if CONTEXTE_AVANT_RE.search(avant[-120:]):
        return True
    return bool(CONSORTS_APRES_RE.match(apres)) and not PETITION_AVANT_RE.search(avant)


def _noms_de_famille(connus: Iterable[str]) -> dict[str, set[str]]:
    """Les noms de famille possibles des élu·e·s connu·e·s (« Prénom Nom », comme les contributeurs des Objets), chacun
    avec les prénoms qui le précèdent : « anne-laure metraux » donne « metraux » → {« anne-laure »}. Un nom composé
    donne chacune de ses fins (« marie dupont lambert » : « dupont lambert » et « lambert »)."""
    noms: dict[str, set[str]] = {}
    for elu in connus:
        mots = elu.split()
        for k in range(1, len(mots)):
            noms.setdefault(" ".join(mots[k:]), set()).add(" ".join(mots[:k]))
    return noms


def _nom_partiel_connu(nom: str, noms_de_famille: dict[str, set[str]]) -> bool:
    """`nom` (« Exemple », « C. Exemple », « J.-P. Exemple ») est-il le nom de famille d'un·e élu·e connu·e, avec la
    même initiale s'il en a une ?"""
    mots = nom.split()
    initiales = []
    while mots and INITIALE_RE.match(mots[0]):
        initiales += [_cle(c) for c in re.findall(r"\w", mots.pop(0))]
    if not mots or (prenoms := noms_de_famille.get(_cle(" ".join(mots)))) is None:
        return False
    return any([p[0] for p in re.split(r"[\s-]+", prenom)][: len(initiales)] == initiales for prenom in prenoms)


def _motif(nom: str) -> str:
    return ENTRE_LES_NOMS.join(re.escape(mot) for mot in re.split(ENTRE_LES_NOMS, _plier(nom.strip())))


def _plier(s: str) -> str:
    """`s` sans accents ni casse, caractère pour caractère : une position de `_plier(s)` est la même dans `s`."""
    plie = []
    for c in s.replace("’", "'"):
        sans_accent = "".join(x for x in unicodedata.normalize("NFKD", c) if not unicodedata.combining(x)).lower()
        plie.append(sans_accent if len(sans_accent) == 1 else c)
    return "".join(plie)


def _est_une_entite(segment: str) -> bool:
    """`segment` nomme-t-il une entité ? « Garage Exemple SA » oui, « Maria de SA » et « Jean van den
    Poste » non."""
    return bool(ENTITE_RE.search(FIN_DE_NOM_RE.sub("", segment)))


def _ressemble_a_un_nom(segment: str) -> bool:
    """Suite de 2 à 8 mots tous à majuscule initiale (hors liaisons), sans chiffre : « Occipinti Santo », « Alice de
    l’Exemple ». « Atelier d’Architecture » n'en est pas un : sans civilité ni déclencheur, « d’ » n'est pas une liaison,
    ni « de l’ » dans le nom d'une activité (« Atelier de l’Architecture »)."""
    sans_article = segment if ACTIVITE_RE.search(segment) else DE_L_RE.sub(r"\1", segment)
    mots = sans_article.split()
    noms = [m for m in mots if m.lower() not in LIAISONS]
    # Une particule à majuscule compte pour atteindre les deux mots (« Di Stefano », « Van den Berg »).
    if len(noms) < 2:
        noms.extend(m for m in mots if m[0].isupper() and m.lower() in PARTICULES)
    return 2 <= len(noms) <= 8 and not any(c.isdigit() for c in segment) and all(m[0].isupper() for m in noms)


def _cle(nom: str) -> str:
    """Le nom à comparer : sans accents ni casse, les espaces resserrés (« Loris SOCCHI » = « Loris Socchi »)."""
    sans_accents = "".join(c for c in unicodedata.normalize("NFKD", nom) if not unicodedata.combining(c))
    return " ".join(re.sub(r"\s*-\s*", "-", sans_accents.replace("’", "'")).casefold().split())


# --- Conseils ----------------------------------------------------------------------------------------------------

# Une pétition n'a pas d'auteur·e dans le dépôt : on ne sait pas qui l'a déposée, et ce n'est pas un·e élu·e.
TYPES_SANS_AUTEUR = frozenset({"Pétition"})
# Un point d'ordre du jour qui renvoie à une demande de grâce, à défaut de numéro d'Objet : par son titre.
GRACE_RE = re.compile(r"\b(?:demandes?|recours)\s+(?:de|en)\s+gr[âa]ces?\b|^\W*gr[âa]ces?\b(?!\s+(?:à|au|aux)\b)", re.I)
# Au Grand Conseil, le numéro d'une demande de grâce : `26_GRA_1`.
NUMERO_GRACE_RE = re.compile(r"_GRA_", re.I)


def elus_connus(objets: Iterable[Objet]) -> frozenset[str]:
    """Les élu·e·s connu·e·s d'un conseil, tiré·e·s de ses Objets (archive et import en cours) : toute personne
    contributrice d'un Objet autre qu'une pétition."""
    return frozenset(
        c.nom for o in objets if o.type not in TYPES_SANS_AUTEUR for c in o.contributeurs if c.sorte == "personne"
    )


def est_point_de_grace(titre: str, numero_objet: str | None, numeros_de_grace: Iterable[str]) -> bool:
    """Le point renvoie-t-il à une demande de grâce : par le numéro de son Objet (`numeros_de_grace`, ceux des
    demandes de grâce lues chez la source, ou la forme `_GRA_` du Grand Conseil), ou par son titre ?"""
    if numero_objet and (numero_objet in set(numeros_de_grace) or NUMERO_GRACE_RE.search(numero_objet)):
        return True
    return bool(GRACE_RE.search(titre))

# Retrait d'un nom : marche à suivre

Pour la personne qui tient le projet, quand quelqu'un demande par courriel qu'un nom soit retiré d'un élément
publié (ADR-0007, glossaire : *Retrait*). Délai annoncé par la page Protection des données : **7 jours**.

Une demande qui arrive par une issue publique : fermer l'issue sans citer le nom, en masquer le contenu
(« Hide » ou suppression par le propriétaire du dépôt), et répondre par courriel si une adresse est connue.

## 1. Trouver l'élément

Le titre signalé se cherche dans le clone du dépôt de données (`vigie-vaud-donnees`) :

```bash
grep -rl "Nom signalé" conseils/
```

Noter la **clé** de chaque élément touché (le chemin sans `conseils/`, `objets/` ou `seances/` ni `.json`) :
`5586/PET25-003` pour `conseils/5586/objets/PET25-003.json`, `5607/2026-06-11` pour
`conseils/5607/seances/2026-06-11.json`, et le **champ** où le nom apparaît.

Un Incident (communiqué de la police, `incidents.json`, ADR 0021) se cherche par son titre ou par son lien, dont la
fin écrit le nom en minuscules, sans accents et lié par des tirets : `grep -i -e "Nom signalé" -e "nom-signale"
incidents.json`. Sa clé est `polcant/` suivi de son `id` (`polcant/news-26822`). Un retrait d'Incident le retire du
fichier entier, quelle que soit sa cible (`titre` convient) et son `texte`. Ce `texte` n'est pas montré sur le site, mais
`retraits.json` est public : écrire « Retrait demandé », jamais la raison ni rien sur la personne. Il n'a pas d'empreinte : relever les graphies ci-dessous, puis passer à l'étape 3.

**Relever toutes les graphies du nom**, dans le clone et dans son historique : l'étape 4 n'efface que celles qu'on lui
donne. Chercher le nom de famille seul, sans tenir compte de la casse, avec et sans accents, puis noter chaque forme
exacte trouvée (« Nom signalé », « SIGNALÉ Nom », `nom-signale` dans un lien, `nom_signale` dans un nom de fichier,
`signal%C3%A9` dans une adresse codée) :

```bash
git log -p --all | grep -ioE ".{0,40}(signalé|signale|signal%C3%A9).{0,40}" | sort -u
```

## 2. Calculer l'empreinte d'un point d'ordre du jour

Pour un point (`point:<n>`), **avant** d'écrire la correction : l'empreinte du titre d'origine permet au cron de
retrouver le point quand la source en insère un avant lui (ADR-0007). C'est un HMAC-SHA256 sous la clé secrète
`RETRAITS_CLE` du dépôt de données, dont la personne qui tient le projet garde une copie hors ligne (gestionnaire
de mots de passe) : GitHub ne rend pas un secret. Depuis `pipeline/` du dépôt principal, la clé saisie sans écho
(elle n'entre pas dans l'historique du terminal) :

```bash
read -rs RETRAITS_CLE && export RETRAITS_CLE
uv run python retraits.py --depot ../../vigie-vaud-donnees 5607/2026-06-11 point:4
```

La commande lit le titre du 4ᵉ point dans le clone et affiche son empreinte (64 caractères hexadécimaux), sans
jamais demander le titre ni la clé sur la ligne de commande. L'empreinte porte sur le titre tel que l'archive le
garde, après le masquage de l'import.

Si le point est déjà corrigé dans le clone (retrait ancien, sans empreinte), le titre d'origine vient de la source :
coller le titre **de la source, tel quel**, puis Ctrl-D, après

```bash
uv run python retraits.py --depot ../../vigie-vaud-donnees --stdin 5607/2026-06-11
```

La commande le masque comme l'import (avec les élu·e·s connu·e·s du conseil, lu·e·s dans le clone) avant d'en
calculer l'empreinte : ne rien masquer à la main. Limite : les pétitionnaires, que l'import masque dans les points
d'une pétition d'après la source, ne sont pas dans le clone, et l'empreinte d'un tel point peut ne pas correspondre.
Rien ne le signalerait tant que la Séance n'est pas relue (le point porte déjà le texte corrigé), puis le nom
reviendrait : si le point renvoie à une pétition (son `objet` dans la Séance du clone est un Objet de type
« Pétition »), garder l'entrée **sans** empreinte, qui vise le rang.

Première fois : créer la clé (au moins 32 caractères aléatoires) et la poser comme secret du dépôt de données,
sans qu'elle passe par l'historique du terminal ni par un fichier :

```bash
uv run python -c "import secrets; print(secrets.token_hex(32))"  # à copier dans le gestionnaire de mots de passe
gh secret set RETRAITS_CLE -R Louni-M/vigie-vaud-donnees       # la coller à l'invite
```

Changer la clé impose de recalculer chaque empreinte de `retraits.json` (avec `--stdin` et la clé de la Séance,
depuis le titre de la source collé tel quel), et de remplacer sa copie sur la machine de lecture
(`docs/machine-de-lecture.md`, « Installer »). Avec l'ancienne clé, la machine n'importerait plus les communes dont une
Séance relue porte un retrait à empreinte.

## 3. Écrire la correction dans `retraits.json`

À la racine du dépôt de données, une entrée par champ, **sans jamais écrire le nom retiré** :

```json
[
  { "element": "5586/PET25-003", "cible": "titre", "texte": "Pétition de [particulier] : « Pour un parc à chiens »", "date": "2026-11-02" },
  { "element": "5607/2026-06-11", "cible": "point:4", "empreinte": "3f0c…(64 caractères)…9a1e", "texte": "Préavis 7/2026 - Succession [particulier]", "date": "2026-11-02" },
  { "element": "5586/PET25-003", "cible": "document:https://www.lausanne.ch/pet25-003.pdf", "texte": "Pétition", "date": "2026-11-02" }
]
```

- `titre` : le titre d'un Objet ; `nom` : le nom d'une Séance ;
- `point:<n>` : le titre du n-ième point de l'ordre du jour d'une Séance, à partir de 1, dans l'ordre du fichier,
  avec l'`empreinte` de l'étape 2 : le cron corrige le point qui a cette empreinte, même si la source l'a déplacé.
  Une entrée sans empreinte (les plus anciennes) reste valide et vise le seul rang : celui du fichier de l'archive, où
  les points que la source laisse sans titre ne sont pas importés, et non celui de la page de la source ;
- `document:<lien>` : le titre du document qui a exactement ce lien ;
- `texte` : **un texte différent pour chaque point corrigé d'une même Séance** (« Demande de naturalisation, dossier A »,
  « Demande de naturalisation, dossier B »). Au même texte, l'archive ne dit plus quel retrait a corrigé quel point, et un
  nom revenu passerait inaperçu : le cron les applique, mais les signale jusqu'à ce qu'ils soient distincts. Un titre
  répété à l'identique dans la Séance ne demande qu'une entrée, son empreinte corrige chaque point qui le porte.

Arrêter d'abord le minuteur de la machine de lecture et attendre la fin d'une lecture en cours
(`docs/machine-de-lecture.md`, « Arrêter et reprendre ») : la vérification ci-dessous lit elle-même les sites des
communes, et deux robots ne lisent jamais en même temps (ADR 0006). Le minuteur reste arrêté jusqu'à la fin de
l'étape 4.

Puis, depuis `pipeline/` du dépôt principal, `RETRAITS_CLE` toujours exportée (sans elle, l'empreinte n'est pas
vérifiée et le point est corrigé à son rang), vérifier en local :

```bash
uv run python conseils.py --depot ../../vigie-vaud-donnees --depuis $(date +%F)
grep -rl "Nom signalé" ../../vigie-vaud-donnees/conseils/   # ne doit plus rien trouver
```

Cette commande n'importe que les conseils. Pour un Incident, lancer son propre import, puis chercher chaque graphie dans
son fichier :

```bash
uv run python incidents.py --depot ../../vigie-vaud-donnees
grep -i -e "Nom signalé" -e "nom-signale" ../../vigie-vaud-donnees/incidents.json   # ne doit plus rien trouver
```

L'import doit réussir, et l'Incident ne plus être dans le fichier. La commande liste les communiqués écartés avec leur
motif : `retrait`, ou un autre (`nom`, `avis`) quand une règle l'écartait déjà ; rien s'il n'est plus ni dans le flux ni
dans `incidents.json`.

Le cron applique `retraits.json` à chaque import et à chaque rattrapage : le nom ne revient pas, même quand la
source rapporte le titre d'origine ou insère un point avant celui qui est corrigé. Un fichier invalide fait échouer
l'import (rien n'est écrit). Une cible introuvable, ou une empreinte qu'aucun point n'a plus (la source a changé le
titre), est signalée par « Retrait sans effet » dans le journal du cron et dans l'issue `retrait-sans-effet` du
dépôt de données, qui ne donne que la clé de l'élément et la cible : vérifier l'élément, recalculer l'empreinte
(étape 2) ou corriger le rang. Quand la source a changé le titre, le nouveau titre, avec le nom, est déjà dans
l'archive et dans son historique : après la correction, refaire l'étape 4. La même issue liste les « textes corrigés à
rendre distincts » : vérifier chaque point nommé, donner à chaque retrait son propre texte, et écrire aussi ce texte à la
place de l'ancien, à la main, dans le fichier de la Séance (sinon le retrait reste signalé sans effet tant que la Séance
n'est pas relue) ; committer alors les deux fichiers ensemble. Le cron ferme l'issue quand il n'y a plus rien à signaler.
Elle signale aussi une `RETRAITS_CLE` absente du workflow : les retraits à empreinte y sont corrigés à leur rang, sans
vérification.

La machine de lecture est plus stricte (ADR 0023) : quand une Séance qu'elle relit porte une empreinte qu'aucun point n'a
plus, ou que sa clé manque, elle n'importe pas la commune. Le nom n'entre pas dans l'archive, le journal de la machine
nomme l'élément et la cible, et l'issue « Import en échec » de la plateforme s'ouvre après 24 h. Recalculer l'empreinte
(étape 2) ou remettre la clé.

Une fois la vérification passée, committer et pousser **le seul** `retraits.json` : le cron et la machine de lecture ne
connaissent un retrait que par ce fichier poussé, et l'étape 4 part d'un clone frais, qui doit le contenir.

```bash
git -C ../../vigie-vaud-donnees commit -m "Retrait" -- retraits.json
git -C ../../vigie-vaud-donnees push
```

Si le fichier est nouveau, l'ajouter d'abord
(`git -C ../../vigie-vaud-donnees add -- retraits.json`). Un passage en cours à ce moment refuse de pousser
la suite de son travail : c'est voulu, le suivant applique le retrait.

Si le cas révèle une règle (un mot déclencheur, une forme de nom), corriger aussi `pipeline/masquage.py` et
`web/src/lib/masquage.ts`, avec un test, dans le dépôt principal.

## 4. Réécrire l'historique du dépôt de données

Le nom reste dans les commits passés. Avec `git filter-repo` (à installer à part), dans un clone **frais** du dépôt
de données, cron mis en pause (`gh workflow disable cron.yml -R Louni-M/vigie-vaud-donnees`) et minuteur de la machine
de lecture toujours arrêté (étape 3) :

```bash
cp retraits.json /tmp/retraits-avant.json
# Une ligne par graphie relevée à l'étape 1, la plus longue d'abord
printf '%s\n' 'Nom signalé==>[particulier]' 'nom-signale==>particulier' > /tmp/remplacements.txt
```

**Un lien visé par un retrait ne se remplace pas.** La purge réécrit aussi `retraits.json`. Si un retrait
`document:<lien>` a le nom dans son lien, remplacer cette graphie change sa cible : le retrait ne trouve plus le document
au prochain import, et le titre d'origine revient. Ne pas mettre cette graphie dans les remplacements. Si elle est aussi
dans un titre (souvent le nom du fichier), remplacer le champ entier, tel qu'il est écrit dans chaque version du fichier,
guillemets compris ; le lien n'est pas touché :

```bash
git log -p --all -- conseils/ | grep -i "nom-signale" | grep -oE '"titre": ".*"' | sort -u   # chaque titre à remplacer
printf '%s\n' '"titre": "nom-signale.pdf"==>"titre": "Pétition"' >> /tmp/remplacements.txt
```

La graphie reste alors dans le lien, qui est l'adresse de la source : un retrait corrige un titre, pas une adresse.
Demander à la source de renommer le fichier, et le dire dans la réponse (étape 5). Dans le lien d'un Incident, qui sort
du fichier entier, la graphie se remplace.

La liste complète, réécrire l'historique :

```bash
git filter-repo --replace-text /tmp/remplacements.txt --replace-message /tmp/remplacements.txt --force
```

Vérifier **avant** de pousser :

```bash
cmp /tmp/retraits-avant.json retraits.json && echo "retraits intacts"
git grep -i -n -e "Nom signalé" -e "nom-signale"                                # rien, sauf un lien gardé exprès
git log -p --all | grep -i -e "signalé" -e "signale" -e "signal%C3%A9" | sort -u   # lire chaque ligne
```

Si `retraits.json` a changé, ou s'il reste une graphie de la personne, ne rien pousser : corriger la liste et recommencer
dans un nouveau clone frais. Un homonyme ou un mot courant peut rester. Puis publier :

```bash
git remote add origin https://github.com/Louni-M/vigie-vaud-donnees.git
git push --force origin main
rm /tmp/remplacements.txt /tmp/retraits-avant.json
gh workflow enable cron.yml -R Louni-M/vigie-vaud-donnees
```

Relancer ensuite le minuteur de la machine de lecture (`systemctl start vigie-lecture.timer`). Un passage ou une lecture
parti d'un clone d'avant la réécriture refuse de pousser : c'est voulu, le suivant repart du nouvel historique.

`/tmp/remplacements.txt` contient le nom : il ne doit jamais être commité, ni collé dans une issue. Les Pages du dépôt
de données sont republiées au passage suivant du cron.

## 5. Répondre

Répondre par courriel une fois le push fait, en rappelant que le texte d'origine reste chez la source (OpenParlData
ou le site du conseil), que Vigie Vaud ne contrôle pas.

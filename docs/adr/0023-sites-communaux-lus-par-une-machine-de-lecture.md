# Les sites communaux sont lus par une machine de lecture, hors de GitHub

Les sites d'i-web et de Vevey répondent mal aux machines de GitHub Actions. Du 15 décembre 2026 au 2 janvier 2027, des
communes i-web ont échoué dans 66 des 70 passages terminés, Vevey dans les 70. Le 2 janvier, 18 des 19 communes i-web
n'avaient plus d'import réussi depuis le 29 ou le 31 décembre, et Vevey depuis le 19 novembre. Le même jour, les
mêmes sites ont répondu en moins de 1,4 s par page à un ordinateur en Suisse. La cause n'est pas prouvée : le journal ne dit pas si
c'est la connexion ou la page qui tarde.

Une **machine de lecture**, un ordinateur du projet toujours allumé, en Suisse, sonde et importe donc **tous** les sites
communaux, avec le même robot, les mêmes règles (ADR 0006) et le même import (ADR 0015). GitHub Actions garde le reste :
les autres sondes, OpenParlData, les Incidents, toutes les issues et la publication. Le site reste sans serveur : la
machine ne répond à personne, elle lit et pousse.

## Ce que fait la machine

- **Huit lectures par jour**, toutes les 3 heures à partir de 1 h 20, à l'heure de Lausanne. Celle de 7 h 20 est la
  première après 7 h : elle importe toutes les communes. Les sept autres ne reprennent que les communes en échec, et
  disent que la machine tourne. Un site qui répond n'est lu qu'une fois par jour.
- **Des clones frais à chaque lecture.** Le code vient de la branche `cron`, que seule la CI d'un commit vert de `main`
  avance : une PR ou un fork n'y écrit jamais. Un clone du dépôt de données gardé d'une lecture à l'autre tiendrait
  encore ce qu'un retrait a purgé.
- **Un seul commit et un seul push, à la fin.** Une lecture terminée est une lecture poussée ; une lecture interrompue
  ne laisse rien, et la suivante repart de zéro.

## Qui écrit quoi dans le dépôt de données

Chaque fichier a un seul auteur, pour que deux push simultanés se rebasent sans conflit.

| Fichiers | Auteur |
|---|---|
| `etat-sites.json` ; Objets, Séances et `membres.json` des communes scrapées | la machine de lecture |
| `etat-sources.json`, `incidents.json`, `schema/`, `conseils/import.json`, fichiers de lecture, archive d'OpenParlData | le cron |
| `retraits.json`, `corrections.json`, `.github/` | une personne, à la main |

Une exception : la passe des retraits du cron corrige aussi l'archive des communes scrapées.

`etat-sites.json` est la seule mémoire de la machine : état des sondes, réseaux bloqués, dates d'import et heure de
début de la dernière lecture ordinaire terminée. Le cron le fusionne à chaque passage dans `etat-sources.json` et
`conseils/import.json` (une date ne recule jamais), puis refait les fichiers de lecture. Le site ne change pas.

**La bascule tient à l'existence de ce fichier.** Tant qu'il manque, le cron lit les sites comme avant. Dès qu'il
existe, le cron ne leur envoie plus aucune requête, même si le fichier est illisible. La première lecture ne l'écrit
que si elle a importé au moins une commune. Le supprimer rend la lecture au cron : c'est un geste à la main, pas un
repli automatique.

## Pannes et arrêt

- Les règles de panne ne changent pas. Un import en échec se juge à l'heure de la dernière lecture, pas à celle du
  passage : une machine arrêtée ne met aucune commune en échec.
- Sans lecture terminée depuis plus de 24 h, ou si `etat-sites.json` est illisible, le cron ouvre l'issue « Lecture des
  sites arrêtée » (`lecture-sites`) et la ferme à la reprise. Rien n'est effacé, aucune commune ne passe en panne ; le
  badge de fraîcheur vieillit.
- Le rattrapage ciblé se lance sur la machine. Un verrou l'empêche de tourner en même temps qu'une lecture.

## Retraits

La machine reçoit une copie de `RETRAITS_CLE`. Si cette copie manque ou est fausse, corriger au rang ou laisser passer
la Séance publierait le nom sans que rien ne le signale : le cron, qui a la bonne clé, ne verrait qu'un retrait encore à
faire. **Un élément que la machine vient de lire et dont un retrait à empreinte ne s'applique pas met donc l'import de sa
commune en échec**, et rien de cette commune n'est écrit. C'est aussi le cas quand la source a changé le titre. Seule
l'empreinte compte : un autre point qui porte déjà le texte corrigé ne prouve rien, le masquage en rend souvent
d'identiques. Si la source publie elle-même le texte corrigé, l'entrée de `retraits.json` est à revoir. La
machine n'applique les retraits qu'à ce qu'elle lit ; le cron les repasse sur toute l'archive à chaque import
d'OpenParlData.

Entre un push refusé et son rebase, la machine et le cron vérifient que l'historique distant prolonge celui de leur
clone et que `retraits.json` n'a pas changé. Sinon, le push s'arrête, et l'exécution suivante repart d'un clone frais :
rejoué, un commit préparé avant la purge ou avant le retrait publierait le nom.

## Isolation et secrets

Le dépôt est public et la machine fait tourner d'autres services. Le robot y tourne sous un compte sans droit, dans un
bac à sable systemd : il n'écrit que dans son dossier d'état, son cache et un `/tmp` privé, et joint Internet en IPv4,
mais ni les autres services de la machine ni son réseau local. La machine ne reçoit aucune connexion.

Elle a deux secrets, chiffrés par systemd et lisibles par le seul service : une clé de déploiement en écriture, limitée
au dépôt de données, et `RETRAITS_CLE`. Elle n'a aucun jeton d'API.

Limites acceptées :

- Une clé de déploiement volée permet d'écrire dans tout le dépôt de données, d'en réécrire l'historique, et d'y poser
  un workflow qui lirait ses secrets. La réponse est dans `docs/machine-de-lecture.md`. Elle ne donne accès ni au dépôt
  principal, ni à un autre dépôt.
- Un code malveillant arrivé jusqu'à `cron` tournerait dans le bac à sable avec les deux clés. Le workflow du cron a déjà
  cette limite.
- Le service peut lire les fichiers de la machine ouverts à tous ses comptes, hors dossiers personnels.
- L'adresse de la connexion est visible des sites lus.

## Ce que cette décision amende

ADR 0004 (le cron n'est plus seulement un workflow), ADR 0006 (d'où lit le robot), ADR 0007 (une copie de plus de la
clé, et une règle plus stricte à l'import), ADR 0014 (un second auteur dans le dépôt de données).

## Considered Options

- **Un runner GitHub auto-hébergé** sur la machine : le dépôt est public, et le code d'une PR venue d'un fork pourrait
  s'y exécuter.
- **Ne lire hors de GitHub que les réseaux qui bloquent** : une liste à tenir à chaque commune ajoutée. En contrepartie
  du choix fait, un arrêt fait vieillir toutes les communes scrapées.
- **Un serveur payant en Suisse**, ou **demander à i-web et à Vevey d'ouvrir leur filtre** : la machine existe déjà et
  les sites lui répondent.
- **Une seule lecture par jour** : un redémarrage à cette heure perdrait la journée.
- **Un jeton d'accès personnel à portée fine** au lieu de la clé de déploiement : il expire et dépend d'un compte. À
  reprendre si le dépôt de données reçoit d'autres secrets.
- **Un repli automatique sur GitHub Actions** : il relirait les sites qui ne lui répondent pas, et pourrait tourner en
  même temps que la machine.

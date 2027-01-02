# Le cron tourne dans le dépôt de données

Le workflow planifié du cron vit dans `vigie-vaud-donnees`, et non à côté de `pipeline/` dans le dépôt principal. Son
`GITHUB_TOKEN` suffit ainsi pour écrire les données et publier le dépôt sur Pages, sans secret à renouveler : le seul
secret passé au workflow est `RETRAITS_CLE` (facultatif, ADR 0007). Et comme le cron committe à chaque passage dans le
dépôt qui le porte, GitHub ne désactive pas son `schedule` après 60 jours sans activité, ce qui arriverait au dépôt
principal entre deux jalons. Le dépôt de données ne contient qu'un déclencheur (`schedule`, `workflow_dispatch`,
`concurrency`, `permissions`) qui appelle le workflow réutilisable `.github/workflows/cron.yml@cron` du dépôt principal,
à la branche `cron` que la CI de `main` n'avance qu'à un commit vert (#187). La logique évolue donc avec `pipeline/`,
dans les mêmes PR.

## Considered Options

- **Cron dans le dépôt principal** : il faut une clé de déploiement, un PAT ou une GitHub App pour écrire dans le dépôt
  de données, et un moyen de maintien en vie contre la désactivation après 60 jours, que GitHub ne documente pas.
- **Workflow complet dans le dépôt de données** : chaque évolution du cron demanderait un commit dans un autre dépôt
  que son code.

## Consequences

- Les issues `panne-source` s'ouvrent dans le dépôt de données, que le `GITHUB_TOKEN` peut écrire ; la page Couverture
  renvoie vers leur liste filtrée.
- Le dépôt de données est public dès sa création, et le workflow réutilisable n'est appelable qu'une fois le dépôt
  principal public : le cron n'est activé qu'au passage public de la fin de J0, et on le lance en local avant.
- Un passage clone le dépôt de données à la tête de sa branche au moment où il démarre, et non au commit de son
  événement : un passage attend dans la file la fin du précédent, qui a poussé entre-temps. Parti du commit de
  l'événement, il referait le même travail et son push finirait en conflit sur `etat-sources.json`.
- Le dépôt de données est publié par GitHub Actions (`upload-pages-artifact`, `deploy-pages`) dans le même job, après
  le commit qui sert d'archive : ni limite de builds Pages, ni doute sur le déclenchement par un push du
  `GITHUB_TOKEN`. Un déploiement bloqué côté Pages est abandonné après 5 minutes et relancé une fois avec un
  artefact neuf, pour que le site ne reste pas jusqu'au passage suivant sans les données déjà poussées. Chaque
  déploiement attend quelques secondes après l'envoi de son artefact, que GitHub ne liste pas tout de suite pour le
  run ; le second essai attend plus longtemps et rattrape aussi un artefact resté introuvable au premier.
- GitHub ne lance un `schedule` qu'au mieux : celui du cron demande un passage toutes les 30 minutes, mais du 16
  octobre au 1er novembre 2026 il n'en a lancé que 5 à 8 par jour, avec 4 h 18 d'écart en moyenne et jusqu'à 7 h 48.
  Le site ne tient donc l'état des sources pour périmé (« surveillance interrompue ») qu'après 8 h sans passage, et
  la page Couverture dit « plusieurs fois par jour ». Le délai se mesure à l'heure qu'il est, et une page visible relit
  l'état toutes les 30 minutes : restée ouverte, elle ne dit ni « disponible » d'un état périmé, ni « interrompue »
  d'un cron qui est repassé. Un rattrapage ciblé, qui ne refait pas les sondes des sources, ne compte pas pour un
  passage : `etat-sources.json` garde l'heure du dernier tour. Un déclenchement extérieur plus régulier demanderait un secret
  et un service hors de GitHub (ADR-0004) : il n'en vaut pas la peine pour un état des sources.

## Amendement : un second auteur dans le dépôt de données (janvier 2027)

La machine de lecture pousse aussi dans le dépôt de données, avec une clé de déploiement limitée à ce dépôt (ADR 0023).
Cette clé est un secret de plus, hors de GitHub, que cette ADR voulait éviter : sans elle, les sites qui ne répondent pas
à GitHub Actions ne seraient plus importés. Chaque fichier garde un seul auteur. Le cron reste seul à publier sur Pages
et à tenir les issues, avec son `GITHUB_TOKEN`.

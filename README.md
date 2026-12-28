# Départs Airbus par ADS-B

[![Tableau de bord privé des livraisons Airbus](tableau.svg)](tableau.md)

**[Ouvrir le tableau de bord](tableau.md)**　·　[Suivi sol → vol](suivi.md)　·　[Données du relevé](screening.json)

Le tableau se met à jour avec les relevés. Il reste dans ce dépôt privé, accessible aux lecteurs autorisés. Recharger la page pour afficher les derniers résultats.

Le [workflow de scan](https://github.com/TCHIDER/airbus-delivery-lab/actions/workflows/scan.yml) est programmé toutes les cinq minutes, aux minutes 03, 08, …, 58 UTC. GitHub peut retarder ou omettre des exécutions. Dans [screening.json](screening.json), `cadence.intervalSeconds` indique le délai entre deux rapports et `delayed` signale un écart supérieur à six minutes. Sur ce dépôt privé, les exécutions utilisent des minutes GitHub Actions.

Le robot interroge adsb.lol sur 100 NM autour de TLS (Toulouse), XFW (Hambourg), YMX (Mirabel), BFM (Mobile) et TSN (Tianjin). Une adresse ICAO24 avec une position récente et des données de vol peut être suivie sans modèle, immatriculation, indicatif ni observation au sol.

Le filtre recherche une montée sortante d’au moins 300 pieds/min, entre 100 et 580 nœuds. Le plafond augmente avec la distance jusqu’à 41 000 pieds au-dessus du terrain. Le filtre accepte un écart de trajectoire croissant jusqu’à 18 NM pour tenir compte des virages. Une position lointaine peut aussi correspondre à un départ voisin. Les vols en palier, les virages importants et les décollages entre deux relevés peuvent échapper au filtre.

Dans `screening.json`, `observed` liste les livraisons probables des dernières 24 heures et `review` les observations à contrôler. Les détections au-delà de 25 NM, au-dessus de 14 000 pieds, sur un cap trop décalé ou sans modèle ou indicatif restent à vérifier. Le suivi par ICAO24 continue même hors de la zone jusqu’à 20 h après le départ, par lots de 20. Une position au sol sert seulement à contrôler une arrivée. Les essais, AIB, types non admissibles, retours et transferts observés sont exclus. `coverage` distingue les nouvelles détections des suivis existants.

first-flights.json conserve l’historique local des adresses et indicatifs, y compris les observations antérieures au changement de filtre. Un premier signal connu ne prouve ni un premier vol réel ni une livraison. Le pays du bloc ICAO24 est indicatif ([tar1090](https://github.com/wiedehopf/tar1090/blob/master/html/flags.js)). Les polygones de zones.mjs servent uniquement au rapport de pré-départ.

Tests avec `node --test scan.test.mjs fr24.test.mjs dashboard.test.mjs` et `python3 -m unittest test_replay`, exécution avec `node scan.mjs`. Aucun ajout automatique au site public.

## Rattrapage des décollages entre deux relevés

Le [workflow de relecture](https://github.com/TCHIDER/airbus-delivery-lab/actions/workflows/replay.yml) traite le jour UTC précédent à 09 h 27, avec une seconde tentative à 17 h 27 si le fichier manque. Il analyse les [archives quotidiennes ADSB.lol](https://github.com/adsblol/globe_history_2026/releases) sous licence ODbL 1.0, indépendamment du rayon de 100 NM du direct.

Chaque fichier `replays/AAAA-MM-JJ.json` contient les départs reconstitués dans `flights`, y compris les vols réguliers et les essais. Le champ `review` inclut aussi les adresses dont le modèle ou l’indicatif est inconnu, sous réserve des exclusions. Une première position proche de la piste, à moins de 2,6 NM et sous 2 000 pieds au-dessus du terrain, doit être suivie d’une montée de plus de 650 pieds au-delà de 3 NM en trois minutes. Aucun signal au sol préalable n’est exigé.

Les heures sont celles des positions observées. Les trajectoires sans couverture près du terrain, à cheval sur minuit ou absentes de l’archive peuvent manquer. Le filtrage consulte first-flights.json et les vols précédents dans la trace du jour. Une fiche à vérifier ne vaut pas confirmation de livraison. Les fichiers de relecture restent séparés du site public et du rapport temps réel.

## Cache des vols et consommation de l’API

Le scan importe une fois chaque rapport quotidien de `replays/AAAA-MM-JJ.json` dans `first-flights.json`. Les fichiers d’audit sont ignorés. Les premières observations par ICAO24 et indicatif ainsi que les immatriculations des relectures persistent entre les exécutions. Une observation en montée et la trace du même départ sont rapprochées dans une fenêtre de 30 minutes. Un indicatif déjà utilisé peut correspondre à un autre avion. Son exclusion est une règle de filtrage et ne prouve pas l’ancienneté de la cellule.

Chaque aérodrome nécessite une requête de zone pour découvrir les nouvelles adresses. L’API peut inclure des appareils déjà connus dans sa réponse. Ils sont filtrés localement. Un relevé réussi datant de moins de quatre minutes évite une nouvelle requête de zone. Seuls les départs encore suivis et absents du relevé sont recherchés par lot de 20 adresses. Après une réponse complète, le prochain suivi individuel attend 15 minutes. Sans réponse pour une adresse, les délais passent à 10, 20, 40 puis 60 minutes. Un HTTP 429 suspend les requêtes selon Retry-After, au minimum cinq minutes.

Dans `screening.json`, `api.zoneRequests` compte les appels par zone et `api.hexRequests` les appels groupés par transpondeur. `api.cacheHits` compte les lignes écartées dans les réponses des zones, sans équivalence directe en jetons économisés.

## Suivi depuis le sol avec le site Flightradar24

Le [tableau privé](suivi.md) est généré à partir du scan ADS-B, même quand le module API Flightradar24 est désactivé. Il est également repris dans le résumé GitHub Actions.

Les cinq liens en haut ouvrent les tableaux des départs. Chaque immatriculation ouvre directement la fiche avion sur Flightradar24. Si elle manque, utiliser le code ICAO24 de la ligne dans « Search for aircraft » sur [Data](https://www.flightradar24.com/data). Un indicatif de vol récent peut ouvrir la carte tant que le vol est actif. Contrôler que l’adresse, la date et l’origine correspondent. La lecture du site reste manuelle.

Le tableau conserve les signaux admissibles au sol pendant six heures. Un premier signal en vol sous la même adresse dans ce délai fait passer l’avion dans la liste des départs pendant 24 h. Le suivi ADS-B par adresse se poursuit hors zone dès le scan suivant, avec temporisation en cas de silence. Une identité déjà reçue au sol est conservée en cas de trame incomplète compatible. Les vols détectés uniquement en vol restent dans [screening.json](screening.json). La date du relevé permet de distinguer des données anciennes d’un signal en direct.

## Départs Flightradar24 en option

Le même workflow lance `fr24.mjs` toutes les cinq minutes selon le calendrier GitHub. **Par défaut, le module affiche `disabled` et ne contacte pas Flightradar24.** La surveillance ADS-B reste indépendante. Aucun navigateur, mot de passe, cookie Gold ou VPS n’est nécessaire.

Le compte Gold seul ne donne pas accès à l’API. La [FAQ FR24](https://fr24api.flightradar24.com/docs/faq) distingue les vols suivis des horaires futurs. Le module utilise [Flight Summary Light](https://fr24api.flightradar24.com/docs/endpoints/flight-summary/) conformément aux [conditions FR24](https://www.flightradar24.com/terms-of-service). Il ne lit pas le tableau web. Les départs simplement programmés restent à saisir séparément.

Le module API optionnel est déconnecté du workflow hébergé afin de ne pas contacter Flightradar24 directement.

### Ce que le robot vérifie

Une seule requête regroupe les départs de TLS/LFBO, XFW/EDHI, YMX/CYMX, BFM/KBFM et TSN/ZBTJ. Elle couvre les 30 premières minutes de recul puis reprend au dernier succès avec trois minutes de recouvrement, dans la limite de six heures. Un retard supérieur à six heures ou 200 résultats dans la requête principale donne `partial`. Une exécution lancée moins de quatre minutes après la précédente réussie réutilise le dernier rapport.

Les résultats sont dédoublonnés par identifiant de vol. La requête porte sur le premier signal, qui peut précéder le décollage. Un vol sans heure de décollage reste dans `pending` pendant deux heures au plus. Une seule requête supplémentaire par scan permet de suivre jusqu’à dix de ces vols à la fois. Seuls les décollages horodatés apparaissent dans `departures`. Le robot vérifie le site d’origine, les exclusions Airbus, les retours, les transferts et les historiques ADS-B disponibles. Une correspondance ADS-B peut compléter une identité. Une ligne à vérifier ne prouve pas une livraison.

`missing-token` indique une clé absente. Les erreurs 401, 402 et 403 entraînent une pause d’au moins une heure, les autres erreurs d’au moins quinze minutes. Vérifier la clé, les droits et les crédits avant de relancer. Le délai demandé par le serveur est respecté s’il est plus long. En cas d’échec, les données précédentes restent datées et la fenêtre de recherche principale échouée sera reprise. Les tests simulent les réponses sans utiliser de crédits.

## Repérer un vol prévu

Les vols prévus sont saisis dans [planned-flights.json](planned-flights.json) après comparaison du tableau des départs et de la fiche avion sur [Flightradar24](https://www.flightradar24.com/data). La collecte automatique de ces pages n’est pas active. Les liens de contrôle sont disponibles dans `screening.json`. En l’absence d’immatriculation, utiliser l’ICAO24 dans « Search for aircraft ».

Le tableau `planned` montre les prévisions éligibles de 24 h avant l’horaire programmé à 6 h après le plus tardif des horaires programmé et estimé. Les dates sont en UTC. Les indicatifs constructeur, les appareils d’essai, les retours au même aéroport et les identités déjà connues du cache sont écartés. Utiliser `cancelled: true` ou `priorFlight: true` si une annulation ou un vol précédent est constaté. Le champ `brandNew` décrit la fiche et ne prouve ni l’absence de vols antérieurs ni la livraison.

À partir de l’horaire programmé, une adresse prévue absente du relevé de zone rejoint le lot habituel des recherches ADS-B, avec les mêmes délais en cas d’absence. Une prévision seule ne crée aucun vol. L’enrichissement du modèle et de l’immatriculation nécessite la concordance de l’adresse et de l’indicatif, sans contradiction des données reçues. Un rapprochement hors zone ou en palier reste à vérifier. Le site public ne change pas.

## Surveillance avant décollage

La section `predepartures` de [screening.json](screening.json) regroupe TLS, XFW, YMX, BFM et TSN. Le workflow GitHub Actions le génère avec les mêmes réponses ADS-B que le scan en vol. Aucun navigateur, compte Gold, cookie ou appel supplémentaire n’est requis. Les liens Flightradar24 sont destinés à la consultation manuelle. Le rapport ne collecte pas les horaires sur ce site.

- `planned` regroupe les horaires encore valables saisis dans `planned-flights.json`.
- `signals` indique les transpondeurs inconnus de l’historique, reçus au sol depuis moins de 60 secondes dans les périmètres approximatifs des installations Airbus. Les types non admissibles connus, essais, immatriculations temporaires et indicatifs déjà utilisés sont écartés. Le rapport affiche une association avec une prévision si les identifiants disponibles concordent.
- `coverage` distingue un relevé effectué, la réutilisation d’un relevé récent et une source indisponible. `lastSeenUTC` indique la fraîcheur de chaque signal.

Un avion peut rester stationné plusieurs jours. Un signal ne suffit à établir ni l’âge de l’avion, ni un vol programmé, ni une livraison. Aucun signal au sol ne crée de premier vol ni d’entrée sur le site public. Le suivi des départs en vol fonctionne indépendamment.

## Retrouver un départ au-delà des 100 NM

La liste `groundWatch` de `screening.json` conserve chaque ICAO24 admissible pendant six heures après sa dernière observation sur une aire Airbus. La première exécution reprend les signaux du rapport précédent. Les relevés suivants recherchent les adresses manquantes par groupes de vingt sans limite géographique, en réutilisant les lots des autres suivis. Une adresse encore visible dans sa zone ne provoque pas de requête supplémentaire. Une absence de réponse ne vaut pas décollage.

Une position aérienne récente à plus de 300 pieds au-dessus de l’altitude du site et à au moins 100 nœuds peut rapprocher un signal au sol d’un vol lointain. Le rapport affiche alors `takeoff.lastGroundUTC` et le premier signal aérien, sans inventer d’heure de départ. Le rapprochement lointain reste à vérifier. Les filtres des essais et vols antérieurs restent actifs.

## Identification par ICAO24

Pour les cinq sites, le bot complète les immatriculations et types absents au sol et sur les départs des dernières 24 h. Il consulte [adsbdb](https://www.adsbdb.com/) puis [HexDB](https://hexdb.io/) si nécessaire, sans clé. Seule l’adresse ICAO24 est envoyée. Une réponse doit correspondre à cette adresse et aux données déjà connues. Le type OACI figure dans `type`, la désignation disponible dans `model` et la provenance dans `identitySource`. Une identité ne confirme ni l’origine ni la livraison.

Le cache `identities` de `first-flights.json` conserve une réponse complète sept jours, une réponse partielle ou absente une heure et une erreur quinze minutes. Au plus quatre nouvelles adresses sont recherchées par relevé. Les appareils récents peuvent manquer dans les bases. Pour le départ CSC316 du 22 décembre 2026 à Hambourg, la correspondance locale entre 7824DF et B-32TP (A321-271NX) se limite à ce vol.

## Vols antérieurs et horaires des appareils au sol

La relecture quotidienne construit un index des ICAO24 observés en vol dans le monde, sans requête par avion. Source et licence [archives ADSB.lol, ODbL 1.0](https://www.adsb.lol/docs/open-data/historical). Chaque index utilise un bit par adresse hexadécimale, à partir de deux observations à plus de 3 000 pieds et de 100 nœuds espacées d’au moins 20 secondes sur la même journée UTC. Les fichiers compressés des sept derniers jours au plus sont lus localement. Le contrôle se complète progressivement. Le tableau indique les jours effectivement disponibles et les adresses écartées sur les aires Airbus. Le cache des départs déjà connus reste actif. Un changement d’adresse, une réattribution, un vol récent ou une couverture incomplète peuvent fausser ce rapprochement. L’absence de vol dans ces données ne prouve pas que l’avion est neuf.

Pour les horaires, le module optionnel utilise [AirLabs Schedules](https://airlabs.co/docs/schedules). Ajouter uniquement une clé gratuite dans le secret Actions `AIRLABS_FREE_KEY` du dépôt. Sans clé, aucun appel n’est effectué. Les prévisions déjà saisies restent prioritaires. Le robot limite les appels à deux par relevé et quinze par jour UTC, avec cache d’une heure et pause en cas d’erreur. Vérifier le quota du compte. Aucun abonnement n’est acheté.

Une recherche nécessite un indicatif exploitable (trois lettres et un à quatre chiffres) et l’aéroport d’origine. Lorsque la réponse gratuite ne donne que le numéro IATA, seules les compagnies avec une correspondance connue peuvent être rapprochées. Le tableau utilise l’heure locale du départ. Le libellé « Vol possible » signale un horaire correspondant. Seule une concordance supplémentaire sur l’adresse ou l’immatriculation permet d’indiquer « Avion associé ». Les vols spéciaux peuvent manquer. Aucun horaire ne valide une livraison.

### Contrôle des vols déjà suivis

Chaque relevé réévalue également les avions déjà en vol ou en attente de vérification, même après un redémarrage. Seule une archive mondiale terminée avant le premier signal en vol peut prouver un vol antérieur. Le jour trouvé reste dans le dossier. Les exclusions sont détaillées dans la rubrique Historique du tableau de bord.

Les livraisons manuelles du site public sont consultées en lecture seule et mises en cache. Les correspondances uniques sur la date UTC et le site avec immatriculation concordante, ou à défaut ICAO24 ou indicatif concordant, apparaissent séparément dans « Déjà publiées ». Les identifiants contradictoires empêchent le rapprochement. Cette vérification ne modifie pas le site public.

### Recherche d’immatriculation AirLabs

Après adsbdb et HexDB, le bot utilise [AirLabs Flights](https://airlabs.co/docs/flights) avec le secret AIRLABS_FREE_KEY. Il exige une seule correspondance ICAO24 et un type compatible. Une absence dans les vols en direct ne prouve rien. Le résultat positif reste en cache 24 h. Une recherche infructueuse est différée de 15 minutes au sol ou une heure en vol.

Une recherche d’identité au plus par scan. Horaires et identités partagent 15 tentatives par jour et 450 par mois UTC. Ces compteurs locaux incluent les erreurs et excluent les appels extérieurs au bot.

### Départs prévus avant émission ADS-B

Le bot consulte AirLabs Schedules avant le relevé ADS-B, un site par exécution, au plus une fois par jour local et par site à partir de 6 h. Les requêtes partagent les plafonds des autres fonctions AirLabs. Le forfait peut omettre les vols spéciaux et les identités. Seules les lignes avec ICAO24, immatriculation, type et indicatif exploitables entrent dans le suivi. Les fiches Flightradar24 vérifiées manuellement dans planned-flights.json sont prioritaires. Le robot ne consulte pas automatiquement les pages web Flightradar24.

Après filtrage des historiques, la recherche ciblée commence une heure avant le plus tôt des horaires prévu et estimé, puis reprend à chaque relevé disponible. Le premier signal en vol compatible avec la prévision déclenche un contrôle AirLabs Flights sous réserve du budget. Une correspondance confirme uniquement l’identité. Le contrôle ne valide pas la livraison et ne publie rien. Les deux derniers horaires connus de chaque fiche manuelle restent fixes jusqu’à correction.

### Consultation horaire des départs sur GitHub

Le workflow fr24-mac.yml ouvre Chrome en arrière-plan sur airbus-fr24-mac, sans Codex ni proxy. La session macOS doit être ouverte et le Mac réveillé, avec accès Internet. GitHub demande le contrôle à la minute 32 de chaque heure. Les retards de planification et la veille peuvent espacer les passages. Le délai minimum est de 60 minutes. Après le contrôle, GitHub lance le scan ADS-B qui rapproche les prévisions des signaux en vol et vérifie les identités avec AirLabs dans le quota partagé. Dix fiches d’avions au maximum sont examinées par passage. Les horaires sont interprétés en heure locale de départ. Le contrôle reste limité aux lignes visibles, aux immatriculations renseignées et aux compagnies reconnues. Les vols absents, retardés, modifiés ou sans fiche peuvent échapper au suivi.

Le fichier fr24-board.json est géré par Actions, séparément des fiches manuelles. Les prévisions passent par les filtres privés habituels. Le tableau indique le dernier essai et le nombre de sites lus. En cas de refus, la lecture s’arrête sans contournement. Une erreur 429 reporte le prochain contrôle selon Retry-After, ou de six heures par défaut. Les scans ADS-B continuent.

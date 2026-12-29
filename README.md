# Les Saisies 3D — Espace Diamant

**App en ligne : https://marius-duyck.github.io/les-saisies-3d/**

Carte 3D du domaine skiable de l'Espace Diamant (Les Saisies, Bisanne 1500, Hauteluce, Crest-Voland/Cohennoz, Notre-Dame-de-Bellecombe, Flumet, Praz-sur-Arly) : vrai relief, pistes colorées par difficulté, remontées, fiche de chaque piste.

## Fonctionnalités

- **Carte** : relief 3D réglable, fond hiver ou photo, pistes par couleur, remontées, fiche au clic, recherche, webcams.
- **Itinéraire** : départ et arrivée (recherche, clic sur la carte ou « Partir d'ici / Y aller » dans une fiche), filtre de niveau, option sans téléski, étapes détaillées, temps estimé et survol 3D.

- **Webcams** : les 10 webcams officielles de lessaisies.com placées sur la carte ; au clic, le direct s'affiche avec le lecteur officiel (Trinum / Skaping) et un lien vers la page officielle.

- **Ouvertures en direct** : bulletin officiel de l'Espace Diamant (pistes, remontées, damage, risque d'avalanche). Ce qui est fermé passe en gris et les itinéraires l'évitent. Au-delà de 100 min, le bulletin n'est plus utilisé pour filtrer.
- **Rentrer** : trajet jusqu'au point de retour (modifiable), heure limite de départ avec 15 min de marge, alerte quand l'app est ouverte et le GPS allumé.
- **Secours** : 112, service des pistes, position exacte à lire ou envoyer, postes de secours. Fonctionne sans réseau de données.
- **Où skier maintenant** : pistes classées selon ouverture, soleil, vent, damage et temps d'accès.
- **Pistes faites** : à cocher, ou cochées par le GPS et les traces importées.
- **Film 3D** : une trace GPX rejouée en 3D, à enregistrer en vidéo si le navigateur le permet.
- **Temps réel sur la carte** : neige, pluie, brouillard, nuit. **Sommets** : noms à l'horizon, à la boussole ou à travers la caméra.
- **Restaurants** : une cinquantaine d'adresses sur les pistes ou à leur pied, avec horaires du jour, téléphone, accès et itinéraire. Les horaires viennent des fiches des offices de tourisme ; quand ils ne sont pas publiés, l'app le dit.
- **Soleil** : bouton soleil sur la carte. Pour une date et une heure, le relief montre les versants éclairés (doré = plein soleil, orangé = rasant, bleu = ombre), avec lecture de la journée, boussole du soleil et part des pistes au soleil. Un clic sur un versant donne son orientation et ses heures de soleil. Les montagnes sont prises en compte jusqu'à environ 35 km ; pas les arbres, les bâtiments ni les nuages.
- **Météo** : prévisions 7 jours au sommet (Mont Bisanne, 2 000 m) et en bas (Hauteluce, 1 150 m) : températures, vent, neige fraîche, isotherme 0 °C ; lien vers le bulletin d'avalanche (BERA) du Beaufortain.

- **Ma journée** : programme de la journée (pistes et remontées dans l'ordre, tracé avec les liaisons), pistes favorites, point de rendez-vous partageable (message avec lien OpenStreetMap), import d'une trace GPX (descentes, remontées reconnues, vitesse max, dénivelés). Une journée d'exemple est fournie.
- **Affichage** : fonds Hiver, Photo, Plan IGN ou OSM, relief, éléments affichés et mode sombre, avec le bouton des calques sur la carte.

Favoris, programme et rendez-vous sont gardés dans le navigateur.

- **Sur téléphone** : interface tactile, position GPS avec la piste où l'on se trouve, itinéraire depuis sa position, et domaine téléchargeable (≈ 40 Mo) pour fonctionner sans réseau.

## Sur le téléphone, pour les pistes

1. Ouvrir https://marius-duyck.github.io/les-saisies-3d/ dans Safari (iPhone) ou Chrome (Android).
2. L'ajouter à l'écran d'accueil, puis l'ouvrir depuis son icône.
3. En Wi-Fi, onglet **Domaine**, tout en bas : **Télécharger le domaine**.

Sans réseau, tout marche sauf le Plan IGN, OpenStreetMap, les webcams et les nouvelles prévisions météo.

## Lancer l'app sur l'ordinateur

- **Mac** : double-cliquez sur `Lancer Les Saisies 3D.command` (la première fois : clic droit → Ouvrir).
- **Windows** : double-cliquez sur `Lancer Les Saisies 3D.bat`.
- Ou en ligne de commande : `python3 serve.py`

L'app s'ouvre dans le navigateur sur http://localhost:8765. Fermez la fenêtre du terminal pour l'arrêter.
Seul Python 3 est nécessaire (déjà présent sur Mac). Une connexion internet est requise pour le fond de carte et le relief.

## Mettre à jour les pistes et remontées

```
python3 scripts/update_data.py
```

Le script télécharge les données OpenSkiMap (environ 300 Mo lus en flux, rien n'est gardé à part le domaine), ne garde que l'Espace Diamant et écrit le résultat dans `docs/data/`.

Restaurants et horaires (à refaire en début de saison, 15 à 25 min) :

```
python3 scripts/update_restaurants.py
```

## Ouvertures en direct

`scripts/live_status.py` lit le bulletin public et produit `live.json`, déposé sur la branche `live`. `scripts/live.yml` est la tâche GitHub qui le refait toutes les 10 min en journée ; elle s'installe dans `.github/workflows/live.yml`. La correspondance entre les noms du bulletin et la carte est dans `docs/data/correspondance.json` (`scripts/match_live.py`).

## Mettre en ligne une modification

Le dossier `docs/` est le site publié par GitHub Pages. Après une modification :

```
python3 scripts/build_offline.py
```

puis commit et push. Les téléphones prennent la nouvelle version à l'ouverture suivante.

## Sources (gratuites, sans clé API)

- Restaurants : fiches des offices de tourisme des Saisies et du Val d'Arly (informations pratiques, avec lien vers chaque fiche), et OpenStreetMap
- Ouvertures : bulletin public de l'Espace Diamant (Lumiplan). Sommets : OpenStreetMap
- Webcams : lecteurs officiels intégrés par lessaisies.com (webcam-hd.com / Trinum et Skaping). La liste et les positions sont dans `docs/data/webcams.json` (à modifier à la main si la station change ses webcams).

- Pistes et remontées : [OpenSkiMap](https://openskimap.org), © contributeurs [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL)
- Fond de carte : orthophotos et Plan IGN via la Géoplateforme (data.geopf.fr), © IGN ; ou OpenStreetMap
- Météo : [Open-Meteo](https://open-meteo.com) (CC BY 4.0) ; avalanches : Météo-France
- Relief : Mapzen Terrain Tiles (AWS Open Data, format Terrarium)
- Fond « Hiver » : photos aériennes IGN recolorées par l'app (ce n'est pas l'enneigement réel)
- Police Archivo (OFL) et icônes Lucide (ISC), licences dans `docs/vendor/`
- Moteur 3D : MapLibre GL JS (licence BSD, inclus dans `docs/vendor/`)

Aucune clé API n'est nécessaire. Si une source en demandait une plus tard, elle irait dans un fichier `.env` (ignoré par git).

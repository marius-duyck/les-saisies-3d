# Les Saisies 3D — Espace Diamant

Carte 3D du domaine skiable de l'Espace Diamant (Les Saisies, Bisanne 1500, Hauteluce, Crest-Voland/Cohennoz, Notre-Dame-de-Bellecombe, Flumet, Praz-sur-Arly) : vrai relief, pistes colorées par difficulté, remontées, fiche de chaque piste.

## Fonctionnalités

- **Carte** : relief 3D réglable, fonds IGN / OSM, pistes par couleur, remontées, fiche au clic, recherche, légende.
- **Itinéraire** : départ et arrivée (recherche, clic sur la carte ou « Partir d'ici / Y aller » dans une fiche), filtre de niveau, option sans téléski, étapes détaillées, temps estimé et survol 3D.

- **Webcams** : les 10 webcams officielles de lessaisies.com placées sur la carte ; au clic, le direct s'affiche avec le lecteur officiel (Trinum / Skaping) et un lien vers la page officielle.

## Lancer l'app

- **Mac** : double-cliquez sur `Lancer Les Saisies 3D.command` (la première fois : clic droit → Ouvrir).
- **Windows** : double-cliquez sur `Lancer Les Saisies 3D.bat`.
- Ou en ligne de commande : `python3 serve.py`

L'app s'ouvre dans le navigateur sur http://localhost:8765. Fermez la fenêtre du terminal pour l'arrêter.
Seul Python 3 est nécessaire (déjà présent sur Mac). Une connexion internet est requise pour le fond de carte et le relief.

## Mettre à jour les pistes et remontées

```
python3 scripts/update_data.py
```

Le script télécharge les données OpenSkiMap (environ 300 Mo lus en flux, rien n'est gardé à part le domaine), ne garde que l'Espace Diamant et écrit le résultat dans `web/data/`.

## Sources (gratuites, sans clé API)

- Webcams : lecteurs officiels intégrés par lessaisies.com (webcam-hd.com / Trinum et Skaping). La liste et les positions sont dans `web/data/webcams.json` (à modifier à la main si la station change ses webcams).

- Pistes et remontées : [OpenSkiMap](https://openskimap.org), © contributeurs [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL)
- Fond de carte : orthophotos et Plan IGN via la Géoplateforme (data.geopf.fr), © IGN ; ou OpenStreetMap
- Relief : Mapzen Terrain Tiles (AWS Open Data, format Terrarium)
- Moteur 3D : MapLibre GL JS (inclus dans `web/vendor/`)

Aucune clé API n'est nécessaire. Si une source en demandait une plus tard, elle irait dans un fichier `.env` (ignoré par git).

#!/bin/bash
# Double-cliquez sur ce fichier pour lancer l'app (fermez la fenêtre Terminal pour l'arrêter).
cd "$(dirname "$0")"
exec python3 serve.py

#!/usr/bin/env python3
"""Régénère docs/precache.js : la liste des fichiers que le téléphone garde hors connexion.

À lancer après toute modification dans docs/ (le numéro de version change et les
téléphones récupèrent la nouvelle version à l'ouverture suivante).
"""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "docs"
SKIP = {"sw.js", "precache.js", ".nojekyll", ".DS_Store"}


def build():
    files = sorted(p for p in ROOT.rglob("*") if p.is_file() and p.name not in SKIP)
    # empreinte de chaque fichier : le téléphone ne retélécharge que ce qui a changé
    names = {
        "./" if p.name == "index.html" else p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()[:10]
        for p in files
    }
    h = hashlib.sha256((ROOT / "sw.js").read_bytes() + json.dumps(names, sort_keys=True).encode())
    data = {"version": h.hexdigest()[:12], "files": names}
    (ROOT / "precache.js").write_text("self.PRECACHE = %s;\n" % json.dumps(data, ensure_ascii=False, indent=1), "utf-8")
    print("Hors connexion : version %s, %d fichiers" % (data["version"], len(names)))


if __name__ == "__main__":
    build()

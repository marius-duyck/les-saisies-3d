#!/usr/bin/env python3
"""Lit le bulletin public de l'Espace Diamant et l'écrit en JSON (ouvertures, horaires, neige).

Usage :  python3 scripts/live_status.py sortie.json

Lancé toutes les 10 minutes environ, en journée, par GitHub (.github/workflows/live.yml) : le
bulletin officiel (Lumiplan) ne peut pas être lu directement par un navigateur depuis un autre site.
Une seule page est demandée à chaque passage.
"""
import html
import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone

URL = "https://bulletinv3.lumiplan.pro/bulletin.php?station=espace-diamant&lang=fr&isSoir=false"
# état : o ouvert, p prévu aujourd'hui, r retardé, a arrêt momentané, f fermé, h hors période
STATE = {"opened": "o", "scheduled": "p", "delayed": "r", "on_hold": "a", "closed": "f", "out_period": "h"}
GROOM = {"groomed": "damée", "evening_groomed": "damée hier soir", "morning_groomed": "damée ce matin", "partially_groomed": "damée en partie", "not_groomed": "non damée"}
strip = lambda s: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()


def fetch():
    for i in range(4):
        try:
            req = urllib.request.Request(URL, headers={"User-Agent": "les-saisies-3d (github.com/marius-duyck/les-saisies-3d)"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:
            err = e
            time.sleep(10 * (i + 1))
    sys.exit("Bulletin injoignable : %s" % err)


def parse(page):
    m = re.search(r"Mis à jour le (\d\d)/(\d\d)/(\d{4}) à (\d\d:\d\d)", strip(page))
    if not m:
        sys.exit("Bulletin illisible : date absente")
    items = []
    for card in re.split(r'<div class="bloc_title"><h2 class="bloc_title_text">', page)[1:]:
        sector = strip(card.split("</h2>", 1)[0])
        for b in card.split('<div class="POI_info">')[1:]:
            name = re.search(r'class="nom">(.*?)</span>', b, re.S)
            typ = re.search(r"image/type/([\w-]+)\.svg", b)
            state = re.search(r"etats/lp_runway_trail_(\w+)\.svg", b)
            if not (name and typ and state):
                continue
            hours = re.search(r'class="heure">(.*?)</div>', b, re.S)
            msg = re.search(r'class="message">(.*?)</span>', b, re.S)
            groom = re.search(r"image/damage/(\w+)\.svg", b)
            x = {"s": sector, "n": strip(name.group(1)), "t": typ.group(1), "e": STATE.get(state.group(1), "?")}
            h = re.findall(r"\d\d:\d\d", hours.group(1)) if hours else []
            if len(h) == 2:
                x["h"] = h
            if groom and groom.group(1) in GROOM:
                x["d"] = GROOM[groom.group(1)]
            if msg and strip(msg.group(1)):
                x["m"] = strip(msg.group(1))[:120]
            items.append(x)
    if len(items) < 100:
        sys.exit("Bulletin incomplet : %d éléments" % len(items))
    d, mo, y, hm = m.groups()
    risk = [int(r) for r in re.findall(r'avalanche_image"[^>]*src="image/avalanche_risk/R(\d)|image/avalanche_risk/R(\d)\.svg"[^>]*class="avalanche_image', page) for r in r if r]
    return {"maj": "%s-%s-%sT%s" % (y, mo, d, hm), "lu": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "source": "Espace Diamant (bulletin Lumiplan)", "avalanche": max(risk) if risk else None, "items": items}


if __name__ == "__main__":
    out = json.dumps(parse(fetch()), ensure_ascii=False, separators=(",", ":"))
    with open(sys.argv[1] if len(sys.argv) > 1 else "/dev/stdout", "w", encoding="utf-8") as f:
        f.write(out)

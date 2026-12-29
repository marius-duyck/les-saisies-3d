#!/usr/bin/env python3
"""Associe les noms du bulletin officiel aux pistes et remontées de l'app (docs/data/correspondance.json).

Usage :  python3 scripts/match_live.py bulletin.json     (bulletin.json : sortie de live_status.py)
À relancer si la station renomme des pistes ou après update_data.py. Les noms sans équivalent sont affichés.
"""
import difflib
import json
import re
import sys
import unicodedata
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "docs" / "data"
REGION = {
    "Crest Voland Cohennoz": {"Crest-Voland", "Cohennoz"}, "ND de Bellecombe": {"Notre-Dame-de-Bellecombe"},
    "Praz sur Arly": {"Praz-sur-Arly", "Megève"}, "Flumet": {"Flumet"},
    "Domaine Alpin": {"Hauteluce", "Villard-sur-Doron"}, "Remontées Mécaniques": {"Hauteluce", "Villard-sur-Doron"},
}
COLOR = {"GREEN": "verte", "BLUE": "bleue", "RED": "rouge", "BLACK": "noire"}
LIFTS = {"GONDOLA", "CHAIRLIFT", "DETACHABLE_CHAIRLIFT", "SURFACE_LIFT", "ROPE_TOW", "MAGIC_CARPET", "LIFTS"}
KIND = {"GONDOLA": {"gondola", "cable_car"}, "CHAIRLIFT": {"chair_lift"}, "DETACHABLE_CHAIRLIFT": {"chair_lift"}}
# décidé à la main : nom du bulletin -> noms dans l'app (None : pas d'équivalent)
MANUAL = json.loads((Path(__file__).resolve().parent / "correspondances_manuelles.json").read_text("utf-8")) if (Path(__file__).resolve().parent / "correspondances_manuelles.json").exists() else {}


def norm(s, lift=False):
    s = unicodedata.normalize("NFD", s.lower().replace("œ", "oe")).encode("ascii", "ignore").decode()
    if lift:
        s = re.sub(r"^(tsd|tsf|ts|tk|tc|tcd\d*|tapis|telecorde)\b", " ", s)
    s = re.sub(r"\b(partie (haute|basse)|variante facile|rouge|bleue|bleu|noire|verte|liaison|acces|piste)\b", " ", s) if not lift else s
    s = re.sub(r"\b(de|du|des|la|le|les|l|d|a|en)\b|[^a-z0-9]+", " ", s.replace("'", " "))
    return " ".join(w.rstrip("s") if len(w) > 3 else w for w in s.split())


def main():
    live = json.load(open(sys.argv[1], encoding="utf-8"))["items"]
    P = [f["properties"] for f in json.loads((DATA / "pistes.geojson").read_text("utf-8"))["features"] if f["properties"]["name"]]
    L = [f["properties"] for f in json.loads((DATA / "remontees.geojson").read_text("utf-8"))["features"] if f["properties"]["name"]]
    out, miss, doubt = {}, [], []
    for x in live:
        if x["s"] not in REGION:
            continue
        key, lift = x["s"] + "|" + x["n"], x["t"] in LIFTS
        color = next((v for k, v in COLOR.items() if x["t"].endswith(k)), None)
        pool = L if lift else P
        ident = (lambda p: p["id"]) if lift else (lambda p: p["group"])
        if key in MANUAL or x["n"] in MANUAL:
            m = MANUAL.get(key, MANUAL.get(x["n"]))
            if m:
                reg = [p for p in pool if p["name"] in m and p["locality"] in REGION[x["s"]]] or [p for p in pool if p["name"] in m]
                out[key] = {"l" if lift else "p": sorted({ident(p) for p in reg})}
                if not reg:
                    miss.append((key, "manuel introuvable", m))
            continue
        if not lift and not x["t"].startswith(("DOWNHILL", "BUMP", "BOARDER", "SKI_TOURING")):
            continue
        n, best = norm(x["n"], lift), []
        for p in pool:
            r = difflib.SequenceMatcher(None, n, norm(p["name"], lift)).ratio()
            r += 0.12 * (p["locality"] in REGION[x["s"]])
            if lift:
                k = KIND.get(x["t"])
                r += 0.08 if (k and p["liftType"] in k) or (not k and p["liftType"] not in ("chair_lift", "gondola")) else -0.25
            else:
                r += 0.1 if p["difficulty"] == color else -0.12
            best.append((r, p))
        top = max(b[0] for b in best)
        got = [p for r, p in best if r >= top - 0.001]
        if top < 0.999:
            miss.append((key, x["t"], [(round(r, 2), p["name"], p.get("difficulty") or p["liftType"], p["locality"]) for r, p in sorted(best, key=lambda b: -b[0])[:3]]))
            continue
        if top < 1.19:
            doubt.append((round(top, 2), key, x["t"], sorted({(p["name"], p.get("difficulty") or p["liftType"], p["locality"]) for p in got})))
        out[key] = {"l" if lift else "p": sorted({ident(p) for p in got})}
    print("associés %d ; douteux %d ; sans équivalent %d" % (len(out), len(doubt), len(miss)))
    for d in sorted(doubt):
        print("  ?", *d)
    for m in miss:
        print("  -", *m)
    ul = {p["id"] for p in L} - {i for v in out.values() for i in v.get("l", [])}
    up = {p["group"] for p in P} - {i for v in out.values() for i in v.get("p", [])}
    print("remontées de l'app non suivies :", sorted("%s (%s, %s)" % (p["name"], p["liftType"], p["locality"]) for p in L if p["id"] in ul))
    print("pistes de l'app non suivies :", sorted({"%s (%s, %s)" % (p["name"], p["difficulty"], p["locality"]) for p in P if p["group"] in up}))
    (DATA / "correspondance.json").write_text(json.dumps(out, ensure_ascii=False, indent=0), "utf-8")


if __name__ == "__main__":
    main()

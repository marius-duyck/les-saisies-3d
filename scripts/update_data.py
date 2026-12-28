#!/usr/bin/env python3
"""Met à jour les pistes et remontées de l'Espace Diamant depuis OpenSkiMap.

Usage :  python3 scripts/update_data.py

Source : OpenSkiMap (https://openskimap.org), données © contributeurs OpenStreetMap (ODbL).
Le script télécharge les exports mondiaux d'OpenSkiMap en flux (sans tout garder en
mémoire), ne conserve que ce qui appartient au domaine choisi et écrit le résultat
dans docs/data/.
"""
import gzip
import io
import json
import math
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

SKI_AREA_NAME = "Espace Diamant"
BASE = "https://tiles.openskimap.org/geojson"
OUT = Path(__file__).resolve().parent.parent / "docs" / "data"
UA = {"User-Agent": "SaisiesMap3D/1.0 (usage personnel)"}


def log(msg):
    print(msg, flush=True)


def open_url(url):
    req = urllib.request.Request(url, headers=UA)
    return urllib.request.urlopen(req, timeout=120)


def stream_features(url, keep):
    """Lit un FeatureCollection OpenSkiMap (une feature par ligne) en flux."""
    resp = open_url(url)
    total = int(resp.headers.get("Content-Length") or 0)
    counter = {"n": 0}

    class Counting(io.RawIOBase):
        def readable(self):
            return True

        def readinto(self, b):
            data = resp.read(len(b))
            counter["n"] += len(data)
            b[: len(data)] = data
            return len(data)

    raw = io.BufferedReader(Counting(), buffer_size=1 << 20)
    src = gzip.GzipFile(fileobj=raw) if url.endswith(".gz") else raw
    text = io.TextIOWrapper(src, encoding="utf-8")
    out, last = [], 0
    for line in text:
        if keep(line):
            line = line.strip().rstrip(",")
            if line.startswith("{"):
                out.append(json.loads(line))
        now = time.time()
        if total and now - last > 2:
            last = now
            sys.stdout.write("\r  %3d %% téléchargé" % (100 * counter["n"] / total))
            sys.stdout.flush()
    if total:
        sys.stdout.write("\r  100 % téléchargé\n")
    return out


def haversine(a, b):
    r = 6371008.8
    la1, la2 = math.radians(a[1]), math.radians(b[1])
    dla, dlo = la2 - la1, math.radians(b[0] - a[0])
    h = math.sin(dla / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin(dlo / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def lines_of(geom):
    if geom["type"] == "LineString":
        return [geom["coordinates"]]
    if geom["type"] == "MultiLineString":
        return geom["coordinates"]
    if geom["type"] == "Polygon":
        return [geom["coordinates"][0]]
    if geom["type"] == "MultiPolygon":
        return [p[0] for p in geom["coordinates"]]
    return []


def measures(geom):
    length, zs, first, last = 0.0, [], None, None
    for line in lines_of(geom):
        for i, c in enumerate(line):
            if len(c) > 2 and c[2] is not None:
                zs.append(c[2])
            if i:
                length += haversine(line[i - 1], c)
        if line:
            first = first or line[0]
            last = line[-1]
    z = lambda c: c[2] if c and len(c) > 2 else None
    return {
        "length": round(length),
        "zmax": round(max(zs)) if zs else None,
        "zmin": round(min(zs)) if zs else None,
        "zstart": round(z(first)) if z(first) is not None else None,
        "zend": round(z(last)) if z(last) is not None else None,
    }


# Couleurs françaises : novice = verte, easy = bleue, intermediate = rouge, advanced/expert = noire
DIFF = {
    "novice": "verte",
    "easy": "bleue",
    "intermediate": "rouge",
    "advanced": "noire",
    "expert": "noire",
    "extreme": "noire",
    "freeride": "freeride",
}
COLOR_NAME = {"green": "verte", "blue": "bleue", "red": "rouge", "black": "noire", "orange": "freeride"}

LIFT_FR = {
    "chair_lift": "Télésiège",
    "gondola": "Télécabine",
    "cable_car": "Téléphérique",
    "mixed_lift": "Télémix",
    "drag_lift": "Téléski",
    "t-bar": "Téléski",
    "j-bar": "Téléski",
    "platter": "Téléski",
    "rope_tow": "Fil neige",
    "magic_carpet": "Tapis",
    "funicular": "Funiculaire",
    "zip_line": "Tyrolienne",
}


def run_feature(f):
    p, g = f["properties"], f["geometry"]
    m = measures(g)
    diff = DIFF.get(p.get("difficulty") or "")
    if not diff:
        diff = COLOR_NAME.get(p.get("colorName") or "", "inconnue")
    props = {
        "id": p["id"],
        "kind": "piste",
        "name": p.get("name") or "",
        "ref": p.get("ref") or "",
        "difficulty": diff,
        "grooming": p.get("grooming"),
        "lit": p.get("lit"),
        "snowmaking": p.get("snowmaking"),
        "area": g["type"].endswith("Polygon"),
        **m,
        "drop": (m["zstart"] - m["zend"]) if m["zstart"] is not None and m["zend"] is not None else None,
        "osm": next((s["id"] for s in p.get("sources", []) if s.get("type") == "openstreetmap"), None),
        "locality": next(
            (pl["localized"]["en"].get("locality") for pl in (p.get("places") or []) if pl.get("localized")),
            None,
        ),
    }
    return {"type": "Feature", "geometry": g, "properties": props}


def lift_feature(f):
    p, g = f["properties"], f["geometry"]
    m = measures(g)
    lt = p.get("liftType") or ""
    props = {
        "id": p["id"],
        "kind": "remontee",
        "name": p.get("name") or "",
        "ref": p.get("ref") or "",
        "liftType": lt,
        "liftLabel": LIFT_FR.get(lt, "Remontée"),
        "capacity": p.get("capacity"),
        "occupancy": p.get("occupancy"),
        "duration": p.get("duration"),
        "detachable": p.get("detachable"),
        "bubble": p.get("bubble"),
        "heating": p.get("heating"),
        **m,
        "rise": (m["zend"] - m["zstart"]) if m["zstart"] is not None and m["zend"] is not None else None,
        "osm": next((s["id"] for s in p.get("sources", []) if s.get("type") == "openstreetmap"), None),
        "locality": next(
            (pl["localized"]["en"].get("locality") for pl in (p.get("places") or []) if pl.get("localized")),
            None,
        ),
    }
    return {"type": "Feature", "geometry": g, "properties": props}


def bbox_of(features):
    xs, ys = [], []
    for f in features:
        for line in lines_of(f["geometry"]):
            for c in line:
                xs.append(c[0])
                ys.append(c[1])
    return [min(xs), min(ys), max(xs), max(ys)]


def assign_groups(features):
    """Regroupe les tronçons d'une même piste (même nom, même couleur, qui se touchent)."""
    parent = list(range(len(features)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def ends(f):
        out = []
        for line in lines_of(f["geometry"]):
            out += [line[0], line[-1]]
        return out

    def verts(f):
        return [c for line in lines_of(f["geometry"]) for c in line]

    by_key = {}
    for i, f in enumerate(features):
        p = f["properties"]
        if p["name"]:
            by_key.setdefault((p["name"].lower(), p["difficulty"]), []).append(i)
    for idx in by_key.values():
        for a in idx:
            for b in idx:
                if a < b and find(a) != find(b):
                    if any(haversine(e, v) < 120 for e in ends(features[a]) for v in verts(features[b])) or any(
                        haversine(e, v) < 120 for e in ends(features[b]) for v in verts(features[a])
                    ):
                        parent[find(a)] = find(b)
    for i, f in enumerate(features):
        f["properties"]["group"] = features[find(i)]["properties"]["id"][:12]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    log("1/3  Recherche du domaine « %s » dans OpenSkiMap…" % SKI_AREA_NAME)
    with open_url(BASE + "/ski_areas.geojson") as r:
        areas = json.load(r)["features"]
    match = [a for a in areas if (a["properties"].get("name") or "").strip().lower() == SKI_AREA_NAME.lower()]
    if not match:
        sys.exit("Domaine introuvable : %s" % SKI_AREA_NAME)
    area = match[0]
    area_id = area["properties"]["id"]
    log("  trouvé : %s" % area_id)

    log("2/3  Pistes (fichier mondial ~260 Mo, téléchargé en flux)…")
    runs = stream_features(BASE + "/runs.geojson.gz", lambda l: area_id in l)
    runs = [r for r in runs if any(a["properties"]["id"] == area_id for a in r["properties"].get("skiAreas", []))]
    runs = [r for r in runs if (r["properties"].get("status") or "operating") == "operating"]
    downhill = [run_feature(r) for r in runs if "downhill" in (r["properties"].get("uses") or [])]
    downhill.sort(key=lambda f: (f["properties"]["name"], f["properties"]["id"]))
    assign_groups(downhill)
    log("  %d pistes de ski alpin" % len(downhill))

    log("3/3  Remontées mécaniques…")
    lifts = stream_features(BASE + "/lifts.geojson.gz", lambda l: area_id in l)
    lifts = [l for l in lifts if any(a["properties"]["id"] == area_id for a in l["properties"].get("skiAreas", []))]
    lifts = [lift_feature(l) for l in lifts if (l["properties"].get("status") or "operating") == "operating"]
    log("  %d remontées" % len(lifts))

    fc = lambda feats: {"type": "FeatureCollection", "features": feats}
    (OUT / "pistes.geojson").write_text(json.dumps(fc(downhill), ensure_ascii=False, separators=(",", ":")), "utf-8")
    (OUT / "remontees.geojson").write_text(json.dumps(fc(lifts), ensure_ascii=False, separators=(",", ":")), "utf-8")
    meta = {
        "name": SKI_AREA_NAME,
        "openskimapId": area_id,
        "bbox": bbox_of(downhill + lifts),
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "counts": {"pistes": len(downhill), "remontees": len(lifts)},
        "source": "OpenSkiMap / © contributeurs OpenStreetMap (ODbL)",
    }
    (OUT / "domaine.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), "utf-8")
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from build_offline import build
    build()
    log("Terminé ✔  Données écrites dans %s" % OUT)


if __name__ == "__main__":
    main()

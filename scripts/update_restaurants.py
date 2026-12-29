#!/usr/bin/env python3
"""Met à jour docs/data/restaurants.json : restaurants sur les pistes ou à leur pied.

Usage :  python3 scripts/update_restaurants.py      (15 à 25 min : les sites sont lents)

Sources : fiches officielles des offices de tourisme des Saisies et du Val d'Arly (horaires,
téléphone, accès) et OpenStreetMap (emplacements, établissements sans fiche). Seules des
informations pratiques sont reprises, avec un lien vers chaque fiche ; ni photos ni textes.
"""
import html
import json
import math
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "docs" / "data"
CACHE = Path(sys.argv[sys.argv.index("--cache") + 1]) if "--cache" in sys.argv else None
UA = {"User-Agent": "Mozilla/5.0 (compatible; SaisiesMap3D; usage personnel)"}
LS, VA = "https://www.lessaisies.com", "https://www.valdarly-montblanc.com"
LISTS = [
    LS + "/une-fois-sur-place/restaurants-hiver/",
    VA + "/sejourner/boire-et-manger/",
    VA + "/villages-stations/crest-voland-cohennoz/boire-et-manger-a-crest-voland-cohennoz/",
    VA + "/villages-stations/notre-dame-de-bellecombe/boire-et-manger-a-notre-dame-de-bellecombe/",
    VA + "/villages-stations/flumet-st-nicolas-la-chapelle/boire-et-manger-a-flumet-st-nicolas-la-chapelle/",
]
# fiches présentes dans les plans de site mais pas toujours dans les listes
EXTRA = re.compile(r"/offres/(le-panoramique-2000|le-benetton|chalet-mignod|le-chalet-des-marmottes|les-halles-de-bisanne|la-cavale|brasserie-le-1650|chez-gaston|le-chavan|bellasta|refuge-du-lachat|restaurant-le-refuge-du-lachat|au-coeur-du-diamant|la-montagnette|le-tetras|la-belle-metairie|le-serasson|yetis?|restaurant-[^/]*)[^/]*-fr-\d+/")
VILLAGES = [(6.5370, 45.7580), (6.5005, 45.7840), (6.5035, 45.7925), (6.5175, 45.8085), (6.5155, 45.8190), (6.5855, 45.8410), (6.5050, 45.7372), (6.5830, 45.7500), (6.5335, 45.8216)]
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter"]
DAYS = {"lundi": 1, "mardi": 2, "mercredi": 3, "jeudi": 4, "vendredi": 5, "samedi": 6, "dimanche": 0}
KX = math.cos(math.radians(45.78)) * 111320


def get(url, tries=5, data=None):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA, data=data), timeout=60) as r:
                return r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code in (404, 410):
                return ""
            err = e
        except Exception as e:
            err = e
        time.sleep(5 * (i + 1))
    print("  abandon :", url, err)
    return ""


def cached(name, make):
    if CACHE and (CACHE / name).exists():
        return (CACHE / name).read_text("utf-8")
    s = make()
    if CACHE and s:
        (CACHE / name).write_text(s, "utf-8")
    return s


def discover():
    urls = {}
    for page in LISTS:
        for n in range(1, 15):
            found = re.findall(r'https://www[^"]*?/offres/[^"#?]*', get(page + ("?listpage=%d" % n if n > 1 else "")))
            new = [u for u in found if slug(u) not in urls]
            for u in new:
                urls.setdefault(slug(u), u)
            time.sleep(0.7)
            if not found or (n > 1 and not new):
                break
    for base in (LS, VA):
        for sm in re.findall(r"<loc>([^<]*sitemap[^<]*)", get(base + "/sitemap.xml")):
            for u in re.findall(r"<loc>([^<]*)", get(sm)):
                if EXTRA.search(u):
                    urls.setdefault(slug(u), u)
    return urls


slug = lambda u: re.sub(r"-fr-\d+/?$", "", u.split("/offres/")[1])
strip = lambda s: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()
plain = lambda s: re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFD", s.lower()).encode("ascii", "ignore").decode())
STOP = re.compile(r"\b(restaurant|brasserie|bar|cafe|refuge|sandwich shop|bergerie|le|la|les|de|du|l)\b")


def words(s):
    s = unicodedata.normalize("NFD", s.lower()).encode("ascii", "ignore").decode().replace("'", " ").replace("-", " ")
    return {w[:7] for w in re.findall(r"[a-z0-9]+", STOP.sub(" ", s)) if len(w) > 2}


def parse(page, url):
    r = None
    for m in re.findall(r'<script type="application/ld\+json"[^>]*>(.*?)</script>', page, re.S):
        try:
            g = json.loads(m, strict=False)
        except ValueError:
            continue
        for x in g.get("@graph") or [g]:
            if x.get("@type") in ("Restaurant", "BarOrPub", "CafeOrCoffeeShop", "FastFoodRestaurant"):
                r = x
    h1 = re.search(r"<h1[^>]*>(.*?)</h1>", page, re.S)
    refuge = "refuge-du-lachat" in url
    if not h1 or not (r or refuge):
        return None
    geo = (r or {}).get("geo") or {}
    text = "\n" + "\n".join(strip(x) for x in re.split(r"<(?:br|/p|/div|/li|/h\d|/span|/a)[^>]*>", re.sub(r"<(script|style|svg)[^>]*>.*?</\1>", "", page, flags=re.S)) if strip(x)) + "\n"
    name = strip(re.sub(r"<(span|sup)[^>]*>.*?</\1>", "", h1.group(1), flags=re.S)) or strip(h1.group(1))
    name = re.sub(r"\s*\d+ (toques?|étoiles?)$", "", name)
    if "FERMÉ" in name.upper():
        return None
    name = re.sub(r"\s+-\s+restaurant$", "", name, flags=re.I)
    name = re.sub(r"^Restaurant (?=(Le|La|L'|Bar) ?)", "", name).strip()
    a = page.find('id="sheetPart-opening"')
    block = page[a : page.find('id="sheetPart-', a + 30)] if a > 0 else ""
    periods = []

    def grid(start, end, part):
        """Grille jour par jour d'une période ; un jour absent signifie « non précisé », [] « fermé »."""
        days, note = {}, []
        for row in re.split(r"<hr[^>]*>", part):
            t = strip("<" + row if row.startswith("id=") else row)
            d = re.search(r"\b(Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Dimanche)\b(?=\s*(?:\d\d:|Ferm|$))(.*)", t)
            if not d:
                if t and not t.startswith("<"):
                    note.append(t)
                continue
            hours = re.findall(r"(\d\d:\d\d) - (\d\d:\d\d)", d.group(2))
            k = DAYS[d.group(1).lower()]
            if hours:
                days.setdefault(k, [])
                days[k] += [list(x) for x in hours if list(x) not in days[k]]
            elif "Ferm" in d.group(2):
                days.setdefault(k, [])
        note = re.sub(r"\s*<.*$|^[^\w«]+", "", " ".join(note))[:220].strip()
        periods.append({"s": start, "e": end, "d": {str(k): sorted(v) for k, v in sorted(days.items())}, "n": note})

    tabs = re.findall(r'<li[^>]*period-parser[^>]*start="([\d-]+)"[^>]*end="([\d-]+)"[^>]*>.*?href="#([^"]+)"', block, re.S)
    for start, end, tab in tabs:
        i = block.find('id="%s"' % tab)
        j = block.find('id="tab-opening-', i + 10)
        grid(start, end, block[i : j if j > 0 else None])
    one = None if tabs else re.search(r'period-parser[^>]*start="([\d-]+)"[^>]*end="([\d-]+)"[^>]*>.*?</div>(.*)', block, re.S)
    if one:
        grid(*one.groups())
    if not periods:  # forme simple : « Du … au … - Ouvert tous les jours »
        months = "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split()
        iso = lambda d, m, y: "%s-%02d-%02d" % (y, months.index(m) + 1, int(d))
        for x in re.finditer(r"Du (\d+) (\S+) (\d{4}) au (\d+) (\S+) (\d{4})(?: - ([^<]+))?", block):
            periods.append({"s": iso(*x.group(1, 2, 3)), "e": iso(*x.group(4, 5, 6)), "d": {}, "n": strip(x.group(7) or "")})
        rest = strip(re.sub(r"(<h2.*?</h2>)|Du \d+ \S+ \d{4} au[^<]*", " ", block.split(">", 1)[-1] if block else "", flags=re.S))
        rest = re.sub(r"\s*<[^>]*$|^\W+", "", rest)
        if rest and len(rest) < 200:
            if periods:
                periods[-1]["n"] = (periods[-1]["n"] + ". " + rest).strip(". ")
            else:
                periods.append({"s": "2026-01-01", "e": "2099-12-31", "d": {}, "n": rest})
    acc = re.search(r"\nAccès\n(?:Accès\n)?([^\n]{12,})\n", text)
    web = re.search(r"\n(www\.[^\s]+)\n", text)
    tel = (r or {}).get("telephone") or []
    upd = re.search(r"Mis à jour le (\d+ \S+ \d{4})", text)
    return {
        "id": slug(url), "name": name, "alti": "Restaurant d'altitude" in text or refuge,
        "lngLat": [float(geo["longitude"]), float(geo["latitude"])] if geo.get("latitude") else None,
        "tel": [re.sub(r"^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$", r"\1 \2 \3 \4 \5", t) for t in ([tel] if isinstance(tel, str) else tel)][:2],
        "web": web.group(1) if web else None, "access": acc.group(1)[:240] if acc else None,
        "periods": [p for p in periods if p["e"] >= datetime.now().strftime("%Y-%m-%d")],
        "page": url, "updated": upd.group(1) if upd else None,
        "source": "Office de tourisme des Saisies" if LS in url else "Office de tourisme du Val d'Arly",
    }


def slopes():
    out = []
    for f in ("pistes", "remontees"):
        for x in json.loads((DATA / (f + ".geojson")).read_text("utf-8"))["features"]:
            g, p = x["geometry"], x["properties"]
            c = g["coordinates"][0] if g["type"] == "Polygon" else g["coordinates"]
            out += [(a, b, p) for a, b in zip(c, c[1:])]
    return out


SEG = slopes()


def nearest(lon, lat):
    best, named = (1e9, 0), (1e9, None)
    for a, b, p in SEG:
        ax, ay = (a[0] - lon) * KX, (a[1] - lat) * 111320
        dx, dy = (b[0] - a[0]) * KX, (b[1] - a[1]) * 111320
        t = max(0, min(1, -(ax * dx + ay * dy) / ((dx * dx + dy * dy) or 1)))
        d = math.hypot(ax + t * dx, ay + t * dy)
        if d < best[0]:
            best = (d, a[2] + (b[2] - a[2]) * t)
        if p["name"] and p["kind"] == "piste" and d < named[0]:
            named = (d, p["name"])
    return best[0], round(best[1]), named[1] if named[0] < 200 else None


dist = lambda a, b: math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * 111320)


def osm():
    q = '[out:json][timeout:90];(nwr["amenity"~"^(restaurant|cafe|bar|fast_food|pub)$"](45.725,6.475,45.852,6.630);nwr["tourism"="alpine_hut"](45.725,6.475,45.852,6.630););out tags center;'
    for u in OVERPASS:
        s = get(u, 2, urllib.parse.urlencode({"data": q}).encode())
        if '"elements"' in s:
            return s
    sys.exit("OpenStreetMap ne répond pas, réessaie plus tard.")


def main():
    print("1/3  Fiches officielles…")
    urls = json.loads(cached("urls.json", lambda: json.dumps(discover())))
    print("  %d adresses" % len(urls))
    found = []
    for i, (k, u) in enumerate(sorted(urls.items())):
        x = parse(cached(k + ".html", lambda: (time.sleep(0.5), get(u))[1]), u)
        if x:
            found.append(x)
        if i % 10 == 0:
            print("\r  %d/%d" % (i, len(urls)), end="", flush=True)
    print("\r  %d restaurants" % len(found))

    print("2/3  OpenStreetMap…")
    places = []
    for e in json.loads(cached("osm.json", osm))["elements"]:
        t, c = e["tags"], e.get("center") or e
        if t.get("name"):
            places.append({"name": t["name"], "at": [round(c["lon"], 6), round(c["lat"], 6)], "t": t, "used": False})
    for x in found:  # la position OpenStreetMap est en général plus précise que celle de la fiche
        same = [p for p in places if words(p["name"]) & words(x["name"]) and (not x["lngLat"] or dist(p["at"], x["lngLat"]) < (900 if x["alti"] else 450))]
        if same:
            best = min(same, key=lambda p: dist(p["at"], x["lngLat"]) if x["lngLat"] else 0)
            for p in same:
                p["used"] = p["used"] or dist(p["at"], best["at"]) < 60
            x["lngLat"], x["osm"] = best["at"], best["t"]

    print("3/3  Tri selon les pistes…")
    for p in places:
        if not p["used"]:
            t = p["t"]
            tel = (t.get("phone") or t.get("contact:phone") or "").replace("+33", "0").replace(" ", "").replace("00", "0", 1)
            found.append({"id": "osm-" + plain(p["name"]), "name": p["name"], "alti": False, "lngLat": p["at"], "osm": t, "periods": [], "page": None, "updated": None, "access": None,
                          "tel": [re.sub(r"(\d\d)(?=\d)", r"\1 ", tel)] if len(tel) == 10 else [], "web": t.get("website") or t.get("contact:website"), "source": "OpenStreetMap"})
    out = {}
    for x in found:
        if not x["lngLat"]:
            continue
        d, z, piste = nearest(*x["lngLat"])
        if d > (320 if x["alti"] else 130):
            continue
        t = x.pop("osm", {})
        far = min(dist(x["lngLat"], v) for v in VILLAGES) > 480
        x["zone"] = "pistes" if x["alti"] or far else "pied"
        if not x["page"] and x["zone"] == "pied":
            continue  # dans les villages, on ne garde que les établissements qui ont une fiche officielle
        m = re.fullmatch(r"(?:Mo-Su )?(\d\d:\d\d)-(\d\d:\d\d)", t.get("opening_hours", ""))
        if m and not x["periods"]:
            x["periods"] = [{"s": "2026-01-01", "e": "2099-12-31", "d": {str(k): [list(m.groups())] for k in range(7)}, "n": "Horaires indiqués par OpenStreetMap, à confirmer."}]
        x.update(alt=z, near=piste)
        x.pop("alti")
        key = plain(x["name"])
        if key not in out or (x["periods"] and not out[key]["periods"]):
            out[key] = x
    # deux fiches pour un même lieu (le refuge et son restaurant) : on les réunit
    for a in list(out.values()):
        for b in list(out.values()):
            if a is not b and plain(a["name"]) in out and plain(b["name"]) in out and dist(a["lngLat"], b["lngLat"]) < 30 and words(a["name"]) & words(b["name"]):
                a["periods"] = sorted(a["periods"] + b["periods"], key=lambda p: p["s"])
                a["tel"], a["web"] = a["tel"] or b["tel"], a["web"] or b["web"]
                del out[plain(b["name"])]
    rows = sorted(out.values(), key=lambda x: (x["zone"] != "pistes", -x["alt"]))
    (DATA / "restaurants.json").write_text(json.dumps({"updated": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "restaurants": rows}, ensure_ascii=False, indent=1), "utf-8")
    print("Terminé : %d sur les pistes, %d au pied" % (sum(x["zone"] == "pistes" for x in rows), sum(x["zone"] == "pied" for x in rows)))
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from build_offline import build
    build()


if __name__ == "__main__":
    main()

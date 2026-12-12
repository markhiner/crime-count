#!/usr/bin/env python3
"""Build the static data files for the subway crime hub.

Pulls NYPD complaint records for subway premises from NYC Open Data (historic
and current-year datasets), classifies them with config/offenses.json, matches
each complaint to an MTA station complex by coordinates, and writes compact
JSON for the web app to web/public/data/.

Usage:
    python pipeline/build.py            # use cached downloads when present
    python pipeline/build.py --refresh  # re-download everything
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import math
import statistics
import sys
import time
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

import requests

from stations import assign as assign_stations

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / ".cache"
OUT = ROOT / "web" / "public" / "data"
REPORTS = ROOT / "pipeline" / "reports"
CONFIG = json.loads((ROOT / "config" / "offenses.json").read_text())

NYC = "https://data.cityofnewyork.us/resource"
DATASETS = {
    # Historic complaints, 2006 through the end of last year.
    "historic": "qgea-i56i",
    # Current year to date, released quarterly.
    "current": "5uac-w243",
}
MTA_STATIONS = "https://data.ny.gov/resource/39hk-dx4f.json"
GTFS_SUBWAY = "https://rrgtfsfeeds.s3.amazonaws.com/gtfs_subway.zip"

EPOCH = date(2006, 1, 1)
PAGE = 50_000
FIELDS = [
    "cmplnt_num", "cmplnt_fr_dt", "cmplnt_fr_tm", "rpt_dt", "ofns_desc", "pd_desc",
    "law_cat_cd", "crm_atpt_cptd_cd", "station_name", "transit_district",
    "latitude", "longitude",
]
ROUTE_ORDER = "1234567ACEBDFMGJZLNQRWS"


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def get(url, params=None, tries=4):
    for i in range(tries):
        try:
            r = requests.get(url, params=params, timeout=180)
            r.raise_for_status()
            return r
        except requests.RequestException as e:
            if i == tries - 1:
                raise
            wait = 2 ** (i + 1)
            log(f"  retry in {wait}s: {e}")
            time.sleep(wait)


def cached(name, refresh, fetch):
    path = CACHE / name
    if path.exists() and not refresh:
        return json.loads(path.read_text())
    data = fetch()
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data))
    return data


def sql_list(values):
    return ",".join("'" + v.replace("'", "''") + "'" for v in values)


# ---------------------------------------------------------------- downloads

def fetch_complaints(dataset_id):
    ofns = sorted({o for c in CONFIG["categories"] for o in c["match"]["ofns"]})
    where = (
        f"prem_typ_desc in ({sql_list(CONFIG['premises'])}) "
        f"and ofns_desc in ({sql_list(ofns)})"
    )
    rows, offset = [], 0
    while True:
        log(f"  {dataset_id}: offset {offset}")
        page = get(f"{NYC}/{dataset_id}.json", {
            "$select": ",".join(FIELDS),
            "$where": where,
            "$order": "cmplnt_num",
            "$limit": PAGE,
            "$offset": offset,
        }).json()
        rows.extend(page)
        if len(page) < PAGE:
            return rows
        offset += PAGE


def fetch_current_coverage():
    """Latest report date in the current-year release (all premises)."""
    r = get(f"{NYC}/{DATASETS['current']}.json", {"$select": "max(rpt_dt) as m"}).json()
    return r[0]["m"][:10]


def fetch_stations():
    return get(MTA_STATIONS, {"$limit": 5000}).json()


def fetch_lines():
    """Route geometry from MTA GTFS: the longest shape per route, simplified."""
    z = zipfile.ZipFile(io.BytesIO(get(GTFS_SUBWAY).content))
    read = lambda n: list(csv.DictReader(io.TextIOWrapper(z.open(n), "utf-8-sig")))
    routes = {r["route_id"]: r for r in read("routes.txt")}
    shapes = defaultdict(list)
    for p in read("shapes.txt"):
        shapes[p["shape_id"]].append(
            (int(p["shape_pt_sequence"]), float(p["shape_pt_lon"]), float(p["shape_pt_lat"])))
    shape_routes = defaultdict(set)
    for t in read("trips.txt"):
        if t["shape_id"]:
            shape_routes[t["shape_id"]].add(t["route_id"])
    best = {}
    for sid, rids in shape_routes.items():
        for rid in rids:
            if rid not in best or len(shapes[sid]) > len(shapes[best[rid]]):
                best[rid] = sid
    features = []
    for rid, sid in sorted(best.items()):
        pts = [(x, y) for _, x, y in sorted(shapes[sid])]
        coords = [[round(x, 5), round(y, 5)] for x, y in simplify(pts, 0.00004)]
        r = routes.get(rid, {})
        features.append({
            "type": "Feature",
            "properties": {"route": rid, "color": "#" + (r.get("route_color") or "808183")},
            "geometry": {"type": "LineString", "coordinates": coords},
        })
    return {"type": "FeatureCollection", "features": features}


def simplify(pts, tol):
    """Douglas-Peucker, iterative."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (x1, y1), (x2, y2) = pts[a], pts[b]
        dx, dy = x2 - x1, y2 - y1
        norm = math.hypot(dx, dy) or 1e-12
        idx, dmax = -1, tol
        for i in range(a + 1, b):
            d = abs(dy * (pts[i][0] - x1) - dx * (pts[i][1] - y1)) / norm
            if d > dmax:
                idx, dmax = i, d
        if idx >= 0:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]


# ---------------------------------------------------------------- transform

def classify(ofns, pd):
    cat = None
    for c in CONFIG["categories"]:
        m = c["match"]
        if ofns in m["ofns"] and all_or_any(pd, m.get("pd_contains")):
            cat = c["id"]
            break
    tags = [t["id"] for t in CONFIG["tags"] if all_or_any(pd, t["match"].get("pd_contains"))]
    return cat, tags


def all_or_any(pd, needles):
    return needles is None or any(n in pd for n in needles)


def clean(v):
    return None if v in (None, "", "(null)") else v


def parse_day(s):
    s = clean(s)
    if not s:
        return None
    try:
        return date.fromisoformat(s[:10])
    except ValueError:
        return None


def parse_hour(s):
    s = clean(s)
    try:
        return int(s.split(":")[0]) if s else -1
    except ValueError:
        return -1


def build_complexes(rows):
    by = defaultdict(list)
    for r in rows:
        by[r["complex_id"]].append(r)
    complexes = []
    for cid, st in by.items():
        names = list(dict.fromkeys(s["stop_name"] for s in st))
        routes = sorted({x for s in st for x in (s.get("daytime_routes") or "").split()},
                        key=lambda x: (ROUTE_ORDER.find(x) if x in ROUTE_ORDER else 99, x))
        complexes.append({
            "id": cid,
            "name": " / ".join(names),
            "routes": routes,
            "borough": st[0].get("borough"),
            "lat": round(statistics.fmean(float(s["gtfs_latitude"]) for s in st), 6),
            "lon": round(statistics.fmean(float(s["gtfs_longitude"]) for s in st), 6),
            "_stops": [(s["stop_name"], set((s.get("daytime_routes") or "").split())) for s in st],
        })
    complexes.sort(key=lambda c: int(c["id"]) if c["id"].isdigit() else 10**9)
    return complexes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true")
    args = ap.parse_args()

    log("Downloading complaints...")
    raw = {}
    for key, ds in DATASETS.items():
        raw[key] = cached(f"complaints_{key}.json", args.refresh, lambda ds=ds: fetch_complaints(ds))
        log(f"  {key}: {len(raw[key]):,} rows")
    through = cached("coverage.json", args.refresh, fetch_current_coverage)
    log("Downloading MTA stations and GTFS...")
    stations_raw = cached("mta_stations.json", args.refresh, fetch_stations)
    lines = cached("lines.json", args.refresh, fetch_lines)

    through_day = date.fromisoformat(through)
    complexes = build_complexes(stations_raw)
    log(f"  {len(complexes)} station complexes, {len(lines['features'])} routes")

    # Current-year release wins on duplicate complaint numbers.
    merged = {}
    for key in ("historic", "current"):
        for r in raw[key]:
            merged[r["cmplnt_num"]] = r

    cat_ids = [c["id"] for c in CONFIG["categories"]]
    pd_list, pd_index = [], {}
    records = []
    skipped = Counter()

    for r in merged.values():
        ofns, pd = clean(r.get("ofns_desc")) or "", clean(r.get("pd_desc")) or ""
        cat, tags = classify(ofns, pd)
        if cat is None:
            skipped["not in config"] += 1
            continue
        day = parse_day(r.get("cmplnt_fr_dt")) or parse_day(r.get("rpt_dt"))
        if day is None or day < EPOCH or day > through_day:
            skipped["date out of range"] += 1
            continue
        if pd not in pd_index:
            pd_index[pd] = len(pd_list)
            pd_list.append(pd)
        flags = (1 if r.get("law_cat_cd") == "FELONY" else 0) \
            | (2 if r.get("crm_atpt_cptd_cd") == "ATTEMPTED" else 0) \
            | (4 if "phone" in tags else 0)  # 8 = station guessed, set below
        try:
            lat, lon = float(r["latitude"]), float(r["longitude"])
            if not (40.4 < lat < 41.0 and -74.3 < lon < -73.6):
                lat = lon = None
        except (KeyError, TypeError, ValueError):
            lat = lon = None
        records.append({
            "day": (day - EPOCH).days,
            "hour": parse_hour(r.get("cmplnt_fr_tm")),
            "cat": cat_ids.index(cat),
            "pd": pd_index[pd],
            "flags": flags,
            "name": (r.get("station_name") or "").strip(),
            "td": clean(r.get("transit_district")),
            "lat": lat,
            "lon": lon,
        })

    # NYPD often records a transit district office's location instead of the
    # station's. Treat any point shared by several station names as unknown.
    names_at = defaultdict(set)
    for r in records:
        if r["lat"] is not None:
            names_at[(round(r["lat"], 4), round(r["lon"], 4))].add(r["name"])
    placeholders = {k for k, v in names_at.items() if len(v) >= 4}
    for r in records:
        if r["lat"] is not None and (round(r["lat"], 4), round(r["lon"], 4)) in placeholders:
            r["lat"] = r["lon"] = None
    log(f"  {len(placeholders)} placeholder coordinates ignored")

    records, match = assign_stations(records, complexes, EPOCH)
    final = [r for r in records if r["station"] is not None]
    for r in final:
        if r["ambiguous"]:
            r["flags"] |= 8
    dropped = len(records) - len(final)

    final.sort(key=lambda r: (r["day"], r["hour"]))
    prev = 0
    d_delta = []
    for r in final:
        d_delta.append(r["day"] - prev)
        prev = r["day"]

    incidents = {
        "epoch": EPOCH.isoformat(),
        "count": len(final),
        "dayDelta": d_delta,
        "hour": [r["hour"] for r in final],
        "station": [r["station"] for r in final],
        "cat": [r["cat"] for r in final],
        "pd": [r["pd"] for r in final],
        "flags": [r["flags"] for r in final],
        "pdList": pd_list,
    }
    stations = [{k: v for k, v in c.items() if not k.startswith("_")} for c in complexes]
    meta = {
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "dataStart": EPOCH.isoformat(),
        "dataThrough": through,
        "categories": cat_ids,
        "records": len(final),
        "droppedNoStation": dropped,
        "stationMatching": match["methods"],
        "sources": [
            {"name": "NYPD Complaint Data Historic", "id": DATASETS["historic"],
             "url": f"https://data.cityofnewyork.us/d/{DATASETS['historic']}"},
            {"name": "NYPD Complaint Data Current (Year To Date)", "id": DATASETS["current"],
             "url": f"https://data.cityofnewyork.us/d/{DATASETS['current']}"},
            {"name": "MTA Subway Stations", "url": "https://data.ny.gov/d/39hk-dx4f"},
            {"name": "MTA subway GTFS", "url": GTFS_SUBWAY},
        ],
    }

    OUT.mkdir(parents=True, exist_ok=True)
    dump = lambda name, obj: (OUT / name).write_text(json.dumps(obj, separators=(",", ":")))
    dump("incidents.json", incidents)
    dump("stations.json", stations)
    dump("lines.geojson", lines)
    dump("meta.json", meta)

    # QA report: how each NYPD station name was matched.
    REPORTS.mkdir(parents=True, exist_ok=True)
    with open(REPORTS / "station_matches.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["nypd_station_name", "mta_complex_id", "mta_name", "mta_routes", "records"])
        for name, votes in sorted(match["byName"].items()):
            for idx, n in votes.most_common():
                c = complexes[idx] if idx is not None else {"id": "", "name": "(unmatched)", "routes": []}
                w.writerow([name, c["id"], c["name"], " ".join(c["routes"]), n])

    log(f"Done: {len(final):,} incidents at {len({r['station'] for r in final})} complexes, "
        f"through {through}.")
    log(f"  dropped (no station): {dropped:,}; skipped: {dict(skipped)}")
    log(f"  station matching: {match['methods']}")
    for f in OUT.iterdir():
        log(f"  {f.relative_to(ROOT)}: {f.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()

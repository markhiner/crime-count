"""Match NYPD complaint station names to MTA station complexes.

NYPD coordinates for transit complaints are unreliable: many records carry a
placeholder point (for example, Grand Central complaints placed at Penn
Station), so matching by coordinates alone puts incidents at the wrong
station. Matching is therefore name-first:

1. Normalize the NYPD name and score it against every MTA complex by
   IDF-weighted token overlap. Every number in the NYPD name must appear in
   the complex name. Aliases cover renamed or merged stations.
2. If several complexes tie (for example, the four "125 St" stations), pick
   per record: a candidate within 300 m of the record's coordinates wins;
   otherwise the candidate whose transit district best matches the record's,
   as learned from unambiguous names; otherwise the most common candidate.
"""
from __future__ import annotations

import difflib
import json
import math
import re
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_ALIAS_CFG = json.loads((ROOT / "config" / "station_aliases.json").read_text())
ALIASES = _ALIAS_CFG["aliases"]
OPENED = _ALIAS_CFG.get("opened", {})
NOT_STATION = [re.compile(p) for p in _ALIAS_CFG.get("notStationPatterns", [])]

ABBREV = {
    "STREET": "ST", "STS": "ST", "AVENUE": "AV", "AVE": "AV", "PARKWAY": "PKWY",
    "BOULEVARD": "BLVD", "SQUARE": "SQ", "ROAD": "RD", "EAST": "E", "WEST": "W",
    "NORTH": "N", "SOUTH": "S", "HEIGHTS": "HTS", "JUNCTION": "JCT", "CENTER": "CTR",
    "CENTRE": "CTR", "PLACE": "PL", "HIGHWAY": "HWY", "TURNPIKE": "TPKE", "TERMINAL": "TERM",
    "PLAZA": "PLZ", "PZ": "PLZ", "FORT": "FT", "MOUNT": "MT", "SAINT": "ST", "LANE": "LN",
    "DRIVE": "DR", "COURT": "CT", "CONCOURSE": "CONC", "COLLEGE": "COL", "BEACH": "BCH",
    "UNIVERSITY": "UNIV", "PK": "PARK", "INTERNATIONAL": "INTL", "STATION": "STA", "TERRACE": "TER",
}
GENERIC = {"ST", "AV", "STA", "THE", "AND", "OF", "AT", "RD", "BLVD", "PKWY", "PL", "SQ", "E", "W", "N", "S"}
COORD_RADIUS_M = 300


def tokens(name: str) -> list[str]:
    s = name.upper().replace("&", " AND ")
    out = []
    for t in re.findall(r"[A-Z0-9]+", s):
        t = re.sub(r"^(\d+)(ST|ND|RD|TH)$", r"\1", t)
        out.append(ABBREV.get(t, t))
    return out


def token_match(a: str, b: str) -> float:
    """1 for an exact match, 0.8 for a prefix or near-spelling match, else 0."""
    if a == b:
        return 1.0
    if a.isdigit() or b.isdigit():
        return 0.0
    if min(len(a), len(b)) >= 4 and (a.startswith(b) or b.startswith(a)):
        return 0.8
    if min(len(a), len(b)) >= 5 and difflib.SequenceMatcher(None, a, b).ratio() >= 0.85:
        return 0.8
    return 0.0


def dist_m(lat1, lon1, lat2, lon2):
    k = math.cos(math.radians(lat1))
    return math.hypot((lat2 - lat1) * 111_320, (lon2 - lon1) * 111_320 * k)


class Matcher:
    def __init__(self, complexes: list[dict]):
        self.complexes = complexes
        # Score against each stop name in a complex, not the joined complex
        # name, so "59 St" matches the Lexington Av/59 St complex cleanly.
        self.stoks = [[set(tokens(n)) for n, _ in c["_stops"]] for c in complexes]
        df = Counter(t for c in self.stoks for t in set().union(*c))
        n = len(complexes)
        self.idf = lambda t: (0.2 if t in GENERIC else math.log((n + 1) / (df.get(t, 0) + 1)) + 1)
        self._cache: dict[str, tuple[list[int], str]] = {}

    def candidates(self, name: str) -> tuple[list[int], str]:
        """Complex indices that the name could refer to, and the method used."""
        if name in self._cache:
            return self._cache[name]
        alias = ALIASES.get(name)
        if alias is None and any(p.search(name) for p in NOT_STATION):
            alias = []
        if alias is not None:
            idx = [i for i, c in enumerate(self.complexes) if any(_alias_hit(a, c) for a in alias)]
            res = (idx, "alias" if alias else "not a station")
        else:
            res = (self._score(name), "name")
        self._cache[name] = res
        return res

    def _score(self, name: str) -> list[int]:
        nt = list(dict.fromkeys(tokens(name)))
        if not nt:
            return []
        nums = {t for t in nt if t.isdigit()}
        total = sum(self.idf(t) for t in nt)
        scored = []
        for i, stops in enumerate(self.stoks):
            best_stop = None
            for ct in stops:
                if not nums <= ct:
                    continue
                hit = sum(self.idf(t) * max(token_match(t, c) for c in ct) for t in nt)
                cover = hit / total
                if cover < 0.6:
                    continue
                extra = sum(self.idf(c) for c in ct if not any(token_match(c, t) for t in nt))
                score = cover - 0.25 * extra / (extra + hit)
                best_stop = max(best_stop or score, score)
            if best_stop is not None:
                scored.append((best_stop, i))
        if not scored:
            return []
        best = max(s for s, _ in scored)
        # Same-named stations on different lines tie; resolve them per record.
        return [i for s, i in scored if s >= best - 0.1]


def assign(records: list[dict], complexes: list[dict], epoch) -> tuple[list[dict], dict]:
    """Set rec['station'] for each record and rec['ambiguous'] when the
    station had to be guessed. Records need name, lat, lon, td, day."""
    m = Matcher(complexes)
    opened = _opening_days(complexes, epoch)
    methods = Counter()
    deferred = []

    for r in records:
        r["ambiguous"] = False
        cands, how = m.candidates(r["name"])
        cands = [c for c in cands if r["day"] >= opened.get(c, -1)]
        r["station"] = None
        if how == "not a station":
            methods["not a station"] += 1
        elif len(cands) == 1:
            r["station"] = cands[0]
            methods[how] += 1
        elif cands:
            pick = _nearest_within(r, cands, complexes, COORD_RADIUS_M)
            if pick is not None:
                r["station"] = pick
                methods["tie: coordinates"] += 1
            else:
                r["_cands"] = cands
                deferred.append(r)
        else:
            # Unknown name: trust coordinates only if they land on a station.
            pick = _nearest_within(r, range(len(complexes)), complexes, COORD_RADIUS_M)
            r["station"] = pick
            methods["no name match: coordinates" if pick is not None else "unmatched"] += 1

    district = _infer_districts(records, complexes)
    for r in deferred:
        cands = r.pop("_cands")
        same_td = [c for c in cands if r["td"] and district.get(c) == r["td"]]
        if len(same_td) == 1:
            r["station"] = same_td[0]
            methods["tie: transit district"] += 1
        else:
            # Still ambiguous (e.g. two "86 St" stations in one district):
            # take the station with the most routes and flag it.
            pool = same_td or cands
            r["station"] = max(pool, key=lambda c: (len(complexes[c]["routes"]), -c))
            r["ambiguous"] = True
            methods["tie: guessed (flagged)"] += 1

    report = defaultdict(Counter)
    for r in records:
        report[r["name"]][r["station"]] += 1
    return records, {"methods": dict(methods), "byName": report}


def _opening_days(complexes, epoch):
    out = {}
    for key, day in OPENED.items():
        if key.startswith("$"):
            continue
        d = (date.fromisoformat(day) - epoch).days
        for i, c in enumerate(complexes):
            if _alias_hit(key, c):
                out[i] = d
    return out


def _infer_districts(records, complexes):
    """Each complex's transit district: the dominant district among records
    already placed there, or else the majority of its three nearest
    complexes that have one."""
    counts = defaultdict(Counter)
    for r in records:
        if r["station"] is not None and r["td"]:
            counts[r["station"]][r["td"]] += 1
    known = {}
    for c, tds in counts.items():
        td, n = tds.most_common(1)[0]
        if n >= 10 and n / sum(tds.values()) >= 0.6:
            known[c] = td
    out = dict(known)
    for i, c in enumerate(complexes):
        if i in out:
            continue
        near = sorted(known, key=lambda j: dist_m(c["lat"], c["lon"], complexes[j]["lat"], complexes[j]["lon"]))[:3]
        if near:
            out[i] = Counter(known[j] for j in near).most_common(1)[0][0]
    return out


def _alias_hit(alias: str, c: dict) -> bool:
    name, _, route = alias.partition("|")
    return any(n == name and (not route or route in routes) for n, routes in c["_stops"])


def _nearest_within(r, cands, complexes, radius):
    if r["lat"] is None:
        return None
    best, bd = None, radius
    for i in cands:
        d = dist_m(r["lat"], r["lon"], complexes[i]["lat"], complexes[i]["lon"])
        if d <= bd:
            best, bd = i, d
    return best

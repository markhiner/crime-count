import { type Data, FLAG } from "./data";
import { type State, type Window, categoryMask, priorWindow } from "./state";

export interface Summary {
  stationCounts: Int32Array;
  priorCounts: Int32Array | null;
  total: number;
  priorTotal: number | null;
  byGroup: Record<string, number>;
  monthly: Float64Array; // all months, current category filter
  recent: number[]; // record indices, newest first
}

export interface StationDetail {
  total: number;
  priorTotal: number | null;
  years: number[];
  yearly: Record<string, number[]>; // group -> counts per year (all time)
  heat: number[][]; // [dow][hour] within the heat window
  heatAllYears: boolean;
  heatTotal: number;
  byCat: { id: string; label: string; group: string; count: number }[];
  byPd: { label: string; count: number }[];
  recent: number[];
  guessed: number;
  unknownHour: number;
}

function matcher(data: Data, s: State) {
  const mask = categoryMask(data, s);
  const { cat, flags } = data.inc;
  return (i: number) => mask[cat[i]] === 1 && (!s.phonesOnly || (flags[i] & FLAG.PHONE) !== 0);
}

/** First index with day >= target (records are sorted by day). */
export function lowerBound(day: Int32Array, target: number): number {
  let lo = 0;
  let hi = day.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (day[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function summarize(data: Data, s: State, w: Window): Summary {
  const { inc, stations, categories } = data;
  const ok = matcher(data, s);
  const nMonths = inc.month[inc.n - 1] + 1;
  const monthly = new Float64Array(nMonths);
  for (let i = 0; i < inc.n; i++) if (ok(i)) monthly[inc.month[i]]++;

  const count = (win: Window) => {
    const counts = new Int32Array(stations.length);
    const groups: Record<string, number> = {};
    let total = 0;
    const a = lowerBound(inc.day, win.start);
    const b = lowerBound(inc.day, win.end + 1);
    for (let i = a; i < b; i++) {
      if (!ok(i)) continue;
      counts[inc.station[i]]++;
      const g = categories[inc.cat[i]].group;
      groups[g] = (groups[g] ?? 0) + 1;
      total++;
    }
    return { counts, groups, total, a, b };
  };

  const cur = count(w);
  const pw = priorWindow(w);
  const prior = pw ? count(pw) : null;

  const recent: number[] = [];
  for (let i = cur.b - 1; i >= cur.a && recent.length < 25; i--) if (ok(i)) recent.push(i);

  return {
    stationCounts: cur.counts,
    priorCounts: prior?.counts ?? null,
    total: cur.total,
    priorTotal: prior?.total ?? null,
    byGroup: cur.groups,
    monthly,
    recent,
  };
}

export function stationDetail(data: Data, s: State, w: Window, station: number): StationDetail {
  const { inc, categories } = data;
  const ok = matcher(data, s);
  const firstYear = 2006;
  const lastYear = 2006 + Math.floor(inc.month[inc.n - 1] / 12);
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, k) => firstYear + k);
  const yearly: Record<string, number[]> = {};
  for (const g of data.groups) yearly[g.id] = years.map(() => 0);

  const pw = priorWindow(w);
  let total = 0;
  let priorTotal = 0;
  let guessed = 0;
  let unknownHour = 0;
  const catCounts = new Map<number, number>();
  const pdCounts = new Map<number, number>();
  const heatWin = Array.from({ length: 7 }, () => new Array(24).fill(0));
  const heatAll = Array.from({ length: 7 }, () => new Array(24).fill(0));
  let heatWinTotal = 0;
  let heatAllTotal = 0;
  const inWindow: number[] = [];

  for (let i = 0; i < inc.n; i++) {
    if (inc.station[i] !== station || !ok(i)) continue;
    const d = inc.day[i];
    const g = categories[inc.cat[i]].group;
    yearly[g][Math.floor(inc.month[i] / 12)]++;
    const h = inc.hour[i];
    if (h >= 0) {
      heatAll[inc.dow[i]][h]++;
      heatAllTotal++;
    }
    if (pw && d >= pw.start && d <= pw.end) priorTotal++;
    if (d < w.start || d > w.end) continue;
    total++;
    inWindow.push(i);
    if (inc.flags[i] & FLAG.GUESSED) guessed++;
    if (h >= 0) {
      heatWin[inc.dow[i]][h]++;
      heatWinTotal++;
    } else unknownHour++;
    catCounts.set(inc.cat[i], (catCounts.get(inc.cat[i]) ?? 0) + 1);
    pdCounts.set(inc.pd[i], (pdCounts.get(inc.pd[i]) ?? 0) + 1);
  }

  // A weekly-hourly grid needs enough records to say anything.
  const heatAllYears = heatWinTotal < 250;

  return {
    total,
    priorTotal: pw ? priorTotal : null,
    years,
    yearly,
    heat: heatAllYears ? heatAll : heatWin,
    heatAllYears,
    heatTotal: heatAllYears ? heatAllTotal : heatWinTotal,
    byCat: [...catCounts]
      .map(([c, count]) => ({ id: categories[c].id, label: categories[c].label, group: categories[c].group, count }))
      .sort((a, b) => b.count - a.count),
    byPd: [...pdCounts]
      .map(([p, count]) => ({ label: data.inc.pdList[p] || "No description", count }))
      .sort((a, b) => b.count - a.count),
    recent: inWindow.slice(-12).reverse(),
    guessed,
    unknownHour,
  };
}

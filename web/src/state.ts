import { type Data, dateToDay, dayToDate } from "./data";

export type WindowPreset = "quarter" | "12m" | "ytd" | "year" | "all";

export interface State {
  preset: string; // crime-type preset id
  harassment: boolean;
  off: Set<string>; // categories switched off within the active groups
  phonesOnly: boolean;
  window: WindowPreset;
  year: number; // used when window === "year"
  station: number | null; // index into data.stations
  mode: "stations" | "heat";
}

export interface Window {
  start: number; // inclusive day
  end: number; // inclusive day
  label: string;
  short: string;
}

export function defaultState(data: Data): State {
  return {
    preset: "default",
    harassment: false,
    off: new Set(),
    phonesOnly: false,
    window: "12m",
    year: dayToDate(data.throughDay).getUTCFullYear() - 1,
    station: null,
    mode: "stations",
  };
}

export function activeGroups(data: Data, s: State): Set<string> {
  const p = data.presets.find((p) => p.id === s.preset) ?? data.presets[0];
  const g = new Set(p.groups);
  if (s.harassment) g.add("harassment");
  return g;
}

/** Per-category on/off mask, indexed like data.categories. */
export function categoryMask(data: Data, s: State): Uint8Array {
  const groups = activeGroups(data, s);
  return Uint8Array.from(data.categories, (c) => (groups.has(c.group) && !s.off.has(c.id) ? 1 : 0));
}

const fmtDate = (d: Date) =>
  d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function resolveWindow(data: Data, s: State): Window {
  const end = data.throughDay;
  const endDate = dayToDate(end);
  const y = endDate.getUTCFullYear();
  let start: number;
  let stop = end;
  let short: string;
  switch (s.window) {
    case "quarter": {
      const q = Math.floor(endDate.getUTCMonth() / 3);
      start = dateToDay(new Date(Date.UTC(y, q * 3, 1)));
      short = `Q${q + 1} ${y}`;
      break;
    }
    case "ytd":
      start = dateToDay(new Date(Date.UTC(y, 0, 1)));
      short = `${y} to date`;
      break;
    case "year":
      start = dateToDay(new Date(Date.UTC(s.year, 0, 1)));
      stop = Math.min(end, dateToDay(new Date(Date.UTC(s.year, 11, 31))));
      short = s.year === y ? `${y} to date` : String(s.year);
      break;
    case "all":
      start = 0;
      short = "All years";
      break;
    case "12m":
    default: {
      const d = new Date(endDate);
      d.setUTCFullYear(y - 1);
      start = dateToDay(d) + 1;
      short = "Last 12 months";
    }
  }
  return { start, end: stop, short, label: `${fmtDate(dayToDate(start))} – ${fmtDate(dayToDate(stop))}` };
}

/** The same calendar dates one year earlier, or null if before the data. */
export function priorWindow(w: Window): Window | null {
  const shift = (day: number) => {
    const d = dayToDate(day);
    d.setUTCFullYear(d.getUTCFullYear() - 1);
    return dateToDay(d);
  };
  const start = shift(w.start);
  if (start < 0 || w.start === 0) return null;
  return { start, end: shift(w.end), short: "", label: "" };
}

// ------------------------------------------------------------- URL hash

export function readHash(data: Data, s: State): State {
  const p = new URLSearchParams(location.hash.slice(1));
  const out = { ...s, off: new Set(s.off) };
  if (p.get("type") && data.presets.some((x) => x.id === p.get("type"))) out.preset = p.get("type")!;
  out.harassment = p.get("har") === "1";
  out.phonesOnly = p.get("phones") === "1";
  if (p.get("off")) out.off = new Set(p.get("off")!.split(","));
  const w = p.get("w") as WindowPreset | null;
  if (w && ["quarter", "12m", "ytd", "year", "all"].includes(w)) out.window = w;
  if (p.get("y")) out.year = Number(p.get("y")) || s.year;
  if (p.get("m") === "heat") out.mode = "heat";
  const st = p.get("station");
  if (st) {
    const i = data.stations.findIndex((x) => x.id === st);
    out.station = i >= 0 ? i : null;
  }
  return out;
}

export function writeHash(data: Data, s: State) {
  const p = new URLSearchParams();
  if (s.preset !== "default") p.set("type", s.preset);
  if (s.harassment) p.set("har", "1");
  if (s.phonesOnly) p.set("phones", "1");
  if (s.off.size) p.set("off", [...s.off].join(","));
  if (s.window !== "12m") p.set("w", s.window);
  if (s.window === "year") p.set("y", String(s.year));
  if (s.mode === "heat") p.set("m", "heat");
  if (s.station !== null) p.set("station", data.stations[s.station].id);
  const h = p.toString();
  history.replaceState(null, "", h ? `#${h}` : location.pathname + location.search);
}

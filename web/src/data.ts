import config from "../../config/offenses.json";

export interface Category {
  id: string;
  label: string;
  group: string;
  tier: number;
}
export interface Group {
  id: string;
  label: string;
}
export interface Preset {
  id: string;
  label: string;
  groups: string[];
}
export interface Station {
  id: string;
  name: string;
  routes: string[];
  borough: string;
  lat: number;
  lon: number;
}
export interface Meta {
  generatedAt: string;
  dataStart: string;
  dataThrough: string;
  categories: string[];
  records: number;
  droppedNoStation: number;
  stationMatching: Record<string, number>;
  sources: { name: string; url: string; id?: string }[];
}
export interface Incidents {
  n: number;
  day: Int32Array; // days since epoch
  month: Uint16Array; // months since epoch month
  hour: Int8Array; // 0-23, -1 unknown
  dow: Uint8Array; // 0 = Sunday
  station: Int16Array;
  cat: Uint8Array;
  pd: Uint16Array;
  flags: Uint8Array;
  pdList: string[];
}
export interface Data {
  meta: Meta;
  stations: Station[];
  inc: Incidents;
  lines: GeoJSON.FeatureCollection;
  routeColors: Record<string, string>;
  categories: Category[];
  groups: Group[];
  presets: Preset[];
  throughDay: number;
}

export const FLAG = { FELONY: 1, ATTEMPTED: 2, PHONE: 4, GUESSED: 8 } as const;
export const EPOCH_MS = Date.UTC(2006, 0, 1);
const DAY_MS = 86_400_000;

export const GROUP_COLORS: Record<string, string> = {
  violent: "#338ced",
  theft: "#e76624",
  harassment: "#00a888",
};

export function dayToDate(day: number): Date {
  return new Date(EPOCH_MS + day * DAY_MS);
}
export function dateToDay(d: Date): number {
  return Math.round((d.getTime() - EPOCH_MS) / DAY_MS);
}
export function isoToDay(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return dateToDay(new Date(Date.UTC(y, m - 1, d)));
}
export function monthLabel(month: number): string {
  const y = 2006 + Math.floor(month / 12);
  return new Date(Date.UTC(y, month % 12, 1)).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

async function json<T>(path: string): Promise<T> {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`Failed to load ${path}: ${r.status}`);
  return r.json();
}

export async function loadData(): Promise<Data> {
  const base = import.meta.env.BASE_URL + "data/";
  const [meta, stations, raw, lines] = await Promise.all([
    json<Meta>(base + "meta.json"),
    json<Station[]>(base + "stations.json"),
    json<any>(base + "incidents.json"),
    json<GeoJSON.FeatureCollection>(base + "lines.geojson"),
  ]);

  const n: number = raw.count;
  const inc: Incidents = {
    n,
    day: new Int32Array(n),
    month: new Uint16Array(n),
    hour: Int8Array.from(raw.hour),
    dow: new Uint8Array(n),
    station: Int16Array.from(raw.station),
    cat: Uint8Array.from(raw.cat),
    pd: Uint16Array.from(raw.pd),
    flags: Uint8Array.from(raw.flags),
    pdList: raw.pdList,
  };
  // Days are delta-encoded and sorted; months and weekdays derive from them.
  let day = 0;
  let cacheDay = -1;
  let cacheMonth = 0;
  for (let i = 0; i < n; i++) {
    day += raw.dayDelta[i];
    inc.day[i] = day;
    inc.dow[i] = day % 7; // 2006-01-01 was a Sunday
    if (day !== cacheDay) {
      const d = dayToDate(day);
      cacheMonth = (d.getUTCFullYear() - 2006) * 12 + d.getUTCMonth();
      cacheDay = day;
    }
    inc.month[i] = cacheMonth;
  }

  const routeColors: Record<string, string> = {};
  for (const f of lines.features) {
    routeColors[f.properties!.route] = f.properties!.color;
  }

  return {
    meta,
    stations,
    inc,
    lines,
    routeColors,
    categories: config.categories as Category[],
    groups: config.groups as Group[],
    presets: config.presets as Preset[],
    throughDay: isoToDay(meta.dataThrough),
  };
}

export const TAGS = config.tags;

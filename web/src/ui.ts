import { type Data, dayToDate } from "./data";
import { el, nf } from "./charts";

export function routeBullets(data: Data, routes: string[]): HTMLElement {
  const wrap = el("span", { class: "routes", "aria-label": `Lines ${routes.join(", ")}` });
  for (const r of routes) {
    const color = data.routeColors[r] ?? "#808183";
    const b = el("span", { class: "route", "aria-hidden": "true" }, r);
    b.style.background = color;
    b.style.color = luminance(color) > 0.5 ? "#0b0b0b" : "#ffffff";
    wrap.append(b);
  }
  return wrap;
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** "▲ 42 (+12%) vs. same period a year earlier". Up is bad for crime. */
export function delta(cur: number, prior: number | null, against = "same period a year earlier"): HTMLElement {
  const p = el("p", { class: "delta" });
  if (prior === null) {
    p.textContent = "No earlier period to compare";
    p.classList.add("muted");
    return p;
  }
  const diff = cur - prior;
  if (diff === 0) {
    p.textContent = `No change vs. ${against}`;
    p.classList.add("muted");
    return p;
  }
  const up = diff > 0;
  p.classList.add(up ? "up" : "down");
  const pct = prior >= 10 ? ` (${up ? "+" : "−"}${Math.abs(Math.round((diff / prior) * 100))}%)` : "";
  p.append(
    el("span", { class: "arrow", "aria-hidden": "true" }, up ? "▲" : "▼"),
    document.createTextNode(` ${up ? "Up" : "Down"} ${nf.format(Math.abs(diff))}${pct} vs. ${against}`),
  );
  return p;
}

export function fmtDay(day: number, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }) {
  return dayToDate(day).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
}

export function fmtHour(h: number): string {
  if (h < 0) return "time unknown";
  const ampm = h < 12 ? "am" : "pm";
  return `${h % 12 === 0 ? 12 : h % 12}${ampm}`;
}

const TITLE_SMALL = new Set(["a", "an", "and", "of", "the", "or", "to", "in", "with", "by"]);

/** NYPD descriptions are truncated upper-case strings; make them readable. */
export function prettyPd(s: string): string {
  return s
    .toLowerCase()
    .replace(/,(?=\S)/g, ", ")
    .replace(/\b\w+/g, (w, i) => (i > 0 && TITLE_SMALL.has(w) ? w : w[0].toUpperCase() + w.slice(1)))
    .replace(/\bUncl?\b|\bUnclassifie?d?\b/g, "Unclassified")
    .replace(/\s+/g, " ")
    .trim();
}

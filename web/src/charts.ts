// Small hand-rolled SVG charts. Specs follow the dataviz rules: 2px lines,
// <=24px columns with 4px rounded data ends and 2px surface gaps, hairline
// solid grid, text in text tokens, hover tooltips, and a table view for each.

const NS = "http://www.w3.org/2000/svg";
export const nf = new Intl.NumberFormat("en-US");
const SURFACE = "#191919";
const GRID = "#303030";
const AXIS = "#474747";
const INK2 = "#9c9c9c";

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

// ------------------------------------------------------------- tooltip

const tip = () => document.getElementById("tooltip")!;

export interface TipRow {
  value: string;
  label: string;
  color?: string;
}

export function showTip(x: number, y: number, title: string, rows: TipRow[]) {
  const t = tip();
  t.replaceChildren();
  t.append(el("div", { class: "tip-title" }, title));
  for (const r of rows) {
    const row = el("div", { class: "tip-row" });
    if (r.color) {
      const key = el("span", { class: "tip-key" });
      key.style.background = r.color;
      row.append(key);
    }
    row.append(el("strong", {}, r.value), el("span", {}, r.label));
    t.append(row);
  }
  t.hidden = false;
  const pad = 14;
  const { width, height } = t.getBoundingClientRect();
  let left = x + pad;
  let top = y + pad;
  if (left + width > innerWidth - 8) left = x - width - pad;
  if (top + height > innerHeight - 8) top = y - height - pad;
  t.style.left = `${Math.max(8, left)}px`;
  t.style.top = `${Math.max(8, top)}px`;
}

export function hideTip() {
  tip().hidden = true;
}

// ------------------------------------------------------------- card + table view

export interface Card {
  root: HTMLElement;
  body: HTMLElement;
  setTable(headers: string[], rows: (string | number)[][]): void;
}

export function card(title: string, subtitle?: string): Card {
  const root = el("section", { class: "card" });
  const head = el("header", { class: "card-head" });
  const titles = el("div");
  titles.append(el("h3", {}, title));
  if (subtitle) titles.append(el("p", { class: "sub" }, subtitle));
  const btn = el("button", { class: "ghost small", type: "button", "aria-pressed": "false" }, "Table");
  head.append(titles, btn);
  const body = el("div", { class: "card-body" });
  const tableWrap = el("div", { class: "table-wrap", hidden: "" });
  root.append(head, body, tableWrap);
  btn.addEventListener("click", () => {
    const on = tableWrap.hidden;
    tableWrap.hidden = !on;
    body.hidden = on;
    btn.setAttribute("aria-pressed", String(on));
    btn.textContent = on ? "Chart" : "Table";
  });
  return {
    root,
    body,
    setTable(headers, rows) {
      const table = el("table");
      const tr = el("tr");
      headers.forEach((h) => tr.append(el("th", { scope: "col" }, h)));
      table.append(el("thead"), el("tbody"));
      table.tHead!.append(tr);
      for (const r of rows) {
        const row = el("tr");
        r.forEach((v) => row.append(el("td", {}, typeof v === "number" ? nf.format(v) : v)));
        table.tBodies[0].append(row);
      }
      tableWrap.replaceChildren(table);
    },
  };
}

function niceMax(v: number): { max: number; step: number } {
  if (v <= 0) return { max: 4, step: 1 };
  const raw = v / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  return { max: Math.ceil(v / step) * step, step };
}

const tick = (v: number) => (v >= 10_000 ? `${Math.round(v / 1000)}K` : nf.format(v));

// ------------------------------------------------------------- line chart

export interface LineOpts {
  values: ArrayLike<number>;
  labels: string[]; // one per point, for tooltip
  xTicks: { i: number; label: string }[];
  highlight?: [number, number]; // inclusive index range to shade
  color: string;
  valueLabel: string;
  height?: number;
}

export function lineChart(host: HTMLElement, o: LineOpts) {
  const W = Math.max(280, host.clientWidth || 340);
  const H = o.height ?? 150;
  const m = { t: 10, r: 8, b: 22, l: 36 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const n = o.values.length;
  let vmax = 0;
  for (let i = 0; i < n; i++) vmax = Math.max(vmax, o.values[i]);
  const { max, step } = niceMax(vmax);
  const x = (i: number) => m.l + (n <= 1 ? 0 : (i / (n - 1)) * iw);
  const y = (v: number) => m.t + ih - (v / max) * ih;

  const s = svg("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img" });
  s.setAttribute("aria-label", `${o.valueLabel}, ${o.labels[0]} to ${o.labels[n - 1]}`);

  if (o.highlight) {
    const [a, b] = o.highlight;
    s.append(svg("rect", {
      x: x(a) - 1, y: m.t, width: Math.max(2, x(b) - x(a) + 2), height: ih,
      fill: "rgba(255,255,255,0.07)",
    }));
  }
  for (let v = 0; v <= max; v += step) {
    s.append(svg("line", { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: v === 0 ? AXIS : GRID, "stroke-width": 1 }));
    const t = svg("text", { x: m.l - 6, y: y(v) + 3.5, "text-anchor": "end", class: "axis" });
    t.textContent = tick(v);
    s.append(t);
  }
  for (const t of o.xTicks) {
    const tx = svg("text", { x: x(t.i), y: H - 6, "text-anchor": "middle", class: "axis" });
    tx.textContent = t.label;
    s.append(tx);
  }
  let d = "";
  for (let i = 0; i < n; i++) d += `${i ? "L" : "M"}${x(i).toFixed(1)},${y(o.values[i]).toFixed(1)}`;
  s.append(svg("path", { d: `${d}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`, fill: o.color, "fill-opacity": 0.1 }));
  s.append(svg("path", { d, fill: "none", stroke: o.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));

  // Crosshair + tooltip snapping to the nearest point.
  const cross = svg("line", { y1: m.t, y2: m.t + ih, stroke: INK2, "stroke-width": 1, visibility: "hidden" });
  const dot = svg("circle", { r: 4, fill: o.color, stroke: SURFACE, "stroke-width": 2, visibility: "hidden" });
  const hit = svg("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent", tabindex: 0 });
  s.append(cross, dot, hit);
  let focusIdx = n - 1;
  const show = (i: number, cx: number, cy: number) => {
    cross.setAttribute("x1", String(x(i)));
    cross.setAttribute("x2", String(x(i)));
    dot.setAttribute("cx", String(x(i)));
    dot.setAttribute("cy", String(y(o.values[i])));
    cross.setAttribute("visibility", "visible");
    dot.setAttribute("visibility", "visible");
    showTip(cx, cy, o.labels[i], [{ value: nf.format(o.values[i]), label: o.valueLabel, color: o.color }]);
  };
  const hide = () => {
    cross.setAttribute("visibility", "hidden");
    dot.setAttribute("visibility", "hidden");
    hideTip();
  };
  hit.addEventListener("pointermove", (e) => {
    const r = s.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left - m.l) / iw) * (n - 1));
    focusIdx = Math.max(0, Math.min(n - 1, i));
    show(focusIdx, e.clientX, e.clientY);
  });
  hit.addEventListener("pointerleave", hide);
  hit.addEventListener("blur", hide);
  hit.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    focusIdx = Math.max(0, Math.min(n - 1, focusIdx + (e.key === "ArrowRight" ? 1 : -1)));
    const r = s.getBoundingClientRect();
    show(focusIdx, r.left + x(focusIdx), r.top + y(o.values[focusIdx]));
    e.preventDefault();
  });
  host.replaceChildren(s);
}

// ------------------------------------------------------------- stacked columns

export interface Series {
  id: string;
  label: string;
  color: string;
  values: number[];
}

function topRounded(x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

export function stackedColumns(
  host: HTMLElement,
  o: { categories: string[]; tipLabels?: string[]; series: Series[]; height?: number; xTickEvery?: number },
) {
  const W = Math.max(280, host.clientWidth || 340);
  const H = o.height ?? 150;
  const m = { t: 10, r: 4, b: 22, l: 32 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const n = o.categories.length;
  const totals = o.categories.map((_, i) => o.series.reduce((a, s) => a + s.values[i], 0));
  const { max, step } = niceMax(Math.max(...totals));
  const band = iw / n;
  const bw = Math.min(24, Math.max(3, band - 3));
  const y = (v: number) => (v / max) * ih;

  const s = svg("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img" });
  s.setAttribute("aria-label", `Yearly counts, ${o.categories[0]} to ${o.categories[n - 1]}`);
  for (let v = 0; v <= max; v += step) {
    const yy = m.t + ih - y(v);
    s.append(svg("line", { x1: m.l, x2: W - m.r, y1: yy, y2: yy, stroke: v === 0 ? AXIS : GRID, "stroke-width": 1 }));
    const t = svg("text", { x: m.l - 6, y: yy + 3.5, "text-anchor": "end", class: "axis" });
    t.textContent = tick(v);
    s.append(t);
  }
  const every = o.xTickEvery ?? Math.ceil(n / 6);
  o.categories.forEach((c, i) => {
    const cx = m.l + band * i + band / 2;
    if (i % every === 0 || i === n - 1) {
      const t = svg("text", { x: cx, y: H - 6, "text-anchor": "middle", class: "axis" });
      t.textContent = c;
      s.append(t);
    }
    const g = svg("g", { class: "col", tabindex: 0 });
    let base = m.t + ih;
    const visible = o.series.filter((sr) => sr.values[i] > 0);
    visible.forEach((sr, k) => {
      const h = y(sr.values[i]);
      const top = k === visible.length - 1;
      const yy = base - h;
      // 2px surface gap between stacked segments.
      const hh = Math.max(0, h - (k > 0 ? 2 : 0));
      const x0 = cx - bw / 2;
      if (top) g.append(svg("path", { d: topRounded(x0, yy, bw, hh, 4), fill: sr.color }));
      else g.append(svg("rect", { x: x0, y: yy, width: bw, height: hh, fill: sr.color }));
      base = yy;
    });
    g.prepend(svg("rect", { x: m.l + band * i, y: m.t, width: band, height: ih, fill: "transparent" }));
    const tipFor = (cx2: number, cy2: number) =>
      showTip(cx2, cy2, o.tipLabels?.[i] ?? c, [
        { value: nf.format(totals[i]), label: "Total" },
        ...o.series.map((sr) => ({ value: nf.format(sr.values[i]), label: sr.label, color: sr.color })),
      ]);
    g.addEventListener("pointermove", (e) => tipFor(e.clientX, e.clientY));
    g.addEventListener("pointerleave", hideTip);
    g.addEventListener("focus", () => {
      const r = g.getBoundingClientRect();
      tipFor(r.right, r.top);
    });
    g.addEventListener("blur", hideTip);
    s.append(g);
  });
  host.replaceChildren(s);
}

// ------------------------------------------------------------- legend

export function legend(items: { label: string; color: string }[]): HTMLElement {
  const l = el("div", { class: "legend" });
  for (const it of items) {
    const i = el("span", { class: "legend-item" });
    const sw = el("span", { class: "swatch" });
    sw.style.background = it.color;
    i.append(sw, document.createTextNode(it.label));
    l.append(i);
  }
  return l;
}

// ------------------------------------------------------------- heat grid

// Sequential blue ramp (palette steps), dark surface: low recedes, high is bright.
const RAMP = ["#0e3d7e", "#1757ac", "#2370cd", "#338ced", "#6aabf1", "#b6d5f8"];
export const HEAT_RAMP = RAMP;

export function heatGrid(host: HTMLElement, o: { rows: string[]; values: number[][]; title: (r: number, c: number) => string }) {
  const W = Math.max(280, host.clientWidth || 340);
  const m = { t: 4, r: 4, b: 20, l: 34 };
  const cols = o.values[0].length;
  const cw = (W - m.l - m.r) / cols;
  const ch = Math.min(18, cw + 2);
  const H = m.t + ch * o.rows.length + m.b;
  let vmax = 0;
  o.values.forEach((r) => r.forEach((v) => (vmax = Math.max(vmax, v))));
  const s = svg("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img" });
  s.setAttribute("aria-label", "Incidents by day of week and hour");
  o.rows.forEach((label, r) => {
    const t = svg("text", { x: m.l - 6, y: m.t + ch * r + ch / 2 + 3.5, "text-anchor": "end", class: "axis" });
    t.textContent = label;
    s.append(t);
    for (let c = 0; c < cols; c++) {
      const v = o.values[r][c];
      const fill = v === 0 ? "#222" : RAMP[Math.min(RAMP.length - 1, Math.floor((v / vmax) * RAMP.length * 0.999))];
      const cell = svg("rect", {
        x: m.l + cw * c + 1, y: m.t + ch * r + 1, width: cw - 2, height: ch - 2, rx: 2, fill, class: "cell",
      });
      cell.addEventListener("pointermove", (e) =>
        showTip(e.clientX, e.clientY, o.title(r, c), [{ value: nf.format(v), label: "incidents" }]),
      );
      cell.addEventListener("pointerleave", hideTip);
      s.append(cell);
    }
  });
  for (const c of [0, 6, 12, 18]) {
    const t = svg("text", { x: m.l + cw * c + cw / 2, y: H - 6, "text-anchor": "middle", class: "axis" });
    t.textContent = c === 0 ? "12a" : c === 12 ? "12p" : c < 12 ? `${c}a` : `${c - 12}p`;
    s.append(t);
  }
  const wrap = el("div");
  wrap.append(s);
  const scale = el("div", { class: "ramp-legend" });
  scale.append(el("span", {}, "Fewer"));
  for (const c of RAMP) {
    const sw = el("span", { class: "ramp-step" });
    sw.style.background = c;
    scale.append(sw);
  }
  scale.append(el("span", {}, `More (max ${nf.format(vmax)})`));
  wrap.append(scale);
  host.replaceChildren(wrap);
}

// ------------------------------------------------------------- ranked bars

export interface BarItem {
  label: string;
  value: number;
  sub?: string;
  color?: string;
  onClick?: () => void;
  title?: string;
}

export function rankedBars(host: HTMLElement, items: BarItem[], color = "#338ced") {
  const max = Math.max(1, ...items.map((i) => i.value));
  const list = el("ol", { class: "bars" });
  for (const it of items) {
    const li = el("li");
    const inner = it.onClick ? el("button", { type: "button", class: "bar-row" }) : el("div", { class: "bar-row" });
    if (it.onClick) inner.addEventListener("click", it.onClick);
    if (it.title) inner.title = it.title;
    const labels = el("div", { class: "bar-labels" });
    const name = el("span", { class: "bar-name" }, it.label);
    labels.append(name);
    if (it.sub) labels.append(el("span", { class: "bar-sub" }, it.sub));
    const track = el("div", { class: "bar-track" });
    const fill = el("div", { class: "bar-fill" });
    fill.style.width = `${(it.value / max) * 100}%`;
    fill.style.background = it.color ?? color;
    track.append(fill, el("span", { class: "bar-value" }, nf.format(it.value)));
    inner.append(labels, track);
    li.append(inner);
    list.append(li);
  }
  host.replaceChildren(list);
}

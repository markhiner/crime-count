import { type Data, FLAG, GROUP_COLORS, TAGS, monthLabel } from "./data";
import type { Summary } from "./aggregate";
import { type State, type Window, activeGroups } from "./state";
import { card, el, lineChart, nf, rankedBars } from "./charts";
import { delta, fmtDay, fmtHour, prettyPd, routeBullets } from "./ui";

export interface PanelHandlers {
  set(patch: Partial<State>): void;
  select(i: number | null): void;
}

/** Filters are built once and kept in sync; the summary below re-renders. */
export function createPanel(host: HTMLElement, data: Data, h: PanelHandlers) {
  const daysBehind = Math.round((Date.now() - Date.parse(data.meta.dataThrough + "T23:59:59Z")) / 86_400_000);

  const header = el("header", { class: "panel-head" });
  header.append(
    el("h1", {}, "NYC Subway Crime Hub"),
    el("p", { class: "sub" }, "Crimes against people reported at subway stations, from NYPD complaint records."),
  );
  const fresh = el("p", { class: "freshness" });
  fresh.append(
    el("span", { class: "pill" }, "Verified"),
    document.createTextNode(
      ` Records through ${fmtDay(data.throughDay, { month: "long", day: "numeric", year: "numeric" })}` +
        ` · ${daysBehind} days behind · NYPD releases these quarterly`,
    ),
  );
  header.append(fresh);

  // ---- filter row
  const filters = el("div", { class: "filters", role: "group", "aria-label": "Filters" });

  const typeSeg = el("div", { class: "seg", role: "radiogroup", "aria-label": "Crime type" });
  const typeButtons = data.presets.map((p) => {
    const b = el("button", { type: "button", role: "radio" }, p.label);
    b.addEventListener("click", () => h.set({ preset: p.id, off: new Set() }));
    typeSeg.append(b);
    return { p, b };
  });

  const har = checkbox("Include harassment", (v) => h.set({ harassment: v }));
  const phones = checkbox(TAGS[0].label + " only", (v) => h.set({ phonesOnly: v }));
  phones.wrap.title = TAGS[0].description;

  const cats = el("details", { class: "cats" });
  cats.append(el("summary", {}, "Categories"));
  const catBoxes = data.categories.map((c) => {
    const cb = checkbox(c.label, (v) => {
      // Read current state off the inputs to avoid stale closures.
      const off = new Set(catBoxes.filter((x) => !x.cb.input.checked).map((x) => x.c.id));
      void v;
      h.set({ off });
    });
    const sw = el("span", { class: "swatch" });
    sw.style.background = GROUP_COLORS[c.group];
    cb.wrap.prepend(sw);
    cats.append(cb.wrap);
    return { c, cb };
  });

  const winRow = el("div", { class: "row" });
  const winSel = el("select", { "aria-label": "Time window" });
  const windows: [string, string][] = [
    ["quarter", "Latest quarter"],
    ["12m", "Last 12 months"],
    ["ytd", "Year to date"],
    ["year", "Calendar year"],
    ["all", "All years (2006–)"],
  ];
  for (const [v, label] of windows) winSel.append(el("option", { value: v }, label));
  winSel.addEventListener("change", () => h.set({ window: winSel.value as State["window"] }));
  const yearSel = el("select", { "aria-label": "Year" });
  const lastYear = new Date(data.meta.dataThrough).getUTCFullYear();
  for (let y = lastYear; y >= 2006; y--) yearSel.append(el("option", { value: String(y) }, y === lastYear ? `${y} (to date)` : String(y)));
  yearSel.addEventListener("change", () => h.set({ year: Number(yearSel.value) }));
  winRow.append(winSel, yearSel);

  filters.append(winRow, typeSeg, el("div", { class: "row wrap" }, ""), cats);
  filters.children[2].append(har.wrap, phones.wrap);

  const summary = el("div", { class: "summary" });
  const foot = footer(data);
  host.replaceChildren(header, filters, summary, foot);

  return {
    update(state: State, win: Window, sum: Summary) {
      for (const { p, b } of typeButtons) b.setAttribute("aria-checked", String(p.id === state.preset));
      har.input.checked = state.harassment;
      phones.input.checked = state.phonesOnly;
      const groups = activeGroups(data, state);
      for (const { c, cb } of catBoxes) {
        cb.wrap.hidden = !groups.has(c.group);
        cb.input.checked = !state.off.has(c.id);
      }
      winSel.value = state.window;
      yearSel.hidden = state.window !== "year";
      yearSel.value = String(state.year);
      renderSummary(summary, data, state, win, sum, h);
    },
  };
}

function checkbox(label: string, onChange: (v: boolean) => void) {
  const wrap = el("label", { class: "check" });
  const input = el("input", { type: "checkbox" });
  input.addEventListener("change", () => onChange(input.checked));
  wrap.append(input, document.createTextNode(label));
  return { wrap, input };
}

function renderSummary(host: HTMLElement, data: Data, s: State, w: Window, sum: Summary, h: PanelHandlers) {
  const groups = activeGroups(data, s);
  const kids: HTMLElement[] = [];

  // Hero figure: one per view.
  const hero = el("section", { class: "hero" });
  hero.append(el("p", { class: "label" }, `${w.short} · ${w.label}`));
  hero.append(el("p", { class: "hero-value" }, nf.format(sum.total)));
  hero.append(el("p", { class: "sub" }, s.phonesOnly ? "phone & electronics thefts and robberies" : "incidents at subway stations"));
  hero.append(delta(sum.total, sum.priorTotal));
  const tiles = el("div", { class: "tiles" });
  for (const g of data.groups) {
    if (!groups.has(g.id)) continue;
    const t = el("div", { class: "tile" });
    const lab = el("p", { class: "label" });
    const sw = el("span", { class: "swatch" });
    sw.style.background = GROUP_COLORS[g.id];
    lab.append(sw, document.createTextNode(g.label));
    t.append(lab, el("p", { class: "tile-value" }, nf.format(sum.byGroup[g.id] ?? 0)));
    tiles.append(t);
  }
  hero.append(tiles);
  kids.push(hero);

  // Monthly trend, all history, window shaded.
  const trend = card("Monthly incidents since 2006", "Shaded band is the selected window.");
  const n = sum.monthly.length;
  const labels = Array.from({ length: n }, (_, i) => monthLabel(i));
  const startMonth = Math.max(0, monthIndex(w.start));
  const endMonth = Math.min(n - 1, monthIndex(w.end));
  requestAnimationFrame(() =>
    lineChart(trend.body, {
      values: sum.monthly,
      labels,
      xTicks: [0, 4, 8, 12, 16, 20].map((y) => ({ i: y * 12, label: String(2006 + y) })).filter((t) => t.i < n),
      highlight: [startMonth, endMonth],
      color: "#338ced",
      valueLabel: "incidents",
    }),
  );
  trend.setTable(["Month", "Incidents"], labels.map((l, i) => [l, sum.monthly[i]]).reverse());
  kids.push(trend.root);

  // Top stations.
  const top = [...sum.stationCounts.keys()]
    .filter((i) => sum.stationCounts[i] > 0)
    .sort((a, b) => sum.stationCounts[b] - sum.stationCounts[a])
    .slice(0, 15);
  const topCard = card("Stations with the most incidents", "Raw counts: the busiest stations rank highest. Rates by ridership come later.");
  rankedBars(
    topCard.body,
    top.map((i) => {
      const st = data.stations[i];
      const prior = sum.priorCounts?.[i];
      return {
        label: st.name,
        sub: `${st.routes.join(" ")}${prior !== undefined ? ` · ${nf.format(prior)} a year earlier` : ""}`,
        value: sum.stationCounts[i],
        onClick: () => h.select(i),
      };
    }),
  );
  topCard.setTable(
    ["Station", "Lines", "Incidents", "Year earlier"],
    top.map((i) => [data.stations[i].name, data.stations[i].routes.join(" "), sum.stationCounts[i], sum.priorCounts?.[i] ?? "–"]),
  );
  kids.push(topCard.root);

  // Most recent verified incidents.
  const recent = el("section", { class: "card" });
  const rh = el("header", { class: "card-head" });
  const rt = el("div");
  rt.append(el("h3", {}, "Latest verified incidents"), el("p", { class: "sub" }, "Newest records in the window. Times are when the incident began."));
  rh.append(rt);
  recent.append(rh, incidentList(data, sum.recent.slice(0, 12), h, true));
  kids.push(recent);

  host.replaceChildren(...kids);
}

function monthIndex(day: number): number {
  const d = new Date(Date.UTC(2006, 0, 1) + day * 86_400_000);
  return (d.getUTCFullYear() - 2006) * 12 + d.getUTCMonth();
}

export function incidentList(data: Data, idx: number[], h: PanelHandlers | null, showStation: boolean): HTMLElement {
  const { inc } = data;
  const ul = el("ul", { class: "incidents" });
  if (!idx.length) ul.append(el("li", { class: "muted" }, "No incidents match."));
  for (const i of idx) {
    const c = data.categories[inc.cat[i]];
    const li = el("li");
    const key = el("span", { class: "dot" });
    key.style.background = GROUP_COLORS[c.group];
    const main = el("div", { class: "inc-main" });
    const line1 = el("div", { class: "inc-line" });
    line1.append(el("strong", {}, c.label));
    const tags: string[] = [];
    if (inc.flags[i] & FLAG.ATTEMPTED) tags.push("attempted");
    if (inc.flags[i] & FLAG.FELONY) tags.push("felony");
    if (tags.length) line1.append(el("span", { class: "tag" }, tags.join(" · ")));
    main.append(line1);
    const pd = inc.pdList[inc.pd[i]];
    if (pd) main.append(el("div", { class: "inc-desc" }, prettyPd(pd)));
    const meta = el("div", { class: "inc-meta" });
    meta.append(document.createTextNode(`${fmtDay(inc.day[i], { weekday: "short", month: "short", day: "numeric", year: "numeric" })}, ${fmtHour(inc.hour[i])}`));
    if (showStation) {
      const st = data.stations[inc.station[i]];
      const link = el("button", { type: "button", class: "link" }, st.name);
      link.addEventListener("click", () => h?.select(inc.station[i]));
      meta.append(document.createTextNode(" · "), link, document.createTextNode(" "), routeBullets(data, st.routes));
    }
    main.append(meta);
    li.append(key, main);
    ul.append(li);
  }
  return ul;
}

function footer(data: Data): HTMLElement {
  const f = el("footer", { class: "panel-foot" });
  const d = el("details");
  d.append(el("summary", {}, "About this data"));
  const p = (t: string) => el("p", {}, t);
  const guessed = data.meta.stationMatching["tie: guessed (flagged)"] ?? 0;
  d.append(
    p(
      "These are NYPD criminal complaints whose premises is a subway station, from NYC Open Data. They are verified records, not dispatch calls, and they arrive quarterly, so the most recent months are always missing.",
    ),
    p(
      "Murders don't appear: NYPD's public records list no homicides with a subway premises, so subway killings are not counted here.",
    ),
    p(
      `NYPD records each complaint's station by name; its coordinates often point at a transit district office instead of the station. Complaints are matched to MTA stations by name, using transit district and coordinates only to tell apart stations that share a name. ${nf.format(guessed)} records (${Math.round((guessed / data.meta.records) * 100)}%) had a name shared by two stations in the same district and were placed at the more likely one; station pages say how many of their records this affects.`,
    ),
    p("Phone and electronics counts rely on detailed descriptions that NYPD began using around 2015, so earlier years undercount them."),
  );
  const src = el("p", { class: "sources" });
  src.append(document.createTextNode("Sources: "));
  data.meta.sources.forEach((s, i) => {
    if (i) src.append(document.createTextNode(", "));
    src.append(el("a", { href: s.url, target: "_blank", rel: "noopener" }, s.name));
  });
  d.append(src, p(`Data built ${new Date(data.meta.generatedAt).toLocaleString("en-US")}.`));
  f.append(d);
  return f;
}

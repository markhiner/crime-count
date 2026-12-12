import { type Data, GROUP_COLORS } from "./data";
import { stationDetail } from "./aggregate";
import { type State, type Window, activeGroups } from "./state";
import { card, el, heatGrid, legend, nf, rankedBars, stackedColumns } from "./charts";
import { incidentList, type PanelHandlers } from "./panel";
import { delta, prettyPd, routeBullets } from "./ui";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const BORO: Record<string, string> = { M: "Manhattan", Bk: "Brooklyn", Q: "Queens", Bx: "Bronx", SI: "Staten Island" };

export function renderStation(host: HTMLElement, data: Data, s: State, w: Window, i: number, h: PanelHandlers) {
  const st = data.stations[i];
  const d = stationDetail(data, s, w, i);
  const groups = activeGroups(data, s);
  const kids: HTMLElement[] = [];

  const head = el("header", { class: "station-head" });
  const titles = el("div");
  titles.append(el("h2", {}, st.name));
  const meta = el("p", { class: "sub" });
  meta.append(routeBullets(data, st.routes), document.createTextNode(` ${BORO[st.borough] ?? st.borough}`));
  titles.append(meta);
  const close = el("button", { type: "button", class: "ghost close", "aria-label": "Close station details" }, "×");
  close.addEventListener("click", () => h.select(null));
  head.append(titles, close);
  kids.push(head);

  const hero = el("section", { class: "hero compact" });
  hero.append(el("p", { class: "label" }, `${w.short} · ${w.label}`));
  hero.append(el("p", { class: "hero-value" }, nf.format(d.total)));
  hero.append(el("p", { class: "sub" }, "incidents at this station"));
  hero.append(delta(d.total, d.priorTotal));
  if (d.guessed > 0) {
    hero.append(
      el(
        "p",
        { class: "note" },
        `${nf.format(d.guessed)} of these records named a station that shares its name with another in the same transit district; they were placed here as the more likely match.`,
      ),
    );
  }
  kids.push(hero);

  // Yearly history by group.
  const series = data.groups
    .filter((g) => groups.has(g.id))
    .map((g) => ({ id: g.id, label: g.label, color: GROUP_COLORS[g.id], values: d.yearly[g.id] }));
  const lastYear = d.years[d.years.length - 1];
  const throughMonth = new Date(data.meta.dataThrough).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  const yc = card("Incidents by year", `${lastYear} covers January–${throughMonth} only.`);
  const yearLabels = d.years.map((y) => (y === lastYear ? `${y} (Jan–${throughMonth})` : String(y)));
  requestAnimationFrame(() =>
    stackedColumns(yc.body, {
      categories: d.years.map((y) => `'${String(y).slice(2)}`),
      tipLabels: yearLabels,
      series,
      xTickEvery: 4,
    }),
  );
  if (series.length > 1) yc.root.insertBefore(legend(series), yc.body.nextSibling);
  yc.setTable(["Year", ...series.map((x) => x.label)], d.years.map((y, k) => [yearLabels[k], ...series.map((x) => x.values[k])]));
  kids.push(yc.root);

  // When incidents happen.
  const hc = card(
    "When incidents happen",
    d.heatAllYears
      ? `Too few records in the window, so this uses all years (${nf.format(d.heatTotal)} with a known time).`
      : `${nf.format(d.heatTotal)} incidents in the window with a known start time.`,
  );
  requestAnimationFrame(() =>
    heatGrid(hc.body, {
      rows: DAYS,
      values: d.heat,
      title: (r, c) => `${DAYS[r]}, ${c % 12 === 0 ? 12 : c % 12}${c < 12 ? "am" : "pm"}–${(c + 1) % 12 === 0 ? 12 : (c + 1) % 12}${c + 1 < 12 || c + 1 === 24 ? "am" : "pm"}`,
    }),
  );
  hc.setTable(["Day", ...Array.from({ length: 24 }, (_, k) => `${k}:00`)], d.heat.map((row, r) => [DAYS[r], ...row]));
  kids.push(hc.root);

  // What kinds of incidents.
  const cc = card("What was reported", "Categories, then NYPD's detailed descriptions.");
  const catHost = el("div");
  const pdHost = el("div", { class: "pd-list" });
  cc.body.append(catHost, el("h4", {}, "Most common descriptions"), pdHost);
  rankedBars(catHost, d.byCat.map((c) => ({ label: c.label, value: c.count, color: GROUP_COLORS[c.group] })));
  rankedBars(pdHost, d.byPd.slice(0, 8).map((p) => ({ label: prettyPd(p.label), value: p.count, color: "#6f6f6f" })));
  cc.setTable(["Category or description", "Incidents"], [
    ...d.byCat.map((c) => [c.label, c.count]),
    ...d.byPd.map((p) => [`  ${prettyPd(p.label)}`, p.count]),
  ]);
  kids.push(cc.root);

  const rc = el("section", { class: "card" });
  const rh = el("header", { class: "card-head" });
  rh.append(el("h3", {}, "Latest incidents here"));
  rc.append(rh, incidentList(data, d.recent, null, false));
  kids.push(rc);

  host.replaceChildren(...kids);
  host.hidden = false;
  host.scrollTop = 0;
}

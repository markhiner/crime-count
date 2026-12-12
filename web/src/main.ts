import "./style.css";
import { loadData } from "./data";
import { summarize } from "./aggregate";
import { type State, defaultState, readHash, resolveWindow, writeHash } from "./state";
import { createMap } from "./map";
import { createPanel } from "./panel";
import { renderStation } from "./station";
import { el } from "./charts";

async function main() {
  const panelHost = document.getElementById("panel")!;
  panelHost.append(el("p", { class: "loading" }, "Loading subway complaint records…"));
  const data = await loadData();

  let state: State = readHash(data, defaultState(data));
  const stationHost = document.getElementById("station")!;

  const handlers = {
    set(patch: Partial<State>) {
      state = { ...state, ...patch };
      render();
    },
    select(i: number | null) {
      state = { ...state, station: i };
      if (i !== null) map.flyTo(i);
      render();
    },
  };

  const panel = createPanel(panelHost, data, handlers);
  const map = createMap(document.getElementById("map")!, data, handlers.select);

  // Map display toggle, floating over the map.
  const controls = document.getElementById("map-controls")!;
  const seg = el("div", { class: "seg floating", role: "radiogroup", "aria-label": "Map display" });
  const modeButtons = (["stations", "heat"] as const).map((m) => {
    const b = el("button", { type: "button", role: "radio" }, m === "stations" ? "Stations" : "Heat");
    b.addEventListener("click", () => handlers.set({ mode: m }));
    seg.append(b);
    return { m, b };
  });
  controls.append(seg);

  function render() {
    const win = resolveWindow(data, state);
    const sum = summarize(data, state, win);
    panel.update(state, win, sum);
    map.update(sum.stationCounts, sum.priorCounts, state.station, state.mode);
    for (const { m, b } of modeButtons) b.setAttribute("aria-checked", String(m === state.mode));
    if (state.station !== null) renderStation(stationHost, data, state, win, state.station, handlers);
    else stationHost.hidden = true;
    document.getElementById("app")!.classList.toggle("has-station", state.station !== null);
    writeHash(data, state);
  }

  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.station !== null) handlers.select(null);
  });
  let resizeTimer = 0;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(render, 150);
  });

  render();
  if (state.station !== null) map.flyTo(state.station);
}

main().catch((err) => {
  console.error(err);
  document.getElementById("panel")!.replaceChildren(el("p", { class: "error" }, `Couldn't load data: ${err.message}`));
});

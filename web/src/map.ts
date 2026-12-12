import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// Bundle MapLibre's tile worker (with its shared chunk) and point the library at it.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { ScatterplotLayer } from "@deck.gl/layers";
import { HeatmapLayer } from "@deck.gl/aggregation-layers";
import type { Data, Station } from "./data";
import { hideTip, nf, showTip } from "./charts";

maplibregl.setWorkerUrl(workerUrl);

const STYLE = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";
const BLUE: [number, number, number] = [51, 140, 237];
const HEAT: [number, number, number][] = [
  [14, 61, 126], [23, 87, 172], [35, 112, 205], [51, 140, 237], [106, 171, 241], [182, 213, 248],
];

interface Point {
  i: number;
  s: Station;
  count: number;
  prior: number | null;
}

export interface MapView {
  update(counts: Int32Array, prior: Int32Array | null, selected: number | null, mode: "stations" | "heat"): void;
  flyTo(i: number): void;
}

export function createMap(host: HTMLElement, data: Data, onSelect: (i: number | null) => void): MapView {
  const map = new maplibregl.Map({
    container: host,
    style: STYLE,
    center: [-73.9, 40.715],
    zoom: 10.7,
    minZoom: 9,
    maxZoom: 17,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

  const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
  map.addControl(overlay as unknown as maplibregl.IControl);

  map.on("load", () => {
    map.addSource("lines", { type: "geojson", data: data.lines });
    map.addLayer({
      id: "lines",
      type: "line",
      source: "lines",
      paint: { "line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1, 15, 3], "line-opacity": 0.45 },
      layout: { "line-join": "round", "line-cap": "round" },
    });
  });

  let last: Parameters<MapView["update"]> | null = null;

  const render = () => {
    if (!last) return;
    const [counts, prior, selected, mode] = last;
    let max = 1;
    for (const c of counts) max = Math.max(max, c);
    const pts: Point[] = data.stations
      .map((s, i) => ({ i, s, count: counts[i], prior: prior ? prior[i] : null }))
      .sort((a, b) => b.count - a.count); // big circles underneath small ones

    // Area tracks count. Circles grow with zoom, but more slowly than the map,
    // so dense Manhattan stays legible at city scale and zoomed in.
    const zoomScale = Math.min(2.2, Math.max(0.7, 2 ** ((map.getZoom() - 11) * 0.45)));
    const radius = (p: Point) => (p.count === 0 ? 2.5 : (2.5 + Math.sqrt(p.count / max) * 15) * zoomScale);

    const stations = new ScatterplotLayer<Point>({
      id: "stations",
      data: pts,
      getPosition: (p) => [p.s.lon, p.s.lat],
      getRadius: (p) => radius(p) * (mode === "heat" ? 0.35 : 1),
      radiusUnits: "pixels",
      getFillColor: (p) =>
        p.count === 0 ? [120, 120, 120, 140] : mode === "heat" ? [230, 230, 230, 160] : [...BLUE, 200],
      stroked: true,
      getLineColor: (p) => (p.i === selected ? [255, 255, 255, 255] : [25, 25, 25, 255]),
      getLineWidth: (p) => (p.i === selected ? 2.5 : 1.5),
      lineWidthUnits: "pixels",
      pickable: true,
      autoHighlight: true,
      highlightColor: [255, 255, 255, 70],
      updateTriggers: {
        getRadius: [counts, mode, zoomScale],
        getFillColor: [counts, mode],
        getLineColor: [selected],
        getLineWidth: [selected],
      },
      onHover: (info) => {
        const p = info.object as Point | undefined;
        if (!p) return hideTip();
        const rows = [{ value: nf.format(p.count), label: "incidents in window" }];
        if (p.prior !== null) rows.push({ value: nf.format(p.prior), label: "same period, year before" });
        const rect = host.getBoundingClientRect();
        showTip(rect.left + info.x, rect.top + info.y, `${p.s.name} (${p.s.routes.join(" ")})`, rows);
      },
      onClick: (info) => {
        const p = info.object as Point | undefined;
        onSelect(p ? p.i : null);
      },
    });

    const layers: unknown[] = [];
    if (mode === "heat") {
      layers.push(
        new HeatmapLayer<Point>({
          id: "heat",
          data: pts.filter((p) => p.count > 0),
          getPosition: (p) => [p.s.lon, p.s.lat],
          getWeight: (p) => p.count,
          radiusPixels: 45,
          intensity: 1,
          threshold: 0.04,
          colorRange: HEAT,
          updateTriggers: { getWeight: [counts] },
        }),
      );
    }
    layers.push(stations);
    overlay.setProps({ layers: layers as never });
  };

  let zoomFrame = 0;
  map.on("zoom", () => {
    cancelAnimationFrame(zoomFrame);
    zoomFrame = requestAnimationFrame(render);
  });

  map.on("click", (e: maplibregl.MapMouseEvent) => {
    // Clicks that miss every station clear the selection.
    const picked = overlay.pickObject({ x: e.point.x, y: e.point.y, radius: 4 });
    if (!picked) onSelect(null);
  });

  return {
    update(...args) {
      last = args;
      render();
    },
    flyTo(i) {
      const s = data.stations[i];
      map.flyTo({ center: [s.lon, s.lat], zoom: Math.max(map.getZoom(), 13), essential: true });
    },
  };
}

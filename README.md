# NYC Subway Crime Hub

An interactive map of crimes against people at NYC subway stations, built from NYPD complaint records (2006 to the latest quarterly release).

**Step 1 (this version):** verified-records map, crime-type filters, time windows, station pages.

## Run it

```sh
cd web
npm install
npm run dev          # http://localhost:5173
```

The built data files are committed in `web/public/data/`, so the app runs without the pipeline. To rebuild them:

```sh
pip install -r pipeline/requirements.txt
python pipeline/build.py            # uses pipeline/.cache when present
python pipeline/build.py --refresh  # re-download everything
```

`npm run build` writes a static site to `web/dist/` that can be hosted anywhere.

## What's in it

- **Map:** one circle per MTA station complex, sized by incident count for the selected window, with subway lines from MTA GTFS. "Heat" switches to a density view.
- **Filters:**
  - Crime type: *Violent + theft from a person* (default) or *Violent only*.
  - Optional harassment.
  - A *Phones & electronics only* tag.
  - Per-category toggles.
- **Time windows:** latest quarter, last 12 months, year to date, any calendar year back to 2006, or all years. Comparisons are always against the same dates a year earlier.
- **Citywide summary:**
  - Total incidents, plus a breakdown by group.
  - Monthly trend since 2006, with the selected window shaded.
  - Top stations.
  - The latest verified incidents.
- **Station pages:**
  - Count in the window, with year-over-year change.
  - Yearly history by group.
  - Day-of-week × hour grid.
  - Category and NYPD-description breakdown.
  - Latest incidents.
- Every chart has a table view. The URL hash holds the full view, so links are shareable (for example `#station=611&w=quarter`).

## Offense definitions

`config/offenses.json` is shared by the pipeline and the app, so the two always agree.

| Group | Contents |
|---|---|
| Violent | Murder, rape, felony assault, robbery, sex crimes, misdemeanor assault, other offenses against the person, kidnapping |
| Theft from a person | Larceny whose NYPD description says "from person" (snatches, pickpocketing, sleeping-victim thefts, bag dipping, purse and chain snatches) and jostling. Excludes unattended property, card fraud and found property. |
| Harassment | Harassment 2 (off by default) |

The **phone tag** marks snatches and robberies of personal electronic devices. NYPD started using that description around 2015, so earlier years undercount phone thefts.

## Data caveats

- **Lag.** Records are released quarterly. The app shows how many days behind the data is.
- **No murders.** NYPD's public complaint data lists no homicides with a subway premises, so subway killings are missing from this source.
- **Station matching.** NYPD's coordinates for transit complaints are unreliable. Many records carry a transit district office's location instead of the station's (Grand Central complaints plotted at Penn Station, for example). So `pipeline/stations.py` works like this:
  - It matches NYPD station names to MTA station complexes. `config/station_aliases.json` covers renamed and merged stations (149 St-Grand Concourse is now 149 St-Hostos, Pacific St is now Atlantic Av-Barclays Ctr, and so on).
  - When several stations share a name (four "125 St" stations, for example), it chooses using trusted coordinates, then the record's transit district, then station opening dates. The Second Av stations, for instance, only take records from 2017 on.
  - About 8% of records still name two stations in the same district. They are placed at the more likely station and flagged; station pages say how many of their records are affected.
  - `pipeline/reports/station_matches.csv` lists every NYPD name and where its records went.

## Layout

```
config/            offense and station-alias definitions (shared)
pipeline/          build.py (download, classify, write JSON), stations.py (station matching)
pipeline/reports/  QA output from the last build
web/               Vite + TypeScript app: MapLibre basemap, deck.gl layers, hand-rolled SVG charts
web/public/data/   built data: incidents (columnar, delta-encoded days), stations, lines, meta
```

## Sources

- [NYPD Complaint Data Historic](https://data.cityofnewyork.us/d/qgea-i56i) and [Current Year To Date](https://data.cityofnewyork.us/d/5uac-w243), NYC Open Data
- [MTA Subway Stations](https://data.ny.gov/d/39hk-dx4f), data.ny.gov
- MTA subway GTFS (line geometry)
- Basemap © CARTO, © OpenStreetMap contributors

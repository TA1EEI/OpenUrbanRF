# OpenUrbanRF

**Browser-based 3D Near-Field Antenna Method of Moments (MoM) & Urban 2.5D RF Propagation Simulator.**

**Live Demo:** [https://ta1eei.github.io/OpenUrbanRF/](https://ta1eei.github.io/OpenUrbanRF/)

Zero backend servers. Zero API keys. Built for amateur radio operators, Meshtastic/LoRa planners, and RF engineers who want to see how a **metallic balcony railing**, a **reinforced-concrete rebar wall**, and **real 3D city buildings + terrain** jointly shape impedance, VSWR, radiation patterns, and street-level signal coverage.

## Key Capabilities

- **Built-In Pure-TypeScript Thin-Wire Method of Moments (MoM) EFIE Engine**
  - Junction-aware piecewise-linear (1D-RWG rooftop) Galerkin formulation enforcing Kirchhoff's current law at every wire junction.
  - Analytical `1/R` singular integral extraction for self and near segments, skin-effect finite conductivity loading, and full 3D far-field gain `G(theta, phi)` in dBi.
  - Parametric presets for **Half-Wave Dipole**, **Quarter-Wave Ground Plane**, and **3-Element Yagi-Uda** (50 MHz – 1.2 GHz).
  - Interactive **Balcony Railing** scatterer (slide your antenna from inside the balcony to an outrigger pole outside the railing) and **Reinforced Concrete Rebar Grid** modeled with the NEC-2 Equal Area Rule (`a = Delta / (2 * pi)`).
  - One-click **NEC-2 (`.nec`) Card Deck Export** for cross-validation in `nec2++`, `xnec2c`, or `4NEC2`.
- **2.5D Urban Geospatial Propagation Engine**
  - Live **OpenFreeMap** zoom-14 Mapbox Vector Tile (MVT) building footprints and `render_height` attributes (respecting `hide_3d` and courtyard holes via even-odd scanline rasterization).
  - Live **AWS Open Data Terrain Tiles** (Terrarium PNG elevation decoding with `NaN`-safe missing-tile interpolation).
  - Coupled 3D antenna gain pattern + VSWR mismatch loss + **ITU-R P.526-16 Bullington** or plateau-trimmed **Deygout Major-3** multiple knife-edge diffraction + optional **ITU-R P.2040-4** wall attenuation.
- **Interactive 3D Map, 3D Radiation Lobe & Fresnel Path Profile**
  - **MapLibre GL JS v6** 3D extruded buildings, 3D terrain relief, draggable Tx marker, click-to-inspect Rx probe, and flicker-free `ImageSource` RF coverage overlay.
  - **Three.js** interactive 3D wire current distribution + color-mapped 3D radiation lobe viewport.
  - Real-time SVG azimuth polar pattern and Tx→Rx terrain + building + First Fresnel Zone cross-section.

## Quick Start

Requires **Node.js 20.19+ or 22.12+**.

```bash
npm install
npm test
npm run dev
```

Open `http://localhost:5173` in your browser.

### Production Build

```bash
npm run build
npm run preview
```

### Deploy to GitHub Pages

1. Push this repository to GitHub on the `main` branch.
2. Go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. The included `.github/workflows/deploy.yml` runs TypeScript type-checking, Vitest physics tests, Vite production build (auto-setting `VITE_BASE`), and deploys automatically.

## Optional NEC2++ Cross-Validation

The built-in pure-TypeScript MoM engine runs everywhere under the MIT license with zero binary dependencies. To cross-validate any balcony or antenna model against upstream [`tmolteno/necpp`](https://github.com/tmolteno/necpp) (GPL-2.0-or-later), `xnec2c`, or `4NEC2`, click the **.NEC** button in the top-left corner of the app to download a standard NEC-2 card deck.

## Physics References

- **Method of Moments (Thin-Wire EFIE):** Piecewise-linear Galerkin EFIE with NEC-2 Equal Area Rule (`a = Delta / (2 * pi)`) for conductive wire grids.
- **Diffraction:** Recommendation **ITU-R P.526-16** — Single knife-edge `J(nu)`, Bullington (`L_uc`, `L_b`), and Deygout Major-3 multiple knife-edge diffraction with flat-rooftop plateau trimming.
- **Building Materials:** Recommendation **ITU-R P.2040-4** Table 3 material model (note: concrete/brick parameters are calibrated for 1–100 GHz and extrapolated below 1 GHz when wall loss is toggled on).

## Data Sources & Attributions

- **Map & 3D Building Data:** Vector tiles served by [OpenFreeMap](https://openfreemap.org/) (`tiles.openfreemap.org`, OpenMapTiles schema, © OpenMapTiles, data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL). Concurrent tile fetches are throttled to ≤ 4 parallel requests in compliance with OpenFreeMap Terms of Service.
- **Terrain Elevation Data:** [Terrain Tiles on AWS Open Data](https://registry.opendata.aws/terrain-tiles/) (Mapzen / Tilezen Joerd Terrarium PNG; derived from USGS 3DEP, SRTM, GMTED2010, NOAA ETOPO1, and regional open elevation datasets).

## License

MIT License — see [`LICENSE`](./LICENSE).

import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { decodeTerrariumPixel } from './mercator';

export interface DecodedBuilding {
  heightM: number;
  /** Rings in normalized Web Mercator [mx, my] */
  rings: Array<Array<[number, number]>>;
}

const TERRARIUM_URL = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png';
const OPENFREEMAP_TILEJSON_URL = 'https://tiles.openfreemap.org/planet';

/** OpenFreeMap Terms of Service limit: max 4 parallel requests */
const MAX_CONCURRENT_REQUESTS = 4;

const demCache = new Map<string, Float32Array>();
const mvtCache = new Map<string, DecodedBuilding[]>();
let cachedMvtTemplate: string | null = null;

async function runWithConcurrency<T>(tasks: Array<() => Promise<T>>, limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let nextIdx = 0;

  const worker = async (): Promise<void> => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= tasks.length) break;
      results[idx] = await tasks[idx]();
    }
  };

  const count = Math.min(limit, tasks.length);
  await Promise.all(Array.from({ length: count }, () => worker()));
  return results;
}

async function resolveOpenFreeMapTemplate(): Promise<string | null> {
  if (cachedMvtTemplate) return cachedMvtTemplate;
  try {
    const res = await fetch(OPENFREEMAP_TILEJSON_URL);
    if (!res.ok) return null;
    const json = (await res.json()) as { tiles?: string[] };
    if (Array.isArray(json.tiles) && json.tiles.length > 0) {
      cachedMvtTemplate = json.tiles[0];
      return cachedMvtTemplate;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchSingleTerrariumTile(z: number, x: number, y: number): Promise<Float32Array> {
  const key = `${z}/${x}/${y}`;
  const hit = demCache.get(key);
  if (hit) return hit;

  const fallbackNan = new Float32Array(256 * 256);
  fallbackNan.fill(Number.NaN);

  const url = TERRARIUM_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return fallbackNan;
    const blob = await res.blob();
    if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') {
      return fallbackNan;
    }
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(256, 256);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return fallbackNan;
    }
    ctx.drawImage(bitmap, 0, 0, 256, 256);
    bitmap.close();
    const imgData = ctx.getImageData(0, 0, 256, 256).data;
    const elev = new Float32Array(256 * 256);
    for (let i = 0; i < 256 * 256; i++) {
      const p = i * 4;
      elev[i] = decodeTerrariumPixel(imgData[p], imgData[p + 1], imgData[p + 2]);
    }
    demCache.set(key, elev);
    return elev;
  } catch {
    return fallbackNan;
  }
}

async function fetchSingleBuildingTile(
  template: string,
  z: number,
  x: number,
  y: number,
): Promise<{ buildings: DecodedBuilding[]; ok: boolean }> {
  const key = `${z}/${x}/${y}`;
  const hit = mvtCache.get(key);
  if (hit) return { buildings: hit, ok: true };

  const url = template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  try {
    const res = await fetch(url, { mode: 'cors' });
    // Cache empty tiles only for genuine empty/ocean responses (204/404), never transient 429/5xx
    if (res.status === 204 || res.status === 404) {
      mvtCache.set(key, []);
      return { buildings: [], ok: true };
    }
    if (!res.ok) {
      return { buildings: [], ok: false };
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0) {
      mvtCache.set(key, []);
      return { buildings: [], ok: true };
    }

    const tile = new VectorTile(new PbfReader(new Uint8Array(buf)));
    const layer = tile.layers.building;
    if (!layer) {
      mvtCache.set(key, []);
      return { buildings: [], ok: true };
    }

    const n = Math.pow(2, z);
    const buildings: DecodedBuilding[] = [];

    for (let i = 0; i < layer.length; i++) {
      const feat = layer.feature(i);
      if (feat.type !== 3) continue; // Polygon only
      const props = feat.properties;
      if (props.hide_3d === true || props.hide_3d === 1) continue;

      const rawHeight = Number(props.render_height);
      const heightM = Number.isFinite(rawHeight) && rawHeight > 0 ? Math.min(rawHeight, 650) : 5.0;
      const extent = feat.extent || 4096;
      const geom = feat.loadGeometry();
      const rings: Array<Array<[number, number]>> = [];

      for (let r = 0; r < geom.length; r++) {
        const ringPts = geom[r];
        if (ringPts.length < 3) continue;
        const outRing: Array<[number, number]> = new Array(ringPts.length);
        for (let p = 0; p < ringPts.length; p++) {
          outRing[p] = [(x + ringPts[p].x / extent) / n, (y + ringPts[p].y / extent) / n];
        }
        rings.push(outRing);
      }

      if (rings.length > 0) {
        buildings.push({ heightM, rings });
      }
    }

    mvtCache.set(key, buildings);
    return { buildings, ok: true };
  } catch {
    return { buildings: [], ok: false };
  }
}

export interface DemTileSet {
  z: number;
  xMin: number;
  yMin: number;
  cols: number;
  rows: number;
  tiles: Float32Array[];
  loadedCount: number;
}

export async function fetchDemTilesForMercatorBBox(
  mxMin: number,
  mxMax: number,
  myMin: number,
  myMax: number,
  z: number,
): Promise<DemTileSet> {
  const n = Math.pow(2, z);
  const xMin = Math.max(0, Math.floor(mxMin * n));
  const xMax = Math.min(n - 1, Math.floor(mxMax * n));
  const yMin = Math.max(0, Math.floor(myMin * n));
  const yMax = Math.min(n - 1, Math.floor(myMax * n));
  const cols = xMax - xMin + 1;
  const rows = yMax - yMin + 1;

  const tasks: Array<() => Promise<Float32Array>> = [];
  for (let ty = yMin; ty <= yMax; ty++) {
    for (let tx = xMin; tx <= xMax; tx++) {
      const cx = tx;
      const cy = ty;
      tasks.push(() => fetchSingleTerrariumTile(z, cx, cy));
    }
  }

  const tiles = await runWithConcurrency(tasks, MAX_CONCURRENT_REQUESTS);
  let loadedCount = 0;
  for (const t of tiles) {
    if (Number.isFinite(t[0])) loadedCount++;
  }

  return { z, xMin, yMin, cols, rows, tiles, loadedCount };
}

export interface BuildingFetchResult {
  buildings: DecodedBuilding[];
  tileCount: number;
  loaded: boolean;
}

/**
 * Fetches OpenFreeMap zoom-14 MVT building tiles (render_height is attached at z14).
 */
export async function fetchBuildingsForMercatorBBox(
  mxMin: number,
  mxMax: number,
  myMin: number,
  myMax: number,
): Promise<BuildingFetchResult> {
  const template = await resolveOpenFreeMapTemplate();
  if (!template) {
    return { buildings: [], tileCount: 0, loaded: false };
  }

  const z = 14;
  const n = Math.pow(2, z);
  const xMin = Math.max(0, Math.floor(mxMin * n));
  const xMax = Math.min(n - 1, Math.floor(mxMax * n));
  const yMin = Math.max(0, Math.floor(myMin * n));
  const yMax = Math.min(n - 1, Math.floor(myMax * n));

  const tasks: Array<() => Promise<{ buildings: DecodedBuilding[]; ok: boolean }>> = [];
  for (let ty = yMin; ty <= yMax; ty++) {
    for (let tx = xMin; tx <= xMax; tx++) {
      const cx = tx;
      const cy = ty;
      tasks.push(() => fetchSingleBuildingTile(template, z, cx, cy));
    }
  }

  const tileResults = await runWithConcurrency(tasks, MAX_CONCURRENT_REQUESTS);
  const buildings: DecodedBuilding[] = [];
  let okCount = 0;
  for (const res of tileResults) {
    if (res.ok) okCount++;
    for (let i = 0; i < res.buildings.length; i++) {
      buildings.push(res.buildings[i]);
    }
  }

  return { buildings, tileCount: tasks.length, loaded: okCount > 0 || tasks.length === 0 };
}

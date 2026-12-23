import { EARTH_CIRCUMFERENCE_M } from './constants';

export interface MercatorPoint {
  mx: number;
  my: number;
}

export interface LngLatPoint {
  lng: number;
  lat: number;
}

export interface MercatorBBox {
  mxMin: number;
  mxMax: number;
  myMin: number;
  myMax: number;
}

export function lngLatToMercator(lng: number, lat: number): MercatorPoint {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const mx = (lng + 180.0) / 360.0;
  const latRad = (clampedLat * Math.PI) / 180.0;
  const my = (1.0 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2.0;
  return { mx, my };
}

export function mercatorToLngLat(mx: number, my: number): LngLatPoint {
  const lng = mx * 360.0 - 180.0;
  const latRad = Math.atan(Math.sinh(Math.PI * (1.0 - 2.0 * my)));
  const lat = (latRad * 180.0) / Math.PI;
  return { lng, lat };
}

export function metersPerMercatorUnit(latDeg: number): number {
  return EARTH_CIRCUMFERENCE_M * Math.cos((latDeg * Math.PI) / 180.0);
}

export function lngLatToTileFloat(lng: number, lat: number, z: number): { tx: number; ty: number } {
  const n = Math.pow(2, z);
  const { mx, my } = lngLatToMercator(lng, lat);
  return { tx: mx * n, ty: my * n };
}

/**
 * Decodes AWS Open Data / Mapzen Terrarium RGB pixel into elevation in meters.
 * height = (R * 256 + G + B / 256) - 32768
 */
export function decodeTerrariumPixel(r: number, g: number, b: number): number {
  return r * 256.0 + g + b / 256.0 - 32768.0;
}

/**
 * Even-odd scanline polygon rasterizer onto a Float32Array grid using MAX elevation write.
 * Naturally handles concave footprints, multi-polygons, and interior courtyard holes.
 */
export function rasterizePolygonMax(
  grid: Float32Array,
  width: number,
  height: number,
  rings: Array<Array<[number, number]>>,
  elevValue: number,
): void {
  let minY = height;
  let maxY = -1;
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    for (let i = 0; i < ring.length; i++) {
      const y = ring[i][1];
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(height - 1, Math.ceil(maxY));
  const xs: number[] = [];

  for (let py = y0; py <= y1; py++) {
    const sy = py + 0.5;
    xs.length = 0;

    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      const m = ring.length;
      if (m < 3) continue;
      for (let i = 0; i < m; i++) {
        const p1 = ring[i];
        const p2 = ring[(i + 1) % m];
        const y1p = p1[1];
        const y2p = p2[1];
        if ((y1p <= sy && sy < y2p) || (y2p <= sy && sy < y1p)) {
          const t = (sy - y1p) / (y2p - y1p);
          xs.push(p1[0] + t * (p2[0] - p1[0]));
        }
      }
    }

    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);

    const row = py * width;
    for (let k = 0; k < xs.length - 1; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k] - 0.5));
      const xb = Math.min(width - 1, Math.floor(xs[k + 1] - 0.5));
      for (let px = xa; px <= xb; px++) {
        const idx = row + px;
        if (elevValue > grid[idx]) {
          grid[idx] = elevValue;
        }
      }
    }
  }
}

/**
 * Computes great-circle distance (m) and forward compass bearing (deg CW from North).
 */
export function haversineDistanceAndBearing(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): { distanceM: number; bearingDeg: number } {
  const rad = Math.PI / 180.0;
  const p1 = lat1 * rad;
  const p2 = lat2 * rad;
  const dp = (lat2 - lat1) * rad;
  const dl = (lng2 - lng1) * rad;

  const sinDp = Math.sin(dp / 2);
  const sinDl = Math.sin(dl / 2);
  const a = sinDp * sinDp + Math.cos(p1) * Math.cos(p2) * sinDl * sinDl;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  const distanceM = 6_371_000.0 * c;

  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  const bearingDeg = ((Math.atan2(y, x) * 180.0) / Math.PI + 360.0) % 360.0;
  return { distanceM, bearingDeg };
}

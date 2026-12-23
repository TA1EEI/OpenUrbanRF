import { describe, expect, it } from 'vitest';
import {
  decodeTerrariumPixel,
  lngLatToMercator,
  lngLatToTileFloat,
  mercatorToLngLat,
  rasterizePolygonMax,
} from '../engine/mercator';

describe('Web Mercator, AWS Terrarium Decode & Polygon Rasterizer', () => {
  it('decodes AWS Terrarium RGB elevations accurately', () => {
    expect(decodeTerrariumPixel(128, 0, 0)).toBeCloseTo(0.0, 6);
    expect(decodeTerrariumPixel(128, 100, 128)).toBeCloseTo(100.5, 6);
    expect(decodeTerrariumPixel(127, 255, 0)).toBeCloseTo(-1.0, 6);
    expect(decodeTerrariumPixel(131, 117, 64)).toBeCloseTo(885.25, 6);
  });

  it('round-trips lng/lat to Web Mercator and matches z14 tile indices', () => {
    const lng = 28.8721;
    const lat = 40.9808;
    const { mx, my } = lngLatToMercator(lng, lat);
    const back = mercatorToLngLat(mx, my);
    expect(back.lng).toBeCloseTo(lng, 6);
    expect(back.lat).toBeCloseTo(lat, 6);

    const tile = lngLatToTileFloat(lng, lat, 14);
    expect(Math.floor(tile.tx)).toBe(9506);
    expect(Math.floor(tile.ty)).toBe(6143);
  });

  it('rasterizes concave building footprints with courtyard holes using even-odd rule', () => {
    const w = 20;
    const h = 20;
    const grid = new Float32Array(w * h);
    const outer: Array<[number, number]> = [
      [5, 5],
      [15, 5],
      [15, 15],
      [5, 15],
    ];
    const courtyardHole: Array<[number, number]> = [
      [8, 8],
      [12, 8],
      [12, 12],
      [8, 12],
    ];

    rasterizePolygonMax(grid, w, h, [outer, courtyardHole], 24.0);

    let filled = 0;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === 24.0) filled++;
    }
    // 10x10 outer (100) minus 4x4 courtyard hole (16) = 84 pixels
    expect(filled).toBe(84);
    expect(grid[10 * w + 10]).toBe(0);
    expect(grid[6 * w + 6]).toBe(24.0);
  });
});

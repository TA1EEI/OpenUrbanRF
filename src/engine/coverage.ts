import type {
  CoverageResult,
  MomResult,
  PathProfileResult,
  PathProfileSample,
  SimulationConfig,
} from '../types/rf';
import { C0, EARTH_RADIUS_M, STANDARD_K_FACTOR } from './constants';
import {
  haversineDistanceAndBearing,
  lngLatToMercator,
  mercatorToLngLat,
  metersPerMercatorUnit,
  rasterizePolygonMax,
} from './mercator';
import { samplePatternGainDbi } from './momSolver';
import {
  computeDiffractionLossDb,
  computeItu2040WallLossDb,
  fsplDb,
  rxPowerToSMeter,
  wattsToDbm,
} from './propagation';
import {
  type DemTileSet,
  fetchBuildingsForMercatorBBox,
  fetchDemTilesForMercatorBBox,
} from './tileFetcher';

/** Cap high-res z14 OpenFreeMap building fetches to 2.5 km around Tx (max 4x4 = 16 tiles) */
const MAX_BUILDING_RADIUS_M = 2500.0;

export interface DsmGrid {
  size: number;
  mxMin: number;
  mxMax: number;
  myMin: number;
  myMax: number;
  bldgSize: number;
  bldgMxMin: number;
  bldgMxMax: number;
  bldgMyMin: number;
  bldgMyMax: number;
  centerLng: number;
  centerLat: number;
  radiusM: number;
  terrain: Float32Array;
  buildingHeight: Float32Array;
  buildingCount: number;
  demTileCount: number;
  mvtTileCount: number;
  buildingsLoaded: boolean;
  terrainLoaded: boolean;
}

/**
 * Selects the highest AWS Terrarium zoom level that stays within a 4x4 (16-tile) budget.
 */
function chooseDemZoom(radiusM: number, latDeg: number): number {
  const mPerUnit = metersPerMercatorUnit(latDeg);
  const spanMerc = (2.0 * radiusM) / mPerUnit;
  for (let z = 13; z >= 8; z--) {
    const tilesAcross = Math.ceil(spanMerc * Math.pow(2, z)) + 1;
    if (tilesAcross <= 4) return z;
  }
  return 8;
}

/**
 * Bilinearly samples a Terrarium DEM mosaic using only finite neighbors (NaN-safe).
 */
function sampleDemMosaic(dem: DemTileSet, mx: number, my: number): number {
  const n = Math.pow(2, dem.z);
  const pxGlobal = mx * n * 256.0 - dem.xMin * 256.0 - 0.5;
  const pyGlobal = my * n * 256.0 - dem.yMin * 256.0 - 0.5;

  const x0 = Math.floor(pxGlobal);
  const y0 = Math.floor(pyGlobal);
  const dx = pxGlobal - x0;
  const dy = pyGlobal - y0;

  const readPixel = (gx: number, gy: number): number => {
    const tx = Math.floor(gx / 256);
    const ty = Math.floor(gy / 256);
    if (tx < 0 || tx >= dem.cols || ty < 0 || ty >= dem.rows) return Number.NaN;
    const lx = gx - tx * 256;
    const ly = gy - ty * 256;
    return dem.tiles[ty * dem.cols + tx][ly * 256 + lx];
  };

  const samples = [
    readPixel(x0, y0),
    readPixel(x0 + 1, y0),
    readPixel(x0, y0 + 1),
    readPixel(x0 + 1, y0 + 1),
  ];
  const weights = [(1 - dx) * (1 - dy), dx * (1 - dy), (1 - dx) * dy, dx * dy];

  let sum = 0;
  let wSum = 0;
  for (let i = 0; i < 4; i++) {
    if (Number.isFinite(samples[i])) {
      sum += samples[i] * weights[i];
      wSum += weights[i];
    }
  }
  return wSum > 0 ? sum / wSum : 0.0;
}

export async function buildDsmGrid(config: SimulationConfig, gridSize = 400): Promise<DsmGrid> {
  const center = lngLatToMercator(config.txLng, config.txLat);
  const mPerUnit = metersPerMercatorUnit(config.txLat);
  const halfSpanMerc = config.radiusM / mPerUnit;

  const mxMin = center.mx - halfSpanMerc;
  const mxMax = center.mx + halfSpanMerc;
  const myMin = center.my - halfSpanMerc;
  const myMax = center.my + halfSpanMerc;

  const bldgRadiusM = Math.min(config.radiusM, MAX_BUILDING_RADIUS_M);
  const halfBldgMerc = bldgRadiusM / mPerUnit;
  const bldgMxMin = center.mx - halfBldgMerc;
  const bldgMxMax = center.mx + halfBldgMerc;
  const bldgMyMin = center.my - halfBldgMerc;
  const bldgMyMax = center.my + halfBldgMerc;
  const bldgSize = 480;

  const demZoom = chooseDemZoom(config.radiusM, config.txLat);

  const [dem, bldgRes] = await Promise.all([
    fetchDemTilesForMercatorBBox(mxMin, mxMax, myMin, myMax, demZoom),
    config.includeBuildings
      ? fetchBuildingsForMercatorBBox(bldgMxMin, bldgMxMax, bldgMyMin, bldgMyMax)
      : Promise.resolve({ buildings: [], tileCount: 0, loaded: true }),
  ]);

  const terrain = new Float32Array(gridSize * gridSize);
  const buildingHeight = new Float32Array(bldgSize * bldgSize);

  const spanX = mxMax - mxMin;
  const spanY = myMax - myMin;

  for (let py = 0; py < gridSize; py++) {
    const my = myMin + ((py + 0.5) / gridSize) * spanY;
    const row = py * gridSize;
    for (let px = 0; px < gridSize; px++) {
      const mx = mxMin + ((px + 0.5) / gridSize) * spanX;
      terrain[row + px] = sampleDemMosaic(dem, mx, my);
    }
  }

  // Rasterize z14 MVT buildings onto the dedicated high-res near-Tx urban grid
  if (config.includeBuildings && bldgRes.buildings.length > 0) {
    const invSpanX = bldgSize / (bldgMxMax - bldgMxMin);
    const invSpanY = bldgSize / (bldgMyMax - bldgMyMin);

    for (let i = 0; i < bldgRes.buildings.length; i++) {
      const b = bldgRes.buildings[i];
      const pixRings: Array<Array<[number, number]>> = new Array(b.rings.length);
      for (let r = 0; r < b.rings.length; r++) {
        const ring = b.rings[r];
        const pr: Array<[number, number]> = new Array(ring.length);
        for (let k = 0; k < ring.length; k++) {
          pr[k] = [(ring[k][0] - bldgMxMin) * invSpanX, (ring[k][1] - bldgMyMin) * invSpanY];
        }
        pixRings[r] = pr;
      }
      rasterizePolygonMax(buildingHeight, bldgSize, bldgSize, pixRings, b.heightM);
    }
  }

  return {
    size: gridSize,
    mxMin,
    mxMax,
    myMin,
    myMax,
    bldgSize,
    bldgMxMin,
    bldgMxMax,
    bldgMyMin,
    bldgMyMax,
    centerLng: config.txLng,
    centerLat: config.txLat,
    radiusM: config.radiusM,
    terrain,
    buildingHeight,
    buildingCount: bldgRes.buildings.length,
    demTileCount: dem.tiles.length,
    mvtTileCount: bldgRes.tileCount,
    buildingsLoaded: bldgRes.loaded,
    terrainLoaded: dem.loadedCount > 0,
  };
}

function sampleTerrainAtMerc(dsm: DsmGrid, mx: number, my: number): number {
  const gx = ((mx - dsm.mxMin) / (dsm.mxMax - dsm.mxMin)) * dsm.size - 0.5;
  const gy = ((my - dsm.myMin) / (dsm.myMax - dsm.myMin)) * dsm.size - 0.5;
  const maxIdx = dsm.size - 1;
  const x0 = Math.max(0, Math.min(maxIdx, Math.floor(gx)));
  const y0 = Math.max(0, Math.min(maxIdx, Math.floor(gy)));
  const x1 = Math.min(maxIdx, x0 + 1);
  const y1 = Math.min(maxIdx, y0 + 1);
  const dx = Math.max(0, Math.min(1, gx - x0));
  const dy = Math.max(0, Math.min(1, gy - y0));

  const v00 = dsm.terrain[y0 * dsm.size + x0];
  const v10 = dsm.terrain[y0 * dsm.size + x1];
  const v01 = dsm.terrain[y1 * dsm.size + x0];
  const v11 = dsm.terrain[y1 * dsm.size + x1];
  return (v00 * (1 - dx) + v10 * dx) * (1 - dy) + (v01 * (1 - dx) + v11 * dx) * dy;
}

function sampleBuildingAtMerc(dsm: DsmGrid, mx: number, my: number): number {
  if (mx < dsm.bldgMxMin || mx > dsm.bldgMxMax || my < dsm.bldgMyMin || my > dsm.bldgMyMax) {
    return 0.0;
  }
  const gx = ((mx - dsm.bldgMxMin) / (dsm.bldgMxMax - dsm.bldgMxMin)) * dsm.bldgSize;
  const gy = ((my - dsm.bldgMyMin) / (dsm.bldgMyMax - dsm.bldgMyMin)) * dsm.bldgSize;
  const x = Math.max(0, Math.min(dsm.bldgSize - 1, Math.floor(gx)));
  const y = Math.max(0, Math.min(dsm.bldgSize - 1, Math.floor(gy)));
  return dsm.buildingHeight[y * dsm.bldgSize + x];
}

/**
 * Computes wall dielectric attenuation when the ray propagates into the rear hemisphere
 * behind a configured concrete/brick facade wall.
 */
function directionalWallLossDb(config: SimulationConfig, bearingDeg: number): number {
  if (!config.rebarWall.enabled || config.rebarWall.wallMaterial === 'none') return 0.0;
  const delta = (((bearingDeg - config.boresightAzimuthDeg) % 360) + 540) % 360 - 180;
  const absDelta = Math.abs(delta);
  if (absDelta <= 95) return 0.0;
  const baseLoss = computeItu2040WallLossDb(
    config.freqMhz,
    config.rebarWall.wallMaterial,
    config.rebarWall.wallThicknessM,
  );
  const blend = Math.min(1.0, (absDelta - 95) / 30.0);
  return baseLoss * blend;
}

/**
 * Maps received power (dBm) to an RGBA color ramp (transparent below rxSensitivityDbm).
 */
function prxToRgba(prxDbm: number, sensitivityDbm: number): [number, number, number, number] {
  if (prxDbm < sensitivityDbm) return [0, 0, 0, 0];
  const t = Math.max(0, Math.min(1, (prxDbm - sensitivityDbm) / 55.0));

  const stops: Array<[number, number, number, number]> = [
    [0.0, 37, 99, 235],
    [0.22, 6, 182, 212],
    [0.45, 34, 197, 94],
    [0.68, 234, 179, 8],
    [0.85, 249, 115, 22],
    [1.0, 239, 68, 68],
  ];

  let r = 239;
  let g = 68;
  let b = 68;
  for (let i = 0; i < stops.length - 1; i++) {
    if (t >= stops[i][0] && t <= stops[i + 1][0]) {
      const f = (t - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
      r = Math.round(stops[i][1] + f * (stops[i + 1][1] - stops[i][1]));
      g = Math.round(stops[i][2] + f * (stops[i + 1][2] - stops[i][2]));
      b = Math.round(stops[i][3] + f * (stops[i + 1][3] - stops[i][3]));
      break;
    }
  }
  const alpha = Math.round(135 + 80 * t);
  return [r, g, b, alpha];
}

export function extractPathProfile(
  config: SimulationConfig,
  mom: MomResult,
  dsm: DsmGrid,
): PathProfileResult {
  const { distanceM, bearingDeg } = haversineDistanceAndBearing(
    config.txLng,
    config.txLat,
    config.rxLng,
    config.rxLat,
  );
  const clampedDist = Math.max(10.0, distanceM);
  const txMerc = lngLatToMercator(config.txLng, config.txLat);
  const rxMerc = lngLatToMercator(config.rxLng, config.rxLat);

  const nSamples = 140;
  const dists = new Float64Array(nSamples);
  const totals = new Float64Array(nSamples);
  const terrains = new Float64Array(nSamples);
  const buildings = new Float64Array(nSamples);
  const profileHeightsForDiff = new Float64Array(nSamples);

  const hostBldgRef = sampleBuildingAtMerc(dsm, txMerc.mx, txMerc.my);
  let inHostBuilding = true;

  for (let i = 0; i < nSamples; i++) {
    const f = i / (nSamples - 1);
    const d = f * clampedDist;
    dists[i] = d;
    const mx = txMerc.mx + f * (rxMerc.mx - txMerc.mx);
    const my = txMerc.my + f * (rxMerc.my - txMerc.my);
    const gElev = sampleTerrainAtMerc(dsm, mx, my);
    const rawBldg = sampleBuildingAtMerc(dsm, mx, my);
    terrains[i] = gElev;
    buildings[i] = rawBldg;
    totals[i] = gElev + rawBldg;

    // Exclude the contiguous footprint of the TX host building (up to 45 m)
    let effBldg = rawBldg;
    if (d < 12.0) {
      effBldg = 0.0;
    } else if (inHostBuilding && d < 45.0) {
      if (rawBldg > 0.0 && hostBldgRef > 0.0 && Math.abs(rawBldg - hostBldgRef) <= 3.0) {
        effBldg = 0.0;
      } else {
        inHostBuilding = false;
      }
    } else {
      inHostBuilding = false;
    }
    profileHeightsForDiff[i] = gElev + effBldg;
  }

  const txGroundM = terrains[0];
  const rxGroundM = terrains[nSamples - 1];
  const txAslM = txGroundM + config.txHeightAglM;
  const rxAslM = rxGroundM + config.rxHeightAglM;

  const elevRad = Math.atan2(rxAslM - txAslM, clampedDist);
  const thetaDeg = 90.0 - (elevRad * 180.0) / Math.PI;
  const phiLocalDeg = (((config.boresightAzimuthDeg - bearingDeg) % 360) + 360) % 360;
  const gainTxDbi = samplePatternGainDbi(mom, thetaDeg, phiLocalDeg);

  const fspl = fsplDb(clampedDist, config.freqMhz);
  const diffLoss = computeDiffractionLossDb(
    config.diffractionModel,
    dists,
    profileHeightsForDiff,
    nSamples,
    txAslM,
    rxAslM,
    config.freqMhz,
  );
  const wallLoss = directionalWallLossDb(config, bearingDeg);
  const totalPathLossDb = fspl + diffLoss + wallLoss;

  const pTxDbm = wattsToDbm(config.txPowerW);
  const prxDbm =
    pTxDbm - config.coaxLossDb - mom.mismatchLossDb + gainTxDbi + config.rxGainDbi - totalPathLossDb;

  const lam = C0 / (config.freqMhz * 1e6);
  const aE = STANDARD_K_FACTOR * EARTH_RADIUS_M;
  const samples: PathProfileSample[] = [];

  for (let i = 0; i < nSamples; i++) {
    const d1 = dists[i];
    const d2 = clampedDist - d1;
    const bulgeM = (d1 * d2) / (2.0 * aE);
    const losM = txAslM + (rxAslM - txAslM) * (d1 / clampedDist);
    const fresnel1M = d1 > 0 && d2 > 0 ? Math.sqrt((lam * d1 * d2) / clampedDist) : 0;
    samples.push({
      distM: d1,
      terrainM: terrains[i] + bulgeM,
      buildingM: buildings[i],
      totalM: totals[i] + bulgeM,
      losM,
      fresnel1M,
      bulgeM,
    });
  }

  return {
    distanceM: clampedDist,
    bearingDeg,
    txGroundM,
    txAslM,
    rxGroundM,
    rxAslM,
    gainTxDbi,
    fsplDb: fspl,
    diffractionDb: diffLoss,
    wallLossDb: wallLoss,
    totalPathLossDb,
    prxDbm,
    sMeter: rxPowerToSMeter(prxDbm),
    samples,
  };
}

export function computeCoverageHeatmap(
  config: SimulationConfig,
  mom: MomResult,
  dsm: DsmGrid,
): CoverageResult {
  const t0 = performance.now();
  const nAz = 360;
  const nSteps = 140;
  const radialPow = 1.5;
  const invRadialPow = 1.0 / radialPow;
  const polarPrx = new Float32Array(nAz * nSteps);

  const txMercX = 0.5 * (dsm.mxMin + dsm.mxMax);
  const txMercY = 0.5 * (dsm.myMin + dsm.myMax);
  const halfMercSpan = 0.5 * (dsm.mxMax - dsm.mxMin);

  const txGroundM = sampleTerrainAtMerc(dsm, txMercX, txMercY);
  const hostBldgRef = sampleBuildingAtMerc(dsm, txMercX, txMercY);
  const txAslM = txGroundM + config.txHeightAglM;
  const pTxDbm = wattsToDbm(config.txPowerW);
  const eirpBaseDbm = pTxDbm - config.coaxLossDb - mom.mismatchLossDb + config.rxGainDbi;

  // Non-uniform radial distances: dense steps near TX buildings, wide steps across distant hills
  const dists = new Float64Array(nSteps);
  const fracs = new Float64Array(nSteps);
  for (let s = 0; s < nSteps; s++) {
    const f = Math.pow(s / (nSteps - 1), radialPow);
    fracs[s] = f;
    dists[s] = f * config.radiusM;
  }

  const rayHeights = new Float64Array(nSteps);
  const rayGround = new Float64Array(nSteps);

  for (let az = 0; az < nAz; az++) {
    const azRad = (az * Math.PI) / 180.0;
    const dirX = Math.sin(azRad);
    const dirY = -Math.cos(azRad);
    const phiLocalDeg = (((config.boresightAzimuthDeg - az) % 360) + 360) % 360;
    const wallLoss = directionalWallLossDb(config, az);
    let inHostBuilding = true;

    for (let s = 0; s < nSteps; s++) {
      const f = fracs[s];
      const d = dists[s];
      const mx = txMercX + dirX * f * halfMercSpan;
      const my = txMercY + dirY * f * halfMercSpan;
      const gElev = sampleTerrainAtMerc(dsm, mx, my);
      let bHeight = sampleBuildingAtMerc(dsm, mx, my);

      if (d < 12.0) {
        bHeight = 0.0;
      } else if (inHostBuilding && d < 45.0) {
        if (bHeight > 0.0 && hostBldgRef > 0.0 && Math.abs(bHeight - hostBldgRef) <= 3.0) {
          bHeight = 0.0;
        } else {
          inHostBuilding = false;
        }
      } else {
        inHostBuilding = false;
      }

      rayGround[s] = gElev;
      rayHeights[s] = gElev + bHeight;
    }

    const rowOff = az * nSteps;
    polarPrx[rowOff] =
      eirpBaseDbm + samplePatternGainDbi(mom, 90, phiLocalDeg) - fsplDb(10, config.freqMhz);

    for (let s = 1; s < nSteps; s++) {
      const distM = dists[s];
      const rxAslM = rayGround[s] + config.rxHeightAglM;
      const elevRad = Math.atan2(rxAslM - txAslM, distM);
      const thetaDeg = 90.0 - (elevRad * 180.0) / Math.PI;
      const gainTxDbi = samplePatternGainDbi(mom, thetaDeg, phiLocalDeg);
      const fspl = fsplDb(distM, config.freqMhz);
      const diff = computeDiffractionLossDb(
        config.diffractionModel,
        dists,
        rayHeights,
        s + 1,
        txAslM,
        rxAslM,
        config.freqMhz,
      );
      polarPrx[rowOff + s] = eirpBaseDbm + gainTxDbi - fspl - diff - wallLoss;
    }
  }

  // Render polar grid to a crisp 360x360 RGBA heatmap aligned to Web Mercator bbox
  const imgSize = 360;
  const rgba = new Uint8ClampedArray(imgSize * imgSize * 4);
  const halfImg = imgSize / 2.0;

  for (let py = 0; py < imgSize; py++) {
    const dy = (py + 0.5 - halfImg) / halfImg;
    for (let px = 0; px < imgSize; px++) {
      const dx = (px + 0.5 - halfImg) / halfImg;
      const rNorm = Math.hypot(dx, dy);
      if (rNorm > 1.0) continue;

      const azDeg = ((Math.atan2(dx, -dy) * 180.0) / Math.PI + 360.0) % 360.0;
      const az0 = Math.floor(azDeg) % nAz;
      const az1 = (az0 + 1) % nAz;
      const wa = azDeg - Math.floor(azDeg);

      const rf = Math.pow(rNorm, invRadialPow) * (nSteps - 1);
      const r0 = Math.min(nSteps - 2, Math.floor(rf));
      const r1 = r0 + 1;
      const wr = rf - r0;

      const v00 = polarPrx[az0 * nSteps + r0];
      const v01 = polarPrx[az0 * nSteps + r1];
      const v10 = polarPrx[az1 * nSteps + r0];
      const v11 = polarPrx[az1 * nSteps + r1];
      const v0 = v00 * (1 - wr) + v01 * wr;
      const v1 = v10 * (1 - wr) + v11 * wr;
      const prx = v0 * (1 - wa) + v1 * wa;

      const [r, g, b, a] = prxToRgba(prx, config.rxSensitivityDbm);
      const pIdx = (py * imgSize + px) * 4;
      rgba[pIdx] = r;
      rgba[pIdx + 1] = g;
      rgba[pIdx + 2] = b;
      rgba[pIdx + 3] = a;
    }
  }

  const tl = mercatorToLngLat(dsm.mxMin, dsm.myMin);
  const tr = mercatorToLngLat(dsm.mxMax, dsm.myMin);
  const br = mercatorToLngLat(dsm.mxMax, dsm.myMax);
  const bl = mercatorToLngLat(dsm.mxMin, dsm.myMax);

  const profile = extractPathProfile(config, mom, dsm);

  return {
    width: imgSize,
    height: imgSize,
    rgba,
    coordinates: [
      [tl.lng, tl.lat],
      [tr.lng, tr.lat],
      [br.lng, br.lat],
      [bl.lng, bl.lat],
    ],
    buildingCount: dsm.buildingCount,
    demTileCount: dsm.demTileCount,
    mvtTileCount: dsm.mvtTileCount,
    buildingsLoaded: dsm.buildingsLoaded,
    terrainLoaded: dsm.terrainLoaded,
    computeTimeMs: performance.now() - t0,
    profile,
  };
}

import type { MomResult, SimulationConfig, WorkerRequest, WorkerResponse } from '../types/rf';
import { buildDsmGrid, computeCoverageHeatmap, type DsmGrid, extractPathProfile } from './coverage';
import { buildWireScene } from './geometry';
import { solveMom } from './momSolver';

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void;
};

let cachedDsmKey = '';
let cachedDsm: DsmGrid | null = null;
let cachedMomKey = '';
let cachedMom: MomResult | null = null;

function makeDsmKey(c: SimulationConfig): string {
  return `${c.txLng.toFixed(5)}|${c.txLat.toFixed(5)}|${c.radiusM}|${c.includeBuildings}`;
}

function makeMomKey(c: SimulationConfig): string {
  return JSON.stringify({
    f: c.freqMhz,
    a: c.antennaType,
    b: c.balcony,
    r: {
      en: c.rebarWall.enabled,
      d: c.rebarWall.balconyDepthM,
      s: c.rebarWall.gridSpacingM,
    },
  });
}

workerScope.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const { type, requestId, config } = ev.data;

  try {
    if (type === 'UPDATE_PROFILE_ONLY' && cachedDsm && cachedMom) {
      const profile = extractPathProfile(config, cachedMom, cachedDsm);
      workerScope.postMessage({ type: 'PROFILE_RESULT', requestId, profile });
      return;
    }

    // 1. Solve Near-Field Antenna + Balcony/Rebar MoM (cached if geometry/frequency unchanged)
    const momKey = makeMomKey(config);
    let mom = cachedMom;
    if (!mom || momKey !== cachedMomKey) {
      workerScope.postMessage({
        type: 'PROGRESS',
        requestId,
        stage: 'Solving 3D near-field MoM currents...',
      });
      const scene = buildWireScene(config);
      mom = solveMom(scene);
      cachedMom = mom;
      cachedMomKey = momKey;
    }

    // 2. Fetch & assemble 2.5D Terrain + OpenFreeMap Building DSM (cached if Tx/radius unchanged)
    const dsmKey = makeDsmKey(config);
    let dsm = cachedDsm;
    if (!dsm || dsmKey !== cachedDsmKey) {
      workerScope.postMessage({
        type: 'PROGRESS',
        requestId,
        stage: 'Fetching AWS Terrarium DEM & OpenFreeMap 3D buildings...',
      });
      dsm = await buildDsmGrid(config, 360);
      cachedDsm = dsm;
      cachedDsmKey = dsmKey;
    }

    // 3. Cast 360° radials & render coverage heatmap
    workerScope.postMessage({
      type: 'PROGRESS',
      requestId,
      stage: 'Computing ITU-R P.526 diffraction & coverage map...',
    });
    const coverage = computeCoverageHeatmap(config, mom, dsm);

    // Clone gainGridDbi buffer so cachedMom remains usable for subsequent profile-only queries
    const momOut: MomResult = {
      ...mom,
      gainGridDbi: new Float32Array(mom.gainGridDbi),
    };

    workerScope.postMessage(
      {
        type: 'SIMULATION_RESULT',
        requestId,
        mom: momOut,
        coverage,
      },
      [coverage.rgba.buffer, momOut.gainGridDbi.buffer],
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown worker simulation error';
    workerScope.postMessage({ type: 'ERROR', requestId, message });
  }
};

import { useCallback, useEffect, useRef, useState } from 'react';
import { ControlPanel } from './components/ControlPanel';
import { MapViewport } from './components/MapViewport';
import { PatternViewport3D } from './components/PatternViewport3D';
import { TelemetryDrawer } from './components/TelemetryDrawer';
import { CITY_PRESETS } from './engine/constants';
import type {
  CoverageResult,
  MapStyleId,
  MomResult,
  SimulationConfig,
  WorkerRequest,
  WorkerResponse,
} from './types/rf';

const INITIAL_CITY = CITY_PRESETS[0];

const INITIAL_CONFIG: SimulationConfig = {
  freqMhz: 145.5,
  txPowerW: 5.0,
  coaxLossDb: 1.0,
  rxGainDbi: 0.0,
  rxHeightAglM: 1.5,
  rxSensitivityDbm: -118,
  txLng: INITIAL_CITY.txLng,
  txLat: INITIAL_CITY.txLat,
  txHeightAglM: INITIAL_CITY.txHeightAglM,
  rxLng: INITIAL_CITY.rxLng,
  rxLat: INITIAL_CITY.rxLat,
  boresightAzimuthDeg: INITIAL_CITY.boresightAzimuthDeg,
  radiusM: 8000,
  antennaType: 'dipole',
  diffractionModel: 'deygout',
  balcony: {
    enabled: true,
    antennaOffsetFromRailingM: 0.4,
    railingWidthM: 2.4,
    railingHeightM: 1.0,
    balusterSpacingM: 0.4,
  },
  rebarWall: {
    enabled: false,
    balconyDepthM: 1.2,
    gridSpacingM: 0.4,
    wallMaterial: 'concrete',
    wallThicknessM: 0.25,
  },
  includeBuildings: true,
};

export default function App() {
  const [config, setConfig] = useState<SimulationConfig>(INITIAL_CONFIG);
  const [mapStyle, setMapStyle] = useState<MapStyleId>('dark');
  const [terrain3D, setTerrain3D] = useState(true);
  const [overlayOpacity, setOverlayOpacity] = useState(0.62);
  const [txPlacementMode, setTxPlacementMode] = useState(false);
  const [show3DPattern, setShow3DPattern] = useState(true);

  const [mom, setMom] = useState<MomResult | null>(null);
  const [coverage, setCoverage] = useState<CoverageResult | null>(null);
  const [statusText, setStatusText] = useState('Initializing Web Worker...');
  const [isBusy, setIsBusy] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const fullSimDebounceRef = useRef<number | null>(null);
  const lastFullConfigKeyRef = useRef('');
  const hasCoverageRef = useRef(false);

  // Spawn dedicated simulation Web Worker
  useEffect(() => {
    const worker = new Worker(new URL('./engine/simWorker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (msg.requestId !== reqIdRef.current) return;

      if (msg.type === 'PROGRESS') {
        setStatusText(msg.stage);
      } else if (msg.type === 'SIMULATION_RESULT') {
        hasCoverageRef.current = true;
        setMom(msg.mom);
        setCoverage(msg.coverage);
        setIsBusy(false);
        const warnings: string[] = [];
        if (!msg.coverage.terrainLoaded) warnings.push('DEM fallback');
        if (!msg.coverage.buildingsLoaded) warnings.push('MVT fallback');
        setStatusText(
          warnings.length > 0 ? `Ready (${warnings.join(', ')})` : 'Simulation Ready',
        );
      } else if (msg.type === 'PROFILE_RESULT') {
        setCoverage((prev) => (prev ? { ...prev, profile: msg.profile } : prev));
        setIsBusy(false);
        setStatusText('Profile Updated');
      } else if (msg.type === 'ERROR') {
        setIsBusy(false);
        setStatusText(`Error: ${msg.message}`);
      }
    };

    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Dispatch debounced full simulations or instant Rx-probe profile updates
  useEffect(() => {
    const worker = workerRef.current;
    if (!worker) return;

    const fullKey = JSON.stringify({ ...config, rxLng: 0, rxLat: 0 });
    const isRxOnlyMove = fullKey === lastFullConfigKeyRef.current && hasCoverageRef.current;

    if (isRxOnlyMove) {
      const requestId = ++reqIdRef.current;
      const req: WorkerRequest = { type: 'UPDATE_PROFILE_ONLY', requestId, config };
      worker.postMessage(req);
      return;
    }

    if (fullSimDebounceRef.current !== null) {
      window.clearTimeout(fullSimDebounceRef.current);
    }

    setIsBusy(true);
    fullSimDebounceRef.current = window.setTimeout(() => {
      lastFullConfigKeyRef.current = fullKey;
      const requestId = ++reqIdRef.current;
      const req: WorkerRequest = { type: 'RUN_SIMULATION', requestId, config };
      worker.postMessage(req);
    }, 160);

    return () => {
      if (fullSimDebounceRef.current !== null) {
        window.clearTimeout(fullSimDebounceRef.current);
      }
    };
  }, [config]);

  const handleMoveTx = useCallback((lng: number, lat: number) => {
    setTxPlacementMode(false);
    setConfig((prev) => ({
      ...prev,
      txLng: lng,
      txLat: lat,
    }));
  }, []);

  const handleMoveRx = useCallback((lng: number, lat: number) => {
    setConfig((prev) => ({
      ...prev,
      rxLng: lng,
      rxLat: lat,
    }));
  }, []);

  const handleExportNec = useCallback(() => {
    if (!mom) return;
    const blob = new Blob([mom.necDeck], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `openurbanrf-${config.antennaType}-${config.freqMhz.toFixed(1)}mhz.nec`;
    a.click();
    URL.revokeObjectURL(url);
  }, [mom, config.antennaType, config.freqMhz]);

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <ControlPanel
          config={config}
          onChange={setConfig}
          mapStyle={mapStyle}
          onMapStyleChange={setMapStyle}
          terrain3D={terrain3D}
          onTerrain3DChange={setTerrain3D}
          overlayOpacity={overlayOpacity}
          onOverlayOpacityChange={setOverlayOpacity}
          txPlacementMode={txPlacementMode}
          onToggleTxPlacement={() => setTxPlacementMode((v) => !v)}
          onExportNec={handleExportNec}
          canExportNec={mom !== null}
        />

        <main className="flex-1 flex min-w-0 relative">
          <MapViewport
            config={config}
            coverage={coverage}
            mapStyle={mapStyle}
            terrain3D={terrain3D}
            overlayOpacity={overlayOpacity}
            txPlacementMode={txPlacementMode}
            onMoveTx={handleMoveTx}
            onMoveRx={handleMoveRx}
          />

          {/* Floating status pill & 3D pattern toggle */}
          <div className="absolute top-3 right-14 z-10 flex items-center gap-2">
            {isBusy && (
              <div className="px-2.5 py-1 rounded-full bg-sky-500/20 border border-sky-400/50 text-sky-200 text-[11px] font-medium backdrop-blur flex items-center gap-1.5 shadow">
                <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                <span>{statusText}</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => setShow3DPattern((v) => !v)}
              className="px-2.5 py-1 rounded-md bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-[11px] font-medium text-slate-200 shadow cursor-pointer"
            >
              {show3DPattern ? 'Hide 3D Pattern' : 'Show 3D Pattern'}
            </button>
          </div>

          {show3DPattern && (
            <div className="w-80 xl:w-96 shrink-0 h-full">
              <PatternViewport3D mom={mom} />
            </div>
          )}
        </main>
      </div>

      <TelemetryDrawer mom={mom} coverage={coverage} statusText={statusText} />
    </div>
  );
}

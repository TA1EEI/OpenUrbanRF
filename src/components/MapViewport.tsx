import {
  type GeoJSONSource,
  type ImageSource,
  Map as MapLibreMap,
  type MapMouseEvent,
  Marker,
  NavigationControl,
  ScaleControl,
} from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import type { CoverageResult, MapStyleId, SimulationConfig } from '../types/rf';

interface MapViewportProps {
  config: SimulationConfig;
  coverage: CoverageResult | null;
  mapStyle: MapStyleId;
  terrain3D: boolean;
  overlayOpacity: number;
  txPlacementMode: boolean;
  onMoveTx: (lng: number, lat: number) => void;
  onMoveRx: (lng: number, lat: number) => void;
}

const STYLE_URLS: Record<MapStyleId, string> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  bright: 'https://tiles.openfreemap.org/styles/bright',
  liberty: 'https://tiles.openfreemap.org/styles/liberty',
};

const AWS_TERRARIUM_TILES =
  'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png';

function createMarkerEl(label: string, colorClass: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'flex flex-col items-center pointer-events-auto cursor-grab select-none';
  el.innerHTML = `
    <div class="px-1.5 py-0.5 rounded text-[10px] font-bold text-white shadow-md ${colorClass} border border-white/80">
      ${label}
    </div>
    <div class="w-2.5 h-2.5 rounded-full ${colorClass} border-2 border-white shadow mt-0.5"></div>
  `;
  return el;
}

function rgbaToDataUrl(rgba: Uint8ClampedArray, width: number, height: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const copy = new Uint8ClampedArray(rgba);
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
  return canvas.toDataURL('image/png');
}

function buildOverlayGeoJson(config: SimulationConfig) {
  const azRad = (config.boresightAzimuthDeg * Math.PI) / 180;
  const arrowLenM = Math.min(config.radiusM * 0.22, 1800);
  const dLat = (arrowLenM * Math.cos(azRad)) / 111_320;
  const dLng =
    (arrowLenM * Math.sin(azRad)) / (111_320 * Math.cos((config.txLat * Math.PI) / 180));

  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        properties: { kind: 'path' },
        geometry: {
          type: 'LineString' as const,
          coordinates: [
            [config.txLng, config.txLat],
            [config.rxLng, config.rxLat],
          ],
        },
      },
      {
        type: 'Feature' as const,
        properties: { kind: 'boresight' },
        geometry: {
          type: 'LineString' as const,
          coordinates: [
            [config.txLng, config.txLat],
            [config.txLng + dLng, config.txLat + dLat],
          ],
        },
      },
    ],
  };
}

export function MapViewport({
  config,
  coverage,
  mapStyle,
  terrain3D,
  overlayOpacity,
  txPlacementMode,
  onMoveTx,
  onMoveRx,
}: MapViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const styleLoadedRef = useRef(false);
  const prevStyleRef = useRef<MapStyleId>(mapStyle);
  const txMarkerRef = useRef<Marker | null>(null);
  const rxMarkerRef = useRef<Marker | null>(null);
  const latestDataUrlRef = useRef<{ url: string; coords: CoverageResult['coordinates'] } | null>(
    null,
  );
  const latestConfigRef = useRef(config);
  const latestOpacityRef = useRef(overlayOpacity);
  const latestTerrainRef = useRef(terrain3D);
  const txModeRef = useRef(txPlacementMode);
  const onMoveTxRef = useRef(onMoveTx);
  const onMoveRxRef = useRef(onMoveRx);

  latestConfigRef.current = config;
  latestOpacityRef.current = overlayOpacity;
  latestTerrainRef.current = terrain3D;
  txModeRef.current = txPlacementMode;
  onMoveTxRef.current = onMoveTx;
  onMoveRxRef.current = onMoveRx;

  const ensureCustomLayers = (map: MapLibreMap) => {
    const style = map.getStyle();
    if (!style) return;

    // 1. AWS Terrarium DEM source for 3D terrain relief
    if (!map.getSource('aws-terrarium')) {
      map.addSource('aws-terrarium', {
        type: 'raster-dem',
        tiles: [AWS_TERRARIUM_TILES],
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 15,
        attribution: 'Terrain: AWS Open Data / Mapzen (3DEP, SRTM, GMTED, ETOPO1)',
      });
    }
    map.setTerrain(
      latestTerrainRef.current ? { source: 'aws-terrarium', exaggeration: 1.0 } : null,
    );

    // Find first label layer so 3D buildings and RF heatmap stay beneath map text labels
    const firstSymbolId = style.layers.find((l) => l.type === 'symbol')?.id;
 const existing3dLayerId = style.layers.find((l) => l.type === 'fill-extrusion')?.id;

 // 2. Ensure 3D Extruded Buildings layer exists BEFORE placing RF heatmap beneath it
 if (
   !existing3dLayerId &&
   map.getSource('openmaptiles') &&
   !map.getLayer('openurbanrf-3d-buildings')
 ) {
   map.addLayer(
     {
       id: 'openurbanrf-3d-buildings',
       type: 'fill-extrusion',
       source: 'openmaptiles',
       'source-layer': 'building',
       minzoom: 13.5,
       filter: ['!=', ['get', 'hide_3d'], true],
       paint: {
         'fill-extrusion-color': '#475569',
         'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 5],
         'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
         'fill-extrusion-opacity': 0.72,
       },
     },
     firstSymbolId,
   );
 }

 // 3. RF Coverage ImageSource + Raster layer placed strictly beneath 3D buildings and labels
 const heatmapBeforeId =
   existing3dLayerId ??
   (map.getLayer('openurbanrf-3d-buildings') ? 'openurbanrf-3d-buildings' : firstSymbolId);

 const cov = latestDataUrlRef.current;
 if (cov && cov.url) {
   if (!map.getSource('rf-coverage')) {
     map.addSource('rf-coverage', {
       type: 'image',
       url: cov.url,
       coordinates: cov.coords,
     });
   }
   if (!map.getLayer('rf-coverage-layer')) {
     map.addLayer(
       {
         id: 'rf-coverage-layer',
         type: 'raster',
         source: 'rf-coverage',
         paint: {
           'raster-opacity': latestOpacityRef.current,
           'raster-fade-duration': 0,
         },
       },
       heatmapBeforeId,
     );
   }
 }


    // 4. Tx-Rx link path & antenna boresight vector overlay
    if (!map.getSource('rf-vectors')) {
      map.addSource('rf-vectors', {
        type: 'geojson',
        data: buildOverlayGeoJson(latestConfigRef.current),
      });
    }
    if (!map.getLayer('rf-path-line')) {
      map.addLayer({
        id: 'rf-path-line',
        type: 'line',
        source: 'rf-vectors',
        filter: ['==', ['get', 'kind'], 'path'],
        paint: {
          'line-color': '#38bdf8',
          'line-width': 2.5,
          'line-dasharray': [2, 2],
        },
      });
    }
    if (!map.getLayer('rf-boresight-line')) {
      map.addLayer({
        id: 'rf-boresight-line',
        type: 'line',
        source: 'rf-vectors',
        filter: ['==', ['get', 'kind'], 'boresight'],
        paint: {
          'line-color': '#f59e0b',
          'line-width': 3.5,
        },
      });
    }
  };

  // Initialize MapLibre GL JS v6 instance once
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new MapLibreMap({
      container: containerRef.current,
      style: STYLE_URLS[mapStyle],
      center: [config.txLng, config.txLat],
      zoom: 14.5,
      pitch: 48,
      bearing: -15,
      maxPitch: 75,
    });

    map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
    map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');

    const txMarker = new Marker({
      element: createMarkerEl('TX', 'bg-rose-600'),
      draggable: true,
      anchor: 'bottom',
    })
      .setLngLat([config.txLng, config.txLat])
      .addTo(map);

    txMarker.on('dragend', () => {
      const pos = txMarker.getLngLat();
      onMoveTxRef.current(pos.lng, pos.lat);
    });

    const rxMarker = new Marker({
      element: createMarkerEl('RX', 'bg-sky-600'),
      draggable: true,
      anchor: 'bottom',
    })
      .setLngLat([config.rxLng, config.rxLat])
      .addTo(map);

    rxMarker.on('dragend', () => {
      const pos = rxMarker.getLngLat();
      onMoveRxRef.current(pos.lng, pos.lat);
    });

    map.on('style.load', () => {
      styleLoadedRef.current = true;
      ensureCustomLayers(map);
    });

    map.on('click', (e: MapMouseEvent) => {
      if (txModeRef.current || e.originalEvent.shiftKey) {
        onMoveTxRef.current(e.lngLat.lng, e.lngLat.lat);
      } else {
        onMoveRxRef.current(e.lngLat.lng, e.lngLat.lat);
      }
    });

    mapRef.current = map;
    txMarkerRef.current = txMarker;
    rxMarkerRef.current = rxMarker;

    return () => {
      styleLoadedRef.current = false;
      txMarker.remove();
      rxMarker.remove();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch OpenFreeMap style cleanly only when user selects a different style
  useEffect(() => {
    const map = mapRef.current;
    if (!map || prevStyleRef.current === mapStyle) return;
    prevStyleRef.current = mapStyle;
    styleLoadedRef.current = false;
    map.setStyle(STYLE_URLS[mapStyle]);
  }, [mapStyle]);

  // Toggle 3D Terrain
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current) return;
    if (map.getSource('aws-terrarium')) {
      map.setTerrain(terrain3D ? { source: 'aws-terrarium', exaggeration: 1.0 } : null);
    }
  }, [terrain3D]);

  // Update markers, vector lines, and fly camera on big city jumps
  const prevCenterRef = useRef<[number, number]>([config.txLng, config.txLat]);
  useEffect(() => {
    const map = mapRef.current;
    txMarkerRef.current?.setLngLat([config.txLng, config.txLat]);
    rxMarkerRef.current?.setLngLat([config.rxLng, config.rxLat]);

    if (map && styleLoadedRef.current) {
      const vecSrc = map.getSource('rf-vectors') as GeoJSONSource | undefined;
      vecSrc?.setData(buildOverlayGeoJson(config));
    }

    const dLng = Math.abs(config.txLng - prevCenterRef.current[0]);
    const dLat = Math.abs(config.txLat - prevCenterRef.current[1]);
    if (map && (dLng > 0.05 || dLat > 0.05)) {
      map.flyTo({ center: [config.txLng, config.txLat], zoom: 14.5, pitch: 48, duration: 900 });
    }
    prevCenterRef.current = [config.txLng, config.txLat];
  }, [config]);

  // Update RF Coverage ImageSource
  useEffect(() => {
    if (!coverage) return;
    const url = rgbaToDataUrl(coverage.rgba, coverage.width, coverage.height);
    latestDataUrlRef.current = { url, coords: coverage.coordinates };

    const map = mapRef.current;
    if (!map || !styleLoadedRef.current) return;

    const src = map.getSource('rf-coverage') as ImageSource | undefined;
    if (src) {
      src.updateImage({ url, coordinates: coverage.coordinates });
    } else {
      ensureCustomLayers(map);
    }
  }, [coverage]);

  // Update heatmap opacity
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current || !map.getLayer('rf-coverage-layer')) return;
    map.setPaintProperty('rf-coverage-layer', 'raster-opacity', overlayOpacity);
  }, [overlayOpacity]);

  return (
    <div className="relative flex-1 h-full bg-slate-950">
      <div ref={containerRef} className="w-full h-full" />

      {/* Color Scale Legend */}
      <div className="absolute top-3 left-3 bg-slate-900/90 backdrop-blur border border-slate-700/80 rounded-lg px-3 py-2 text-[10px] text-slate-200 pointer-events-none shadow-lg">
        <div className="font-semibold text-slate-100 mb-1 flex items-center justify-between gap-4">
          <span>Received Power (dBm)</span>
          <span className="text-amber-400">Orange Line = Balcony Front (+X)</span>
        </div>
        <div
          className="h-2 w-56 rounded-full"
          style={{
            background:
              'linear-gradient(90deg, #2563eb 0%, #06b6d4 22%, #22c55e 45%, #eab308 68%, #f97316 85%, #ef4444 100%)',
          }}
        />
        <div className="flex justify-between font-mono text-[9px] text-slate-400 mt-0.5">
          <span>{config.rxSensitivityDbm} dBm</span>
          <span>{config.rxSensitivityDbm + 27} dBm</span>
          <span>≥ {config.rxSensitivityDbm + 55} dBm</span>
        </div>
        <div className="mt-1 text-[9px] text-slate-400">
          Click map to inspect Rx link · Drag TX/RX markers · Shift+Click moves TX
        </div>
      </div>
    </div>
  );
}

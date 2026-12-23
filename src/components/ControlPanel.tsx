import { CITY_PRESETS, ITU_2040_MATERIALS, RF_BAND_PRESETS } from '../engine/constants';
import type {
  AntennaType,
  DiffractionModel,
  MapStyleId,
  SimulationConfig,
  WallMaterial,
} from '../types/rf';
import { CrosshairIcon, DownloadIcon, RadioIcon } from './Icons';

interface ControlPanelProps {
  config: SimulationConfig;
  onChange: (next: SimulationConfig) => void;
  mapStyle: MapStyleId;
  onMapStyleChange: (style: MapStyleId) => void;
  terrain3D: boolean;
  onTerrain3DChange: (enabled: boolean) => void;
  overlayOpacity: number;
  onOverlayOpacityChange: (val: number) => void;
  txPlacementMode: boolean;
  onToggleTxPlacement: () => void;
  onExportNec: () => void;
  canExportNec: boolean;
}

export function ControlPanel({
  config,
  onChange,
  mapStyle,
  onMapStyleChange,
  terrain3D,
  onTerrain3DChange,
  overlayOpacity,
  onOverlayOpacityChange,
  txPlacementMode,
  onToggleTxPlacement,
  onExportNec,
  canExportNec,
}: ControlPanelProps) {
  const update = (patch: Partial<SimulationConfig>) => onChange({ ...config, ...patch });

  return (
    <aside className="w-80 shrink-0 bg-slate-900/95 border-r border-slate-800 flex flex-col h-full overflow-y-auto text-xs">
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
        <div className="flex items-center gap-2">
          <div className="p-1.5 rounded-lg bg-sky-500/15 text-sky-400">
            <RadioIcon className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-slate-100">OpenUrbanRF</h1>
            <p className="text-[10px] text-slate-400">3D MoM Antenna + 2.5D City Propagation</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onExportNec}
          disabled={!canExportNec}
          title="Download NEC-2 .nec card deck for nec2++ / 4NEC2"
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 border border-slate-700 transition cursor-pointer"
        >
          <DownloadIcon className="w-3.5 h-3.5" />
          <span>.NEC</span>
        </button>
      </div>

      <div className="p-3.5 space-y-4">
        {/* Location & Placement */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Location & Map
            </h2>
            <button
              type="button"
              onClick={onToggleTxPlacement}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium border transition cursor-pointer ${
                txPlacementMode
                  ? 'bg-rose-500/20 border-rose-500 text-rose-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <CrosshairIcon className="w-3 h-3" />
              {txPlacementMode ? 'Click Map for Tx...' : 'Move Tx'}
            </button>
          </div>

          <select
            aria-label="City preset"
            value={
              CITY_PRESETS.find(
                (p) =>
                  Math.abs(p.txLng - config.txLng) < 0.001 &&
                  Math.abs(p.txLat - config.txLat) < 0.001,
              )?.id ?? 'custom'
            }
            onChange={(e) => {
              const preset = CITY_PRESETS.find((p) => p.id === e.target.value);
              if (preset) {
                update({
                  txLng: preset.txLng,
                  txLat: preset.txLat,
                  rxLng: preset.rxLng,
                  rxLat: preset.rxLat,
                  boresightAzimuthDeg: preset.boresightAzimuthDeg,
                  txHeightAglM: preset.txHeightAglM,
                });
              }
            }}
            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1.5 text-slate-200"
          >
            {CITY_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="custom">Custom Coordinates</option>
          </select>

          <div className="grid grid-cols-3 gap-1">
            {(['dark', 'bright', 'liberty'] as MapStyleId[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onMapStyleChange(s)}
                className={`py-1 rounded capitalize border text-[11px] transition cursor-pointer ${
                  mapStyle === s
                    ? 'bg-sky-500/20 border-sky-500 text-sky-300 font-medium'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={terrain3D}
                onChange={(e) => onTerrain3DChange(e.target.checked)}
                className="accent-sky-500"
              />
              <span>3D Terrain Relief</span>
            </label>
            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.includeBuildings}
                onChange={(e) => update({ includeBuildings: e.target.checked })}
                className="accent-sky-500"
              />
              <span>OSM Buildings</span>
            </label>
          </div>
        </section>

        {/* Radio & Frequency */}
        <section className="space-y-2 border-t border-slate-800 pt-3">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Transmitter & Band
          </h2>

          <div className="flex flex-wrap gap-1">
            {RF_BAND_PRESETS.map((b) => (
              <button
                key={b.label}
                type="button"
                onClick={() =>
                  update({
                    freqMhz: b.freqMhz,
                    txPowerW: b.txPowerW,
                    rxSensitivityDbm: b.rxSensitivityDbm,
                  })
                }
                className={`px-2 py-0.5 rounded text-[10px] border transition cursor-pointer ${
                  Math.abs(config.freqMhz - b.freqMhz) < 0.2
                    ? 'bg-sky-500/20 border-sky-500 text-sky-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {b.freqMhz >= 800 ? `${Math.round(b.freqMhz)} LoRa` : `${b.freqMhz} MHz`}
              </button>
            ))}
          </div>

          <SliderRow
            label="Frequency"
            value={config.freqMhz}
            min={50}
            max={1200}
            step={0.5}
            unit="MHz"
            onChange={(v) => update({ freqMhz: v })}
          />
          <SliderRow
            label="Tx Power"
            value={config.txPowerW}
            min={0.1}
            max={50}
            step={0.1}
            unit="W"
            onChange={(v) => update({ txPowerW: v })}
          />
          <SliderRow
            label="Tx Height (AGL)"
            value={config.txHeightAglM}
            min={2}
            max={80}
            step={1}
            unit="m"
            onChange={(v) => update({ txHeightAglM: v })}
          />
          <SliderRow
            label="Balcony / Antenna Azimuth"
            value={config.boresightAzimuthDeg}
            min={0}
            max={355}
            step={5}
            unit="°"
            onChange={(v) => update({ boresightAzimuthDeg: v })}
          />
          <SliderRow
            label="Coax / Connector Loss"
            value={config.coaxLossDb}
            min={0}
            max={8}
            step={0.2}
            unit="dB"
            onChange={(v) => update({ coaxLossDb: v })}
          />
        </section>

        {/* Antenna & Balcony Near-Field */}
        <section className="space-y-2 border-t border-slate-800 pt-3">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Antenna & Balcony Near-Field (MoM)
          </h2>

          <select
            aria-label="Antenna type"
            value={config.antennaType}
            onChange={(e) => update({ antennaType: e.target.value as AntennaType })}
            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1.5 text-slate-200"
          >
            <option value="dipole">Vertical Half-Wave Dipole (0.475λ)</option>
            <option value="groundplane">Quarter-Wave Ground Plane (4 Radials)</option>
            <option value="yagi3">3-Element Vertical Yagi-Uda (+X)</option>
          </select>

          <label className="flex items-center justify-between bg-slate-950/70 border border-slate-800 rounded px-2.5 py-1.5 cursor-pointer">
            <span className="font-medium text-slate-200">Metallic Balcony Railing</span>
            <input
              type="checkbox"
              checked={config.balcony.enabled}
              onChange={(e) =>
                update({ balcony: { ...config.balcony, enabled: e.target.checked } })
              }
              className="accent-sky-500"
            />
          </label>

          {config.balcony.enabled && (
            <div className="pl-2 border-l-2 border-sky-500/40 space-y-2">
              <SliderRow
                label="Offset from Railing (+Out / -In)"
                value={config.balcony.antennaOffsetFromRailingM}
                min={-0.8}
                max={1.2}
                step={0.05}
                unit="m"
                onChange={(v) =>
                  update({ balcony: { ...config.balcony, antennaOffsetFromRailingM: v } })
                }
              />
              <SliderRow
                label="Railing Width"
                value={config.balcony.railingWidthM}
                min={1.2}
                max={4.0}
                step={0.2}
                unit="m"
                onChange={(v) =>
                  update({ balcony: { ...config.balcony, railingWidthM: v } })
                }
              />
              <SliderRow
                label="Railing Height"
                value={config.balcony.railingHeightM}
                min={0.6}
                max={1.4}
                step={0.1}
                unit="m"
                onChange={(v) =>
                  update({ balcony: { ...config.balcony, railingHeightM: v } })
                }
              />
            </div>
          )}

          <label className="flex items-center justify-between bg-slate-950/70 border border-slate-800 rounded px-2.5 py-1.5 cursor-pointer">
            <span className="font-medium text-slate-200">Reinforced Concrete Facade (Rebar)</span>
            <input
              type="checkbox"
              checked={config.rebarWall.enabled}
              onChange={(e) =>
                update({ rebarWall: { ...config.rebarWall, enabled: e.target.checked } })
              }
              className="accent-sky-500"
            />
          </label>

          {config.rebarWall.enabled && (
            <div className="pl-2 border-l-2 border-amber-500/40 space-y-2">
              <SliderRow
                label="Balcony Depth (Wall Behind)"
                value={config.rebarWall.balconyDepthM}
                min={0.4}
                max={2.5}
                step={0.1}
                unit="m"
                onChange={(v) =>
                  update({ rebarWall: { ...config.rebarWall, balconyDepthM: v } })
                }
              />
              <div className="space-y-1">
                <span className="text-slate-400">Rear Facade Material (ITU-R P.2040-4)</span>
                <select
                  aria-label="Facade material"
                  value={config.rebarWall.wallMaterial}
                  onChange={(e) =>
                    update({
                      rebarWall: {
                        ...config.rebarWall,
                        wallMaterial: e.target.value as WallMaterial,
                      },
                    })
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-200"
                >
                  <option value="none">Rebar Grid Only (No Dielectric Loss)</option>
                  {(Object.keys(ITU_2040_MATERIALS) as Array<Exclude<WallMaterial, 'none'>>).map(
                    (key) => (
                      <option key={key} value={key}>
                        {ITU_2040_MATERIALS[key].label}
                      </option>
                    ),
                  )}
                </select>
                {config.rebarWall.wallMaterial !== 'none' && config.freqMhz < 1000 && (
                  <p className="text-[10px] text-amber-400/90 leading-snug">
                    Note: ITU-R P.2040-4 Table 3 concrete/brick curves are calibrated for 1–100 GHz
                    and extrapolated below 1 GHz.
                  </p>
                )}
              </div>
              {config.rebarWall.wallMaterial !== 'none' && (
                <SliderRow
                  label="Wall Thickness"
                  value={config.rebarWall.wallThicknessM}
                  min={0.1}
                  max={0.5}
                  step={0.05}
                  unit="m"
                  onChange={(v) =>
                    update({ rebarWall: { ...config.rebarWall, wallThicknessM: v } })
                  }
                />
              )}
            </div>
          )}
        </section>

        {/* Propagation & Receiver */}
        <section className="space-y-2 border-t border-slate-800 pt-3">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Propagation & Coverage
          </h2>

          <select
            aria-label="Diffraction model"
            value={config.diffractionModel}
            onChange={(e) => update({ diffractionModel: e.target.value as DiffractionModel })}
            className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1.5 text-slate-200"
          >
            <option value="deygout">Deygout Major-3 (Plateau-Trimmed)</option>
            <option value="bullington_lb">ITU-R P.526-16 Bullington (L_b Corrected)</option>
            <option value="bullington_luc">ITU-R P.526-16 Bullington (L_uc Uncorrected)</option>
          </select>

          <SliderRow
            label="Coverage Radius"
            value={config.radiusM}
            min={500}
            max={4000}
            step={250}
            unit="m"
            onChange={(v) => update({ radiusM: v })}
          />
          <SliderRow
            label="Rx Sensitivity Threshold"
            value={config.rxSensitivityDbm}
            min={-135}
            max={-85}
            step={1}
            unit="dBm"
            onChange={(v) => update({ rxSensitivityDbm: v })}
          />
          <SliderRow
            label="Rx Height (AGL)"
            value={config.rxHeightAglM}
            min={1}
            max={20}
            step={0.5}
            unit="m"
            onChange={(v) => update({ rxHeightAglM: v })}
          />
          <SliderRow
            label="Heatmap Opacity"
            value={Math.round(overlayOpacity * 100)}
            min={15}
            max={95}
            step={5}
            unit="%"
            onChange={(v) => onOverlayOpacityChange(v / 100)}
          />
        </section>
      </div>
    </aside>
  );
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (value: number) => void;
}

function SliderRow({ label, value, min, max, step, unit, onChange }: SliderRowProps) {
  return (
    <div className="space-y-0.5">
      <div className="flex justify-between text-[11px]">
        <span className="text-slate-400">{label}</span>
        <span className="font-mono text-slate-200">
          {Number.isInteger(step) ? value.toFixed(0) : value.toFixed(step < 0.1 ? 2 : 1)} {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-sky-500"
      />
    </div>
  );
}

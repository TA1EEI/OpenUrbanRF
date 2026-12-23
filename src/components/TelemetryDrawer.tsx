import type { CoverageResult, MomResult } from '../types/rf';

interface TelemetryDrawerProps {
  mom: MomResult | null;
  coverage: CoverageResult | null;
  statusText: string;
}

export function TelemetryDrawer({ mom, coverage, statusText }: TelemetryDrawerProps) {
  const profile = coverage?.profile ?? null;

  return (
    <footer className="h-56 shrink-0 bg-slate-900/95 border-t border-slate-800 flex overflow-hidden text-xs">
      {/* Left: Key Engineering KPIs */}
      <div className="w-80 shrink-0 p-3 border-r border-slate-800 flex flex-col justify-between overflow-y-auto">
        <div className="grid grid-cols-2 gap-2">
          <MetricCard
            label="Feedpoint Z_in"
            value={
              mom
                ? `${mom.zRe.toFixed(1)} ${mom.zIm >= 0 ? '+' : ''}${mom.zIm.toFixed(1)}j Ω`
                : '—'
            }
            sub={mom ? `Eff: ${(mom.radiationEfficiency * 100).toFixed(1)}%` : ''}
          />
          <MetricCard
            label="50 Ω VSWR"
            value={mom ? `${mom.vswr.toFixed(2)} : 1` : '—'}
            sub={mom ? `ML: ${mom.mismatchLossDb.toFixed(2)} dB` : ''}
            accent={mom && mom.vswr > 2.5 ? 'text-amber-400' : 'text-emerald-400'}
          />
          <MetricCard
            label="Front / Peak Gain"
            value={mom ? `${mom.frontGainDbi.toFixed(2)} dBi` : '—'}
            sub={
              mom
                ? `F/B: ${mom.frontToBackDb.toFixed(1)} dB | Peak ${mom.peakGainDbi.toFixed(1)}`
                : ''
            }
            accent="text-sky-400"
          />
          <MetricCard
            label="Rx Probe Signal"
            value={profile ? `${profile.prxDbm.toFixed(1)} dBm` : '—'}
            sub={profile ? `${profile.sMeter} @ ${(profile.distanceM / 1000).toFixed(2)} km` : ''}
            accent={profile && profile.prxDbm > -105 ? 'text-emerald-400' : 'text-amber-400'}
          />
        </div>

        <div className="mt-2 pt-2 border-t border-slate-800 text-[10px] text-slate-400 space-y-0.5">
          {profile && (
            <div className="font-mono text-slate-300 flex justify-between">
              <span>FSPL {profile.fsplDb.toFixed(1)} dB</span>
              <span>Diff {profile.diffractionDb.toFixed(1)} dB</span>
              <span>Wall {profile.wallLossDb.toFixed(1)} dB</span>
            </div>
          )}
          <div className="flex justify-between text-slate-500">
            <span>{statusText}</span>
            {coverage && (
              <span className="font-mono">
                {coverage.buildingCount} bldgs · {coverage.computeTimeMs.toFixed(0)} ms
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Center: 2D Azimuth Polar Cut */}
      <div className="w-52 shrink-0 p-2 border-r border-slate-800 flex flex-col items-center justify-center bg-slate-950/40">
        <div className="text-[10px] font-semibold text-slate-400 mb-1">
          Azimuth Cut (θ = 90°, +X Up)
        </div>
        <PolarSvg mom={mom} />
      </div>

      {/* Right: Tx -> Rx Terrain + OSM Buildings + First Fresnel Zone Profile */}
      <div className="flex-1 p-2.5 flex flex-col min-w-0 bg-slate-950/30">
        <div className="flex items-center justify-between text-[10px] mb-1">
          <span className="font-semibold text-slate-300">
            Tx → Rx 2.5D Elevation, Buildings & First Fresnel Zone Profile
          </span>
          {profile && (
            <span className="font-mono text-slate-400">
              Bearing {profile.bearingDeg.toFixed(0)}° · Tx Gain {profile.gainTxDbi.toFixed(1)} dBi
              · Tx {profile.txAslM.toFixed(0)}m → Rx {profile.rxAslM.toFixed(0)}m ASL
            </span>
          )}
        </div>
        <div className="flex-1 min-h-0">
          <FresnelProfileSvg coverage={coverage} />
        </div>
      </div>
    </footer>
  );
}

function MetricCard({
  label,
  value,
  sub,
  accent = 'text-slate-100',
}: {
  label: string;
  value: string;
  sub: string;
  accent?: string;
}) {
  return (
    <div className="bg-slate-950/80 border border-slate-800 rounded-md px-2 py-1.5">
      <div className="text-[10px] text-slate-400">{label}</div>
      <div className={`font-mono text-xs font-bold mt-0.5 truncate ${accent}`}>{value}</div>
      {sub && <div className="font-mono text-[9px] text-slate-500 truncate">{sub}</div>}
    </div>
  );
}

function PolarSvg({ mom }: { mom: MomResult | null }) {
  const size = 166;
  const cx = size / 2;
  const cy = size / 2;
  const rMax = 66;

  if (!mom) {
    return (
      <div className="w-[166px] h-[166px] flex items-center justify-center text-slate-600 text-[10px]">
        Waiting for MoM...
      </div>
    );
  }

  const maxDb = Math.max(...mom.azimuthCutDbi, 0);
  const dyn = 30;
  const minDb = maxDb - dyn;

  const pts = mom.azimuthCutDbi
    .map((g, idx) => {
      // phi = 0 (+X Front) plotted at TOP (-90 deg SVG), counter-clockwise = Left (+Y)
      const phiRad = (idx / mom.azimuthCutDbi.length) * 2 * Math.PI;
      const norm = Math.max(0.05, Math.min(1, (g - minDb) / dyn));
      const r = norm * rMax;
      const x = cx - r * Math.sin(phiRad);
      const y = cy - r * Math.cos(phiRad);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      {[0.33, 0.66, 1.0].map((frac) => (
        <circle
          key={frac}
          cx={cx}
          cy={cy}
          r={rMax * frac}
          fill="none"
          stroke="#1e293b"
          strokeWidth="1"
        />
      ))}
      <line x1={cx} y1={cy - rMax} x2={cx} y2={cy + rMax} stroke="#1e293b" strokeWidth="1" />
      <line x1={cx - rMax} y1={cy} x2={cx + rMax} y2={cy} stroke="#1e293b" strokeWidth="1" />
      <polygon points={pts} fill="rgba(56, 189, 248, 0.25)" stroke="#38bdf8" strokeWidth="1.75" />
      <text x={cx} y={11} textAnchor="middle" fill="#f59e0b" fontSize="9" fontWeight="bold">
        +X FRONT
      </text>
      <text x={cx} y={size - 3} textAnchor="middle" fill="#64748b" fontSize="8">
        -X BACK
      </text>
      <text x={4} y={cy + 3} textAnchor="start" fill="#64748b" fontSize="8">
        +Y
      </text>
      <text x={size - 4} y={cy + 3} textAnchor="end" fill="#64748b" fontSize="8">
        -Y
      </text>
    </svg>
  );
}

function FresnelProfileSvg({ coverage }: { coverage: CoverageResult | null }) {
  const profile = coverage?.profile;
  if (!profile || profile.samples.length < 2) {
    return (
      <div className="w-full h-full flex items-center justify-center text-slate-600 text-xs">
        Click anywhere on the map to inspect the 2.5D RF path profile.
      </div>
    );
  }

  const W = 680;
  const H = 148;
  const padL = 38;
  const padR = 14;
  const padT = 10;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const samples = profile.samples;
  const maxD = profile.distanceM;

  let minY = Infinity;
  let maxY = -Infinity;
  for (const s of samples) {
    minY = Math.min(minY, s.terrainM, s.losM - s.fresnel1M);
    maxY = Math.max(maxY, s.totalM, s.losM + s.fresnel1M);
  }
  const margin = Math.max(8, (maxY - minY) * 0.12);
  minY -= margin * 0.4;
  maxY += margin;
  const spanY = Math.max(1, maxY - minY);

  const sx = (d: number) => padL + (d / maxD) * plotW;
  const sy = (h: number) => padT + (1 - (h - minY) / spanY) * plotH;

  const terrainPts =
    `${sx(0).toFixed(1)},${(padT + plotH).toFixed(1)} ` +
    samples.map((s) => `${sx(s.distM).toFixed(1)},${sy(s.terrainM).toFixed(1)}`).join(' ') +
    ` ${sx(maxD).toFixed(1)},${(padT + plotH).toFixed(1)}`;

  const totalPts =
    `${sx(0).toFixed(1)},${(padT + plotH).toFixed(1)} ` +
    samples.map((s) => `${sx(s.distM).toFixed(1)},${sy(s.totalM).toFixed(1)}`).join(' ') +
    ` ${sx(maxD).toFixed(1)},${(padT + plotH).toFixed(1)}`;

  const f1Upper = samples.map(
    (s) => `${sx(s.distM).toFixed(1)},${sy(s.losM + s.fresnel1M).toFixed(1)}`,
  );
  const f1Lower = [...samples]
    .reverse()
    .map((s) => `${sx(s.distM).toFixed(1)},${sy(s.losM - s.fresnel1M).toFixed(1)}`);
  const fresnelPoly = [...f1Upper, ...f1Lower].join(' ');

  const f60Lower = samples
    .map((s) => `${sx(s.distM).toFixed(1)},${sy(s.losM - 0.6 * s.fresnel1M).toFixed(1)}`)
    .join(' ');

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-full">
      {/* Gridlines */}
      {[0, 0.5, 1].map((t) => {
        const y = padT + t * plotH;
        const val = maxY - t * spanY;
        return (
          <g key={t}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#1e293b" strokeWidth="1" />
            <text x={padL - 4} y={y + 3} textAnchor="end" fill="#64748b" fontSize="9">
              {val.toFixed(0)}m
            </text>
          </g>
        );
      })}

      {/* Buildings fill (total DSM behind bare terrain) */}
      <polygon points={totalPts} fill="#475569" stroke="#94a3b8" strokeWidth="0.8" />
      {/* Bare terrain fill */}
      <polygon points={terrainPts} fill="#1e3a2f" stroke="#10b981" strokeWidth="1" />

      {/* First Fresnel Zone (100%) */}
      <polygon
        points={fresnelPoly}
        fill="rgba(245, 158, 11, 0.14)"
        stroke="#f59e0b"
        strokeWidth="0.9"
      />
      {/* 60% Fresnel clearance curve */}
      <polyline
        points={f60Lower}
        fill="none"
        stroke="#fbbf24"
        strokeWidth="1"
        strokeDasharray="3,2"
      />

      {/* Direct Line of Sight */}
      <line
        x1={sx(0)}
        y1={sy(profile.txAslM)}
        x2={sx(maxD)}
        y2={sy(profile.rxAslM)}
        stroke="#38bdf8"
        strokeWidth="1.5"
        strokeDasharray="4,3"
      />

      {/* Tx and Rx masts */}
      <line
        x1={sx(0)}
        y1={sy(profile.txGroundM)}
        x2={sx(0)}
        y2={sy(profile.txAslM)}
        stroke="#f43f5e"
        strokeWidth="2.5"
      />
      <circle cx={sx(0)} cy={sy(profile.txAslM)} r="3.5" fill="#f43f5e" />

      <line
        x1={sx(maxD)}
        y1={sy(profile.rxGroundM)}
        x2={sx(maxD)}
        y2={sy(profile.rxAslM)}
        stroke="#38bdf8"
        strokeWidth="2.5"
      />
      <circle cx={sx(maxD)} cy={sy(profile.rxAslM)} r="3.5" fill="#38bdf8" />

      {/* Distance axis labels */}
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <text
          key={f}
          x={sx(f * maxD)}
          y={H - 5}
          textAnchor="middle"
          fill="#64748b"
          fontSize="9"
        >
          {((f * maxD) / 1000).toFixed(2)} km
        </text>
      ))}
    </svg>
  );
}

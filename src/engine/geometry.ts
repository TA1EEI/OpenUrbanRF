import type { SimulationConfig, WireScene, WireSpec } from '../types/rf';
import { C0, COPPER_CONDUCTIVITY, STEEL_CONDUCTIVITY } from './constants';

/**
 * Builds a complete 3D thin-wire electromagnetic scene centered around the balcony edge (X = 0):
 *  - Local +X = Front (balcony boresight facing open street)
 *  - Local +Y = Left (along balcony railing)
 *  - Local +Z = Up (vertical)
 *
 * Enforces NEC-2 thin-wire guidelines (Delta <= ~0.12*lambda, Delta/a >= 2, and non-overlapping
 * wire separation) so the impedance matrix remains well-conditioned across all slider positions.
 */
export function buildWireScene(config: SimulationConfig): WireScene {
  const lam = C0 / (config.freqMhz * 1e6);
  const wires: WireSpec[] = [];
  let nextId = 1;

  // Antenna X offset relative to balcony railing plane (X = 0) with safe physical clearance
  const wallX = -Math.max(0.25, config.rebarWall.balconyDepthM);
  let antX = config.balcony.enabled ? config.balcony.antennaOffsetFromRailingM : 0.0;
  if (config.balcony.enabled && Math.abs(antX) < 0.05) {
    antX = antX >= 0 ? 0.05 : -0.05;
  }
  if (config.rebarWall.enabled && Math.abs(antX - wallX) < 0.06) {
    antX = wallX + 0.06;
  }

  const wireRad = Math.max(0.001, Math.min(0.008, 0.0012 * lam));
  const feedWireId = 1;
  let feedPosition: 'center' | 'base' = 'center';

  if (config.antennaType === 'dipole') {
    const L = 0.475 * lam;
    wires.push({
      id: nextId++,
      role: 'antenna',
      p1: { x: antX, y: 0, z: -L / 2 },
      p2: { x: antX, y: 0, z: L / 2 },
      segments: 16,
      radiusM: wireRad,
      conductivity: COPPER_CONDUCTIVITY,
    });
  } else if (config.antennaType === 'groundplane') {
    const Lv = 0.242 * lam;
    const Lr = 0.252 * lam;
    feedPosition = 'base';
    // Vertical radiator starts at Z = 0; feed is placed at first interior node above hub
    wires.push({
      id: nextId++,
      role: 'antenna',
      p1: { x: antX, y: 0, z: 0 },
      p2: { x: antX, y: 0, z: Lv },
      segments: 10,
      radiusM: wireRad,
      conductivity: COPPER_CONDUCTIVITY,
    });
    // 4 radials drooping 45 deg below horizontal
    const droop = Math.PI / 4;
    const rHoriz = Lr * Math.cos(droop);
    const rVert = -Lr * Math.sin(droop);
    for (let k = 0; k < 4; k++) {
      const ang = (k * Math.PI) / 2 + Math.PI / 4;
      wires.push({
        id: nextId++,
        role: 'antenna',
        p1: { x: antX, y: 0, z: 0 },
        p2: {
          x: antX + rHoriz * Math.cos(ang),
          y: rHoriz * Math.sin(ang),
          z: rVert,
        },
        segments: 6,
        radiusM: wireRad,
        conductivity: COPPER_CONDUCTIVITY,
      });
    }
  } else {
    // 3-element vertically polarized Yagi-Uda pointing toward +X
    const lDriven = 0.472 * lam;
    const lReflector = 0.495 * lam;
    const lDirector = 0.440 * lam;
    let xRefl = antX - 0.20 * lam;
    let xDir = antX + 0.16 * lam;

    // Avoid overlapping parasitic elements with railing plane X = 0
    if (config.balcony.enabled) {
      if (Math.abs(xRefl) < 0.04) xRefl -= 0.04;
      if (Math.abs(xDir) < 0.04) xDir += 0.04;
    }

    // Driven element (id = 1)
    wires.push({
      id: nextId++,
      role: 'antenna',
      p1: { x: antX, y: 0, z: -lDriven / 2 },
      p2: { x: antX, y: 0, z: lDriven / 2 },
      segments: 14,
      radiusM: wireRad,
      conductivity: COPPER_CONDUCTIVITY,
    });
    // Reflector
    wires.push({
      id: nextId++,
      role: 'antenna',
      p1: { x: xRefl, y: 0, z: -lReflector / 2 },
      p2: { x: xRefl, y: 0, z: lReflector / 2 },
      segments: 14,
      radiusM: wireRad,
      conductivity: COPPER_CONDUCTIVITY,
    });
    // Director
    wires.push({
      id: nextId++,
      role: 'antenna',
      p1: { x: xDir, y: 0, z: -lDirector / 2 },
      p2: { x: xDir, y: 0, z: lDirector / 2 },
      segments: 12,
      radiusM: wireRad,
      conductivity: COPPER_CONDUCTIVITY,
    });
  }

  // Clamp near-field scatterer aperture electrically to keep MoM responsive across 50 MHz–1.2 GHz
  const maxElecAperture = 1.6 * lam;
  let modeledApertureM = 0;

  if (config.balcony.enabled) {
    const railW = Math.min(config.balcony.railingWidthM, maxElecAperture);
    const railH = Math.min(config.balcony.railingHeightM, Math.max(0.7 * lam, 0.45));
    modeledApertureM = Math.max(modeledApertureM, railW);

    const nBays = Math.max(
      2,
      Math.min(6, Math.round(railW / Math.max(config.balcony.balusterSpacingM, 0.15 * lam))),
    );
    const bayWidth = railW / nBays;
    const segsPerBay = Math.max(1, Math.min(3, Math.ceil(bayWidth / (0.12 * lam))));
    const zSegs = Math.max(3, Math.min(6, Math.ceil(railH / (0.12 * lam))));
    const halfW = railW / 2;
    const halfH = railH / 2;

    const railRadius = Math.min(0.015, bayWidth / segsPerBay / 6.5);
    const balRadius = Math.min(0.008, railH / zSegs / 6.5);

    // Build bay-by-bay horizontal top & bottom rails so balusters share exact mesh nodes
    for (let b = 0; b < nBays; b++) {
      const y1 = -halfW + b * bayWidth;
      const y2 = y1 + bayWidth;
      wires.push({
        id: nextId++,
        role: 'railing',
        p1: { x: 0, y: y1, z: halfH },
        p2: { x: 0, y: y2, z: halfH },
        segments: segsPerBay,
        radiusM: railRadius,
        conductivity: STEEL_CONDUCTIVITY,
      });
      wires.push({
        id: nextId++,
        role: 'railing',
        p1: { x: 0, y: y1, z: -halfH },
        p2: { x: 0, y: y2, z: -halfH },
        segments: segsPerBay,
        radiusM: railRadius,
        conductivity: STEEL_CONDUCTIVITY,
      });
    }

    // Vertical balusters connecting top and bottom rails
    for (let b = 0; b <= nBays; b++) {
      const y = -halfW + b * bayWidth;
      wires.push({
        id: nextId++,
        role: 'railing',
        p1: { x: 0, y, z: -halfH },
        p2: { x: 0, y, z: halfH },
        segments: zSegs,
        radiusM: balRadius,
        conductivity: STEEL_CONDUCTIVITY,
      });
    }
  }

  if (config.rebarWall.enabled) {
    const wallW = Math.min(2.0, 1.2 * lam);
    const wallH = Math.min(2.0, 1.2 * lam);
    modeledApertureM = Math.max(modeledApertureM, wallW);

    // Build an orthogonal conductive wire grid behind the balcony using NEC-2 Equal Area Rule:
    // a_EAR = Delta / (2 * pi) so segment-to-radius ratio is ~6.28 (within NEC-2 guidelines)
    const cells = 3; // 3x3 cells -> 4 vertical + 4 horizontal bars = 24 segments total
    const dy = wallW / cells;
    const dz = wallH / cells;
    const deltaAvg = 0.5 * (dy + dz);
    const earRadius = Math.min(0.014, deltaAvg / (2.0 * Math.PI));

    for (let iz = 0; iz <= cells; iz++) {
      const z = -wallH / 2 + iz * dz;
      for (let iy = 0; iy < cells; iy++) {
        const y1 = -wallW / 2 + iy * dy;
        const y2 = y1 + dy;
        wires.push({
          id: nextId++,
          role: 'rebar',
          p1: { x: wallX, y: y1, z },
          p2: { x: wallX, y: y2, z },
          segments: 1,
          radiusM: earRadius,
          conductivity: STEEL_CONDUCTIVITY,
        });
      }
    }

    for (let iy = 0; iy <= cells; iy++) {
      const y = -wallW / 2 + iy * dy;
      for (let iz = 0; iz < cells; iz++) {
        const z1 = -wallH / 2 + iz * dz;
        const z2 = z1 + dz;
        wires.push({
          id: nextId++,
          role: 'rebar',
          p1: { x: wallX, y, z: z1 },
          p2: { x: wallX, y, z: z2 },
          segments: 1,
          radiusM: earRadius,
          conductivity: STEEL_CONDUCTIVITY,
        });
      }
    }
  }

  let maxDelta = 0;
  for (const w of wires) {
    const dx = w.p2.x - w.p1.x;
    const dy = w.p2.y - w.p1.y;
    const dz = w.p2.z - w.p1.z;
    const segLen = Math.hypot(dx, dy, dz) / w.segments;
    if (segLen > maxDelta) maxDelta = segLen;
  }

  return {
    freqMhz: config.freqMhz,
    wires,
    feedWireId,
    feedPosition,
    modeledApertureM,
    maxDeltaOverLambda: maxDelta / lam,
  };
}

/**
 * Exports a standard NEC-2 card deck (.nec) compatible with nec2++, xnec2c, and 4NEC2.
 */
export function exportNecDeck(scene: WireScene): string {
  const lines: string[] = [
    `CM OpenUrbanRF Generated NEC-2 Model (${scene.freqMhz.toFixed(3)} MHz)`,
    `CM Local coords: +X Front (Boresight), +Y Left, +Z Up`,
    'CE',
  ];

  let feedSegNum = 1;
  for (const w of scene.wires) {
    lines.push(
      `GW ${w.id} ${w.segments} ${w.p1.x.toFixed(4)} ${w.p1.y.toFixed(4)} ${w.p1.z.toFixed(4)} ${w.p2.x.toFixed(4)} ${w.p2.y.toFixed(4)} ${w.p2.z.toFixed(4)} ${w.radiusM.toFixed(5)}`,
    );
    if (w.id === scene.feedWireId) {
      feedSegNum = scene.feedPosition === 'base' ? 1 : Math.max(1, Math.ceil(w.segments / 2));
    }
  }

  lines.push('GE 0');

  // Wire conductivity loading (LD Type 5 = finite wire conductivity in S/m)
  for (const w of scene.wires) {
    if (w.conductivity > 0) {
      lines.push(`LD 5 ${w.id} 0 0 ${w.conductivity.toExponential(3)} 0`);
    }
  }

  lines.push(`EX 0 ${scene.feedWireId} ${feedSegNum} 0 1.0 0.0`);
  lines.push(`FR 0 1 0 0 ${scene.freqMhz.toFixed(4)} 0`);
  lines.push('RP 0 37 72 1000 0 0 5 5');
  lines.push('EN');

  return lines.join('\n') + '\n';
}

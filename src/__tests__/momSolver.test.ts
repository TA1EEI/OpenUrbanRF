import { describe, expect, it } from 'vitest';
import { CITY_PRESETS } from '../engine/constants';
import { buildWireScene, exportNecDeck } from '../engine/geometry';
import { samplePatternGainDbi, solveMom } from '../engine/momSolver';
import type { SimulationConfig } from '../types/rf';

function makeBaseConfig(overrides: Partial<SimulationConfig> = {}): SimulationConfig {
  const city = CITY_PRESETS[0];
  return {
    freqMhz: 145.0,
    txPowerW: 5.0,
    coaxLossDb: 1.0,
    rxGainDbi: 0.0,
    rxHeightAglM: 1.5,
    rxSensitivityDbm: -118,
    txLng: city.txLng,
    txLat: city.txLat,
    txHeightAglM: 18,
    rxLng: city.rxLng,
    rxLat: city.rxLat,
    boresightAzimuthDeg: 0,
    radiusM: 1500,
    antennaType: 'dipole',
    diffractionModel: 'deygout',
    balcony: {
      enabled: false,
      antennaOffsetFromRailingM: 0.4,
      railingWidthM: 2.4,
      railingHeightM: 1.0,
      balusterSpacingM: 0.4,
    },
    rebarWall: {
      enabled: false,
      balconyDepthM: 1.2,
      gridSpacingM: 0.4,
      wallMaterial: 'none',
      wallThicknessM: 0.25,
    },
    includeBuildings: false,
    ...overrides,
  };
}

describe('Thin-Wire 1D-RWG MoM EFIE Solver', () => {
  it('matches canonical free-space resonant dipole impedance, gain, and energy conservation', () => {
    const scene = buildWireScene(makeBaseConfig({ freqMhz: 145.0 }));
    const res = solveMom(scene);

    expect(res.zRe).toBeGreaterThan(64);
    expect(res.zRe).toBeLessThan(78);
    expect(Math.abs(res.zIm)).toBeLessThan(15);
    expect(res.vswr).toBeLessThan(1.65);

    // Canonical half-wave dipole broadside gain is ~2.15 dBi
    expect(res.frontGainDbi).toBeGreaterThan(1.95);
    expect(res.frontGainDbi).toBeLessThan(2.35);
    // Azimuthally symmetric in free space
    expect(Math.abs(res.frontGainDbi - res.backGainDbi)).toBeLessThan(0.1);
    // Copper dipole radiation efficiency > 98%
    expect(res.radiationEfficiency).toBeGreaterThan(0.98);
    expect(res.radiationEfficiency).toBeLessThanOrEqual(1.0);
  });

  it('captures balcony railing parasitic reflection and strong Front-to-Back ratio at 145 MHz', () => {
    const cfg = makeBaseConfig({
      freqMhz: 145.0,
      balcony: {
        enabled: true,
        antennaOffsetFromRailingM: 0.4,
        railingWidthM: 2.4,
        railingHeightM: 1.0,
        balusterSpacingM: 0.4,
      },
    });
    const scene = buildWireScene(cfg);
    const res = solveMom(scene);

    expect(res.unknowns).toBeGreaterThan(40);
    expect(res.frontGainDbi).toBeGreaterThan(5.5);
    expect(res.frontToBackDb).toBeGreaterThan(8.0);
    const sampledFront = samplePatternGainDbi(res, 90, 0);
    expect(sampledFront).toBeCloseTo(res.frontGainDbi, 3);
  });

  it('remains numerically stable even when railing offset slider is set to 0.00 m', () => {
    const cfg = makeBaseConfig({
      freqMhz: 145.0,
      balcony: {
        enabled: true,
        antennaOffsetFromRailingM: 0.0,
        railingWidthM: 2.4,
        railingHeightM: 1.0,
        balusterSpacingM: 0.4,
      },
    });
    const res = solveMom(buildWireScene(cfg));
    expect(Number.isFinite(res.zRe)).toBe(true);
    expect(res.zRe).toBeGreaterThan(0);
    expect(Number.isFinite(res.vswr)).toBe(true);
  });

  it('exports a valid NEC-2 card deck', () => {
    const scene = buildWireScene(makeBaseConfig());
    const nec = exportNecDeck(scene);
    expect(nec).toContain('CM OpenUrbanRF');
    expect(nec).toContain('GW 1 16');
    expect(nec).toContain('LD 5 1');
    expect(nec).toContain('EX 0 1');
    expect(nec).toContain('FR 0 1 0 0 145.0000');
    expect(nec).toContain('RP 0 37 72');
    expect(nec).toContain('EN');
  });
});

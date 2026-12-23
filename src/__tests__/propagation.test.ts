import { describe, expect, it } from 'vitest';
import {
  bullingtonDiffraction,
  computeImpedanceMetrics,
  computeItu2040WallLossDb,
  deygoutMajor3Diffraction,
  fsplDb,
  knifeEdgeJ,
  rxPowerToSMeter,
  wattsToDbm,
} from '../engine/propagation';

describe('ITU-R P.526-16 Propagation & RF Link Budget', () => {
  it('computes exact FSPL using c0 = 299,792,458 m/s', () => {
    expect(fsplDb(1000, 145)).toBeCloseTo(75.6751, 3);
    expect(fsplDb(1000, 435)).toBeCloseTo(85.2176, 3);
    expect(fsplDb(5000, 145)).toBeCloseTo(89.6545, 3);
  });

  it('evaluates ITU-R P.526-16 Eq. (31) single knife-edge loss J(nu)', () => {
    expect(knifeEdgeJ(-1.0)).toBe(0.0);
    expect(knifeEdgeJ(-0.78)).toBe(0.0);
    expect(knifeEdgeJ(-0.5)).toBeCloseTo(1.9592, 3);
    expect(knifeEdgeJ(0.0)).toBeCloseTo(6.0329, 3);
    expect(knifeEdgeJ(1.0)).toBeCloseTo(13.9257, 3);
    expect(knifeEdgeJ(2.0)).toBeCloseTo(19.0429, 3);
    expect(knifeEdgeJ(5.0)).toBeCloseTo(26.8136, 3);
  });

  it('matches Bullington and plateau-trimmed Deygout Major-3 golden test cases', () => {
    const n = 101;
    const dists = Float64Array.from({ length: n }, (_, i) => i * 10);
    const flat = new Float64Array(n);

    // Clear LOS (Tx = 25m, Rx = 25m) -> 0 dB diffraction
    expect(deygoutMajor3Diffraction(dists, flat, n, 25, 25, 145)).toBeCloseTo(0.0, 4);

    // Grazing single obstacle at 500 m (nu = 0 -> 6.0329 dB)
    const grazing = new Float64Array(n);
    grazing[50] = 8.25 - (500 * 500) / (2 * (4 / 3) * 6_371_000);
    const bGraz = bullingtonDiffraction(dists, grazing, n, 15, 1.5, 145);
    expect(bGraz.lUc).toBeCloseTo(6.0329, 3);
    expect(bGraz.lB).toBeCloseTo(12.3868, 3);
    expect(deygoutMajor3Diffraction(dists, grazing, n, 15, 1.5, 145)).toBeCloseTo(6.0329, 3);

    // Single flat-roofed 30 m building @ 300 m (no rooftop double-counting)
    const oneBldg = new Float64Array(n);
    oneBldg[29] = 30;
    oneBldg[30] = 30;
    oneBldg[31] = 30;
    expect(deygoutMajor3Diffraction(dists, oneBldg, n, 15, 1.5, 145)).toBeCloseTo(17.6488, 2);
    const bOne = bullingtonDiffraction(dists, oneBldg, n, 15, 1.5, 145);
    expect(bOne.lUc).toBeCloseTo(15.8647, 2);

    // Two 30 m buildings @ 300 m & 700 m
    const twoBldg = new Float64Array(oneBldg);
    twoBldg[69] = 30;
    twoBldg[70] = 30;
    twoBldg[71] = 30;
    expect(deygoutMajor3Diffraction(dists, twoBldg, n, 15, 1.5, 145)).toBeCloseTo(29.2248, 2);
    const bTwo = bullingtonDiffraction(dists, twoBldg, n, 15, 1.5, 145);
    expect(bTwo.lUc).toBeCloseTo(20.2369, 2);
  });

  it('computes RF impedance mismatch loss, dBm, S-meter, and ITU-R P.2040 wall loss', () => {
    const m100 = computeImpedanceMetrics(100, 0, 50);
    expect(m100.vswr).toBeCloseTo(2.0, 4);
    expect(m100.mismatchLossDb).toBeCloseTo(0.5115, 3);

    const mDetuned = computeImpedanceMetrics(35, -40, 50);
    expect(mDetuned.vswr).toBeCloseTo(2.668, 2);
    expect(mDetuned.mismatchLossDb).toBeCloseTo(1.006, 2);

    expect(wattsToDbm(5.0)).toBeCloseTo(36.9897, 3);
    expect(rxPowerToSMeter(-93)).toBe('S9');
    expect(rxPowerToSMeter(-73)).toBe('S9+20 dB');
    expect(computeItu2040WallLossDb(435, 'concrete', 0.25)).toBeGreaterThan(2.0);
  });
});

import type { DiffractionModel, WallMaterial } from '../types/rf';
import {
  C0,
  EARTH_RADIUS_M,
  EPS0,
  ITU_2040_MATERIALS,
  MU0,
  STANDARD_K_FACTOR,
} from './constants';

export interface ImpedanceMetrics {
  gamma: number;
  vswr: number;
  returnLossDb: number;
  mismatchLossDb: number;
}

/**
 * Computes reflection coefficient |Gamma|, VSWR, Return Loss (dB), and Mismatch Loss (dB)
 * relative to system characteristic impedance Z0 (default 50 Ω).
 */
export function computeImpedanceMetrics(r: number, x: number, z0 = 50.0): ImpedanceMetrics {
  const numRe = r - z0;
  const numIm = x;
  const denRe = r + z0;
  const denIm = x;
  const denMag2 = Math.max(denRe * denRe + denIm * denIm, 1e-30);
  const gamma = Math.min(0.999999, Math.sqrt((numRe * numRe + numIm * numIm) / denMag2));
  const vswr = gamma < 0.9999 ? (1 + gamma) / (1 - gamma) : 9999;
  const returnLossDb = gamma > 1e-12 ? -20.0 * Math.log10(gamma) : 999;
  const mismatchLossDb = -10.0 * Math.log10(Math.max(1.0 - gamma * gamma, 1e-12));
  return { gamma, vswr, returnLossDb, mismatchLossDb };
}

/**
 * Free-Space Path Loss (dB) using exact c0 = 299,792,458 m/s.
 */
export function fsplDb(distanceM: number, freqMhz: number): number {
  const d = Math.max(distanceM, 1.0);
  const lam = C0 / (freqMhz * 1e6);
  return 20.0 * Math.log10((4.0 * Math.PI * d) / lam);
}

/**
 * ITU-R P.526-16 Eq. (31) single knife-edge diffraction loss J(nu) in dB.
 */
export function knifeEdgeJ(nu: number): number {
  if (nu <= -0.78) return 0.0;
  const t = nu - 0.1;
  return 6.9 + 20.0 * Math.log10(Math.sqrt(t * t + 1.0) + t);
}

/**
 * ITU-R P.526-16 §4.5.1 Bullington diffraction loss (uncorrected L_uc and corrected L_b in dB).
 */
export function bullingtonDiffraction(
  distsM: ArrayLike<number>,
  heightsM: ArrayLike<number>,
  count: number,
  hTxAsl: number,
  hRxAsl: number,
  freqMhz: number,
  kFactor = STANDARD_K_FACTOR,
): { lUc: number; lB: number } {
  if (count < 3) return { lUc: 0, lB: 0 };
  const dKm = distsM[count - 1] / 1000.0;
  if (dKm <= 1e-6) return { lUc: 0, lB: 0 };

  const lam = C0 / (freqMhz * 1e6);
  const aEKm = kFactor * (EARTH_RADIUS_M / 1000.0);

  const sTr = (hRxAsl - hTxAsl) / dKm;
  let sTim = -1e18;

  for (let i = 1; i < count - 1; i++) {
    const diKm = distsM[i] / 1000.0;
    const bulgeM = (500.0 * diKm * (dKm - diKm)) / aEKm;
    const slope = (heightsM[i] + bulgeM - hTxAsl) / diKm;
    if (slope > sTim) sTim = slope;
  }

  let lUc: number;
  if (sTim < sTr) {
    // Line-of-Sight path (Eq. 51–52)
    let nuMax = -1e18;
    for (let i = 1; i < count - 1; i++) {
      const diKm = distsM[i] / 1000.0;
      const bulgeM = (500.0 * diKm * (dKm - diKm)) / aEKm;
      const hLos = (hTxAsl * (dKm - diKm) + hRxAsl * diKm) / dKm;
      const hEff = heightsM[i] + bulgeM - hLos;
      const nu = hEff * Math.sqrt((0.002 * dKm) / (lam * diKm * (dKm - diKm)));
      if (nu > nuMax) nuMax = nu;
    }
    lUc = knifeEdgeJ(nuMax);
  } else {
    // Trans-Horizon path (Eq. 53–56)
    let sRim = -1e18;
    for (let i = 1; i < count - 1; i++) {
      const diKm = distsM[i] / 1000.0;
      const bulgeM = (500.0 * diKm * (dKm - diKm)) / aEKm;
      const slope = (heightsM[i] + bulgeM - hRxAsl) / (dKm - diKm);
      if (slope > sRim) sRim = slope;
    }
    const denom = sTim + sRim;
    const dBRaw = Math.abs(denom) > 1e-12 ? (hRxAsl - hTxAsl + sRim * dKm) / denom : 0.5 * dKm;
    const dB = Math.max(1e-6, Math.min(dKm - 1e-6, dBRaw));
    const hB = hTxAsl + sTim * dB;
    const hLosB = (hTxAsl * (dKm - dB) + hRxAsl * dB) / dKm;
    const nuB = (hB - hLosB) * Math.sqrt((0.002 * dKm) / (lam * dB * (dKm - dB)));
    lUc = knifeEdgeJ(nuB);
  }

  // Eq. (57) empirical correction term
  const lB = lUc + (1.0 - Math.exp(-lUc / 6.0)) * (10.0 + 0.02 * dKm);
  return { lUc, lB };
}

/**
 * NTIA TR-26-580 / ITU-R P.526 Deygout Major-3 multiple knife-edge diffraction
 * with flat-rooftop plateau trimming so contiguous roof cells of one urban building
 * are never double-counted as two separate obstacles.
 */
export function deygoutMajor3Diffraction(
  distsM: ArrayLike<number>,
  heightsM: ArrayLike<number>,
  count: number,
  hTxAsl: number,
  hRxAsl: number,
  freqMhz: number,
  kFactor = STANDARD_K_FACTOR,
): number {
  if (count < 3) return 0.0;
  const dTot = distsM[count - 1];
  if (dTot <= 1e-3) return 0.0;

  const lam = C0 / (freqMhz * 1e6);
  const aE = kFactor * EARTH_RADIUS_M;

  const findMaxNu = (i0: number, i1: number, h0: number, h1: number): [number, number] => {
    const dSub = distsM[i1] - distsM[i0];
    if (dSub <= 1e-3 || i1 - i0 < 2) return [-1, -1e18];
    let bestNu = -1e18;
    let bestIdx = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const d1 = distsM[i] - distsM[i0];
      const d2 = distsM[i1] - distsM[i];
      const bulge = (d1 * d2) / (2.0 * aE);
      const hLos = h0 + (h1 - h0) * (d1 / dSub);
      const nu = (heightsM[i] + bulge - hLos) * Math.sqrt((2.0 * dSub) / (lam * d1 * d2));
      if (nu > bestNu) {
        bestNu = nu;
        bestIdx = i;
      }
    }
    return [bestIdx, bestNu];
  };

  const [im, nuM] = findMaxNu(0, count - 1, hTxAsl, hRxAsl);
  if (im < 0 || nuM <= -0.78) return 0.0;

  let totalLoss = knifeEdgeJ(nuM);
  if (nuM <= 0.0) return totalLoss;

  // Trim contiguous rooftop plateau around dominant peak im (tolerates sloped urban streets)
  const hPeak = heightsM[im];
  let leftLim = im;
  while (
    leftLim > 1 &&
    Math.abs(heightsM[leftLim - 1] - heightsM[leftLim]) < 1.5 &&
    heightsM[leftLim - 1] > hPeak - 3.0
  ) {
    leftLim--;
  }
  let rightLim = im;
  while (
    rightLim < count - 2 &&
    Math.abs(heightsM[rightLim + 1] - heightsM[rightLim]) < 1.5 &&
    heightsM[rightLim + 1] > hPeak - 3.0
  ) {
    rightLim++;
  }


  // Secondary obstacle on Tx -> dominant edge sub-path
  if (leftLim >= 2) {
    const [il, nuL] = findMaxNu(0, leftLim, hTxAsl, hPeak);
    if (il > 0 && nuL > -0.78) {
      totalLoss += knifeEdgeJ(nuL);
    }
  }

  // Secondary obstacle on dominant edge -> Rx sub-path
  if (count - 1 - rightLim >= 2) {
    const [ir, nuR] = findMaxNu(rightLim, count - 1, hPeak, hRxAsl);
    if (ir > 0 && nuR > -0.78) {
      totalLoss += knifeEdgeJ(nuR);
    }
  }

  return totalLoss;
}

export function computeDiffractionLossDb(
  model: DiffractionModel,
  distsM: ArrayLike<number>,
  heightsM: ArrayLike<number>,
  count: number,
  hTxAsl: number,
  hRxAsl: number,
  freqMhz: number,
): number {
  if (model === 'deygout') {
    return deygoutMajor3Diffraction(distsM, heightsM, count, hTxAsl, hRxAsl, freqMhz);
  }
  const { lUc, lB } = bullingtonDiffraction(distsM, heightsM, count, hTxAsl, hRxAsl, freqMhz);
  return model === 'bullington_lb' ? lB : lUc;
}

/**
 * Estimates single-slab plane-wave transmission + dielectric attenuation loss (dB)
 * using ITU-R P.2040-4 material parameters for a wall behind the balcony.
 */
export function computeItu2040WallLossDb(
  freqMhz: number,
  material: WallMaterial,
  thicknessM: number,
): number {
  if (material === 'none' || thicknessM <= 0) return 0.0;
  const p = ITU_2040_MATERIALS[material];
  const fGhz = Math.max(0.001, freqMhz / 1000.0);
  const fHz = freqMhz * 1e6;
  const omega = 2.0 * Math.PI * fHz;

  const epsRPrime = p.a * Math.pow(fGhz, p.b);
  const sigma = p.c * Math.pow(fGhz, p.d);
  const epsPrime = epsRPrime * EPS0;

  // Complex wavenumber attenuation constant alpha (Np/m) for conducting dielectric
  const tanDelta = sigma / (omega * epsPrime);
  const alpha =
    omega *
    Math.sqrt((MU0 * epsPrime) / 2.0) *
    Math.sqrt(Math.sqrt(1.0 + tanDelta * tanDelta) - 1.0);
  const absorptionDb = 8.6858896 * alpha * thicknessM;

  // Normal-incidence Fresnel two-interface reflection loss approximation (incoherent)
  const n = Math.sqrt(epsRPrime);
  const refl = ((n - 1.0) / (n + 1.0)) ** 2;
  const reflectionDb = -20.0 * Math.log10(Math.max(1.0 - refl, 0.05));

  return absorptionDb + reflectionDb;
}

export function wattsToDbm(watts: number): number {
  return 10.0 * Math.log10(Math.max(watts, 1e-9) * 1000.0);
}

/**
 * Formats received power (dBm) into standard IARU VHF/UHF S-meter units (S9 = -93 dBm).
 */
export function rxPowerToSMeter(dbm: number): string {
  if (dbm >= -93) {
    const over = Math.round(dbm - -93);
    return over > 0 ? `S9+${over} dB` : 'S9';
  }
  const sUnit = Math.max(0, Math.round(9 + (dbm + 93) / 6));
  return sUnit > 0 ? `S${sUnit}` : 'Below S1';
}

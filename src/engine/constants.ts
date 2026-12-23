import type { WallMaterial } from '../types/rf';

export const C0 = 299_792_458.0; // Speed of light in vacuum (m/s)
export const MU0 = 4.0 * Math.PI * 1e-7; // Vacuum permeability (H/m)
export const EPS0 = 1.0 / (MU0 * C0 * C0); // Vacuum permittivity (F/m)
export const ETA0 = Math.sqrt(MU0 / EPS0); // Intrinsic impedance of free space (~376.7303 Ω)
export const EARTH_RADIUS_M = 6_371_000.0;
export const EARTH_CIRCUMFERENCE_M = 40_075_016.68557849;
export const STANDARD_K_FACTOR = 4.0 / 3.0; // ITU-R P.526 standard atmosphere (a_e ≈ 8495 km)

export const COPPER_CONDUCTIVITY = 5.8e7; // S/m
export const STEEL_CONDUCTIVITY = 1.5e6; // S/m (structural carbon steel / rebar)

/**
 * ITU-R P.2040-4 Table 3 frequency-dependent building material model:
 *   eps_r' = a * f_GHz^b
 *   sigma  = c * f_GHz^d  (S/m)
 * Note: Concrete and brick parameters are officially calibrated for 1–100 GHz (brick 1–40 GHz);
 * sub-1 GHz values represent low-frequency extrapolation for RF estimation.
 */
export interface Itu2040MaterialParams {
  label: string;
  a: number;
  b: number;
  c: number;
  d: number;
  calibratedRangeGhz: string;
}

export const ITU_2040_MATERIALS: Record<Exclude<WallMaterial, 'none'>, Itu2040MaterialParams> = {
  concrete: {
    label: 'Concrete (ITU-R P.2040-4)',
    a: 5.24,
    b: 0,
    c: 0.0462,
    d: 0.7822,
    calibratedRangeGhz: '1–100 GHz',
  },
  brick: {
    label: 'Brick (ITU-R P.2040-4)',
    a: 3.91,
    b: 0,
    c: 0.0238,
    d: 0.16,
    calibratedRangeGhz: '1–40 GHz',
  },
  glass: {
    label: 'Glass (ITU-R P.2040-4)',
    a: 6.31,
    b: 0,
    c: 0.0036,
    d: 1.3394,
    calibratedRangeGhz: '0.1–100 GHz',
  },
  wood: {
    label: 'Wood (ITU-R P.2040-4)',
    a: 1.99,
    b: 0,
    c: 0.0047,
    d: 1.0718,
    calibratedRangeGhz: '0.001–100 GHz',
  },
};

export interface CityPreset {
  id: string;
  name: string;
  txLng: number;
  txLat: number;
  rxLng: number;
  rxLat: number;
  boresightAzimuthDeg: number;
  txHeightAglM: number;
}

export const CITY_PRESETS: CityPreset[] = [
  {
    id: 'istanbul',
    name: 'Istanbul — Bakirkoy',
    txLng: 28.8721,
    txLat: 40.9808,
    rxLng: 28.8815,
    rxLat: 40.9852,
    boresightAzimuthDeg: 65,
    txHeightAglM: 18,
  },
  {
    id: 'manhattan',
    name: 'New York — Lower Manhattan',
    txLng: -74.0066,
    txLat: 40.7135,
    rxLng: -73.9985,
    rxLat: 40.7188,
    boresightAzimuthDeg: 50,
    txHeightAglM: 28,
  },
  {
    id: 'london',
    name: 'London — Canary Wharf',
    txLng: -0.0235,
    txLat: 51.5054,
    rxLng: -0.0118,
    rxLat: 51.5092,
    boresightAzimuthDeg: 70,
    txHeightAglM: 24,
  },
  {
    id: 'zurich',
    name: 'Zurich — City & Lake',
    txLng: 8.5417,
    txLat: 47.3769,
    rxLng: 8.5522,
    rxLat: 47.3702,
    boresightAzimuthDeg: 130,
    txHeightAglM: 16,
  },
];

export const RF_BAND_PRESETS = [
  { label: '2m Amateur FM (145.5 MHz)', freqMhz: 145.5, txPowerW: 5, rxSensitivityDbm: -118 },
  { label: '70cm Amateur FM (435.0 MHz)', freqMhz: 435.0, txPowerW: 5, rxSensitivityDbm: -116 },
  { label: 'PMR446 (446.05 MHz)', freqMhz: 446.05, txPowerW: 0.5, rxSensitivityDbm: -116 },
  { label: 'EU LoRa / Meshtastic (869.5 MHz)', freqMhz: 869.525, txPowerW: 0.5, rxSensitivityDbm: -130 },
  { label: 'US LoRa / Meshtastic (906.8 MHz)', freqMhz: 906.875, txPowerW: 1.0, rxSensitivityDbm: -130 },
] as const;

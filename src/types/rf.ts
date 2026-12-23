export type AntennaType = 'dipole' | 'groundplane' | 'yagi3';
export type DiffractionModel = 'deygout' | 'bullington_lb' | 'bullington_luc';
export type WallMaterial = 'none' | 'concrete' | 'brick' | 'glass' | 'wood';
export type MapStyleId = 'dark' | 'bright' | 'liberty';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface WireSpec {
  id: number;
  role: 'antenna' | 'railing' | 'rebar';
  p1: Vec3;
  p2: Vec3;
  segments: number;
  radiusM: number;
  conductivity: number; // S/m (0 = PEC)
}

export interface WireScene {
  freqMhz: number;
  wires: WireSpec[];
  feedWireId: number;
  feedPosition: 'center' | 'base';
  modeledApertureM: number;
  maxDeltaOverLambda: number;
}

export interface BalconyConfig {
  enabled: boolean;
  /** Positive = antenna outside railing (+X toward street); negative = inside balcony */
  antennaOffsetFromRailingM: number;
  railingWidthM: number;
  railingHeightM: number;
  balusterSpacingM: number;
}

export interface RebarWallConfig {
  enabled: boolean;
  /** Distance behind the railing (X = -balconyDepthM) */
  balconyDepthM: number;
  gridSpacingM: number;
  wallMaterial: WallMaterial;
  wallThicknessM: number;
}

export interface SimulationConfig {
  freqMhz: number;
  txPowerW: number;
  coaxLossDb: number;
  rxGainDbi: number;
  rxHeightAglM: number;
  rxSensitivityDbm: number;
  txLng: number;
  txLat: number;
  txHeightAglM: number;
  rxLng: number;
  rxLat: number;
  /** Compass bearing (deg clockwise from North) that local +X (balcony front) faces */
  boresightAzimuthDeg: number;
  radiusM: number;
  antennaType: AntennaType;
  diffractionModel: DiffractionModel;
  balcony: BalconyConfig;
  rebarWall: RebarWallConfig;
  includeBuildings: boolean;
}

export interface SegmentCurrent {
  p1: Vec3;
  p2: Vec3;
  role: 'antenna' | 'railing' | 'rebar';
  currentMagNorm: number; // 0..1 normalized for 3D coloring
}

export interface MomResult {
  freqMhz: number;
  unknowns: number;
  zRe: number;
  zIm: number;
  gamma: number;
  vswr: number;
  returnLossDb: number;
  mismatchLossDb: number;
  radiationEfficiency: number;
  peakGainDbi: number;
  frontGainDbi: number;
  backGainDbi: number;
  sideGainDbi: number;
  frontToBackDb: number;
  /** 3D gain grid [thetaIdx * nPhi + phiIdx] in dBi */
  nTheta: number;
  nPhi: number;
  gainGridDbi: Float32Array;
  /** Horizontal azimuth cut (theta = 90 deg) in dBi for 2D polar SVG */
  azimuthCutDbi: number[];
  segmentCurrents: SegmentCurrent[];
  solveTimeMs: number;
  necDeck: string;
}

export interface PathProfileSample {
  distM: number;
  terrainM: number;
  buildingM: number;
  totalM: number;
  losM: number;
  fresnel1M: number;
  bulgeM: number;
}

export interface PathProfileResult {
  distanceM: number;
  bearingDeg: number;
  txGroundM: number;
  txAslM: number;
  rxGroundM: number;
  rxAslM: number;
  gainTxDbi: number;
  fsplDb: number;
  diffractionDb: number;
  wallLossDb: number;
  totalPathLossDb: number;
  prxDbm: number;
  sMeter: string;
  samples: PathProfileSample[];
}

export interface CoverageResult {
  width: number;
  height: number;
  /** RGBA pixel buffer transferred from worker */
  rgba: Uint8ClampedArray;
  /** MapLibre ImageSource corners: [TL, TR, BR, BL] as [lng, lat] */
  coordinates: [[number, number], [number, number], [number, number], [number, number]];
  buildingCount: number;
  demTileCount: number;
  mvtTileCount: number;
  buildingsLoaded: boolean;
  terrainLoaded: boolean;
  computeTimeMs: number;
  profile: PathProfileResult;
}

export interface WorkerRequest {
  type: 'RUN_SIMULATION' | 'UPDATE_PROFILE_ONLY';
  requestId: number;
  config: SimulationConfig;
}

export type WorkerResponse =
  | {
      type: 'PROGRESS';
      requestId: number;
      stage: string;
    }
  | {
      type: 'SIMULATION_RESULT';
      requestId: number;
      mom: MomResult;
      coverage: CoverageResult;
    }
  | {
      type: 'PROFILE_RESULT';
      requestId: number;
      profile: PathProfileResult;
    }
  | {
      type: 'ERROR';
      requestId: number;
      message: string;
    };

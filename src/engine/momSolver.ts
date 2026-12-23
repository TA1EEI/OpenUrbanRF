import type { MomResult, SegmentCurrent, WireScene } from '../types/rf';
import { C0, EPS0, ETA0, MU0 } from './constants';
import { exportNecDeck } from './geometry';
import { computeImpedanceMetrics } from './propagation';

const GAUSS2_X = [0.21132486540518713, 0.7886751345948129] as const;
const GAUSS2_W = [0.5, 0.5] as const;
const GAUSS3_X = [0.1127016653792583, 0.5, 0.8872983346207417] as const;
const GAUSS3_W = [0.2777777777777778, 0.4444444444444444, 0.2777777777777778] as const;

interface MeshNode {
  x: number;
  y: number;
  z: number;
  role: 'antenna' | 'railing' | 'rebar';
}

interface MeshSegment {
  wireId: number;
  role: 'antenna' | 'railing' | 'rebar';
  n1: number;
  n2: number;
  p1x: number;
  p1y: number;
  p1z: number;
  p2x: number;
  p2y: number;
  p2z: number;
  dx: number;
  dy: number;
  dz: number;
  len: number;
  rad: number;
  sigma: number;
}

interface BasisHalf {
  segIdx: number;
  nodeIdx: number;
  p0x: number;
  p0y: number;
  p0z: number;
  p1x: number;
  p1y: number;
  p1z: number;
  midX: number;
  midY: number;
  midZ: number;
  dx: number;
  dy: number;
  dz: number;
  len: number;
  rad: number;
  qSign: number; // +1 for incoming half (div = +1/L), -1 for outgoing half (div = -1/L)
  sigma: number;
}

interface RooftopBasis {
  nodeIdx: number;
  a: BasisHalf;
  b: BasisHalf;
}

function exactSingularLineIntegrals(
  ox: number,
  oy: number,
  oz: number,
  p0x: number,
  p0y: number,
  p0z: number,
  p1x: number,
  p1y: number,
  p1z: number,
  L: number,
  a: number,
): [number, number] {
  const ux = (p1x - p0x) / L;
  const uy = (p1y - p0y) / L;
  const uz = (p1z - p0z) / L;

  const rx = ox - p0x;
  const ry = oy - p0y;
  const rz = oz - p0z;

  const proj = rx * ux + ry * uy + rz * uz;
  const px = rx - proj * ux;
  const py = ry - proj * uy;
  const pz = rz - proj * uz;

  const rho2 = px * px + py * py + pz * pz + a * a;
  const rho = Math.sqrt(rho2);

  const u1 = -proj;
  const u2 = L - proj;
  const r1 = Math.sqrt(u1 * u1 + rho2);
  const r2 = Math.sqrt(u2 * u2 + rho2);

  const i0 = Math.asinh(u2 / rho) - Math.asinh(u1 / rho);
  const iu = (r2 - r1 + proj * i0) / L;
  return [i0, iu];
}

function halfPairImpedance(
  hm: BasisHalf,
  hn: BasisHalf,
  k: number,
  omegaMu: number,
  invOmegaEps: number,
): [number, number] {
  const dotDir = hm.dx * hn.dx + hm.dy * hn.dy + hm.dz * hn.dz;
  const Lm = hm.len;
  const Ln = hn.len;
  const an = hn.rad;
  const an2 = an * an;

  const mdx = hm.midX - hn.midX;
  const mdy = hm.midY - hn.midY;
  const mdz = hm.midZ - hn.midZ;
  const dist = Math.sqrt(mdx * mdx + mdy * mdy + mdz * mdz);
  const near = hm.segIdx === hn.segIdx || dist < 2.5 * Math.max(Lm, Ln);

  let iVecRe = 0;
  let iVecIm = 0;
  let iScaRe = 0;
  let iScaIm = 0;
  const inv4Pi = 1.0 / (4.0 * Math.PI);

  if (near) {
    for (let im = 0; im < 3; im++) {
      const gmx = GAUSS3_X[im];
      const wmds = GAUSS3_W[im] * Lm;
      const pmx = hm.p0x + gmx * (hm.p1x - hm.p0x);
      const pmy = hm.p0y + gmx * (hm.p1y - hm.p0y);
      const pmz = hm.p0z + gmx * (hm.p1z - hm.p0z);

      const [i0Sing, itSing] = exactSingularLineIntegrals(
        pmx,
        pmy,
        pmz,
        hn.p0x,
        hn.p0y,
        hn.p0z,
        hn.p1x,
        hn.p1y,
        hn.p1z,
        Ln,
        an,
      );

      let i0SmRe = 0;
      let i0SmIm = 0;
      let itSmRe = 0;
      let itSmIm = 0;

      for (let jn = 0; jn < 3; jn++) {
        const gnx = GAUSS3_X[jn];
        const wnds = GAUSS3_W[jn] * Ln;
        const pnx = hn.p0x + gnx * (hn.p1x - hn.p0x);
        const pny = hn.p0y + gnx * (hn.p1y - hn.p0y);
        const pnz = hn.p0z + gnx * (hn.p1z - hn.p0z);

        const ddx = pmx - pnx;
        const ddy = pmy - pny;
        const ddz = pmz - pnz;
        const R = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz + an2);
        const kR = k * R;
        const gRe = (Math.cos(kR) - 1.0) / R;
        const gIm = -Math.sin(kR) / R;

        i0SmRe += gRe * wnds;
        i0SmIm += gIm * wnds;
        itSmRe += gnx * gRe * wnds;
        itSmIm += gnx * gIm * wnds;
      }

      iScaRe += wmds * (i0Sing + i0SmRe) * inv4Pi;
      iScaIm += wmds * i0SmIm * inv4Pi;
      iVecRe += wmds * gmx * (itSing + itSmRe) * inv4Pi;
      iVecIm += wmds * gmx * itSmIm * inv4Pi;
    }
  } else {
    for (let im = 0; im < 2; im++) {
      const gmx = GAUSS2_X[im];
      const wmds = GAUSS2_W[im] * Lm;
      const pmx = hm.p0x + gmx * (hm.p1x - hm.p0x);
      const pmy = hm.p0y + gmx * (hm.p1y - hm.p0y);
      const pmz = hm.p0z + gmx * (hm.p1z - hm.p0z);

      for (let jn = 0; jn < 2; jn++) {
        const gnx = GAUSS2_X[jn];
        const wnds = GAUSS2_W[jn] * Ln;
        const pnx = hn.p0x + gnx * (hn.p1x - hn.p0x);
        const pny = hn.p0y + gnx * (hn.p1y - hn.p0y);
        const pnz = hn.p0z + gnx * (hn.p1z - hn.p0z);

        const ddx = pmx - pnx;
        const ddy = pmy - pny;
        const ddz = pmz - pnz;
        const R = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz + an2);
        const kR = k * R;
        const scale = inv4Pi / R;
        const gRe = Math.cos(kR) * scale;
        const gIm = -Math.sin(kR) * scale;
        const ww = wmds * wnds;
        const wwg = ww * gmx * gnx;

        iScaRe += ww * gRe;
        iScaIm += ww * gIm;
        iVecRe += wwg * gRe;
        iVecIm += wwg * gIm;
      }
    }
  }

  // Z_ind = j * omega * mu0 * dotDir * I_vec
  const cInd = omegaMu * dotDir;
  const zIndRe = -cInd * iVecIm;
  const zIndIm = cInd * iVecRe;

  // Z_cap = (-j / (omega * eps0)) * (qm/Lm) * (qn/Ln) * I_sca
  const cCap = invOmegaEps * (hm.qSign / Lm) * (hn.qSign / Ln);
  const zCapRe = cCap * iScaIm;
  const zCapIm = -cCap * iScaRe;

  return [zIndRe + zCapRe, zIndIm + zCapIm];
}

/**
 * Solves complex dense linear system Z * I = V via Gaussian elimination with partial pivoting.
 */
function solveComplexLinearSystem(
  n: number,
  aRe: Float64Array,
  aIm: Float64Array,
  bRe: Float64Array,
  bIm: Float64Array,
): [Float64Array, Float64Array] {
  const mRe = new Float64Array(aRe);
  const mIm = new Float64Array(aIm);
  const rRe = new Float64Array(bRe);
  const rIm = new Float64Array(bIm);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxMag2 = -1;
    for (let row = col; row < n; row++) {
      const idx = row * n + col;
      const mag2 = mRe[idx] * mRe[idx] + mIm[idx] * mIm[idx];
      if (mag2 > maxMag2) {
        maxMag2 = mag2;
        pivotRow = row;
      }
    }

    if (pivotRow !== col) {
      for (let j = col; j < n; j++) {
        const i1 = col * n + j;
        const i2 = pivotRow * n + j;
        const tRe = mRe[i1];
        const tIm = mIm[i1];
        mRe[i1] = mRe[i2];
        mIm[i1] = mIm[i2];
        mRe[i2] = tRe;
        mIm[i2] = tIm;
      }
      const tbRe = rRe[col];
      const tbIm = rIm[col];
      rRe[col] = rRe[pivotRow];
      rIm[col] = rIm[pivotRow];
      rRe[pivotRow] = tbRe;
      rIm[pivotRow] = tbIm;
    }

    const pIdx = col * n + col;
    const pRe = mRe[pIdx];
    const pIm = mIm[pIdx];
    const pMag2 = pRe * pRe + pIm * pIm;
    if (pMag2 < 1e-30) continue;
    const invPMag2 = 1.0 / pMag2;

    for (let row = col + 1; row < n; row++) {
      const eIdx = row * n + col;
      const eRe = mRe[eIdx];
      const eIm = mIm[eIdx];
      if (eRe === 0 && eIm === 0) continue;

      const fRe = (eRe * pRe + eIm * pIm) * invPMag2;
      const fIm = (eIm * pRe - eRe * pIm) * invPMag2;
      mRe[eIdx] = 0;
      mIm[eIdx] = 0;

      const rowOff = row * n;
      const colOff = col * n;
      for (let j = col + 1; j < n; j++) {
        const cRe = mRe[colOff + j];
        const cIm = mIm[colOff + j];
        mRe[rowOff + j] -= fRe * cRe - fIm * cIm;
        mIm[rowOff + j] -= fRe * cIm + fIm * cRe;
      }
      rRe[row] -= fRe * rRe[col] - fIm * rIm[col];
      rIm[row] -= fRe * rIm[col] + fIm * rRe[col];
    }
  }

  const xRe = new Float64Array(n);
  const xIm = new Float64Array(n);

  for (let row = n - 1; row >= 0; row--) {
    let sRe = rRe[row];
    let sIm = rIm[row];
    const rowOff = row * n;
    for (let j = row + 1; j < n; j++) {
      const cRe = mRe[rowOff + j];
      const cIm = mIm[rowOff + j];
      sRe -= cRe * xRe[j] - cIm * xIm[j];
      sIm -= cRe * xIm[j] + cIm * xRe[j];
    }
    const pRe = mRe[rowOff + row];
    const pIm = mIm[rowOff + row];
    const pMag2 = pRe * pRe + pIm * pIm;
    if (pMag2 > 1e-30) {
      xRe[row] = (sRe * pRe + sIm * pIm) / pMag2;
      xIm[row] = (sIm * pRe - sRe * pIm) / pMag2;
    }
  }

  return [xRe, xIm];
}

function makeBasisHalf(
  seg: MeshSegment,
  segIdx: number,
  nodeIdx: number,
  endType: 1 | -1,
  isIncoming: boolean,
): BasisHalf {
  const p1x = endType === 1 ? seg.p2x : seg.p1x;
  const p1y = endType === 1 ? seg.p2y : seg.p1y;
  const p1z = endType === 1 ? seg.p2z : seg.p1z;
  const p0x = endType === 1 ? seg.p1x : seg.p2x;
  const p0y = endType === 1 ? seg.p1y : seg.p2y;
  const p0z = endType === 1 ? seg.p1z : seg.p2z;

  const sign = isIncoming ? (endType === 1 ? 1 : -1) : endType === -1 ? 1 : -1;
  return {
    segIdx,
    nodeIdx,
    p0x,
    p0y,
    p0z,
    p1x,
    p1y,
    p1z,
    midX: 0.5 * (p0x + p1x),
    midY: 0.5 * (p0y + p1y),
    midZ: 0.5 * (p0z + p1z),
    dx: sign * seg.dx,
    dy: sign * seg.dy,
    dz: sign * seg.dz,
    len: seg.len,
    rad: seg.rad,
    qSign: isIncoming ? 1.0 : -1.0,
    sigma: seg.sigma,
  };
}

/**
 * Pure-TypeScript 1D-RWG Thin-Wire Method of Moments (EFIE) Solver.
 */
export function solveMom(scene: WireScene): MomResult {
  const t0 = performance.now();
  const freqHz = scene.freqMhz * 1e6;
  const omega = 2.0 * Math.PI * freqHz;
  const k = omega / C0;
  const omegaMu = omega * MU0;
  const invOmegaEps = 1.0 / (omega * EPS0);

  // 1. Build merged node mesh (merging strictly within the same physical structure role)
  const nodes: MeshNode[] = [];
  const tol = 1e-5;
  const getNode = (x: number, y: number, z: number, role: MeshNode['role']): number => {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.role === role && Math.hypot(n.x - x, n.y - y, n.z - z) < tol) return i;
    }
    nodes.push({ x, y, z, role });
    return nodes.length - 1;
  };

  const segs: MeshSegment[] = [];
  for (const w of scene.wires) {
    for (let s = 0; s < w.segments; s++) {
      const t1 = s / w.segments;
      const t2 = (s + 1) / w.segments;
      const p1x = w.p1.x + (w.p2.x - w.p1.x) * t1;
      const p1y = w.p1.y + (w.p2.y - w.p1.y) * t1;
      const p1z = w.p1.z + (w.p2.z - w.p1.z) * t1;
      const p2x = w.p1.x + (w.p2.x - w.p1.x) * t2;
      const p2y = w.p1.y + (w.p2.y - w.p1.y) * t2;
      const p2z = w.p1.z + (w.p2.z - w.p1.z) * t2;

      const n1 = getNode(p1x, p1y, p1z, w.role);
      const n2 = getNode(p2x, p2y, p2z, w.role);
      const vx = p2x - p1x;
      const vy = p2y - p1y;
      const vz = p2z - p1z;
      const len = Math.hypot(vx, vy, vz);

      segs.push({
        wireId: w.id,
        role: w.role,
        n1,
        n2,
        p1x,
        p1y,
        p1z,
        p2x,
        p2y,
        p2z,
        dx: vx / len,
        dy: vy / len,
        dz: vz / len,
        len,
        rad: w.radiusM,
        sigma: w.conductivity,
      });
    }
  }

  // 2. Build junction-aware rooftop basis functions (k-1 independent bases at degree-k node)
  const nodeInc: Array<Array<{ segIdx: number; endType: 1 | -1 }>> = Array.from(
    { length: nodes.length },
    () => [],
  );
  for (let si = 0; si < segs.length; si++) {
    nodeInc[segs[si].n1].push({ segIdx: si, endType: -1 });
    nodeInc[segs[si].n2].push({ segIdx: si, endType: 1 });
  }

  const bases: RooftopBasis[] = [];
  for (let ni = 0; ni < nodeInc.length; ni++) {
    const inc = nodeInc[ni];
    if (inc.length < 2) continue;
    const first = inc[0];
    const halfA = makeBasisHalf(segs[first.segIdx], first.segIdx, ni, first.endType, true);
    for (let m = 1; m < inc.length; m++) {
      const other = inc[m];
      const halfB = makeBasisHalf(segs[other.segIdx], other.segIdx, ni, other.endType, false);
      bases.push({ nodeIdx: ni, a: halfA, b: halfB });
    }
  }

  const N = bases.length;
  const zRe = new Float64Array(N * N);
  const zIm = new Float64Array(N * N);

  // 3. Assemble symmetric MoM impedance matrix Z
  for (let m = 0; m < N; m++) {
    const bm = bases[m];
    for (let n = m; n < N; n++) {
      const bn = bases[n];
      const [r1, i1] = halfPairImpedance(bm.a, bn.a, k, omegaMu, invOmegaEps);
      const [r2, i2] = halfPairImpedance(bm.a, bn.b, k, omegaMu, invOmegaEps);
      const [r3, i3] = halfPairImpedance(bm.b, bn.a, k, omegaMu, invOmegaEps);
      const [r4, i4] = halfPairImpedance(bm.b, bn.b, k, omegaMu, invOmegaEps);

      const totRe = r1 + r2 + r3 + r4;
      const totIm = i1 + i2 + i3 + i4;
      zRe[m * N + n] = totRe;
      zIm[m * N + n] = totIm;
      if (m !== n) {
        zRe[n * N + m] = totRe;
        zIm[n * N + m] = totIm;
      }
    }
  }

  // 4. Add skin-effect finite conductivity surface impedance loading
  const segBases: Array<Array<{ basisIdx: number; half: BasisHalf }>> = Array.from(
    { length: segs.length },
    () => [],
  );
  for (let m = 0; m < N; m++) {
    segBases[bases[m].a.segIdx].push({ basisIdx: m, half: bases[m].a });
    segBases[bases[m].b.segIdx].push({ basisIdx: m, half: bases[m].b });
  }

  for (let si = 0; si < segs.length; si++) {
    const seg = segs[si];
    if (seg.sigma <= 0) continue;
    const delta = Math.sqrt(2.0 / (omega * MU0 * seg.sigma));
    const rDc = 1.0 / (Math.PI * seg.rad * seg.rad * seg.sigma);
    const rfCoeff = 1.0 / (2.0 * Math.PI * seg.rad * seg.sigma * delta);
    const zsRe = Math.max(rfCoeff, rDc);
    const zsIm = rfCoeff;

    const list = segBases[si];
    for (let i = 0; i < list.length; i++) {
      const hi = list[i];
      for (let j = 0; j < list.length; j++) {
        const hj = list[j];
        const dot = hi.half.dx * hj.half.dx + hi.half.dy * hj.half.dy + hi.half.dz * hj.half.dz;
        const sameNode = hi.half.nodeIdx === hj.half.nodeIdx;
        const weight = (sameNode ? seg.len / 3.0 : seg.len / 6.0) * dot;
        const idx = hi.basisIdx * N + hj.basisIdx;
        zRe[idx] += weight * zsRe;
        zIm[idx] += weight * zsIm;
      }
    }
  }

  // 5. Delta-gap voltage excitation (1 V) on feed wire
  const feedCandidates: number[] = [];
  for (let i = 0; i < N; i++) {
    const sa = segs[bases[i].a.segIdx];
    const sb = segs[bases[i].b.segIdx];
    if (sa.wireId === scene.feedWireId && sb.wireId === scene.feedWireId) {
      feedCandidates.push(i);
    }
  }
  const feedIdx =
    feedCandidates.length > 0
      ? scene.feedPosition === 'base'
        ? feedCandidates[0]
        : feedCandidates[Math.floor(feedCandidates.length / 2)]
      : 0;

  const vRe = new Float64Array(N);
  const vIm = new Float64Array(N);
  vRe[feedIdx] = 1.0;

  const [iRe, iIm] = solveComplexLinearSystem(N, zRe, zIm, vRe, vIm);

  // Input impedance Z_in = 1 / I[feedIdx], P_in = 0.5 * Re(V * conj(I))
  const iFeedRe = iRe[feedIdx];
  const iFeedIm = iIm[feedIdx];
  const iFeedMag2 = Math.max(iFeedRe * iFeedRe + iFeedIm * iFeedIm, 1e-30);
  const zInRe = iFeedRe / iFeedMag2;
  const zInIm = -iFeedIm / iFeedMag2;
  const pIn = Math.max(0.5 * iFeedRe, 1e-18);

  const metrics = computeImpedanceMetrics(zInRe, zInIm, 50.0);

  // 6. Precompute elementary dipole moments per half-basis for fast 3D far-field evaluation
  const M = 2 * N;
  const momXRe = new Float64Array(M);
  const momXIm = new Float64Array(M);
  const momYRe = new Float64Array(M);
  const momYIm = new Float64Array(M);
  const momZRe = new Float64Array(M);
  const momZIm = new Float64Array(M);
  const cX = new Float64Array(M);
  const cY = new Float64Array(M);
  const cZ = new Float64Array(M);

  const segCurrentAccumRe = new Float64Array(segs.length);
  const segCurrentAccumIm = new Float64Array(segs.length);

  for (let m = 0; m < N; m++) {
    const ir = iRe[m];
    const ii = iIm[m];
    const halves: [BasisHalf, BasisHalf] = [bases[m].a, bases[m].b];
    for (let hIdx = 0; hIdx < 2; hIdx++) {
      const h = halves[hIdx];
      const slot = 2 * m + hIdx;
      const halfL = 0.5 * h.len;
      momXRe[slot] = ir * halfL * h.dx;
      momXIm[slot] = ii * halfL * h.dx;
      momYRe[slot] = ir * halfL * h.dy;
      momYIm[slot] = ii * halfL * h.dy;
      momZRe[slot] = ir * halfL * h.dz;
      momZIm[slot] = ii * halfL * h.dz;

      // Exact centroid of linear basis t on [p0, p1] is p0 + (2/3)*(p1 - p0)
      cX[slot] = h.p0x + (2.0 / 3.0) * (h.p1x - h.p0x);
      cY[slot] = h.p0y + (2.0 / 3.0) * (h.p1y - h.p0y);
      cZ[slot] = h.p0z + (2.0 / 3.0) * (h.p1z - h.p0z);

      const segDirSign =
        h.dx * segs[h.segIdx].dx + h.dy * segs[h.segIdx].dy + h.dz * segs[h.segIdx].dz;
      segCurrentAccumRe[h.segIdx] += 0.5 * ir * segDirSign;
      segCurrentAccumIm[h.segIdx] += 0.5 * ii * segDirSign;
    }
  }

  // 7. Compute 3D IEEE gain grid G(theta, phi) on 5-deg resolution (37 x 72)
  const nTheta = 37;
  const nPhi = 72;
  const gainGridDbi = new Float32Array(nTheta * nPhi);
  const radCoeff = (ETA0 * k * k) / (32.0 * Math.PI * Math.PI);
  const dThetaRad = (5.0 * Math.PI) / 180.0;
  const dPhiRad = (5.0 * Math.PI) / 180.0;

  let pRad = 0;
  let peakGainDbi = -99;

  for (let it = 0; it < nTheta; it++) {
    const theta = it * dThetaRad;
    const st = Math.sin(theta);
    const ct = Math.cos(theta);
    const thetaTrapWeight = it === 0 || it === nTheta - 1 ? 0.5 : 1.0;

    for (let ip = 0; ip < nPhi; ip++) {
      const phi = ip * dPhiRad;
      const sp = Math.sin(phi);
      const cp = Math.cos(phi);

      const rx = st * cp;
      const ry = st * sp;
      const rz = ct;
      const thx = ct * cp;
      const thy = ct * sp;
      const thz = -st;
      const phx = -sp;
      const phy = cp;

      let nxRe = 0;
      let nxIm = 0;
      let nyRe = 0;
      let nyIm = 0;
      let nzRe = 0;
      let nzIm = 0;

      for (let s = 0; s < M; s++) {
        const phase = k * (rx * cX[s] + ry * cY[s] + rz * cZ[s]);
        const cP = Math.cos(phase);
        const sP = Math.sin(phase);

        nxRe += momXRe[s] * cP - momXIm[s] * sP;
        nxIm += momXRe[s] * sP + momXIm[s] * cP;
        nyRe += momYRe[s] * cP - momYIm[s] * sP;
        nyIm += momYRe[s] * sP + momYIm[s] * cP;
        nzRe += momZRe[s] * cP - momZIm[s] * sP;
        nzIm += momZRe[s] * sP + momZIm[s] * cP;
      }

      const nthRe = nxRe * thx + nyRe * thy + nzRe * thz;
      const nthIm = nxIm * thx + nyIm * thy + nzIm * thz;
      const nphRe = nxRe * phx + nyRe * phy;
      const nphIm = nxIm * phx + nyIm * phy;

      const uVal = radCoeff * (nthRe * nthRe + nthIm * nthIm + nphRe * nphRe + nphIm * nphIm);
      pRad += uVal * st * thetaTrapWeight * dThetaRad * dPhiRad;

      const gLin = (4.0 * Math.PI * uVal) / pIn;
      const gDb = 10.0 * Math.log10(Math.max(gLin, 1e-6));
      gainGridDbi[it * nPhi + ip] = gDb;
      if (gDb > peakGainDbi) peakGainDbi = gDb;
    }
  }

  // Horizon slice (theta = 90 deg -> index 18)
  const horizonRow = 18 * nPhi;
  const azimuthCutDbi: number[] = [];
  for (let ip = 0; ip < nPhi; ip++) {
    azimuthCutDbi.push(gainGridDbi[horizonRow + ip]);
  }

  const frontGainDbi = gainGridDbi[horizonRow + 0]; // phi = 0 (+X)
  const backGainDbi = gainGridDbi[horizonRow + 36]; // phi = 180 (-X)
  const sideGainDbi = gainGridDbi[horizonRow + 18]; // phi = 90 (+Y)
  const frontToBackDb = frontGainDbi - backGainDbi;
  const radiationEfficiency = Math.min(1.0, Math.max(0.0, pRad / pIn));

  // Build normalized segment currents for 3D Three.js visualization
  let maxCurr = 1e-12;
  const currMags = new Float64Array(segs.length);
  for (let i = 0; i < segs.length; i++) {
    const mag = Math.hypot(segCurrentAccumRe[i], segCurrentAccumIm[i]);
    currMags[i] = mag;
    if (mag > maxCurr) maxCurr = mag;
  }

  const segmentCurrents: SegmentCurrent[] = segs.map((s, idx) => ({
    p1: { x: s.p1x, y: s.p1y, z: s.p1z },
    p2: { x: s.p2x, y: s.p2y, z: s.p2z },
    role: s.role,
    currentMagNorm: currMags[idx] / maxCurr,
  }));

  return {
    freqMhz: scene.freqMhz,
    unknowns: N,
    zRe: zInRe,
    zIm: zInIm,
    gamma: metrics.gamma,
    vswr: metrics.vswr,
    returnLossDb: metrics.returnLossDb,
    mismatchLossDb: metrics.mismatchLossDb,
    radiationEfficiency,
    peakGainDbi,
    frontGainDbi,
    backGainDbi,
    sideGainDbi,
    frontToBackDb,
    nTheta,
    nPhi,
    gainGridDbi,
    azimuthCutDbi,
    segmentCurrents,
    solveTimeMs: performance.now() - t0,
    necDeck: exportNecDeck(scene),
  };
}

/**
 * Bilinearly samples the solved 3D MoM IEEE gain pattern G(thetaDeg, phiDeg) in dBi.
 */
export function samplePatternGainDbi(
  mom: Pick<MomResult, 'nTheta' | 'nPhi' | 'gainGridDbi'>,
  thetaDeg: number,
  phiDeg: number,
): number {
  const tClamped = Math.max(0, Math.min(180, thetaDeg));
  const pWrapped = ((phiDeg % 360) + 360) % 360;

  const ft = (tClamped / 180) * (mom.nTheta - 1);
  const fp = (pWrapped / 360) * mom.nPhi;

  const it0 = Math.min(mom.nTheta - 2, Math.floor(ft));
  const it1 = it0 + 1;
  const wt = ft - it0;

  const ip0 = Math.floor(fp) % mom.nPhi;
  const ip1 = (ip0 + 1) % mom.nPhi;
  const wp = fp - Math.floor(fp);

  const g00 = mom.gainGridDbi[it0 * mom.nPhi + ip0];
  const g01 = mom.gainGridDbi[it0 * mom.nPhi + ip1];
  const g10 = mom.gainGridDbi[it1 * mom.nPhi + ip0];
  const g11 = mom.gainGridDbi[it1 * mom.nPhi + ip1];

  const g0 = g00 * (1 - wp) + g01 * wp;
  const g1 = g10 * (1 - wp) + g11 * wp;
  return g0 * (1 - wt) + g1 * wt;
}

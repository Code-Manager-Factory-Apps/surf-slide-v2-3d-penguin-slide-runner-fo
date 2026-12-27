import * as THREE from 'three';
import { TRACK } from '../../shared/constants.js';

const DEG = Math.PI / 180;
const PITCH = TRACK.BASE_PITCH_DEG * DEG;
const FORK_REACH = TRACK.MAX_FORK_OFFSET;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => {
  t = clamp(t, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const smoothDerivative = (t) => {
  if (t <= 0 || t >= 1) return 0;
  return 30 * t * t * (t - 1) * (t - 1);
};

/** Bowl profile used by the mesh builder and by lateral player placement. */
export function getPipeOffset(u, halfWidth = TRACK.HALF_WIDTH) {
  const width = Math.max(0.001, Math.abs(halfWidth));
  const x = clamp(u / width, -1, 1);
  const magnitude = Math.abs(x);
  // The center is the low point; the smooth bowl eases into its raised lips.
  const yLift = 0.34 * x * x + 0.16 * x * x * x * x;
  const dyDx = (0.68 * x + 0.64 * x * x * x) / width;
  return { yLift, bankAngle: Math.atan(dyDx) };
}

function makeSegment(index, type, sStart, sEnd, extra = {}) {
  return {
    index,
    id: `${type}${type === 'fork' || type === 'glider' ? index : ''}`,
    type,
    kind: type,
    sStart,
    sEnd,
    length: sEnd - sStart,
    ...extra,
  };
}

/** Parametric, deterministic course model. Distances are world metres. */
export class TrackModel {
  constructor(seed = 1) {
    this.reset(seed);
  }

  reset(seed = 1) {
    this.seed = Number.isFinite(seed) ? seed : 1;
    this.segments = [];
    this._generatedTo = 0;
    this._cycle = 0;
    this._appendAuthoredOpening();
    this._generatedTo = 370;
  }

  _appendAuthoredOpening() {
    this.segments.push(makeSegment(0, 'curve', 0, 62, { curve: 1 }));
    this.segments.push(makeSegment(1, 'fork', 62, 174, {
      forkIndex: 0, sSplit: 86, sRejoin: 162, riskArm: 'right',
      telegraphStart: 68, maxOffset: FORK_REACH,
    }));
    this.segments.push(makeSegment(2, 'curve', 174, 232, { curve: -1 }));
    this.segments.push(makeSegment(3, 'glider', 232, 370, {
      gliderIndex: 0, sStart: 232, sRampEnd: 250, sGapEnd: 346, sEnd: 370,
      gapLength: 96, landingHalfWidth: TRACK.LANDING_HALF_WIDTH,
    }));
  }

  ensureGeneratedTo(sMax) {
    if (!Number.isFinite(sMax) || sMax <= this._generatedTo) return this.segments;
    // Repeat complete four-piece course cycles beyond the guaranteed opening so
    // incremental extensions never restart mid-cycle or displace forks and gaps.
    while (this._generatedTo < sMax) {
      const cycle = this._cycle;
      const base = 370 + cycle * 366;
      const defs = [
        ['curve', 58, { curve: cycle % 2 ? -1 : 1 }],
        ['fork', 112, { forkIndex: cycle + 1, sSplit: base + 82, sRejoin: base + 158,
          riskArm: cycle % 2 ? 'left' : 'right', telegraphStart: base + 64, maxOffset: FORK_REACH }],
        ['curve', 58, { curve: cycle % 2 ? 1 : -1 }],
        ['glider', 138, { gliderIndex: cycle + 1, sStart: base + 228,
          sRampEnd: base + 246, sGapEnd: base + 342, sEnd: base + 366,
          gapLength: 96, landingHalfWidth: TRACK.LANDING_HALF_WIDTH }],
      ];
      let start = base;
      for (const [type, length, extra] of defs) {
        const segment = makeSegment(this.segments.length, type, start, start + length, extra);
        // Absolute anchors preserve the published pacing despite floating-point accumulation.
        segment.sStart = start;
        segment.sEnd = start + length;
        segment.length = length;
        this.segments.push(segment);
        start += length;
      }
      this._cycle += 1;
      this._generatedTo = start;
    }
    return this.segments;
  }

  getSegmentAt(s) {
    if (!Number.isFinite(s)) s = 0;
    this.ensureGeneratedTo(Math.max(0, s) + 1);
    let lo = 0;
    let hi = this.segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (s < this.segments[mid].sEnd) hi = mid;
      else lo = mid + 1;
    }
    return this.segments[lo];
  }

  getSegmentsInRange(sMin, sMax) {
    if (sMax < sMin) [sMin, sMax] = [sMax, sMin];
    this.ensureGeneratedTo(sMax + 1);
    return this.segments.filter((segment) => segment.sEnd >= sMin && segment.sStart <= sMax);
  }

  getDebugTarget(target, currentS = 0) {
    this.ensureGeneratedTo(Math.max(370, currentS + 1));
    let segment;
    if (target === 'glider') {
      segment = this.segments.find((item) => item.type === 'glider' && item.sEnd > currentS)
        || this.segments.findLast((item) => item.type === 'glider');
      return { s: segment.sStart, u: 0, arm: 'center', segment };
    }
    const index = Math.max(0, Math.floor(Number(target) || 0));
    segment = this.segments.find((item) => item.type === 'fork' && item.forkIndex === index);
    if (!segment) {
      this.ensureGeneratedTo(370 + (index + 2) * 366);
      segment = this.segments.find((item) => item.type === 'fork' && item.forkIndex === index);
    }
    if (!segment) segment = this.segments.find((item) => item.type === 'fork');
    return { s: segment.sSplit - 12, u: 0, arm: 'center', segment };
  }

  _centerline(s) {
    const seg = this.getSegmentAt(s);
    const t = clamp((s - seg.sStart) / Math.max(0.001, seg.length), 0, 1);
    // Side-to-side bends have flat tangents at each authored segment boundary.
    const sign = seg.curve || 0;
    const x = sign * 2.8 * (1 - Math.cos(Math.PI * 2 * t)) * 0.5;
    const y = -Math.sin(PITCH) * s;
    const z = -Math.cos(PITCH) * s;
    return new THREE.Vector3(x, y, z);
  }

  _branchOffset(s, segment, arm) {
    if (segment.type !== 'fork' || (arm !== 'left' && arm !== 'right')) return 0;
    const { sSplit, sRejoin } = segment;
    const side = arm === 'right' ? 1 : -1;
    if (s <= sSplit || s >= sRejoin) return 0;
    const t = clamp((s - sSplit) / (sRejoin - sSplit), 0, 1);
    return side * segment.maxOffset * Math.sin(Math.PI * t) ** 2;
  }

  _surfaceInfo(s, segment) {
    if (segment.type !== 'glider') {
      let halfWidth = TRACK.HALF_WIDTH;
      if (segment.type === 'fork' && s > segment.telegraphStart && s < segment.sSplit) {
        halfWidth += 0.55 * smooth((s - segment.telegraphStart) / (segment.sSplit - segment.telegraphStart));
      }
      return { surfaceType: 'slide', halfWidth, lift: 0 };
    }
    if (s < segment.sRampEnd) {
      const t = clamp((s - segment.sStart) / (segment.sRampEnd - segment.sStart), 0, 1);
      return { surfaceType: 'ramp', halfWidth: TRACK.HALF_WIDTH, lift: 0.9 * smooth(t) };
    }
    if (s < segment.sGapEnd) {
      const t = (s - segment.sRampEnd) / (segment.sGapEnd - segment.sRampEnd);
      // Smooth parabolic-like glide arc, with zero added height and slope at both ends.
      return { surfaceType: 'gap', halfWidth: TRACK.HALF_WIDTH, lift: 0.9 + 7.5 * Math.sin(Math.PI * t) ** 2 };
    }
    const t = smooth((s - segment.sGapEnd) / (segment.sEnd - segment.sGapEnd));
    return {
      surfaceType: 'landing',
      halfWidth: TRACK.LANDING_HALF_WIDTH + (TRACK.HALF_WIDTH - TRACK.LANDING_HALF_WIDTH) * t,
      lift: 0.9 * (1 - t),
    };
  }

  sample(s, arm = 'center', u = 0) {
    if (!Number.isFinite(s)) s = 0;
    s = Math.max(0, s);
    const segment = this.getSegmentAt(s);
    const surface = this._surfaceInfo(s, segment);
    const offset = this._branchOffset(s, segment, arm);
    const base = this._centerline(s);
    const beforeS = Math.max(0, s - 0.05);
    const afterS = s + 0.05;
    const before = this._centerline(beforeS);
    const after = this._centerline(afterS);
    const baseTangent = after.sub(before).normalize();
    const right = new THREE.Vector3(1, 0, 0).addScaledVector(baseTangent, -baseTangent.x).normalize();
    const armSlope = (this._branchOffset(afterS, segment, arm) - this._branchOffset(beforeS, segment, arm)) / (afterS - beforeS);
    const liftBefore = this._surfaceInfo(beforeS, segment).lift;
    const liftAfter = this._surfaceInfo(afterS, segment).lift;
    const tangent = baseTangent.clone().addScaledVector(right, armSlope)
      .add(new THREE.Vector3(0, (liftAfter - liftBefore) / (afterS - beforeS), 0)).normalize();
    const finalRight = new THREE.Vector3(1, 0, 0).addScaledVector(tangent, -tangent.x).normalize();
    const up = new THREE.Vector3().crossVectors(finalRight, tangent).normalize();
    if (up.y < 0) up.negate();
    const pos = base.addScaledVector(finalRight, offset).addScaledVector(up, surface.lift);
    const halfWidth = surface.halfWidth;
    const pipe = surface.surfaceType === 'gap'
      ? { yLift: 0, bankAngle: 0 }
      : getPipeOffset(Number.isFinite(u) ? u : 0, halfWidth);
    return {
      s, pos, tangent, right: finalRight, up, halfWidth, surfaceType: surface.surfaceType,
      bankAngle: Number.isFinite(pipe.bankAngle) ? pipe.bankAngle : 0,
      segment,
      forkArm: segment.type === 'fork' && (arm === 'left' || arm === 'right') ? arm : 'center',
      armOffset: offset,
    };
  }
}

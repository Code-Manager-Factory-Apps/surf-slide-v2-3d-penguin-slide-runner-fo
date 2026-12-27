import * as THREE from 'three';
import { COLORS, TRACK } from '../../shared/constants.js';
import { getPipeOffset } from './trackModel.js';

const CHUNK = 28;
const KEEP_BEHIND = 38;
const KEEP_AHEAD = 182;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function makeIceTexture(risk = false, landing = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, risk ? '#d9fff0' : '#c9f7ff');
  gradient.addColorStop(0.48, risk ? '#52dfc4' : '#48c9f5');
  gradient.addColorStop(1, risk ? '#ffe4a0' : '#1185d5');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  if (landing) {
    for (let x = -256; x < 512; x += 38) {
      ctx.beginPath();
      ctx.moveTo(x, 0); ctx.lineTo(x + 24, 0); ctx.lineTo(x + 256, 256); ctx.lineTo(x + 232, 256);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,255,255,.29)'; ctx.fill();
    }
  } else {
    for (let row = -64; row < 320; row += 64) {
      ctx.beginPath();
      ctx.moveTo(32, row + 12); ctx.lineTo(128, row + 52); ctx.lineTo(224, row + 12);
      ctx.strokeStyle = risk ? 'rgba(255,238,183,.68)' : 'rgba(230,255,255,.72)';
      ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(45, row + 17); ctx.lineTo(128, row + 49); ctx.lineTo(211, row + 17);
      ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2; ctx.stroke();
    }
  }
  for (let i = 0; i < 90; i++) {
    const x = (i * 73) % 256, y = (i * 137) % 256;
    ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.fillRect(x, y, 2, 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1.35, 1);
  texture.anisotropy = 4;
  return texture;
}

function surfaceGeometry(model, s0, s1, arm, widthScale = 1, rows = 15) {
  const cols = 32;
  const positions = [], uvs = [], indices = [];
  for (let i = 0; i <= rows; i++) {
    const s = THREE.MathUtils.lerp(s0, s1, i / rows);
    const frame = model.sample(s, arm);
    for (let j = 0; j <= cols; j++) {
      const u = THREE.MathUtils.lerp(-frame.halfWidth * widthScale, frame.halfWidth * widthScale, j / cols);
      const pipe = getPipeOffset(u, frame.halfWidth);
      const p = frame.pos.clone().addScaledVector(frame.right, u).addScaledVector(frame.up, pipe.yLift);
      positions.push(p.x, p.y, p.z);
      uvs.push(j / cols, i / rows * (s1 - s0) / 12);
      if (i < rows && j < cols) {
        const a = i * (cols + 1) + j, b = a + cols + 1;
        indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices); geo.computeVertexNormals();
  return geo;
}

function edgeRailGeometry(model, s0, s1, arm, side, colorLift = 0.18) {
  const points = [];
  const count = 15;
  for (let i = 0; i <= count; i++) {
    const frame = model.sample(THREE.MathUtils.lerp(s0, s1, i / count), arm);
    const u = side * (frame.halfWidth - 0.04);
    const pipe = getPipeOffset(u, frame.halfWidth);
    points.push(frame.pos.clone().addScaledVector(frame.right, u).addScaledVector(frame.up, pipe.yLift + colorLift));
  }
  const curve = new THREE.CatmullRomCurve3(points);
  return new THREE.TubeGeometry(curve, count * 2, 0.095, 7, false);
}

function makePine() {
  const group = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.08, 0.48, 5), new THREE.MeshStandardMaterial({ color: 0x805a46, roughness: 0.95 }));
  trunk.position.y = 0.24; group.add(trunk);
  const mat = new THREE.MeshStandardMaterial({ color: 0x187d91, roughness: 0.82, flatShading: true });
  for (let i = 0; i < 3; i++) {
    const h = 0.72 - i * 0.1;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.42 - i * 0.09, h, 6), mat);
    cone.position.y = 0.48 + i * 0.36; group.add(cone);
  }
  const snow = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 4), new THREE.MeshStandardMaterial({ color: COLORS.snow, roughness: 0.72 }));
  snow.position.set(0.18, 1.65, 0); group.add(snow);
  return group;
}

function removeGroup(scene, group, disposeMaterials = false) {
  scene.remove(group);
  group.traverse(object => {
    object.geometry?.dispose();
    if (disposeMaterials && object.material) {
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
    }
  });
}

export class TrackBuilder {
  constructor(scene, trackModel) {
    this.scene = scene;
    this.model = trackModel;
    this.chunks = new Map();
    this.decor = new Map();
    this.forks = new Map();
    this.mainTexture = makeIceTexture(false);
    this.riskTexture = makeIceTexture(true);
    this.landingTexture = makeIceTexture(false, true);
    this.mainMat = new THREE.MeshPhysicalMaterial({ map: this.mainTexture, color: COLORS.iceBase, roughness: 0.19, metalness: 0.18, clearcoat: 1, clearcoatRoughness: 0.11, envMapIntensity: 1.15, side: THREE.DoubleSide });
    this.riskMat = new THREE.MeshPhysicalMaterial({ map: this.riskTexture, color: 0xb7ffe9, roughness: 0.22, metalness: 0.13, clearcoat: 1, clearcoatRoughness: 0.14, envMapIntensity: 1.05, side: THREE.DoubleSide });
    this.landingMat = new THREE.MeshPhysicalMaterial({ map: this.landingTexture, color: 0xd8fbff, roughness: 0.2, metalness: 0.17, clearcoat: 1, side: THREE.DoubleSide });
    this.railMat = new THREE.MeshPhysicalMaterial({ color: COLORS.iceRail, roughness: 0.16, metalness: 0.14, clearcoat: 1, emissive: 0x4abde8, emissiveIntensity: 0.13 });
    this.riskRailMat = new THREE.MeshPhysicalMaterial({ color: 0xffe6a3, roughness: 0.17, clearcoat: 1, emissive: 0x4fe7d0, emissiveIntensity: 0.38 });
    this.forkSigns = new THREE.Group();
    this.scene.add(this.forkSigns);
    this.pineGeometry = new THREE.ConeGeometry(0.2, 0.4, 5);
    this.update(0);
  }

  _armFor(segment, s) {
    return segment.type === 'fork' && s > segment.sSplit && s < segment.sRejoin ? ['left', 'right'] : ['center'];
  }

  _solidSpans(segment) {
    if (segment.type === 'glider') {
      return [
        [segment.sStart, segment.sRampEnd],
        [segment.sGapEnd, segment.sEnd],
      ];
    }
    if (segment.type === 'fork') {
      return [
        [segment.sStart, segment.sSplit],
        [segment.sSplit, segment.sRejoin],
        [segment.sRejoin, segment.sEnd],
      ];
    }
    return [[segment.sStart, segment.sEnd]];
  }

  _makeChunk(segment, s0, s1, arm) {
    const group = new THREE.Group();
    const isRisk = segment.type === 'fork' && arm === segment.riskArm;
    const isLanding = segment.type === 'glider' && s0 >= segment.sGapEnd - 0.5;
    const surface = new THREE.Mesh(surfaceGeometry(this.model, s0, s1, arm, 1, Math.max(8, Math.ceil((s1 - s0) / 1.8))), isLanding ? this.landingMat : isRisk ? this.riskMat : this.mainMat);
    surface.receiveShadow = true; surface.castShadow = false; group.add(surface);
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(edgeRailGeometry(this.model, s0, s1, arm, side, 0.2), isRisk ? this.riskRailMat : this.railMat);
      rail.castShadow = true; group.add(rail);
    }
    this.scene.add(group);
    return group;
  }

  _makeRamp(segment) {
    const s = segment.sRampEnd;
    const group = new THREE.Group();
    const frame = this.model.sample(s, 'center');
    const plate = new THREE.Mesh(new THREE.BoxGeometry(frame.halfWidth * 1.65, 0.12, 1.05), new THREE.MeshPhysicalMaterial({ color: 0xb8fbff, roughness: 0.18, metalness: 0.2, emissive: 0x32d8ff, emissiveIntensity: 0.42, clearcoat: 1 }));
    plate.position.copy(frame.pos).addScaledVector(frame.up, 0.36).addScaledVector(frame.tangent, -0.15);
    plate.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), frame.tangent.clone().negate());
    group.add(plate); this.scene.add(group); return group;
  }

  _makeFork(segment) {
    const group = new THREE.Group();
    const frame = this.model.sample(segment.sSplit - 7, 'center');
    const archMat = new THREE.MeshPhysicalMaterial({ color: 0xdff9ff, roughness: 0.2, metalness: 0.16, clearcoat: 1, emissive: 0x399bc5, emissiveIntensity: 0.2 });
    const arch = new THREE.Mesh(new THREE.TorusGeometry(7.5, 0.16, 8, 40, Math.PI), archMat);
    arch.position.copy(frame.pos).addScaledVector(frame.up, 4.7); group.add(arch);
    const postMat = new THREE.MeshStandardMaterial({ color: 0xe9fbff, roughness: 0.28, metalness: 0.18 });
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 4.5, 8), postMat);
      post.position.copy(frame.pos).addScaledVector(frame.right, side * 7.25).addScaledVector(frame.up, 2.25); group.add(post);
    }
    const boardMat = new THREE.MeshPhysicalMaterial({ color: 0x0b4168, roughness: 0.22, metalness: 0.14, emissive: 0x00304c, emissiveIntensity: 0.55, clearcoat: 1 });
    const leftBoard = new THREE.Mesh(new THREE.BoxGeometry(2.45, 1.05, 0.16), boardMat);
    const rightBoard = leftBoard.clone();
    leftBoard.position.copy(frame.pos).addScaledVector(frame.right, -2.35).addScaledVector(frame.up, 4.3);
    rightBoard.position.copy(frame.pos).addScaledVector(frame.right, 2.35).addScaledVector(frame.up, 4.3);
    const arrowMatL = new THREE.MeshBasicMaterial({ color: 0x66eeff });
    const arrowMatR = new THREE.MeshBasicMaterial({ color: 0xffd268 });
    const arrowL = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.75, 3), arrowMatL);
    const arrowR = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.75, 3), arrowMatR);
    arrowL.rotation.z = Math.PI / 2; arrowR.rotation.z = -Math.PI / 2;
    arrowL.position.copy(leftBoard.position).addScaledVector(frame.right, 0.05);
    arrowR.position.copy(rightBoard.position).addScaledVector(frame.right, 0.05);
    group.add(leftBoard, rightBoard, arrowL, arrowR);
    // A compact snow prism occupies the exact split seam and tapers away downhill.
    const wedge = new THREE.Mesh(new THREE.ConeGeometry(1.05, 1.2, 3), new THREE.MeshPhysicalMaterial({ color: COLORS.snow, roughness: 0.48, clearcoat: 0.35 }));
    wedge.position.copy(this.model.sample(segment.sSplit + 2, 'center').pos).addScaledVector(frame.up, 0.55);
    wedge.rotation.x = Math.PI / 2; wedge.rotation.z = Math.PI;
    group.add(wedge);
    this.scene.add(group); return group;
  }

  _makeDecor(segment, s, side, arm) {
    const frame = this.model.sample(s, arm);
    const point = frame.pos.clone().addScaledVector(frame.right, side * (frame.halfWidth + 3.2));
    const group = new THREE.Group(); group.position.copy(point);
    const pine = makePine(); pine.scale.setScalar(0.8 + ((Math.floor(s) + side * 7) % 4) * 0.1); group.add(pine);
    const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 1.55, 6), new THREE.MeshStandardMaterial({ color: 0xf3fbff, roughness: 0.4 }));
    flagPole.position.set(side > 0 ? 0.8 : -0.8, 0.78, 0); group.add(flagPole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.4), new THREE.MeshStandardMaterial({ color: side > 0 ? 0x12bbd6 : 0xffcb55, side: THREE.DoubleSide, roughness: 0.48, emissive: side > 0 ? 0x075667 : 0x4e3100, emissiveIntensity: 0.18 }));
    flag.position.set(side > 0 ? 1.1 : -1.1, 1.25, 0); flag.rotation.y = side > 0 ? 0.35 : -0.35; group.add(flag);
    this.scene.add(group); return group;
  }

  update(playerS) {
    const minS = Math.max(0, playerS - KEEP_BEHIND), maxS = playerS + KEEP_AHEAD;
    const segments = this.model.getSegmentsInRange(minS, maxS);
    const keep = new Set();
    for (const segment of segments) {
      const spans = this._solidSpans(segment);
      for (let spanIndex = 0; spanIndex < spans.length; spanIndex++) {
        const [spanStart, spanEnd] = spans[spanIndex];
        if (spanEnd - spanStart < 0.5 || spanEnd <= minS || spanStart >= maxS) continue;
        const count = Math.max(1, Math.ceil((spanEnd - spanStart) / CHUNK));
        const stepS = (spanEnd - spanStart) / count;
        for (let i = 0; i < count; i++) {
          const s0 = spanStart + i * stepS;
          const s1 = i === count - 1 ? spanEnd : spanStart + (i + 1) * stepS;
          if (s1 < minS || s0 > maxS) continue;
          for (const arm of this._armFor(segment, (s0 + s1) * 0.5)) {
            const key = `${segment.index}:${spanIndex}:${i}:${arm}`; keep.add(key);
            if (!this.chunks.has(key)) this.chunks.set(key, this._makeChunk(segment, s0, s1, arm));
          }
        }
      }
      if (segment.type === 'fork') {
        const key = `fork:${segment.index}`;
        if (segment.sSplit >= minS - 10 && segment.sSplit <= maxS && !this.forks.has(key)) this.forks.set(key, this._makeFork(segment));
      }
      if (segment.type === 'glider' && segment.sRampEnd >= minS && segment.sRampEnd <= maxS && !this.forks.has(`ramp:${segment.index}`)) this.forks.set(`ramp:${segment.index}`, this._makeRamp(segment));
    }
    for (const [key, group] of this.chunks) if (!keep.has(key)) { removeGroup(this.scene, group); this.chunks.delete(key); }
    for (const [key, group] of this.forks) {
      const index = Number(key.split(':')[1]);
      const seg = segments.find(item => item.index === index);
      const s = key.startsWith('ramp:') ? seg?.sRampEnd : seg?.sSplit;
      if (!seg || s < minS - 16 || s > maxS + 16) { removeGroup(this.scene, group, true); this.forks.delete(key); }
    }
    const decorKeep = new Set();
    const step = 18;
    for (let s = Math.ceil(minS / step) * step; s <= maxS; s += step) {
      const seg = this.model.getSegmentAt(s);
      if (seg.type === 'glider' && s > seg.sRampEnd && s < seg.sGapEnd) continue;
      const arms = this._armFor(seg, s);
      for (const arm of arms) for (const side of [-1, 1]) {
        const key = `${seg.index}:${Math.floor(s / step)}:${arm}:${side}`;
        decorKeep.add(key);
        if (!this.decor.has(key)) this.decor.set(key, this._makeDecor(seg, s, side, arm));
      }
    }
    for (const [key, group] of this.decor) if (!decorKeep.has(key)) { removeGroup(this.scene, group, true); this.decor.delete(key); }
  }

  reset() {
    for (const group of this.chunks.values()) removeGroup(this.scene, group);
    for (const map of [this.decor, this.forks]) for (const group of map.values()) removeGroup(this.scene, group, true);
    this.chunks.clear(); this.decor.clear(); this.forks.clear();
    this.update(0);
  }

  dispose() {
    for (const group of this.chunks.values()) removeGroup(this.scene, group);
    for (const map of [this.decor, this.forks]) for (const group of map.values()) removeGroup(this.scene, group, true);
    this.chunks.clear(); this.decor.clear(); this.forks.clear();
    this.scene.remove(this.forkSigns);
    for (const mat of [this.mainMat, this.riskMat, this.landingMat, this.railMat, this.riskRailMat]) mat.dispose();
    for (const tex of [this.mainTexture, this.riskTexture, this.landingTexture]) tex.dispose();
    this.pineGeometry.dispose();
  }
}

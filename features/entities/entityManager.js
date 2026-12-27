import * as THREE from 'three';
import { COLORS, PLAYER, TRACK } from '../../shared/constants.js';
import { getPipeOffset } from '../track/trackModel.js';

const LANE_OFFSETS = Object.freeze([-2.6, 0, 2.6]);
const GLIDER_LANE_OFFSETS = Object.freeze([-3.1, 0, 3.1]);
const SAFE_START_S = 26;
const RECYCLE_BEHIND_S = 18;
const SPAWN_AHEAD_S = 140;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function createSeededRng(seed) {
  let state = (Math.floor(seed) || 1) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pooled manager for coins (golden fish charms & turquoise bonus rings),
 * passable obstacles (snow walls, boulders, cones, glider buoys), and jump ramps.
 */
export class EntityManager {
  constructor(scene, trackModel) {
    this.scene = scene;
    this.trackModel = trackModel;

    this.root = new THREE.Group();
    this.root.name = 'EntityManagerRoot';
    this.scene.add(this.root);

    this._rng = createSeededRng(trackModel?.seed ?? 1);
    this._spawnedToS = 0;
    this._lastScheduledSegIndex = -1;

    // Scratch math objects (zero per-frame allocations)
    this._mat = new THREE.Matrix4();
    this._quat = new THREE.Quaternion();
    this._bankQuat = new THREE.Quaternion();
    this._zAxis = new THREE.Vector3();
    this._localZ = new THREE.Vector3(0, 0, 1);
    this._pipeScratch = { yLift: 0, bankAngle: 0 };

    this._coinsCollected = [];
    this._collisionResult = {
      coinsCollected: this._coinsCollected,
      hitObstacle: false,
      hitRamp: false,
    };

    this._assets = this._createSharedAssets();
    this._pools = {
      fish: [],
      ring: [],
      wall: [],
      boulder: [],
      cone: [],
      buoy: [],
      ramp: [],
    };
    this._active = [];

    this._initPools();
  }

  _createSharedAssets() {
    const goldMat = new THREE.MeshStandardMaterial({
      color: COLORS.gold,
      emissive: 0x664000,
      emissiveIntensity: 0.35,
      metalness: 0.55,
      roughness: 0.25,
    });
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x1ee6ff,
      emissive: 0x006b8f,
      emissiveIntensity: 0.45,
      metalness: 0.35,
      roughness: 0.2,
    });
    const snowMat = new THREE.MeshStandardMaterial({
      color: COLORS.snow,
      roughness: 0.55,
      metalness: 0.05,
    });
    const coralMat = new THREE.MeshStandardMaterial({
      color: COLORS.coral,
      roughness: 0.38,
      metalness: 0.1,
    });
    const iceMat = new THREE.MeshStandardMaterial({
      color: COLORS.iceBase,
      roughness: 0.28,
      metalness: 0.15,
      flatShading: true,
    });
    const iceRailMat = new THREE.MeshStandardMaterial({
      color: COLORS.iceRail,
      roughness: 0.3,
      metalness: 0.1,
      flatShading: true,
    });
    const coneMat = new THREE.MeshStandardMaterial({
      color: COLORS.riskAccent,
      roughness: 0.4,
      metalness: 0.08,
    });
    const rampMat = new THREE.MeshStandardMaterial({
      color: COLORS.gliderMain,
      emissive: 0x004a66,
      emissiveIntensity: 0.3,
      roughness: 0.22,
      metalness: 0.25,
    });

    // Fish geometry parts
    const fishBodyGeo = new THREE.OctahedronGeometry(0.36, 1);
    fishBodyGeo.scale(0.55, 0.72, 1.25);
    const fishTailGeo = new THREE.ConeGeometry(0.24, 0.34, 4);
    fishTailGeo.rotateX(Math.PI / 2);

    // Bonus ring parts
    const ringTorusGeo = new THREE.TorusGeometry(0.62, 0.13, 8, 18);
    const ringCoreGeo = new THREE.OctahedronGeometry(0.2, 0);

    // Snow wall parts
    const wallBodyGeo = new THREE.BoxGeometry(2.25, 1.25, 0.82);
    const wallCapGeo = new THREE.BoxGeometry(2.32, 0.22, 0.88);
    const wallStripeGeo = new THREE.BoxGeometry(2.28, 0.22, 0.86);

    // Boulder parts
    const boulderMainGeo = new THREE.IcosahedronGeometry(0.8, 0);
    const boulderCapGeo = new THREE.IcosahedronGeometry(0.55, 0);

    // Cone parts
    const coneBaseGeo = new THREE.BoxGeometry(0.92, 0.14, 0.92);
    const coneBodyGeo = new THREE.ConeGeometry(0.42, 1.22, 8);
    const coneStripeGeo = new THREE.CylinderGeometry(0.24, 0.32, 0.28, 8);

    // Buoy parts
    const buoyCoreGeo = new THREE.OctahedronGeometry(0.68, 0);
    const buoyRingGeo = new THREE.TorusGeometry(0.92, 0.1, 6, 14);
    buoyRingGeo.rotateX(Math.PI / 2);

    // Wedge ramp geometry (width 2.0, height 0.62, length 3.0, sloping up toward -Z)
    const rampShape = new THREE.Shape();
    rampShape.moveTo(0, 0);
    rampShape.lineTo(3.0, 0);
    rampShape.lineTo(3.0, 0.62);
    rampShape.closePath();
    const rampGeo = new THREE.ExtrudeGeometry(rampShape, {
      depth: 2.0,
      bevelEnabled: false,
    });
    // Orient so width is X (-1..1), base sits on Y=0, high end at -Z (-1.5)
    rampGeo.rotateY(Math.PI / 2);
    rampGeo.translate(-1.0, 0, 1.5);
    const rampChevronGeo = new THREE.BoxGeometry(1.3, 0.06, 0.35);

    return {
      materials: [goldMat, ringMat, snowMat, coralMat, iceMat, iceRailMat, coneMat, rampMat],
      geometries: [
        fishBodyGeo, fishTailGeo, ringTorusGeo, ringCoreGeo,
        wallBodyGeo, wallCapGeo, wallStripeGeo,
        boulderMainGeo, boulderCapGeo,
        coneBaseGeo, coneBodyGeo, coneStripeGeo,
        buoyCoreGeo, buoyRingGeo,
        rampGeo, rampChevronGeo,
      ],
      goldMat,
      ringMat,
      snowMat,
      coralMat,
      iceMat,
      iceRailMat,
      coneMat,
      rampMat,
      fishBodyGeo,
      fishTailGeo,
      ringTorusGeo,
      ringCoreGeo,
      wallBodyGeo,
      wallCapGeo,
      wallStripeGeo,
      boulderMainGeo,
      boulderCapGeo,
      coneBaseGeo,
      coneBodyGeo,
      coneStripeGeo,
      buoyCoreGeo,
      buoyRingGeo,
      rampGeo,
      rampChevronGeo,
    };
  }

  _buildFishMesh() {
    const group = new THREE.Group();
    const spinner = new THREE.Group();
    const body = new THREE.Mesh(this._assets.fishBodyGeo, this._assets.goldMat);
    const tail = new THREE.Mesh(this._assets.fishTailGeo, this._assets.goldMat);
    tail.position.z = 0.48;
    spinner.add(body, tail);
    spinner.position.y = 0.75;
    group.add(spinner);
    return { group, spinner };
  }

  _buildRingMesh() {
    const group = new THREE.Group();
    const spinner = new THREE.Group();
    const torus = new THREE.Mesh(this._assets.ringTorusGeo, this._assets.ringMat);
    const core = new THREE.Mesh(this._assets.ringCoreGeo, this._assets.goldMat);
    spinner.add(torus, core);
    spinner.position.y = 0.95;
    group.add(spinner);
    return { group, spinner };
  }

  _buildWallMesh() {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this._assets.wallBodyGeo, this._assets.snowMat);
    body.position.y = 0.625;
    const cap = new THREE.Mesh(this._assets.wallCapGeo, this._assets.iceRailMat);
    cap.position.y = 1.32;
    const stripe1 = new THREE.Mesh(this._assets.wallStripeGeo, this._assets.coralMat);
    stripe1.position.y = 0.42;
    const stripe2 = new THREE.Mesh(this._assets.wallStripeGeo, this._assets.coralMat);
    stripe2.position.y = 0.88;
    group.add(body, cap, stripe1, stripe2);
    return { group, spinner: null };
  }

  _buildBoulderMesh() {
    const group = new THREE.Group();
    const main = new THREE.Mesh(this._assets.boulderMainGeo, this._assets.iceMat);
    main.position.y = 0.62;
    const cap = new THREE.Mesh(this._assets.boulderCapGeo, this._assets.iceRailMat);
    cap.position.set(0.18, 1.02, -0.1);
    group.add(main, cap);
    return { group, spinner: null };
  }

  _buildConeMesh() {
    const group = new THREE.Group();
    const base = new THREE.Mesh(this._assets.coneBaseGeo, this._assets.coneMat);
    base.position.y = 0.07;
    const body = new THREE.Mesh(this._assets.coneBodyGeo, this._assets.coneMat);
    body.position.y = 0.68;
    const stripe = new THREE.Mesh(this._assets.coneStripeGeo, this._assets.snowMat);
    stripe.position.y = 0.64;
    group.add(base, body, stripe);
    return { group, spinner: null };
  }

  _buildBuoyMesh() {
    const group = new THREE.Group();
    const spinner = new THREE.Group();
    const core = new THREE.Mesh(this._assets.buoyCoreGeo, this._assets.coralMat);
    const ring = new THREE.Mesh(this._assets.buoyRingGeo, this._assets.goldMat);
    spinner.add(core, ring);
    group.add(spinner);
    return { group, spinner };
  }

  _buildRampMesh() {
    const group = new THREE.Group();
    const wedge = new THREE.Mesh(this._assets.rampGeo, this._assets.rampMat);
    const chevron1 = new THREE.Mesh(this._assets.rampChevronGeo, this._assets.goldMat);
    chevron1.position.set(0, 0.24, 0.35);
    chevron1.rotation.x = 0.204;
    const chevron2 = new THREE.Mesh(this._assets.rampChevronGeo, this._assets.goldMat);
    chevron2.position.set(0, 0.44, -0.55);
    chevron2.rotation.x = 0.204;
    group.add(wedge, chevron1, chevron2);
    return { group, spinner: null };
  }

  _initPools() {
    const counts = {
      fish: 96,
      ring: 32,
      wall: 18,
      boulder: 24,
      cone: 24,
      buoy: 18,
      ramp: 12,
    };

    const builders = {
      fish: () => this._buildFishMesh(),
      ring: () => this._buildRingMesh(),
      wall: () => this._buildWallMesh(),
      boulder: () => this._buildBoulderMesh(),
      cone: () => this._buildConeMesh(),
      buoy: () => this._buildBuoyMesh(),
      ramp: () => this._buildRampMesh(),
    };

    for (const kind of Object.keys(counts)) {
      const pool = this._pools[kind];
      for (let i = 0; i < counts[kind]; i += 1) {
        const { group, spinner } = builders[kind]();
        group.visible = false;
        this.root.add(group);
        pool.push({
          kind,
          category: kind === 'fish' || kind === 'ring' ? 'coin' : kind === 'ramp' ? 'ramp' : 'obstacle',
          mesh: group,
          spinner,
          pos: new THREE.Vector3(),
          s: 0,
          u: 0,
          arm: 'center',
          extraY: 0,
          phase: 0,
          collected: false,
          triggered: false,
          active: false,
        });
      }
    }
  }

  _acquire(kind) {
    const pool = this._pools[kind];
    if (!pool || pool.length === 0) return null;
    const item = pool.pop();
    item.active = true;
    item.collected = false;
    item.triggered = false;
    item.mesh.visible = true;
    this._active.push(item);
    return item;
  }

  _releaseAt(index) {
    const item = this._active[index];
    item.active = false;
    item.mesh.visible = false;
    this._pools[item.kind].push(item);
    const last = this._active.length - 1;
    if (index !== last) {
      this._active[index] = this._active[last];
    }
    this._active.pop();
  }

  _placeEntity(kind, s, u, arm = 'center', extraY = 0) {
    const item = this._acquire(kind);
    if (!item) return null;

    const sample = this.trackModel.sample(s, arm);
    const isGap = sample.surfaceType === 'gap';
    const pipe = isGap
      ? { yLift: 0, bankAngle: 0 }
      : getPipeOffset(u, sample.halfWidth);

    item.s = s;
    item.u = u;
    item.arm = arm;
    item.extraY = extraY;
    item.phase = s * 0.25 + u * 0.4;

    // World position on the track surface (or glider arc)
    item.pos.copy(sample.pos)
      .addScaledVector(sample.right, u)
      .addScaledVector(sample.up, pipe.yLift + extraY);

    item.mesh.position.copy(item.pos);

    // Build orientation aligned to (right, up, -tangent) + pipe bank rotation
    this._zAxis.copy(sample.tangent).negate();
    this._mat.makeBasis(sample.right, sample.up, this._zAxis);
    this._quat.setFromRotationMatrix(this._mat);
    if (pipe.bankAngle !== 0) {
      this._bankQuat.setFromAxisAngle(this._localZ, pipe.bankAngle);
      this._quat.multiply(this._bankQuat);
    }
    item.mesh.quaternion.copy(this._quat);

    // Offset collision center vertically for coins/ramps so 3D distance matches player height
    if (kind === 'fish') {
      item.pos.addScaledVector(sample.up, 0.75);
    } else if (kind === 'ring') {
      item.pos.addScaledVector(sample.up, 0.95);
    }

    return item;
  }

  _spawnCoinArc(sStart, count, stepS, uStart, uEnd, arm = 'center', useRings = false, arcHeight = 0) {
    for (let i = 0; i < count; i += 1) {
      const t = count > 1 ? i / (count - 1) : 0.5;
      const s = sStart + i * stepS;
      const u = uStart + (uEnd - uStart) * t;
      const lift = arcHeight > 0 ? Math.sin(Math.PI * t) * arcHeight : 0;
      const kind = useRings && (i === Math.floor(count / 2) || i === count - 1) ? 'ring' : 'fish';
      this._placeEntity(kind, s, u, arm, lift);
    }
  }

  _spawnObstacleRow(s, arm, difficulty, preferLane = null) {
    if (s < SAFE_START_S) return null;

    // Pick a guaranteed open lane (0, 1, or 2)
    const openLane = preferLane !== null ? preferLane : Math.floor(this._rng() * 3);
    const twoObstacles = difficulty > 0.35 && this._rng() < (0.35 + difficulty * 0.35);

    const obstacleKinds = ['wall', 'boulder', 'cone'];
    for (let lane = 0; lane < 3; lane += 1) {
      if (lane === openLane) continue;
      if (!twoObstacles && lane !== (openLane + 1 + Math.floor(this._rng() * 2)) % 3) continue;
      const kind = obstacleKinds[Math.floor(this._rng() * obstacleKinds.length)];
      const jitterU = (this._rng() - 0.5) * 0.35;
      this._placeEntity(kind, s, LANE_OFFSETS[lane] + jitterU, arm, 0);
    }
    return LANE_OFFSETS[openLane];
  }

  _spawnGliderRow(s, difficulty) {
    const openLane = Math.floor(this._rng() * 3);
    const twoBuoys = difficulty > 0.25 && this._rng() < 0.55;
    for (let lane = 0; lane < 3; lane += 1) {
      if (lane === openLane) continue;
      if (!twoBuoys && lane !== (openLane + 1) % 3) continue;
      const jitterY = (this._rng() - 0.5) * 0.5;
      this._placeEntity('buoy', s, GLIDER_LANE_OFFSETS[lane], 'center', jitterY);
    }
    return GLIDER_LANE_OFFSETS[openLane];
  }

  _populateSegment(seg) {
    const difficulty = clamp((seg.sStart - 30) / 700, 0, 1);

    if (seg.type === 'curve') {
      const sign = seg.curve || 1;
      if (seg.sStart < SAFE_START_S) {
        // Welcoming safe opening coins + first mini jump ramp
        this._spawnCoinArc(10, 5, 3.0, 0, sign * 1.8, 'center', false, 0);
        this._placeEntity('ramp', 30, 0, 'center', 0);
        this._spawnCoinArc(33, 4, 2.5, 0, 0, 'center', true, 1.3);
        const openU = this._spawnObstacleRow(46, 'center', 0.1);
        if (openU !== null) {
          this._spawnCoinArc(44, 3, 2.5, openU, openU, 'center', false, 0);
        }
        return;
      }

      // Standard curve segment
      const sMid = seg.sStart + seg.length * 0.5;
      const openU1 = this._spawnObstacleRow(seg.sStart + 14, 'center', difficulty);
      if (openU1 !== null) {
        this._spawnCoinArc(seg.sStart + 6, 4, 3.0, 0, openU1, 'center', false, 0);
      }

      if (this._rng() < 0.65) {
        const rampU = LANE_OFFSETS[Math.floor(this._rng() * 3)] * 0.6;
        this._placeEntity('ramp', sMid, rampU, 'center', 0);
        this._spawnCoinArc(sMid + 3, 4, 2.4, rampU, rampU, 'center', true, 1.35);
      } else {
        this._spawnCoinArc(sMid - 4, 5, 2.8, -sign * 1.8, sign * 1.8, 'center', true, 0);
      }

      const openU2 = this._spawnObstacleRow(seg.sEnd - 12, 'center', difficulty);
      if (openU2 !== null) {
        this._spawnCoinArc(seg.sEnd - 14, 3, 2.6, openU2, openU2, 'center', false, 0);
      }
      return;
    }

    if (seg.type === 'fork') {
      // Approach telegraph coins (no obstacles near sSplit)
      this._spawnCoinArc(seg.sStart + 6, 4, 3.2, -1.2, 1.2, 'center', false, 0);

      // Populate both arms independently between sSplit + 8 and sRejoin - 8
      const arms = ['left', 'right'];
      for (const arm of arms) {
        const isRisk = arm === seg.riskArm;
        const armDiff = isRisk ? Math.min(1, difficulty + 0.35) : difficulty;

        const r1 = seg.sSplit + 14;
        const r2 = seg.sSplit + 34;
        const r3 = seg.sSplit + 54;

        const open1 = this._spawnObstacleRow(r1, arm, armDiff);
        const open2 = this._spawnObstacleRow(r2, arm, armDiff);
        const open3 = isRisk ? this._spawnObstacleRow(r3, arm, armDiff) : null;

        if (isRisk) {
          // Rich risk-arm coin line + bonus rings
          this._spawnCoinArc(seg.sSplit + 8, 6, 3.2, 0, open1 ?? 0, arm, true, 0);
          this._spawnCoinArc(r2 - 2, 5, 3.2, open1 ?? 0, open2 ?? 0, arm, true, 0);
          if (open3 !== null) {
            this._spawnCoinArc(r3 - 2, 4, 3.0, open2 ?? 0, open3, arm, true, 0);
          }
        } else {
          // Main arm: clean coin line through open lanes
          this._spawnCoinArc(seg.sSplit + 10, 4, 3.4, 0, open1 ?? 0, arm, false, 0);
          this._placeEntity('ramp', r2 + 10, open2 ?? 0, arm, 0);
          this._spawnCoinArc(r2 + 13, 3, 2.5, open2 ?? 0, open2 ?? 0, arm, false, 1.2);
        }
      }

      // Post-rejoin reward coins
      this._spawnCoinArc(seg.sRejoin + 2, 3, 3.0, 0, 0, 'center', false, 0);
      return;
    }

    if (seg.type === 'glider') {
      // Guiding line up the launch ramp (no obstacles on ramp)
      this._spawnCoinArc(seg.sStart + 5, 5, 3.0, 0, 0, 'center', true, 0.25);

      // Sweeping aerial glider curves + airborne hazard buoys across the gap
      const gapStart = seg.sRampEnd + 8;
      const gapEnd = seg.sGapEnd - 8;
      const rowPositions = [gapStart + 18, gapStart + 44, gapStart + 68];

      let prevOpen = 0;
      for (let i = 0; i < rowPositions.length; i += 1) {
        const rs = rowPositions[i];
        if (rs >= gapEnd) break;
        const openU = this._spawnGliderRow(rs, difficulty);
        const startS = i === 0 ? gapStart : rowPositions[i - 1] + 4;
        const span = Math.max(8, rs - startS - 2);
        const count = 4;
        this._spawnCoinArc(startS, count, span / count, prevOpen, openU, 'center', true, 0.3);
        prevOpen = openU;
      }

      // Final sweep down toward landing pad
      this._spawnCoinArc(seg.sGapEnd - 16, 4, 3.2, prevOpen, 0, 'center', true, 0);
      // Welcome-back coins on wide landing pad (safe from obstacles)
      this._spawnCoinArc(seg.sGapEnd + 6, 4, 3.5, 0, 0, 'center', false, 0);
    }
  }

  update(dt, playerS, activeArm = 'center') {
    const safeS = Number.isFinite(playerS) ? playerS : 0;

    // 1. Recycle entities behind the camera
    for (let i = this._active.length - 1; i >= 0; i -= 1) {
      const item = this._active[i];
      if (item.collected || item.s < safeS - RECYCLE_BEHIND_S) {
        this._releaseAt(i);
      }
    }

    // 2. Spawn segments ahead of the player
    const horizon = safeS + SPAWN_AHEAD_S;
    if (horizon > this._spawnedToS) {
      const segments = this.trackModel.getSegmentsInRange(this._spawnedToS, horizon);
      for (let i = 0; i < segments.length; i += 1) {
        const seg = segments[i];
        if (seg.index <= this._lastScheduledSegIndex) continue;
        this._populateSegment(seg);
        this._lastScheduledSegIndex = seg.index;
        if (seg.sEnd > this._spawnedToS) {
          this._spawnedToS = seg.sEnd;
        }
      }
    }

    // 3. Animate spinning coins & bobbing buoys (zero allocations)
    const step = Number.isFinite(dt) ? Math.min(dt, 0.1) : 0.016;
    for (let i = 0; i < this._active.length; i += 1) {
      const item = this._active[i];
      if (!item.spinner) continue;
      if (item.category === 'coin') {
        item.spinner.rotation.y += step * 2.8;
        item.phase += step * 3.4;
        item.spinner.position.y = (item.kind === 'ring' ? 0.95 : 0.75) + Math.sin(item.phase) * 0.12;
      } else if (item.kind === 'buoy') {
        item.spinner.rotation.y += step * 1.4;
        item.phase += step * 2.6;
        item.spinner.position.y = Math.sin(item.phase) * 0.22;
      }
    }
  }

  checkCollisions(playerPos, playerS, playerU, mode = 'slide', activeArm = 'center') {
    this._coinsCollected.length = 0;
    this._collisionResult.hitObstacle = false;
    this._collisionResult.hitRamp = false;

    if (!playerPos) return this._collisionResult;

    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;
    const fishRadiusSq = (PLAYER.RADIUS + 0.95) * (PLAYER.RADIUS + 0.95);
    const ringRadiusSq = (PLAYER.RADIUS + 1.25) * (PLAYER.RADIUS + 1.25);

    for (let i = 0; i < this._active.length; i += 1) {
      const item = this._active[i];
      if (!item.active || item.collected) continue;
      if (item.arm !== 'center' && item.arm !== activeArm) continue;
      if (Math.abs(item.s - playerS) > 3.5) continue;

      if (item.category === 'coin') {
        const dx = item.pos.x - px;
        const dy = item.pos.y - py;
        const dz = item.pos.z - pz;
        const distSq = dx * dx + dy * dy + dz * dz;
        const limitSq = item.kind === 'ring' ? ringRadiusSq : fishRadiusSq;
        if (distSq <= limitSq) {
          item.collected = true;
          item.mesh.visible = false;
          this._coinsCollected.push(item.pos);
        }
        continue;
      }

      if (item.category === 'ramp') {
        if (!item.triggered && mode !== 'glider') {
          if (Math.abs(item.s - playerS) <= 1.65 && Math.abs(item.u - playerU) <= 1.25 && Math.abs(py - item.pos.y) <= 1.45) {
            item.triggered = true;
            this._collisionResult.hitRamp = true;
          }
        }
        continue;
      }

      // Obstacles
      if (item.kind === 'buoy') {
        if (mode !== 'glider') continue;
        const dx = item.pos.x - px;
        const dy = item.pos.y - py;
        const dz = item.pos.z - pz;
        const limit = 0.7 + PLAYER.RADIUS * 0.65;
        if (dx * dx + dy * dy + dz * dz <= limit * limit) {
          this._collisionResult.hitObstacle = true;
        }
        continue;
      }

      // Ground obstacles (wall, boulder, cone)
      if (mode === 'glider') continue;

      if (item.kind === 'wall') {
        if (py > item.pos.y + 1.35) continue;
        if (Math.abs(item.s - playerS) <= 0.42 + PLAYER.RADIUS * 0.5 && Math.abs(item.u - playerU) <= 1.05 + PLAYER.RADIUS * 0.55) {
          this._collisionResult.hitObstacle = true;
        }
      } else if (item.kind === 'boulder') {
        if (py > item.pos.y + 1.15) continue;
        const dx = item.pos.x - px;
        const dz = item.pos.z - pz;
        const limit = 0.68 + PLAYER.RADIUS * 0.58;
        if (dx * dx + dz * dz <= limit * limit) {
          this._collisionResult.hitObstacle = true;
        }
      } else if (item.kind === 'cone') {
        if (py > item.pos.y + 1.1) continue;
        const dx = item.pos.x - px;
        const dz = item.pos.z - pz;
        const limit = 0.45 + PLAYER.RADIUS * 0.55;
        if (dx * dx + dz * dz <= limit * limit) {
          this._collisionResult.hitObstacle = true;
        }
      }
    }

    return this._collisionResult;
  }

  reset() {
    for (let i = this._active.length - 1; i >= 0; i -= 1) {
      this._releaseAt(i);
    }
    this._spawnedToS = 0;
    this._lastScheduledSegIndex = -1;
    this._rng = createSeededRng(this.trackModel?.seed ?? 1);
    this._coinsCollected.length = 0;
    this._collisionResult.hitObstacle = false;
    this._collisionResult.hitRamp = false;
  }
}

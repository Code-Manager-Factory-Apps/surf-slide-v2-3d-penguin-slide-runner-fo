import * as THREE from 'three';
import { CAMERA, PLAYER, SCORE, SPEED } from './shared/constants.js';
import { loadStats, saveBest, saveMuted } from './shared/storage.js';
import { HudController } from './features/ui/hudController.js';
import { SteeringInput } from './features/input/steering.js';
import { AudioEngine } from './features/audio/audioEngine.js';
import { TrackModel } from './features/track/trackModel.js';
import { TrackBuilder } from './features/track/trackBuilder.js';
import { PenguinRig } from './features/penguin/penguinModel.js';
import { EffectsManager } from './features/vfx/effects.js';
import { EntityManager } from './features/entities/entityManager.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const damp = (a, b, lambda, dt) => THREE.MathUtils.damp(a, b, lambda, dt);
const canvas = document.getElementById('gameCanvas');
const stats = loadStats();
const state = {
  running: false, paused: false, mode: 'menu', arm: 'center', gliding: false,
  score: 0, distance: 0, coins: 0, speed: SPEED.START, best: stats.bestScore,
  bestDistance: stats.bestDistance, lateral: 0, s: 30, muted: stats.muted,
};

let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
} catch (error) {
  console.error('Surf Slide could not start WebGL.', error);
}
if (renderer) {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
}

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(CAMERA.BASE_FOV, 1, 0.1, 900);
const track = new TrackModel();
const trackBuilder = new TrackBuilder(scene, track);
const penguin = PenguinRig();
scene.add(penguin.group);
const entities = new EntityManager(scene, track);
const effects = new EffectsManager(scene, renderer);
const audio = new AudioEngine(stats.muted);
const steering = new SteeringInput(canvas);
const hud = new HudController({
  onPlay: startRun, onReplay: startRun, onPause: pauseRun, onResume: resumeRun,
  onMenu: returnToMenu, onToggleMute: toggleMute,
});
hud.setMuted(state.muted);
hud.updateMenuBest({ bestScore: state.best, bestDistance: state.bestDistance });

const cameraTarget = new THREE.Vector3();
const cameraPosition = new THREE.Vector3();
let lateralSpeed = 0;
let windPhase = 0;
let runElapsed = 0;
let forkLockIndex = -1;
let jumpVelocity = 0;
let airExtra = 0;
let previousMode = 'slide';
let lastFrame = performance.now();

function updateCamera(frame, dt, glider) {
  const offset = glider ? CAMERA.GLIDER_OFFSET : CAMERA.SLIDE_OFFSET;
  cameraTarget.copy(frame.pos)
    .addScaledVector(frame.up, offset[1])
    .addScaledVector(frame.tangent, CAMERA.LOOK_AHEAD_S);
  cameraPosition.copy(frame.pos)
    .addScaledVector(frame.up, offset[1] + airExtra * 0.12)
    .addScaledVector(frame.tangent, -offset[2]);
  camera.position.lerp(cameraPosition, 1 - Math.exp(-4.4 * dt));
  const desiredFov = glider ? CAMERA.GLIDER_FOV : CAMERA.BASE_FOV + Math.min(1, (state.speed - SPEED.START) / (SPEED.MAX - SPEED.START)) * (CAMERA.MAX_FOV - CAMERA.BASE_FOV);
  camera.fov = damp(camera.fov, desiredFov, glider ? 2.4 : 3.2, dt);
  camera.updateProjectionMatrix();
  camera.up.copy(frame.up);
  camera.lookAt(cameraTarget);
}

function placePenguin(s, dt, steerNorm, glider) {
  const frame = track.sample(s, state.arm);
  const limit = glider ? PLAYER.GLIDER_LATERAL_LIMIT : PLAYER.LATERAL_LIMIT;
  const targetU = steerNorm * limit * frame.halfWidth;
  lateralSpeed = damp(lateralSpeed, targetU, 7.5, dt);
  state.lateral = lateralSpeed / Math.max(0.01, frame.halfWidth);
  const pipeX = clamp(lateralSpeed, -frame.halfWidth * 0.92, frame.halfWidth * 0.92);
  const pipeY = 0.34 * (pipeX / frame.halfWidth) ** 2 + 0.16 * (pipeX / frame.halfWidth) ** 4;
  const rideHeight = glider ? 0.82 + airExtra : 0.66;
  penguin.group.position.copy(frame.pos).addScaledVector(frame.right, pipeX).addScaledVector(frame.up, pipeY + rideHeight);
  const orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), frame.tangent);
  const roll = -steerNorm * (glider ? 0.32 : 0.2) - frame.bankAngle * 0.28;
  orientation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll));
  penguin.group.quaternion.slerp(orientation, 1 - Math.exp(-8 * dt));
  penguin.update(dt, {
    steerNorm, bankRad: roll, speedNorm: (state.speed - SPEED.START) / (SPEED.MAX - SPEED.START),
    mode: glider ? 'glider' : 'slide', airHeight: glider ? airExtra : 0,
    waddlePulse: runElapsed * 5, crashed: false,
  });
  return { frame, playerPos: penguin.group.position, playerU: pipeX };
}

function resetWorld() {
  track.reset(); trackBuilder.reset(); entities.reset(); effects.reset();
  penguin.reset(); steering.reset(); lateralSpeed = 0; airExtra = 0; jumpVelocity = 0;
  state.s = 0; state.distance = 0; state.coins = 0; state.score = 0; state.speed = SPEED.START;
  state.arm = 'center'; state.lateral = 0; state.gliding = false; state.mode = 'slide';
  forkLockIndex = -1; runElapsed = 0; previousMode = 'slide';
}

function startRun() {
  audio.unlock();
  resetWorld(); state.running = true; state.paused = false; state.mode = 'slide';
  steering.setEnabled(true); hud.showScreen('playing');
}

function pauseRun() {
  if (!state.running || state.paused) return;
  state.paused = true; steering.setEnabled(false); audio.updateAmbient({ running: false }); hud.showScreen('pause');
}

function resumeRun() {
  if (!state.running || !state.paused) return;
  state.paused = false; steering.setEnabled(true); audio.unlock(); hud.showScreen('playing');
}

function returnToMenu() {
  state.running = false; state.paused = false; state.mode = 'menu'; state.gliding = false;
  steering.setEnabled(false); steering.reset(); hud.showScreen('menu');
}

function toggleMute() {
  state.muted = !state.muted; audio.setMuted(state.muted); saveMuted(state.muted); hud.setMuted(state.muted);
}

function endRun(reason = 'A little ice got in the way.') {
  if (!state.running) return;
  state.running = false; state.paused = false; state.mode = 'over'; state.gliding = false;
  steering.setEnabled(false); audio.updateAmbient({ running: false }); audio.playCrash();
  effects.emitCrashBurst(penguin.group.position); penguin.triggerCrash();
  const saved = saveBest(state.score, Math.floor(state.distance));
  state.best = saved.bestScore; state.bestDistance = saved.bestDistance;
  hud.updateMenuBest({ bestScore: state.best, bestDistance: state.bestDistance });
  hud.showResults({ score: state.score, distance: state.distance, coins: state.coins, bestScore: state.best, isNewBest: saved.isNewBest, reason });
}

function selectFork(segment) {
  if (segment.type !== 'fork' || state.s < segment.sSplit || forkLockIndex === segment.forkIndex) return;
  state.arm = state.lateral < -0.07 ? 'left' : 'right';
  forkLockIndex = segment.forkIndex;
  state.score += SCORE.FORK_BONUS;
  penguin.triggerWaddle(); audio.playFork();
  hud.showToast(`${state.arm.toUpperCase()} LINE  +${SCORE.FORK_BONUS}`, state.arm === segment.riskArm ? 'gold' : 'cyan');
}

function checkForks(previousS, currentS) {
  for (const segment of track.getSegmentsInRange(previousS, currentS)) {
    if (segment.type === 'fork' && previousS < segment.sSplit && currentS >= segment.sSplit) selectFork(segment);
  }
}

function enterGlider(segment) {
  if (state.s < segment.sRampEnd || state.gliding) return;
  state.gliding = true; state.mode = 'glider'; state.speed = Math.max(state.speed, SPEED.GLIDER_SPEED);
  jumpVelocity = PLAYER.HOP_VEL * 0.56; airExtra = 0.2; penguin.triggerHop();
  audio.playGliderOpen(); effects.emitGliderPop(penguin.group.position); hud.showToast('WINGS OPEN!', 'cyan');
}

function updateRun(dt) {
  runElapsed += dt;
  const steeringState = steering.update(dt);
  const previousS = state.s;
  state.speed = Math.min(SPEED.MAX, state.speed + SPEED.RAMP_PER_SEC * dt);
  const segmentBefore = track.getSegmentAt(state.s);
  if (segmentBefore.type === 'glider' && state.s < segmentBefore.sRampEnd && state.s + state.speed * dt >= segmentBefore.sRampEnd) enterGlider(segmentBefore);
  state.s += state.speed * dt;
  state.distance = state.s;
  checkForks(previousS, state.s);
  const segment = track.getSegmentAt(state.s);
  if (segment.type === 'glider' && state.s >= segment.sRampEnd && state.s < segment.sGapEnd) {
    if (!state.gliding) enterGlider(segment);
    jumpVelocity -= PLAYER.GRAVITY * dt * 0.22;
    airExtra = Math.max(0.8, airExtra + jumpVelocity * dt);
  }
  const landingNow = state.gliding && segment.type === 'glider' && state.s >= segment.sGapEnd;
  if (landingNow) {
    state.gliding = false; state.mode = 'slide'; airExtra = 0;
    state.score += SCORE.LANDING_BONUS; audio.playLand(); effects.emitLandingSplash(penguin.group.position);
    hud.showToast(`SMOOTH LANDING  +${SCORE.LANDING_BONUS}`, 'gold');
  }
  const riding = placePenguin(state.s, dt, steeringState.smoothedNorm, state.gliding);
  const corridor = riding.frame.halfWidth * (state.gliding ? 1.05 : 0.95);
  if (Math.abs(riding.playerU) > corridor) { endRun(state.gliding ? 'You drifted beyond the glider corridor.' : 'You slid over the ice rail.'); return; }
  entities.update(dt, state.s, state.arm);
  const collision = entities.checkCollisions(riding.playerPos, state.s, riding.playerU, state.mode, state.arm);
  if (collision.hitObstacle) { endRun(state.gliding ? 'A mid-air obstacle caught your wing.' : 'A snow obstacle blocked your line.'); return; }
  if (collision.hitRamp && !state.gliding) enterGlider(segment);
  if (collision.coinsCollected.length) {
    state.coins += collision.coinsCollected.length; state.score += collision.coinsCollected.length * SCORE.COIN_VALUE;
    for (const pos of collision.coinsCollected) effects.emitCoinBurst(pos);
    audio.playCoin(Math.min(10, state.coins - 1));
  }
  state.score += Math.max(0, state.s - previousS) * SCORE.PER_METER;
  trackBuilder.update(state.s);
  updateCamera(riding.frame, dt, state.gliding);
  effects.update(dt, camera.position, riding.playerPos, { running: true, gliding: state.gliding, speedNorm: (state.speed - SPEED.START) / (SPEED.MAX - SPEED.START), onSlide: !state.gliding });
  audio.updateAmbient({ running: true, speedNorm: (state.speed - SPEED.START) / (SPEED.MAX - SPEED.START), gliding: state.gliding });
  hud.updateHud({ distance: state.distance, coins: state.coins, speedKmh: state.speed * 3.6, score: state.score, mode: state.mode, speedNorm: (state.speed - SPEED.START) / (SPEED.MAX - SPEED.START) });
}

function updateShowcase(dt) {
  const s = 30 + Math.sin(performance.now() * 0.00022) * 2.5;
  const frame = track.sample(s, 'center');
  penguin.group.position.copy(frame.pos).addScaledVector(frame.up, 0.66);
  penguin.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), frame.tangent);
  penguin.update(dt, { steerNorm: 0, bankRad: 0, speedNorm: 0.28, mode: 'slide', airHeight: 0, waddlePulse: performance.now() * 0.0015, crashed: false });
  updateCamera(frame, dt, false);
  effects.update(dt, camera.position, penguin.group.position, { running: false });
}

function resize() {
  if (!renderer) return;
  const width = Math.max(1, window.innerWidth), height = Math.max(1, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize, { passive: true });
resize();

const hook = {};
for (const key of ['running', 'score', 'distance', 'coins', 'speed', 'mode', 'arm', 'gliding', 'best', 'lateral', 'paused', 'muted']) {
  Object.defineProperty(hook, key, { enumerable: true, get: () => state[key] });
}
if (new URLSearchParams(window.location.search).get('debug') === '1') {
  hook.debugJumpTo = (target) => {
    const result = track.getDebugTarget(target, state.s);
    state.running = true; state.paused = false; state.mode = 'slide'; state.gliding = false;
    state.s = Math.max(0, result.s); state.arm = result.arm; state.lateral = 0; forkLockIndex = -1;
    lateralSpeed = 0; airExtra = 0; steering.reset(); steering.setEnabled(true); hud.showScreen('playing');
    return { s: state.s, mode: state.mode, arm: state.arm };
  };
}
Object.defineProperty(window, '__GAME__', { configurable: false, enumerable: true, value: Object.freeze(hook) });

function frameLoop(now) {
  requestAnimationFrame(frameLoop);
  const dt = clamp((now - lastFrame) / 1000, 0, 1 / 30);
  lastFrame = now;
  if (state.running && !state.paused) updateRun(dt);
  else updateShowcase(Math.max(dt, 1 / 120));
  if (renderer) renderer.render(scene, camera);
}
requestAnimationFrame(frameLoop);

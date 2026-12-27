/**
 * Safe localStorage persistence for Surf Slide v2 stats and audio mute state.
 */

const STORAGE_KEY = 'surf_slide_v2_stats';

const DEFAULT_STATS = Object.freeze({
  bestScore: 0,
  bestDistance: 0,
  muted: false,
});

function getStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors (e.g. private mode / sandboxed iframe).
  }
  return null;
}

function toNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return 0;
  }
  return Math.floor(num);
}

function writeStats(stats) {
  const storage = getStorage();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore quota / security errors.
  }
}

/**
 * Load persisted player stats and mute preference.
 * @returns {{ bestScore: number, bestDistance: number, muted: boolean }}
 */
export function loadStats() {
  const storage = getStorage();
  if (!storage) {
    return { ...DEFAULT_STATS };
  }
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_STATS };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_STATS };
    }
    return {
      bestScore: toNonNegativeInt(parsed.bestScore),
      bestDistance: toNonNegativeInt(parsed.bestDistance),
      muted: Boolean(parsed.muted),
    };
  } catch {
    return { ...DEFAULT_STATS };
  }
}

/**
 * Persist best score and best distance if either improved.
 * @param {number} score
 * @param {number} distance
 * @returns {{ bestScore: number, bestDistance: number, isNewBest: boolean }}
 */
export function saveBest(score, distance) {
  const current = loadStats();
  const nextScore = toNonNegativeInt(score);
  const nextDistance = toNonNegativeInt(distance);

  const isNewBest = nextScore > current.bestScore || nextDistance > current.bestDistance;
  const bestScore = Math.max(current.bestScore, nextScore);
  const bestDistance = Math.max(current.bestDistance, nextDistance);

  if (isNewBest) {
    writeStats({
      bestScore,
      bestDistance,
      muted: current.muted,
    });
  }

  return {
    bestScore,
    bestDistance,
    isNewBest,
  };
}

/**
 * Persist mute preference.
 * @param {boolean} muted
 */
export function saveMuted(muted) {
  const current = loadStats();
  writeStats({
    bestScore: current.bestScore,
    bestDistance: current.bestDistance,
    muted: Boolean(muted),
  });
}

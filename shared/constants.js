/**
 * Shared constants for Surf Slide v2.
 * Defines palette, track dimensions, speed ramp, player physics, scoring, and camera presets.
 */

export const COLORS = Object.freeze({
  skyTop: 0x1677e8,
  skyHorizon: 0x8ee3ff,
  fog: 0x9be7ff,
  iceBase: 0x6fd8ff,
  iceRail: 0xdff7ff,
  riskAccent: 0xff7a3d,
  gold: 0xffd23f,
  coral: 0xff5a6e,
  snow: 0xf4fbff,
  penguinBody: 0x1f2d4a,
  penguinBelly: 0xf7fbff,
  penguinBeak: 0xff9429,
  gliderMain: 0x00d2ff,
  gliderTrim: 0xffd23f,
});

export const TRACK = Object.freeze({
  HALF_WIDTH: 4.6,
  PIPE_WALL_HEIGHT: 1.65,
  LANDING_HALF_WIDTH: 6.6,
  BASE_PITCH_DEG: 12.5,
  MAX_FORK_OFFSET: 7.4,
  SEGMENT_STEP: 2,
});

export const SPEED = Object.freeze({
  START: 27,
  MAX: 48,
  RAMP_PER_SEC: 0.22,
  GLIDER_SPEED: 34,
  BOOST_BONUS: 9,
});

export const PLAYER = Object.freeze({
  LATERAL_LIMIT: 0.88,
  GLIDER_LATERAL_LIMIT: 1.15,
  RADIUS: 0.72,
  HOP_VEL: 10.5,
  GRAVITY: 26,
});

export const SCORE = Object.freeze({
  PER_METER: 2,
  COIN_VALUE: 25,
  FORK_BONUS: 40,
  LANDING_BONUS: 120,
});

export const CAMERA = Object.freeze({
  BASE_FOV: 62,
  MAX_FOV: 75,
  GLIDER_FOV: 78,
  SLIDE_OFFSET: Object.freeze([0, 4.3, 8.8]),
  GLIDER_OFFSET: Object.freeze([0, 5.6, 11.4]),
  LOOK_AHEAD_S: 14,
});

/**
 * The rules of the guided selfie: what counts as the right pose, what to tell the student, when to
 * move on. Pure (no camera, no model), so it is tested on its own in faceGuide.test.ts.
 */

export type PoseId = "straight" | "left" | "right" | "up" | "down";

export type PoseStep = { id: PoseId; label: string; instruction: string };

/** In the order they are taken. Left and right are the student's own. */
export const POSE_STEPS: PoseStep[] = [
  { id: "straight", label: "Nhìn thẳng", instruction: "Nhìn thẳng vào camera" },
  { id: "left", label: "Hơi quay trái", instruction: "Quay mặt từ từ sang trái" },
  { id: "right", label: "Hơi quay phải", instruction: "Quay mặt từ từ sang phải" },
  { id: "up", label: "Hơi ngẩng lên", instruction: "Từ từ ngẩng mặt lên" },
  { id: "down", label: "Hơi cúi xuống", instruction: "Từ từ cúi mặt xuống" },
];

/** One camera frame, measured. Lengths are shares of the frame; angles are degrees. */
export type Observation = {
  faces: number;
  /** Positive = turned to the student's own left. */
  yaw: number;
  /** Positive = looking up. */
  pitch: number;
  /** Head tilted towards a shoulder. */
  roll: number;
  height: number;
  centerX: number;
  centerY: number;
  /** Mean brightness of the face, 0–255. */
  brightness: number;
};

const LIMITS = {
  minHeight: 0.3,
  maxHeight: 0.85,
  offCenterX: 0.2,
  offCenterY: 0.22,
  // Only real darkness: a dark skin tone in normal light must not be turned away.
  minBrightness: 38,
  roll: 25,
  straightYaw: 12,
  // Loose: most people hold the phone a little below their face.
  straightPitch: 22,
  // "Slightly": enough for a new angle, not so far that recognition loses the eyes.
  turnMin: 16,
  turnMax: 38,
  tiltMin: 11,
  tiltMax: 32,
};

/** The pose has to last this long. */
export const HOLD_MS = 600;
/** A single bad frame inside the hold is forgiven. */
const GRACE_MS = 180;
/** After this long on one step, offer a way out. */
export const STUCK_MS = 10_000;

export type GuideState = {
  steps: PoseStep[];
  index: number;
  /** Pitch when looking straight, which depends on how the phone is held; up and down start from it. */
  neutralPitch: number;
  startedAt: number | null;
  heldSince: number | null;
  lastGood: number;
};

export type GuideView = {
  /** What to show; the step's instruction when nothing is wrong. */
  message: string;
  /** The pose is right: this frame may be kept. */
  good: boolean;
  /** 0–1, how close the step is to done. */
  progress: number;
  /** The step was finished by this frame. */
  done: boolean;
  stuck: boolean;
};

export function startGuide(steps: PoseStep[]): GuideState {
  return { steps, index: 0, neutralPitch: 0, startedAt: null, heldSince: null, lastGood: 0 };
}

export function currentStep(state: GuideState): PoseStep | null {
  return state.steps[state.index] ?? null;
}

/** On to the next step, whether it was done, skipped or taken by hand. */
export function nextStep(state: GuideState, neutralPitch = state.neutralPitch): GuideState {
  return { ...state, index: state.index + 1, neutralPitch, startedAt: null, heldSince: null, lastGood: 0 };
}

function framing(o: Observation): string | null {
  if (o.faces === 0) return "Đưa khuôn mặt vào khung";
  if (o.faces > 1) return "Chỉ để một người trong khung";
  if (o.height < LIMITS.minHeight) return "Lại gần hơn một chút";
  if (o.height > LIMITS.maxHeight) return "Lùi ra một chút";
  if (Math.abs(o.centerX - 0.5) > LIMITS.offCenterX || Math.abs(o.centerY - 0.5) > LIMITS.offCenterY)
    return "Đưa khuôn mặt vào giữa khung";
  if (o.brightness < LIMITS.minBrightness) return "Hơi tối, ra chỗ sáng hơn";
  if (Math.abs(o.roll) > LIMITS.roll) return "Giữ đầu thẳng, đừng nghiêng";
  return null;
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** How far into the pose this frame is (1 = there), and what is wrong if it went too far. */
export function poseOf(step: PoseId, o: Observation, neutralPitch: number): { reach: number; problem: string | null } {
  if (step === "straight") {
    const off = Math.max(Math.abs(o.yaw) / LIMITS.straightYaw, Math.abs(o.pitch) / LIMITS.straightPitch);
    return off <= 1 ? { reach: 1, problem: null } : { reach: clamp(2 - off), problem: null };
  }
  const pitch = o.pitch - neutralPitch;
  const sideways = step === "left" || step === "right";
  const angle = { left: o.yaw, right: -o.yaw, up: pitch, down: -pitch }[step];
  const [min, max] = sideways ? [LIMITS.turnMin, LIMITS.turnMax] : [LIMITS.tiltMin, LIMITS.tiltMax];
  if (angle > max) return { reach: 0.9, problem: sideways ? "Quay lại một chút" : "Hơi quá, trở lại một chút" };
  return { reach: clamp(angle / min), problem: null };
}

/** Feed one frame. Returns the new state and what to show for it. */
export function observe(state: GuideState, o: Observation, now: number): { state: GuideState; view: GuideView } {
  const step = currentStep(state);
  if (!step) return { state, view: { message: "", good: false, progress: 1, done: false, stuck: false } };
  const startedAt = state.startedAt ?? now;
  const stuck = now - startedAt >= STUCK_MS;
  const wrong = framing(o);
  const pose = wrong ? { reach: 0, problem: null } : poseOf(step.id, o, state.neutralPitch);
  const good = !wrong && !pose.problem && pose.reach >= 1;

  if (!good) {
    const forgiven = state.heldSince !== null && now - state.lastGood <= GRACE_MS;
    return {
      state: { ...state, startedAt, heldSince: forgiven ? state.heldSince : null },
      view: { message: wrong ?? pose.problem ?? step.instruction, good: false, progress: pose.reach * 0.6, done: false, stuck },
    };
  }
  const heldSince = state.heldSince ?? now;
  const held = clamp((now - heldSince) / HOLD_MS);
  const view = { message: "Tốt, giữ yên…", good: true, progress: 0.6 + 0.4 * held, done: held >= 1, stuck };
  if (held < 1) return { state: { ...state, startedAt, heldSince, lastGood: now }, view };
  return { state: nextStep(state, step.id === "straight" ? o.pitch : state.neutralPitch), view };
}

/**
 * Head angles from MediaPipe's 4×4 facial transformation matrix (column by column; x to the right
 * of the image, y up, z towards the camera). The image must not be mirrored.
 */
export function anglesOf(m: ArrayLike<number>): { yaw: number; pitch: number; roll: number } {
  const deg = 180 / Math.PI;
  const scale = Math.hypot(m[8], m[9], m[10]) || 1;
  return {
    yaw: Math.atan2(m[8], m[10]) * deg,
    pitch: Math.asin(Math.min(1, Math.max(-1, m[9] / scale))) * deg,
    roll: Math.atan2(m[1], m[0]) * deg,
  };
}

/** Mean brightness and sharpness (variance of the Laplacian) of an RGBA image. */
export function measurePixels(rgba: ArrayLike<number>, width: number, height: number): { brightness: number; sharpness: number } {
  const grey = new Float32Array(width * height);
  let total = 0;
  for (let i = 0; i < grey.length; i++) {
    grey[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    total += grey[i];
  }
  let sum = 0;
  let squares = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const v = 4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - width] - grey[i + width];
      sum += v;
      squares += v * v;
      n++;
    }
  }
  const mean = n ? sum / n : 0;
  return { brightness: grey.length ? total / grey.length : 0, sharpness: n ? squares / n - mean * mean : 0 };
}

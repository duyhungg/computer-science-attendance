import assert from "node:assert/strict";
import { test } from "node:test";
import {
  HOLD_MS,
  POSE_STEPS,
  STUCK_MS,
  anglesOf,
  currentStep,
  measurePixels,
  observe,
  startGuide,
  type GuideState,
  type Observation,
} from "./faceGuide.ts";

const face = (o: Partial<Observation> = {}): Observation => ({
  faces: 1,
  yaw: 0,
  pitch: 0,
  roll: 0,
  height: 0.5,
  centerX: 0.5,
  centerY: 0.5,
  brightness: 120,
  ...o,
});

/** Show the same frame for a while, 15 times a second; stops when a step is finished. */
function hold(state: GuideState, o: Observation, ms: number, from = 0) {
  let view = observe(state, o, from).view;
  for (let t = from; t <= from + ms; t += 66) {
    ({ state, view } = observe(state, o, t));
    if (view.done) break;
  }
  return { state, view };
}

test("goes through all five poses, one after the other", () => {
  let state = startGuide(POSE_STEPS);
  const poses = [face(), face({ yaw: 25 }), face({ yaw: -25 }), face({ pitch: 18 }), face({ pitch: -18 })];
  for (const [i, o] of poses.entries()) {
    assert.equal(currentStep(state)?.id, POSE_STEPS[i].id);
    const r = hold(state, o, HOLD_MS * 2, i * 5000);
    assert.equal(r.view.done, true, POSE_STEPS[i].id);
    state = r.state;
  }
  assert.equal(currentStep(state), null);
});

test("a pose that is only passed through does not count", () => {
  const { view } = hold(startGuide(POSE_STEPS), face(), HOLD_MS / 2);
  assert.equal(view.good, true);
  assert.equal(view.done, false);
});

test("the wrong direction never finishes the step", () => {
  const state = startGuide([POSE_STEPS[1]]);
  const { view } = hold(state, face({ yaw: -25 }), HOLD_MS * 3);
  assert.equal(view.good, false);
  assert.equal(view.progress, 0);
});

test("turning too far asks to come back", () => {
  const { view } = observe(startGuide([POSE_STEPS[2]]), face({ yaw: -60 }), 0);
  assert.equal(view.good, false);
  assert.equal(view.message, "Quay lại một chút");
});

test("up and down are measured from how the student holds the phone", () => {
  // Phone held low: "straight" already reads as looking up by 15 degrees.
  let { state } = hold(startGuide([POSE_STEPS[0], POSE_STEPS[3]]), face({ pitch: 15 }), HOLD_MS * 2);
  assert.equal(currentStep(state)?.id, "up");
  assert.equal(observe(state, face({ pitch: 16 }), 3000).view.good, false);
  ({ state } = hold(state, face({ pitch: 30 }), HOLD_MS * 2, 4000));
  assert.equal(currentStep(state), null);
});

test("one bad frame is forgiven, a longer break starts the hold again", () => {
  const s = startGuide(POSE_STEPS);
  const half = hold(s, face(), HOLD_MS / 2).state;
  const blink = observe(half, face({ faces: 0 }), 400).state;
  assert.equal(observe(blink, face(), HOLD_MS + 10).view.done, true);
  const away = observe(half, face({ faces: 0 }), 900).state;
  assert.equal(observe(away, face(), 1000).view.done, false);
});

test("says what is wrong with the picture", () => {
  const say = (o: Partial<Observation>) => observe(startGuide(POSE_STEPS), face(o), 0).view.message;
  assert.match(say({ faces: 0 }), /vào khung/);
  assert.match(say({ faces: 2 }), /một người/);
  assert.match(say({ height: 0.1 }), /gần hơn/);
  assert.match(say({ height: 0.95 }), /Lùi ra/);
  assert.match(say({ centerX: 0.8 }), /giữa khung/);
  assert.match(say({ brightness: 20 }), /tối/);
  assert.match(say({ roll: 40 }), /nghiêng/);
});

test("every hint fits on one line of a small phone, so the picture never jumps", () => {
  const odd: Partial<Observation>[] = [{ faces: 0 }, { faces: 2 }, { height: 0.1 }, { height: 0.95 }, { centerX: 0.8 }, { brightness: 20 }, { roll: 40 }];
  const said = [
    ...POSE_STEPS.map((s) => s.instruction),
    ...odd.map((o) => observe(startGuide(POSE_STEPS), face(o), 0).view.message),
    observe(startGuide([POSE_STEPS[1]]), face({ yaw: 70 }), 0).view.message,
    observe(startGuide([POSE_STEPS[3]]), face({ pitch: 60 }), 0).view.message,
  ];
  for (const m of said) assert.ok(m.length <= 32, m);
});

test("offers a way out after a while on one step", () => {
  const s = observe(startGuide(POSE_STEPS), face({ yaw: 30 }), 0).state;
  assert.equal(observe(s, face({ yaw: 30 }), STUCK_MS - 100).view.stuck, false);
  assert.equal(observe(s, face({ yaw: 30 }), STUCK_MS).view.stuck, true);
});

test("angles from the transformation matrix", () => {
  const rad = Math.PI / 180;
  const about = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);
  // Rotation about y by +20°: the nose moves to the right of the image, the student's left.
  const [c, s] = [Math.cos(20 * rad), Math.sin(20 * rad)];
  about(anglesOf([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, -40, 1]).yaw, 20);
  // Rotation about x by -20°: the nose moves up.
  about(anglesOf([1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, -40, 1]).pitch, 20);
});

test("sharpness tells a crisp picture from a flat one", () => {
  const image = (f: (x: number, y: number) => number) =>
    Array.from({ length: 16 * 16 }, (_, i) => f(i % 16, Math.floor(i / 16))).flatMap((v) => [v, v, v, 255]);
  const crisp = measurePixels(image((x, y) => ((x + y) % 2 ? 255 : 0)), 16, 16);
  const flat = measurePixels(image(() => 100), 16, 16);
  assert.ok(crisp.sharpness > flat.sharpness);
  assert.ok(Math.abs(flat.brightness - 100) < 0.01);
});

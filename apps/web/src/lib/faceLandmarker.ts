"use client";

import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { anglesOf, measurePixels, type Observation } from "@/lib/faceGuide";

// Everything comes from this server and runs in the browser: no picture or angle leaves the phone
// until the student sends the photos. See scripts/copy-face-guide.mjs.
const WASM = `/face-guide/wasm/${process.env.MEDIAPIPE_VERSION}`;
const MODEL = "/face-guide/face_landmarker-v1.task";
const LOAD_TIMEOUT_MS = 40_000;

let loading: Promise<FaceLandmarker> | null = null;

/** Loads the face model, about 7 MB the first time. Rejects on a browser that cannot run it. */
export function loadFaceLandmarker(): Promise<FaceLandmarker> {
  loading ??= load().catch((e: unknown) => {
    loading = null; // e.g. the connection dropped: try again next time
    throw e;
  });
  return loading;
}

async function load(): Promise<FaceLandmarker> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), LOAD_TIMEOUT_MS);
  });
  const model = (async () => {
    const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
    return FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(WASM), {
      baseOptions: { modelAssetPath: MODEL, delegate: "CPU" },
      runningMode: "VIDEO",
      numFaces: 2, // two, to notice somebody else in the frame
      outputFacialTransformationMatrixes: true,
    });
  })();
  try {
    return await Promise.race([model, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Points of the face mesh on its outline: forehead, chin and both cheeks.
const OUTLINE = [10, 152, 234, 454];
/** Side of the small copy of the face that brightness and sharpness are measured on. */
const PATCH = 96;
let patch: HTMLCanvasElement | null = null;

/** Measures one frame. `frame` is what the student sees in the viewfinder, not mirrored. */
export function measureFrame(
  landmarker: FaceLandmarker,
  frame: HTMLCanvasElement,
  now: number,
): { observation: Observation; sharpness: number } {
  const found = landmarker.detectForVideo(frame, now);
  const none: Observation = { faces: 0, yaw: 0, pitch: 0, roll: 0, height: 0, centerX: 0.5, centerY: 0.5, brightness: 0 };
  const points = found.faceLandmarks[0];
  const matrix = found.facialTransformationMatrixes[0];
  if (!points || !matrix) return { observation: none, sharpness: 0 };
  const xs = OUTLINE.map((i) => points[i].x);
  const ys = OUTLINE.map((i) => points[i].y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  patch ??= document.createElement("canvas");
  patch.width = patch.height = PATCH;
  const ctx = patch.getContext("2d", { willReadFrequently: true });
  let pixels = { brightness: 255, sharpness: 0 };
  if (ctx) {
    const { width: w, height: h } = frame;
    ctx.drawImage(frame, left * w, top * h, Math.max(1, (right - left) * w), Math.max(1, (bottom - top) * h), 0, 0, PATCH, PATCH);
    pixels = measurePixels(ctx.getImageData(0, 0, PATCH, PATCH).data, PATCH, PATCH);
  }
  return {
    observation: {
      faces: found.faceLandmarks.length,
      ...anglesOf(matrix.data),
      height: bottom - top,
      centerX: (left + right) / 2,
      centerY: (top + bottom) / 2,
      brightness: pixels.brightness,
    },
    sharpness: pixels.sharpness,
  };
}

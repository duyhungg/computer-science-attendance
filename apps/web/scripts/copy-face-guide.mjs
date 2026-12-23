// Puts MediaPipe's WebAssembly files under public/, so the browser gets them from this server and
// never from Google's CDN. Runs before `next dev` and `next build`.
//
// MediaPipe 1.x reports usage metrics to Google (https://developers.google.com/edge/mediapipe/
// solutions/privacy). 0.10.35 is the last version without that; this script stops the build if a
// version that phones home is ever installed.
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = join(web, "node_modules/@mediapipe/tasks-vision");
const { version } = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
// SIMD for current phones, "nosimd" for old ones: MediaPipe picks.
const files = ["vision_wasm_internal", "vision_wasm_nosimd_internal"].flatMap((f) => [`${f}.js`, `${f}.wasm`]);

for (const f of ["vision_bundle.mjs", ...files.filter((f) => f.endsWith(".js")).map((f) => `wasm/${f}`)]) {
  // Not a bare "googleapis.com": "type.googleapis.com/…" is only the name of a message type.
  if (/https?:\/\/[\w.-]*googleapis\.com|x-goog-api-key|sendBeacon/.test(readFileSync(join(pkg, f), "utf8"))) {
    console.error(`@mediapipe/tasks-vision ${version} sends data to Google (${f}). Keep 0.10.35: see scripts/copy-face-guide.mjs.`);
    process.exit(1);
  }
}

const out = join(web, "public/face-guide");
rmSync(join(out, "wasm"), { recursive: true, force: true });
mkdirSync(join(out, "wasm", version), { recursive: true });
for (const f of files) cpSync(join(pkg, "wasm", f), join(out, "wasm", version, f));

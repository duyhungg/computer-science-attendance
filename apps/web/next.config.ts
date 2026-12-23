import type { NextConfig } from "next";
import pkg from "./package.json" with { type: "json" };

const apiUrl = process.env.API_INTERNAL_URL ?? "http://localhost:8000";

const nextConfig: NextConfig = {
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Where scripts/copy-face-guide.mjs puts the WebAssembly files.
  env: { MEDIAPIPE_VERSION: pkg.dependencies["@mediapipe/tasks-vision"] },
  // About 7 MB, with a version in every path: download once, then never again.
  async headers() {
    return [
      {
        source: "/face-guide/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
  // In production Caddy routes /api to the API directly; this covers `npm run dev`.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;

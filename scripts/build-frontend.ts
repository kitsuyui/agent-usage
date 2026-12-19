#!/usr/bin/env bun
// Bundles the browser-facing frontend/main.ts into frontend/main.js.
// index.html and style.css are plain static files and need no build step.

import { join } from "node:path";

const frontend = join(import.meta.dir, "..", "frontend");

const result = await Bun.build({
  entrypoints: [join(frontend, "main.ts")],
  outdir: frontend,
  naming: "main.js",
  target: "browser",
  sourcemap: "linked",
  minify: false,
});

if (!result.success) {
  for (const message of result.logs) console.error(message);
  process.exit(1);
}

console.log("built frontend/main.js");

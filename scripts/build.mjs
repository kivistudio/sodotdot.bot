// Bundles src/main.ts into dist/script.js, the one file the deploy action uploads.
import { build } from "esbuild";
import { statSync } from "node:fs";

const outfile = "dist/script.js";

await build({
  entryPoints: ["src/main.ts"],
  outfile,
  bundle: true,
  // Bunny runs the file as a Deno-based ES module. "neutral" stops esbuild
  // assuming Node or a browser, so it adds no shims for either.
  format: "esm",
  platform: "neutral",
  target: "es2022",
  // Everything, including both @bunny.net packages, goes into the one file:
  // the deploy action sends a single file and nothing is resolved at the edge.
  // The SDK's own "bunny" runtime branch picks Bunny.v1.serve when it runs there.
  // node:* modules (for example node:process) are built into the Bunny runtime.
  external: ["node:*"],
  logLevel: "info",
});

console.log(`${outfile}: ${statSync(outfile).size} bytes`);

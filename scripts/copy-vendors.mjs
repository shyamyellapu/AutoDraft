/**
 * Bundles transformers.web.js + its onnxruntime dependencies into a single
 * self-contained ESM file at assets/vendors/transformers.web.js.
 *
 * WHY bundling (not just copying):
 * transformers.web.js is a webpack bundle that externalises onnxruntime-common
 * and onnxruntime-web as bare module specifiers.  The browser cannot resolve
 * bare specifiers inside a dynamic import(), so we pre-bundle everything with
 * esbuild, which produces a file with zero bare-specifier imports.
 *
 * Dynamic import() calls inside onnxruntime-web that load WASM at runtime
 * (e.g. ort-wasm-simd-threaded.jsep.mjs) use a runtime URL variable, so
 * esbuild leaves them as native import() — exactly what the module worker needs.
 */

import { build } from "esbuild"
import { mkdirSync } from "fs"
import { resolve, dirname } from "path"
import { fileURLToPath } from "url"

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, "..")

mkdirSync(resolve(root, "assets/vendors"), { recursive: true })

console.log("⏳  Bundling transformers.web.js + onnxruntime into self-contained ESM…")

await build({
  entryPoints: [
    resolve(root, "node_modules/@huggingface/transformers/dist/transformers.web.js"),
  ],
  bundle: true,
  format: "esm",
  platform: "browser",
  outfile: resolve(root, "assets/vendors/transformers.web.js"),
  // These are Node.js-only packages that should never be bundled for the browser.
  // Any import of them in onnxruntime will simply be unreachable browser-side.
  external: [
    "onnxruntime-node",
    "sharp",
    "fs",
    "path",
    "os",
    "crypto",
    "stream",
    "http",
    "https",
    "net",
    "tls",
    "zlib",
    "node:fs",
    "node:path",
    "node:os",
    "node:crypto",
    "node:stream",
    "node:http",
    "node:https",
  ],
  define: {
    // onnxruntime-web guards some code paths behind NODE_ENV
    "process.env.NODE_ENV": '"production"',
  },
  // Polyfill `process` so that onnxruntime-node detection code
  // (process.platform / process.arch switch statements) doesn't throw
  // ReferenceError in the browser / module worker context.
  banner: {
    js: 'if(typeof process==="undefined")var process={env:{NODE_ENV:"production"},platform:"browser",arch:"x64",versions:{},stdout:{write:function(){}}};',
  },
  // Do NOT minify — the worker sets env.backends.onnx.wasm.wasmPaths at
  // runtime; keeping the code readable makes debugging easier.
  minify: false,
  treeShaking: true,
  logLevel: "warning",
})

console.log("✓  Bundled transformers.web.js → assets/vendors/")

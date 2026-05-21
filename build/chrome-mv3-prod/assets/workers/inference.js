/**
 * Inference Module Worker
 *
 * Runs as a TYPE:MODULE worker — this is the KEY FIX.
 * In a module worker, import() is the browser's native dynamic import,
 * NOT Parcel's require(). This lets ONNX Runtime Web load
 * ort-wasm-simd-threaded.jsep.mjs from chrome-extension:// URLs correctly.
 *
 * Parcel only processes files in src/. Files in assets/ are copied as-is,
 * so this file retains native ES module semantics at runtime.
 */

let generator = null

self.onmessage = async ({ data }) => {
  const { type, id } = data

  // ── Load Model ──────────────────────────────────────────────────
  if (type === "LOAD_MODEL") {
    try {
      // Native dynamic import — loads transformers.web.js as a real ES module.
      // Because we're inside a module worker, import() is handled by Chrome's
      // V8 engine directly, not by Parcel's CJS require() shim.
      console.debug('[Inference Worker] import transformers from', data.transformersUrl)
      const { pipeline, env } = await import(data.transformersUrl)

      env.allowLocalModels = false

      if (env.backends?.onnx?.wasm) {
        // Tell ONNX where to find the WASM + JSEP files in the extension package
        env.backends.onnx.wasm.wasmPaths = data.wasmPath
        // Disable threading — SharedArrayBuffer requires Cross-Origin Isolation
        // which Chrome extension workers don't provide
        env.backends.onnx.wasm.numThreads = 1
      }

      console.debug('[Inference Worker] initializing pipeline...')
      generator = await pipeline(
        "text-generation",
        "onnx-community/SmolLM2-360M-Instruct-ONNX",
        {
          dtype: "q4",
          device: "wasm",
          progress_callback: (d) => {
            // Debug log inside the worker for each progress callback
            try { console.debug('[Inference Worker] progress callback', d) } catch(e){}
            self.postMessage({ type: "PROGRESS", data: d })
          },
        },
      )

        console.debug('[Inference Worker] LOAD_MODEL_DONE')
        self.postMessage({ type: "LOAD_MODEL_DONE", id })
    } catch (err) {
        console.error('[Inference Worker] LOAD_MODEL_ERROR', err)
        self.postMessage({
          type: "LOAD_MODEL_ERROR",
          id,
          error: err instanceof Error ? err.message : String(err),
        })
    }
    return
  }

  // ── Generate Text ────────────────────────────────────────────────
  if (type === "GENERATE") {
    if (!generator) {
      console.warn('[Inference Worker] GENERATE called before model ready')
      self.postMessage({ type: "GENERATE_ERROR", id, error: "Model not loaded" })
      return
    }
    try {
      const output = await generator(data.messages, {
        max_new_tokens: data.maxTokens || 60,
        temperature: data.temperature || 0.8,
        top_p: data.topP || 0.9,
        do_sample: true,
        return_full_text: false,
      })

      // Transformers.js v3 chat format: [{generated_text: [{role, content}, ...]}]
      let text = ""
      if (Array.isArray(output) && output[0]?.generated_text) {
        const genText = output[0].generated_text
        if (Array.isArray(genText)) {
          const last = genText[genText.length - 1]
          text = (last?.content || "").trim()
        } else if (typeof genText === "string") {
          text = genText.trim()
        }
      }

      console.debug('[Inference Worker] GENERATE_DONE', { id })
      self.postMessage({ type: "GENERATE_DONE", id, text })
    } catch (err) {
      console.error('[Inference Worker] GENERATE_ERROR', err)
      self.postMessage({
        type: "GENERATE_ERROR",
        id,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
}

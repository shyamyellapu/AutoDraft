/**
 * AutoDraft Offscreen Document Script
 *
 * Runs inside a Chrome MV3 Offscreen Document — a regular page context
 * where new Worker() IS available (unlike the service worker background).
 *
 * Creates assets/workers/inference.js as a TYPE:MODULE worker so that
 * ONNX Runtime Web's dynamic import() calls are handled by V8 natively,
 * NOT converted to require() by Parcel's CJS bundler.
 *
 * This file is intentionally plain JavaScript (not TypeScript, not bundled).
 */

// ─── Worker Setup ─────────────────────────────────────────────────

const TRANSFORMERS_URL = chrome.runtime.getURL("assets/vendors/transformers.web.js")
const WASM_PATH = chrome.runtime.getURL("assets/transformers/")

let worker = null
let modelLoaded = false
let modelLoadPromise = null
let nextId = 1
const pending = new Map() // id → resolve(data)

// Progress tracking for file-by-file download reporting
const fileProgressMap = new Map()
let lastProgress = -1

function getOrCreateWorker() {
  if (worker) return worker

  worker = new Worker(
    chrome.runtime.getURL("assets/workers/inference.js"),
    { type: "module" }, // ← Native ES module: import() stays native
  )

  worker.onmessage = ({ data }) => {
    if (data.id !== undefined) {
      const resolve = pending.get(data.id)
      if (resolve) {
        pending.delete(data.id)
        resolve(data)
        return
      }
    }
    if (data.type === "PROGRESS") {
      onProgress(data.data)
    }
  }

  worker.onerror = (err) => {
    console.error("[AutoDraft Worker]", err)
    chrome.storage.local.set({
      autodraft_model_status: "error",
      autodraft_model_progress: 0,
      autodraft_model_error: err.message || "Worker crashed",
    })
    // Reset so loadModel can be retried
    modelLoaded = false
    modelLoadPromise = null
  }

  return worker
}

/** Send a message to the worker and return a promise for its id-matched reply. */
function workerCall(msg) {
  return new Promise((resolve) => {
    const id = nextId++
    pending.set(id, resolve)
    getOrCreateWorker().postMessage({ ...msg, id })
  })
}

// ─── Progress Handling ────────────────────────────────────────────

function onProgress(d) {
  if (!d?.file) return

  if (d.status === "initiate") {
    fileProgressMap.set(d.file, 0)
  } else if (d.status === "progress" && d.total) {
    fileProgressMap.set(d.file, d.loaded / d.total)
  } else if (d.status === "done") {
    fileProgressMap.set(d.file, 1)
  } else if (d.status === "ready") {
    chrome.storage.local.set({
      autodraft_model_status: "ready",
      autodraft_model_progress: 100,
      autodraft_model_error: null,
    })
    return
  }

  if (fileProgressMap.size > 0) {
    let sum = 0
    for (const v of fileProgressMap.values()) sum += v
    const avg = Math.round((sum / fileProgressMap.size) * 100)
    if (avg > lastProgress) {
      lastProgress = avg
      chrome.storage.local.set({
        autodraft_model_status: "loading",
        autodraft_model_progress: avg,
        autodraft_model_error: null,
      })
    }
  }
}

// ─── Model Loading ────────────────────────────────────────────────

function ensureModelLoaded() {
  if (modelLoaded) return Promise.resolve()
  if (modelLoadPromise) return modelLoadPromise

  modelLoadPromise = workerCall({
    type: "LOAD_MODEL",
    transformersUrl: TRANSFORMERS_URL,
    wasmPath: WASM_PATH,
  }).then((result) => {
    modelLoadPromise = null
    if (result.type === "LOAD_MODEL_DONE") {
      modelLoaded = true
    } else {
      const msg = result.error || "Model load failed"
      chrome.storage.local.set({
        autodraft_model_status: "error",
        autodraft_model_progress: 0,
        autodraft_model_error: msg,
      })
      throw new Error(msg)
    }
  }, (err) => {
    modelLoadPromise = null
    throw err
  })

  return modelLoadPromise
}

// ─── Message Handler ──────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.target !== "offscreen") return false

  // ── Load Model (fire-and-forget; progress flows via storage) ────
  if (message.type === "OFFSCREEN_LOAD_MODEL") {
    sendResponse({ ack: true }) // Immediate acknowledgment so caller knows message arrived
    ensureModelLoaded().catch((err) => {
      console.error("[AutoDraft Offscreen] Load error:", err)
    })
    return false // sendResponse already called synchronously
  }

  // ── Generate Text (request/response) ────────────────────────────
  if (message.type === "OFFSCREEN_GENERATE") {
    ;(async () => {
      try {
        await ensureModelLoaded()
        const result = await workerCall({
          type: "GENERATE",
          messages: message.messages,
          maxTokens: message.maxTokens || 60,
          temperature: message.temperature || 0.8,
          topP: message.topP || 0.9,
        })
        if (result.type === "GENERATE_DONE") {
          sendResponse({ ok: true, text: result.text ?? "" })
        } else {
          sendResponse({ ok: false, error: result.error || "Generation failed" })
        }
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
      }
    })()
    return true // keep channel open for async sendResponse
  }

  return false
})

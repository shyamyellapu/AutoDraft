/**
 * AI Model Manager
 *
 * MV3 service workers do NOT have the Worker constructor.
 * Instead, this module delegates all ONNX/WASM operations to an
 * Offscreen Document (assets/offscreen.html), which is a regular
 * page context where new Worker() IS available.
 *
 * The offscreen document in turn creates assets/workers/inference.js
 * as a TYPE:MODULE worker. Because that worker is a native ES module,
 * ONNX Runtime Web's dynamic import() calls work correctly — they
 * are handled by V8 natively, not converted to require() by Parcel.
 *
 * Communication chain:
 *   Service Worker ──sendMessage──> Offscreen Document ──postMessage──> Module Worker ──import()──> ONNX
 *
 * This file keeps the same public API (loadModel, generateText,
 * isModelLoaded, getModelStatus, updateStorage) so callers don't change.
 */

import type { ModelStatus } from "~/types"

// ─── In-memory State ──────────────────────────────────────────────

let currentStatus: ModelStatus = "idle"
let loadError: string | null = null
let loadProgress = 0
let loadStarted = false

// True only when the offscreen worker has the model loaded in THIS session.
// Always starts false after extension restart so we re-load from ONNX cache.
let workerModelReady = false
let modelLoadPromise: Promise<void> | null = null

// ─── Storage Helpers ──────────────────────────────────────────────

export function updateStorage(
  status: ModelStatus,
  progress: number,
  error: string | null,
) {
  currentStatus = status
  loadProgress = progress
  loadError = error

  chrome.storage.local
    .set({
      autodraft_model_status: status,
      autodraft_model_progress: progress,
      autodraft_model_error: error,
    })
    .catch(() => {})
}

// Keep currentStatus in sync when the offscreen document writes to storage directly.
try {
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.autodraft_model_status) {
      currentStatus = changes.autodraft_model_status.newValue as ModelStatus
    }
    if (changes.autodraft_model_progress) {
      loadProgress = changes.autodraft_model_progress.newValue
    }
    if (changes.autodraft_model_error !== undefined) {
      loadError = changes.autodraft_model_error.newValue ?? null
    }
  })
} catch {}

// Restore state from storage on service-worker (re)start.
try {
  chrome.storage.local.get(
    ["autodraft_model_status", "autodraft_model_progress", "autodraft_model_error"],
    (res) => {
      if (res) {
        currentStatus = res.autodraft_model_status || "idle"
        loadProgress = res.autodraft_model_progress || 0
        loadError = res.autodraft_model_error || null

        // If the extension was killed mid-download, reset so the user can retry.
        // Guard: don't reset if loadModel() already started in this wake cycle.
        if (currentStatus === "loading" && !loadStarted) {
          updateStorage("idle", 0, "Download interrupted. Please try again.")
        }
      }
    },
  )
} catch {}

// ─── Offscreen Document Management ───────────────────────────────

// Deduplicate concurrent ensureOffscreen() calls to avoid racing on createDocument().
let _ensureOffscreenPromise: Promise<void> | null = null

/** Ensures the offscreen document exists. Creates it if not. Thread-safe. */
async function ensureOffscreen(): Promise<void> {
  if (_ensureOffscreenPromise) return _ensureOffscreenPromise

  const offscreen = (chrome as any).offscreen
  if (!offscreen) return

  _ensureOffscreenPromise = (async () => {
    try {
      const has = await offscreen.hasDocument()
      if (!has) {
        await offscreen.createDocument({
          url: chrome.runtime.getURL("assets/offscreen.html"),
          reasons: ["WORKERS"],
          justification: "Running ONNX model inference in a module web worker",
        })
        // Give the page a moment to register its chrome.runtime.onMessage listener.
        await new Promise<void>((r) => setTimeout(r, 150))
      }
    } finally {
      _ensureOffscreenPromise = null
    }
  })()

  return _ensureOffscreenPromise
}

/**
 * Sends OFFSCREEN_LOAD_MODEL and waits for an acknowledgment.
 * Retries up to 5 times with back-off (the offscreen may still be initializing).
 */
async function sendLoadModelToOffscreen(): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await new Promise<void>((r) => setTimeout(r, 300 * attempt))

    const acked = await new Promise<boolean>((resolve) => {
      chrome.runtime.sendMessage(
        { target: "offscreen", type: "OFFSCREEN_LOAD_MODEL" },
        (resp) => {
          if (chrome.runtime.lastError || !resp?.ack) resolve(false)
          else resolve(true)
        },
      )
    })

    if (acked) return
  }
  throw new Error("Offscreen document did not acknowledge LOAD_MODEL after 5 attempts")
}

/** Returns a promise that resolves/rejects based on storage status changes. */
function waitForStorageReady(): Promise<void> {
  return new Promise((resolve, reject) => {
    const TIMEOUT_MS = 10 * 60 * 1000 // 10 min max (large model download)
    const timer = setTimeout(() => {
      chrome.storage.onChanged.removeListener(listener)
      reject(new Error("Model load timed out"))
    }, TIMEOUT_MS)

    function finish(status: string, error?: string) {
      clearTimeout(timer)
      chrome.storage.onChanged.removeListener(listener)
      if (status === "ready") resolve()
      else reject(new Error(error || "Model load failed"))
    }

    const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
      const s = changes.autodraft_model_status?.newValue
      if (s === "ready") finish("ready")
      else if (s === "error") finish("error", changes.autodraft_model_error?.newValue)
    }
    chrome.storage.onChanged.addListener(listener)

    // Immediate check in case it already resolved (or errored)
    chrome.storage.local.get("autodraft_model_status", (res) => {
      const s: string = res.autodraft_model_status
      if (s === "ready") finish("ready")
      else if (s === "error") finish("error", loadError || undefined)
    })
  })
}

// ─── Public API ───────────────────────────────────────────────────

export function getModelStatus(): {
  status: ModelStatus
  progress: number
  error: string | null
} {
  return { status: currentStatus, progress: loadProgress, error: loadError }
}

export async function loadModel(): Promise<void> {
  console.debug('[MODEL] loadModel called')
  if (workerModelReady) {
    console.debug('[MODEL] Model already ready')
    return
  }
  if (modelLoadPromise) {
    console.debug('[MODEL] Model load in progress, waiting...')
    return modelLoadPromise
  }

  // Check storage first — another context (e.g. the popup) may have already
  // started or finished the download.
  const stored = await new Promise<Record<string, any>>((resolve) =>
    chrome.storage.local.get(["autodraft_model_status", "autodraft_model_error"], resolve),
  )
  const storedStatus: string = stored.autodraft_model_status || "idle"
  console.debug('[MODEL] Checked storage, status:', storedStatus)

  if (storedStatus === "ready" || storedStatus === "generating") {
    // Model is cached (or was mid-generation when SW restarted) — treat as ready.
    // "generating" can get stuck in storage if the SW was killed during a prior run.
    console.debug('[MODEL] Storage says ready/generating, pre-warming offscreen in background')
    workerModelReady = true
    currentStatus = "ready"
    // CRITICAL FIX: Fire-and-forget offscreen warm-up.
    // Without this, every MV3 service-worker restart leaves the offscreen with
    // modelLoaded=false. The first OFFSCREEN_GENERATE then has to reload ~200 MB
    // from ONNX cache (60-120 s) while the content-script 60 s timeout fires.
    // Starting the load here gives it a head-start before generateText() is called.
    ;(async () => {
      try {
        await ensureOffscreen()
        await sendLoadModelToOffscreen()
        console.debug('[MODEL] Background offscreen warm-up complete')
      } catch (e) {
        // Non-fatal: generateText() will call ensureModelLoaded() inline if needed.
        console.debug('[MODEL] Background offscreen warm-up skipped:', e)
      }
    })()
    return
  }

  if (storedStatus === "loading") {
    // Popup (or another context) is already downloading — just wait for it
    console.debug('[MODEL] Storage says loading, waiting for download...')
    modelLoadPromise = waitForStorageReady()
      .then(() => {
        console.debug('[MODEL] waitForStorageReady completed')
        workerModelReady = true
        modelLoadPromise = null
      })
      .catch((err) => {
        console.error('[MODEL] waitForStorageReady error:', err)
        modelLoadPromise = null
        throw err
      })
    return modelLoadPromise
  }

  // Nothing is loading yet — trigger download via the offscreen document
  console.debug('[MODEL] Starting new download...')
  loadStarted = true
  updateStorage("loading", 0, null)

  modelLoadPromise = (async () => {
    try {
      console.debug('[MODEL] Ensuring offscreen exists...')
      await ensureOffscreen()
      console.debug('[MODEL] Sending OFFSCREEN_LOAD_MODEL message...')
      await sendLoadModelToOffscreen()
      console.debug('[MODEL] OFFSCREEN_LOAD_MODEL sent, waiting for ready...')
      await waitForStorageReady()
      console.debug('[MODEL] Storage ready, setting workerModelReady=true')
      workerModelReady = true
    } catch (err) {
      console.error('[MODEL] loadModel error:', err)
      throw err
    } finally {
      modelLoadPromise = null
    }
  })()

  return modelLoadPromise
}

export async function generateText(
  prompt: string | Array<{ role: string; content: string }>,
  options: { maxTokens?: number; temperature?: number; topP?: number } = {},
): Promise<string> {
  const promptLen = Array.isArray(prompt) ? prompt.length : prompt?.length ?? 0
  console.debug('[MODEL] generateText called:', { promptLen, opts: options })
  const logGen = (entry: Record<string, any>) => {
    try {
      const finalEntry = { ...entry, ts: Date.now() }
      console.debug('[MODEL] logGen:', finalEntry)
      chrome.storage.local.get(["autodraft_model_logs"], (res) => {
        try {
          const arr = Array.isArray(res?.autodraft_model_logs) ? res.autodraft_model_logs : []
          arr.push(finalEntry)
          if (arr.length > 150) arr.splice(0, arr.length - 150)
          chrome.storage.local.set({ autodraft_model_logs: arr }, () => {
            if (chrome.runtime.lastError) {
              console.error('[MODEL] Storage set error:', chrome.runtime.lastError)
            }
          })
        } catch (e) {
          console.error('[MODEL] logGen storage error:', e)
        }
      })
    } catch (e) {
      console.error('[MODEL] logGen outer error:', e)
    }
  }

  logGen({ event: "model_generateText_start", promptLen: prompt?.length ?? 0 })
  console.debug('[MODEL] Checking if model ready: workerModelReady=', workerModelReady)
  if (!workerModelReady) {
    logGen({ event: "model_loading_before_generate" })
    console.debug('[MODEL] Model not ready, calling loadModel()')
    await loadModel()
    console.debug('[MODEL] loadModel() completed')
  }

  currentStatus = "generating"
  // Reflect generating status in storage so UI can update
  try {
    chrome.storage.local.set({ autodraft_model_status: "generating" }).catch(() => {})
  } catch {}
  await ensureOffscreen()

  return new Promise<string>((resolve, reject) => {
    logGen({ event: "model_sendMessage_offscreen" })
    chrome.runtime.sendMessage(
      {
        target: "offscreen",
        type: "OFFSCREEN_GENERATE",
        messages: prompt,
        maxTokens: options.maxTokens ?? 60,
        temperature: options.temperature ?? 0.8,
        topP: options.topP ?? 0.9,
      },
      (response) => {
        currentStatus = "ready"
        // Reset storage status so the next loadModel() call sees "ready" and
        // skips the expensive re-download path (otherwise it gets stuck on "generating").
        try {
          chrome.storage.local.set({ autodraft_model_status: "ready", autodraft_model_progress: 100 }).catch(() => {})
        } catch {}
        logGen({ event: "model_response_received", ok: response?.ok, hasError: !!response?.error })
        if (chrome.runtime.lastError) {
          logGen({ event: "model_ipc_error", error: chrome.runtime.lastError.message })
          reject(new Error(chrome.runtime.lastError.message || "Offscreen IPC failed"))
          return
        }
        if (response?.ok) {
          logGen({ event: "model_generateText_ok", textLen: response.text?.length ?? 0 })
          resolve(response.text ?? "")
        } else {
          logGen({ event: "model_generateText_error_response", error: response?.error })
          reject(new Error(response?.error || "Generation failed"))
        }
      },
    )
  })
}

export function isModelLoaded(): boolean {
  return workerModelReady
}



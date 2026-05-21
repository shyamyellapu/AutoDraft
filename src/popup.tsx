/**
 * AutoDraft Popup — Extension popup page.
 * Shows model status, download button, privacy notice, and settings.
 */

import React, { useState, useEffect, useCallback } from "react"
import "./style.css"

type ModelStatus = "idle" | "loading" | "ready" | "generating" | "error"

const STATUS_CONFIG: Record<ModelStatus, { label: string; color: string; icon: string }> = {
  idle: { label: "Not Loaded", color: "#94a3b8", icon: "○" },
  loading: { label: "Downloading...", color: "#fbbf24", icon: "◌" },
  ready: { label: "Ready", color: "#22c55e", icon: "●" },
  generating: { label: "Generating...", color: "#3b82f6", icon: "◉" },
  error: { label: "Error", color: "#ef4444", icon: "✕" },
}

function Popup() {
  const lastProgressText = (p: number) => {
    if (p >= 100) return "Finishing..."
    if (p <= 0) return "Starting..."
    return "Downloading"
  }
  const [status, setStatus] = useState<ModelStatus>("idle")
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [enabled, setEnabled] = useState(true)
  const [logs, setLogs] = useState<any[]>([])

  // Keep service worker alive while popup is open
  useEffect(() => {
    const port = chrome.runtime.connect({ name: "autodraft-popup-alive" })
    return () => {
      port.disconnect()
    }
  }, [])

  // Sync state with chrome.storage.local
  useEffect(() => {
    // Get initial state and recent logs
    chrome.storage.local.get(
      ["autodraft_model_status", "autodraft_model_progress", "autodraft_model_error", "autodraft_model_logs"],
      (res) => {
        if (res) {
          setStatus(res.autodraft_model_status || "idle")
          setProgress(res.autodraft_model_progress || 0)
          setError(res.autodraft_model_error || null)
          setLogs(Array.isArray(res.autodraft_model_logs) ? res.autodraft_model_logs : [])
        }
      }
    )

    // Listen for changes
    const handleStorageChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string,
    ) => {
      if (areaName === "local") {
        if (changes.autodraft_model_status) {
          setStatus(changes.autodraft_model_status.newValue)
        }
        if (changes.autodraft_model_progress) {
          setProgress(changes.autodraft_model_progress.newValue)
        }
        if (changes.autodraft_model_error) {
          setError(changes.autodraft_model_error.newValue)
        }
        if (changes.autodraft_model_logs) {
          setLogs(Array.isArray(changes.autodraft_model_logs.newValue) ? changes.autodraft_model_logs.newValue : [])
        }
      }
    }

    chrome.storage.onChanged.addListener(handleStorageChange)
    return () => {
      chrome.storage.onChanged.removeListener(handleStorageChange)
    }
  }, [])

  // Load settings
  useEffect(() => {
    chrome.storage.local.get("autodraft_settings", (result) => {
      if (result.autodraft_settings) {
        setEnabled(result.autodraft_settings.enabled ?? true)
      }
    })
  }, [])

  const handleLoadModel = useCallback(() => {
    setStatus("loading")
    setError(null)
    setProgress(0)

    const appendLog = (entry: Record<string, any>) => {
      try {
        chrome.storage.local.get(["autodraft_model_logs"], (res) => {
          const arr = Array.isArray(res?.autodraft_model_logs) ? res!.autodraft_model_logs : []
          arr.push(entry)
          if (arr.length > 50) arr.splice(0, arr.length - 50)
          chrome.storage.local.set({ autodraft_model_logs: arr }).catch(() => {})
        })
      } catch {}
    }

    appendLog({ ts: Date.now(), event: "popup_LOAD_MODEL_start" })

    // Persist initial state (coordinates with background service worker)
    chrome.storage.local.set({
      autodraft_model_status: "loading",
      autodraft_model_progress: 0,
      autodraft_model_error: null,
    })

    // Create the module worker directly here in the popup page context.
    // Popup pages are regular browser pages — new Worker() is fully supported.
    // This bypasses the background service worker entirely for the download,
    // avoiding the IPC race that caused "model not downloading".
    const worker = new Worker(
      chrome.runtime.getURL("assets/workers/inference.js"),
      { type: "module" },
    )

    const fileProgressMap = new Map<string, number>()
    let lastPct = -1

    const writeProgress = (pct: number) => {
      if (pct > lastPct) {
        lastPct = pct
        chrome.storage.local.set({
          autodraft_model_status: "loading",
          autodraft_model_progress: pct,
          autodraft_model_error: null,
        })
      }
    }

    worker.onmessage = ({ data }: MessageEvent) => {
      // Persist a log for each worker message we receive in the popup
      try {
        appendLog({ ts: Date.now(), event: "worker_message", type: data.type, data: data })
      } catch {}
      if (data.type === "PROGRESS") {
        const d = data.data
        if (!d?.file) return
        if (d.status === "initiate") fileProgressMap.set(d.file, 0)
        else if (d.status === "progress" && d.total)
          fileProgressMap.set(d.file, d.loaded / d.total)
        else if (d.status === "done") fileProgressMap.set(d.file, 1)
        else if (d.status === "ready") {
          chrome.storage.local.set({
            autodraft_model_status: "ready",
            autodraft_model_progress: 100,
            autodraft_model_error: null,
          })
          worker.terminate()
          return
        }
        if (fileProgressMap.size > 0) {
          let sum = 0
          for (const v of fileProgressMap.values()) sum += v
          writeProgress(Math.round((sum / fileProgressMap.size) * 100))
        }
      } else if (data.type === "LOAD_MODEL_DONE") {
        chrome.storage.local.set({
          autodraft_model_status: "ready",
          autodraft_model_progress: 100,
          autodraft_model_error: null,
        })
        appendLog({ ts: Date.now(), event: "popup_LOAD_MODEL_done" })
        worker.terminate()
      } else if (data.type === "LOAD_MODEL_ERROR") {
        chrome.storage.local.set({
          autodraft_model_status: "error",
          autodraft_model_progress: 0,
          autodraft_model_error: data.error || "Download failed",
        })
        appendLog({ ts: Date.now(), event: "popup_LOAD_MODEL_error", error: data.error })
        worker.terminate()
      }
    }

    worker.onerror = (err: ErrorEvent) => {
      chrome.storage.local.set({
        autodraft_model_status: "error",
        autodraft_model_progress: 0,
        autodraft_model_error: err.message || "Worker error",
      })
    }

    worker.postMessage({
      type: "LOAD_MODEL",
      id: 1,
      transformersUrl: chrome.runtime.getURL("assets/vendors/transformers.web.js"),
      wasmPath: chrome.runtime.getURL("assets/transformers/"),
    })
  }, [])

  const toggleEnabled = useCallback(() => {
    const newEnabled = !enabled
    setEnabled(newEnabled)
    chrome.storage.local.set({
      autodraft_settings: { enabled: newEnabled, shortcutKey: "Alt+R" },
    })
  }, [enabled])

  const cfg = STATUS_CONFIG[status]

  return (
    <div className="w-[360px] min-h-[440px] bg-surface-950 text-surface-50 p-0 overflow-hidden">
      {/* Header */}
      <div className="glass px-5 py-4 border-b border-surface-700/30">
        <div className="flex items-center gap-3">
          <span className="text-2xl">✨</span>
          <div>
            <h1 className="text-lg font-bold text-gradient">AutoDraft</h1>
            <p className="text-[11px] text-surface-200/60 tracking-wide">
              AI Reply Generator for WhatsApp
            </p>
          </div>
        </div>
      </div>

      <div className="p-5 space-y-4">
        {/* Model Status Card */}
        <div className="glass rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-semibold text-surface-200/70 uppercase tracking-wider">
              AI Model
            </span>
            <div className="flex items-center gap-2">
              <span style={{ color: cfg.color }} className="text-sm">{cfg.icon}</span>
              <span style={{ color: cfg.color }} className="text-xs font-semibold">
                {cfg.label}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-surface-200/50 mb-3">
            SmolLM2-360M-Instruct · ~200MB · Runs locally
          </p>

          {/* Progress bar for loading */}
          {status === "loading" && (
            <div className="w-full h-1.5 bg-surface-800 rounded-full overflow-hidden mb-3">
              <div
                className="h-full bg-gradient-to-r from-green-500 to-green-400 rounded-full transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
              <div className="mt-2 flex items-center justify-between">
                <div className="text-[11px] text-surface-200/50">{progress}%</div>
                <div className="text-[11px] text-surface-200/50">{lastProgressText(progress)}</div>
              </div>
            </div>
          )}

          {error && (
            <p className="text-[11px] text-red-400 mb-3 bg-red-950/30 rounded-lg p-2">
              {error}
            </p>
          )}

          {/* Recent logs for diagnostics */}
          {status === "loading" && logs.length > 0 && (
            <div className="mt-2 text-[11px] text-surface-200/60 max-h-24 overflow-auto bg-surface-900/20 rounded p-2">
              {logs.slice(-5).reverse().map((l, i) => (
                <div key={i} className="mb-1">
                  <span className="text-surface-300">{new Date(l.ts).toLocaleTimeString()}</span>
                  <span className="text-surface-200/60"> — {l.file} — {l.status}
                    {l.total ? ` — ${Math.round((l.loaded || 0) / (l.total || 1) * 100)}%` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}

          {(status === "idle" || status === "error") && (
            <button
              onClick={handleLoadModel}
              className="w-full py-2.5 rounded-lg font-semibold text-sm bg-gradient-to-r from-green-600 to-green-500 hover:from-green-500 hover:to-green-400 text-white transition-all duration-200 glow-green active:scale-[0.98]"
            >
              {status === "error" ? "↻ Retry Download" : "⬇ Download & Load Model"}
            </button>
          )}

          {status === "ready" && (
            <div className="flex items-center gap-2 py-2 px-3 bg-green-950/30 border border-green-800/30 rounded-lg">
              <span className="text-green-400 text-sm">✓</span>
              <span className="text-green-300 text-xs font-medium">
                Model loaded and ready
              </span>
            </div>
          )}
        </div>

        {/* Settings */}
        <div className="glass rounded-xl p-4">
          <span className="text-xs font-semibold text-surface-200/70 uppercase tracking-wider block mb-3">
            Settings
          </span>

          <div className="flex items-center justify-between py-2">
            <div>
              <p className="text-sm font-medium">Enable AutoDraft</p>
              <p className="text-[11px] text-surface-200/50">
                Show overlay on WhatsApp Web
              </p>
            </div>
            <button
              onClick={toggleEnabled}
              className={`relative w-11 h-6 rounded-full transition-colors duration-200 ${
                enabled ? "bg-green-500" : "bg-surface-700"
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform duration-200 ${
                  enabled ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          <div className="border-t border-surface-700/30 mt-2 pt-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">Keyboard Shortcut</p>
              <kbd className="px-2 py-1 bg-surface-800 border border-surface-700/50 rounded text-[11px] font-mono text-surface-200/70">
                Alt + R
              </kbd>
            </div>
          </div>
        </div>

        {/* Privacy Notice */}
        <div className="glass rounded-xl p-4">
          <div className="flex items-start gap-3">
            <span className="text-lg mt-0.5">🔒</span>
            <div>
              <p className="text-sm font-semibold text-green-400 mb-1">
                100% Private
              </p>
              <p className="text-[11px] text-surface-200/50 leading-relaxed">
                Your conversations never leave your device. All AI processing
                happens locally in your browser. No data is sent to any server.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="px-5 py-3 border-t border-surface-700/20 text-center">
        <p className="text-[10px] text-surface-200/30">
          AutoDraft v0.1.0 · Built with Transformers.js
        </p>
      </div>
    </div>
  )
}

export default Popup

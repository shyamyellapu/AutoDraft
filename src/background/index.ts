/**
 * Background Service Worker — AI Inference Engine.
 * Handles model loading, generation requests, and status reporting.
 */

import { generateDrafts } from "~/ai/generator"
import { loadModel, getModelStatus } from "~/ai/model"
import type { BackgroundRequest, GenerateResponse, ModelStatusResponse } from "~/types"

// ─── Message Handler ─────────────────────────────────────────────

chrome.runtime.onMessage.addListener(
  (
    message: BackgroundRequest,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response: GenerateResponse | ModelStatusResponse) => void,
  ) => {
    console.debug('[BG] onMessage received:', { type: message.type })
    const logBg = (entry: Record<string, any>) => {
      try {
        const finalEntry = { ...entry, ts: Date.now() }
        console.debug('[BG] logBg:', finalEntry)
        chrome.storage.local.get(["autodraft_model_logs"], (res) => {
          try {
            const arr = Array.isArray(res?.autodraft_model_logs) ? res.autodraft_model_logs : []
            arr.push(finalEntry)
            if (arr.length > 100) arr.splice(0, arr.length - 100)
            chrome.storage.local.set({ autodraft_model_logs: arr }, () => {
              if (chrome.runtime.lastError) {
                console.error('[BG] Storage set error:', chrome.runtime.lastError)
              }
            })
          } catch (e) {
            console.error('[BG] logBg storage error:', e)
          }
        })
      } catch (e) {
        console.error('[BG] logBg outer error:', e)
      }
    }

    switch (message.type) {
      case "GENERATE_REPLIES":
        logBg({ event: "bg_generate_request", contactName: message.contactName, msgCount: message.messages?.length || 0 })
        console.debug('[BG] GENERATE_REPLIES: starting handleGenerate')

        handleGenerate(message.messages, message.contactName)
          .then((response) => {
            console.debug('[BG] handleGenerate resolved:', { hasDrafts: !!response.drafts, draftCount: response.drafts?.length || 0, hasError: !!response.error })
            logBg({ event: "bg_generate_response", ok: !response.error, draftCount: response.drafts?.length || 0 })
            sendResponse(response)
          })
          .catch((err) => {
            const errMsg = err instanceof Error ? err.message : "Generation failed"
            console.error('[BG] handleGenerate rejected:', err, errMsg)
            logBg({ event: "bg_generate_catch", error: errMsg })
            sendResponse({
              type: "GENERATE_REPLIES_RESPONSE",
              drafts: [],
              error: errMsg,
            })
          })
        return true // Keep channel open for async response

      case "MODEL_STATUS":
        console.debug('[BG] MODEL_STATUS request')
        chrome.storage.local.get(["autodraft_model_status", "autodraft_model_progress", "autodraft_model_error"], (res) => {
          const status = {
            status: (res?.autodraft_model_status || getModelStatus().status) as any,
            progress: typeof res?.autodraft_model_progress === "number" ? res.autodraft_model_progress : getModelStatus().progress,
            error: res?.autodraft_model_error || getModelStatus().error,
          }
          console.debug('[BG] MODEL_STATUS response:', status)
          logBg({ event: "bg_model_status", status: status.status, progress: status.progress })
          sendResponse({
            type: "MODEL_STATUS_RESPONSE",
            status: status.status,
            progress: status.progress,
            error: status.error || undefined,
          })
        })
        return true

      case "WARMUP_MODEL":
        console.debug('[BG] WARMUP_MODEL request')
        logBg({ event: "bg_warmup" })
        // Trigger model load asynchronously
        loadModel().catch((err) => {
          console.error("[BG] Warmup failed:", err)
          logBg({ event: "bg_warmup_error", error: err instanceof Error ? err.message : String(err) })
        })

        // Respond immediately with loading status so popup doesn't block
        sendResponse({
          type: "MODEL_STATUS_RESPONSE",
          status: "loading",
          progress: 0,
        })
        return false

      default:
        return false
    }
  },
)

// ─── Port Connection (Keep Alive) ────────────────────────────────

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "autodraft-popup-alive") {
    const pingInterval = setInterval(() => {
      try {
        port.postMessage({ ping: true })
      } catch {
        clearInterval(pingInterval)
      }
    }, 10000)

    port.onDisconnect.addListener(() => {
      clearInterval(pingInterval)
    })
  }
})

// ─── Generate Handler ────────────────────────────────────────────

async function handleGenerate(
  messages: any[],
  contactName: string,
): Promise<GenerateResponse> {
  console.debug('[BG] handleGenerate called:', { msgCount: messages?.length || 0, contactName })
  try {
    console.debug('[BG] Calling generateDrafts...')
    const drafts = await generateDrafts(messages, contactName)
    console.debug('[BG] generateDrafts returned:', { draftCount: drafts?.length || 0 })
    return {
      type: "GENERATE_REPLIES_RESPONSE",
      drafts,
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Generation failed"
    console.error('[BG] handleGenerate error:', err, errMsg)
    return {
      type: "GENERATE_REPLIES_RESPONSE",
      drafts: [],
      error: errMsg,
    }
  }
}

// ─── Install Handler ─────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  console.log("[AutoDraft] Extension installed — model will load on first use")
})

export {}

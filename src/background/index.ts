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
    switch (message.type) {
      case "GENERATE_REPLIES":
        handleGenerate(message.messages, message.contactName)
          .then((response) => sendResponse(response))
          .catch((err) =>
            sendResponse({
              type: "GENERATE_REPLIES_RESPONSE",
              drafts: [],
              error: err instanceof Error ? err.message : "Generation failed",
            }),
          )
        return true // Keep channel open for async response

      case "MODEL_STATUS":
        const status = getModelStatus()
        sendResponse({
          type: "MODEL_STATUS_RESPONSE",
          status: status.status,
          progress: status.progress,
          error: status.error || undefined,
        })
        return false

      case "WARMUP_MODEL":
        // Trigger model load asynchronously
        loadModel().catch((err) => {
          console.error("[AutoDraft] Warmup failed:", err)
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
  try {
    const drafts = await generateDrafts(messages, contactName)
    return {
      type: "GENERATE_REPLIES_RESPONSE",
      drafts,
    }
  } catch (err) {
    return {
      type: "GENERATE_REPLIES_RESPONSE",
      drafts: [],
      error: err instanceof Error ? err.message : "Generation failed",
    }
  }
}

// ─── Install Handler ─────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  console.log("[AutoDraft] Extension installed — model will load on first use")
})

export {}

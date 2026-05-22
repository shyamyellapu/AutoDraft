/**
 * WhatsApp Content Script — Plasmo CSUI.
 * Detects WhatsApp Web, observes chat changes, renders overlay UI in Shadow DOM.
 */

import type { PlasmoCSConfig, PlasmoGetStyle, PlasmoGetShadowHostId } from "plasmo"
import React, { useState, useEffect, useCallback, useRef } from "react"

import { Overlay } from "~/components/Overlay"
import { ChatObserver } from "~/lib/observer"
import { extractMessages } from "~/lib/extractor"
import { getActiveContactName, insertTextIntoWhatsApp } from "~/utils/whatsapp"
import { getCachedDrafts, saveCachedDrafts } from "~/utils/storage"
import type { DraftReply, Message, ModelStatus } from "~/types"

import overlayStyles from "data-text:~/styles/overlay.css"

// ─── Plasmo Configuration ────────────────────────────────────────

export const config: PlasmoCSConfig = {
  matches: ["https://web.whatsapp.com/*"],
  run_at: "document_idle",
}

export const getShadowHostId: PlasmoGetShadowHostId = () => "autodraft-host"

export const getStyle: PlasmoGetStyle = () => {
  const style = document.createElement("style")
  style.textContent = overlayStyles
  return style
}

// ─── Main Component ──────────────────────────────────────────────

const WhatsAppOverlay: React.FC = () => {
  const [messages, setMessages] = useState<Message[]>([])
  const [drafts, setDrafts] = useState<DraftReply[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [modelStatus, setModelStatus] = useState<ModelStatus>("idle")
  const [noMessages, setNoMessages] = useState(false)
  const [generateError, setGenerateError] = useState<string | null>(null)
  const [logs, setLogs] = useState<any[]>([])
  const [isOnWhatsApp, setIsOnWhatsApp] = useState(false)
  const [isEnabled, setIsEnabled] = useState(true)
  const observerRef = useRef<ChatObserver | null>(null)

  // ── Check if we're on WhatsApp with an active chat ──────────
  useEffect(() => {
    const checkWhatsApp = () => {
      const hasChat =
        !!document.querySelector('[data-testid="conversation-panel-wrapper"]') ||
        !!document.querySelector("#main")
      setIsOnWhatsApp(hasChat)
    }

    checkWhatsApp()
    const interval = setInterval(checkWhatsApp, 2000)
    return () => clearInterval(interval)
  }, [])

  // ── Chat Observer ───────────────────────────────────────────
  useEffect(() => {
    if (!isOnWhatsApp) return

    const observer = new ChatObserver((reason) => {
      const extracted = extractMessages()
      if (extracted.length > 0) {
        const contactName = getActiveContactName()
        const withContact = extracted.map((m) => ({
          ...m,
          contactName: m.sender === "contact" ? contactName : undefined,
        }))
        setMessages(withContact)
        setDrafts([]) // Clear old drafts on chat change

        // Check cache
        getCachedDrafts(contactName, extracted).then((cached) => {
          if (cached) setDrafts(cached)
        })
      }
    })

    observer.start()
    observerRef.current = observer
    return () => observer.stop()
  }, [isOnWhatsApp])

  // ── Pre-warm model when chat becomes active ────────────────
  // This ensures the offscreen worker starts loading from ONNX cache early
  // so generation is fast by the time the user clicks refresh.
  useEffect(() => {
    if (!isOnWhatsApp) return
    chrome.runtime.sendMessage({ type: "WARMUP_MODEL" }, () => {
      if (chrome.runtime.lastError) { /* non-fatal */ }
    })
  }, [isOnWhatsApp])

  // ── Proactive message polling ──────────────────────────────
  // The ChatObserver only fires on mutations. If WhatsApp hasn't rendered
  // the header yet on init, messages stay empty. Poll until we find some.
  useEffect(() => {
    if (!isOnWhatsApp) return

    const tryExtract = () => {
      const fresh = extractMessages()
      if (fresh.length > 0) {
        const contactName = getActiveContactName()
        setMessages((prev) => {
          if (prev.length > 0) return prev // already populated
          return fresh.map((m) => ({
            ...m,
            contactName: m.sender === "contact" ? contactName : undefined,
          }))
        })
      }
    }

    tryExtract() // immediate attempt
    const poll = setInterval(tryExtract, 2000)
    return () => clearInterval(poll)
  }, [isOnWhatsApp])

  // ── Read settings (enable/disable overlay) ─────────────────
  useEffect(() => {
    let mounted = true
    chrome.storage.local.get("autodraft_settings", (res) => {
      if (!mounted) return
      const settings = res?.autodraft_settings
      setIsEnabled(settings?.enabled ?? true)
    })

    const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.autodraft_settings) {
        const newVal = changes.autodraft_settings.newValue
        setIsEnabled(newVal?.enabled ?? true)
      }
    }
    try {
      chrome.storage.onChanged.addListener(listener)
    } catch {}

    return () => {
      mounted = false
      try {
        chrome.storage.onChanged.removeListener(listener)
      } catch {}
    }
  }, [])

  // ── Keyboard Shortcut (ALT+R) ──────────────────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "r") {
        e.preventDefault()
        handleGenerate()
      }
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [messages])

  // ── Poll model status ──────────────────────────────────────
  useEffect(() => {
    const appendLog = (entry: Record<string, any>) => {
      try {
        chrome.storage.local.get(["autodraft_model_logs"], (res) => {
          const arr = Array.isArray(res?.autodraft_model_logs) ? res.autodraft_model_logs : []
          arr.push(entry)
          if (arr.length > 50) arr.splice(0, arr.length - 50)
          chrome.storage.local.set({ autodraft_model_logs: arr }).catch(() => {})
        })
      } catch {}
    }

    const pollStatus = () => {
      chrome.runtime.sendMessage({ type: "MODEL_STATUS" }, (response) => {
        const applyStatus = (status: ModelStatus, progress?: number) => {
          setModelStatus(status)
          appendLog({ ts: Date.now(), event: "poll_status_applied", status, progress })
          chrome.storage.local.get(["autodraft_model_logs"], (res) => {
            setLogs(Array.isArray(res?.autodraft_model_logs) ? res?.autodraft_model_logs : [])
          })
        }

        // Storage is the shared source of truth; use it first so popup/offscreen
        // updates win even if the service worker status cache is stale.
        chrome.storage.local.get(["autodraft_model_status", "autodraft_model_progress"], (res) => {
          const storedStatus = (res?.autodraft_model_status || "idle") as ModelStatus
          const storedProgress = typeof res?.autodraft_model_progress === "number" ? res.autodraft_model_progress : 0

          if (storedStatus !== "idle") {
            applyStatus(storedStatus, storedProgress)
            return
          }

          if (chrome.runtime.lastError || !response) {
            applyStatus("idle", 0)
            appendLog({ ts: Date.now(), event: "poll_fallback_storage", status: storedStatus, err: chrome.runtime.lastError?.message })
            return
          }

          if (response?.status) {
            applyStatus(response.status, response.progress)
          }
        })
      })
    }

    pollStatus()
    const interval = setInterval(pollStatus, 3000)

    // Listen for storage changes to immediately reflect status/progress
    const storageListener = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.autodraft_model_status) {
        console.debug('[CS] storage status changed:', changes.autodraft_model_status.newValue)
        setModelStatus(changes.autodraft_model_status.newValue)
      }
      if (changes.autodraft_model_logs) {
        setLogs(Array.isArray(changes.autodraft_model_logs.newValue) ? changes.autodraft_model_logs.newValue : [])
      }
    }
    try { chrome.storage.onChanged.addListener(storageListener) } catch {}

    return () => {
      clearInterval(interval)
      try { chrome.storage.onChanged.removeListener(storageListener) } catch {}
    }
  }, [])

  // ── Generate Drafts ────────────────────────────────────────
  const handleGenerate = useCallback(() => {
    if (isLoading) return
    setGenerateError(null)

    // If the observer hasn't populated messages yet, try a fresh DOM extraction now
    let msgsToSend = messages
    if (msgsToSend.length === 0) {
      const fresh = extractMessages()
      if (fresh.length > 0) {
        const name = getActiveContactName()
        msgsToSend = fresh.map((m) => ({
          ...m,
          contactName: m.sender === "contact" ? name : undefined,
        }))
        setMessages(msgsToSend)
      }
    }

    console.debug('[CS] handleGenerate called', { msgLen: msgsToSend.length, isLoading })
    if (msgsToSend.length === 0) {
      console.debug('[CS] handleGenerate: no messages found in DOM')
      setNoMessages(true)
      return
    }

    setNoMessages(false)
    setIsLoading(true)
    const contactName = getActiveContactName()
    const appendLog = (entry: Record<string, any>) => {
      try {
        const finalEntry = { ...entry, ts: Date.now() }
        console.debug('[CS] appendLog:', finalEntry)
        chrome.storage.local.get(["autodraft_model_logs"], (res) => {
          try {
            const arr = Array.isArray(res?.autodraft_model_logs) ? res.autodraft_model_logs : []
            arr.push(finalEntry)
            if (arr.length > 100) arr.splice(0, arr.length - 100)
            chrome.storage.local.set({ autodraft_model_logs: arr }, () => {
              if (chrome.runtime.lastError) {
                console.error('[CS] Storage set error:', chrome.runtime.lastError)
              }
            })
          } catch (e) {
            console.error('[CS] appendLog storage error:', e)
          }
        })
      } catch (e) {
        console.error('[CS] appendLog outer error:', e)
      }
    }

    appendLog({ event: "cs_generate_start", msgCount: msgsToSend.length, contactName })

    let responded = false
    const timeout = setTimeout(() => {
      if (!responded) {
        responded = true
        setIsLoading(false)
        setGenerateError("Timed out waiting for model. It may still be loading — try again in a moment.")
        appendLog({ event: "cs_generate_timeout", contactName })
        console.warn("[CS] GENERATE_REPLIES timed out after 180s")
      }
    }, 180000)

    console.debug('[CS] Sending GENERATE_REPLIES message...', { msgCount: msgsToSend.length })
    chrome.runtime.sendMessage(
      {
        type: "GENERATE_REPLIES",
        messages: msgsToSend,
        contactName,
      },
      (response) => {
        console.debug('[CS] sendMessage callback received:', { response, lastError: chrome.runtime.lastError })
        responded = true
        clearTimeout(timeout)
        setIsLoading(false)
        
        if (chrome.runtime.lastError) {
          appendLog({ event: "cs_generate_ipc_error", error: chrome.runtime.lastError.message })
          console.error('[CS] IPC error:', chrome.runtime.lastError)
          setGenerateError("Communication error — please try again.")
          return
        }
        
        appendLog({ event: "cs_generate_response_received", hasResponse: !!response, hasDrafts: response?.drafts?.length > 0, hasError: !!response?.error })
        if (response?.drafts?.length > 0) {
          appendLog({ event: "cs_generate_success", draftCount: response.drafts.length })
          setGenerateError(null)
          setDrafts(response.drafts)
          saveCachedDrafts(contactName, msgsToSend, response.drafts).catch((err) => {
            appendLog({ event: "cs_save_cache_error", error: err instanceof Error ? err.message : String(err) })
          })
        }
        if (response?.error) {
          appendLog({ event: "cs_generate_response_error", error: response.error })
          console.warn("[CS] Generation error:", response.error)
          setGenerateError("Generation failed: " + response.error)
        }
      },
    )
  }, [messages, isLoading, setMessages])

  // ── Insert into WhatsApp ───────────────────────────────────
  const handleInsert = useCallback((text: string) => {
    const success = insertTextIntoWhatsApp(text)
    if (!success) {
      // Fallback: copy to clipboard
      navigator.clipboard.writeText(text).catch(() => {})
    }
  }, [])

  // ── Copy to clipboard ─────────────────────────────────────
  const handleCopy = useCallback((text: string) => {
    navigator.clipboard.writeText(text).catch(() => {})
  }, [])

  // Don't render if not on an active WhatsApp chat or feature disabled
  if (!isOnWhatsApp || !isEnabled) return null

  return (
    <Overlay
      messages={messages}
      drafts={drafts}
      isLoading={isLoading}
      modelStatus={modelStatus}
      noMessages={noMessages}
      generateError={generateError}
      onGenerate={handleGenerate}
      onInsert={handleInsert}
      onCopy={handleCopy}
    />
  )
}

export default WhatsAppOverlay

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
  const [isOnWhatsApp, setIsOnWhatsApp] = useState(false)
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
    const pollStatus = () => {
      chrome.runtime.sendMessage({ type: "MODEL_STATUS" }, (response) => {
        if (response?.status) setModelStatus(response.status)
      })
    }

    pollStatus()
    const interval = setInterval(pollStatus, 3000)
    return () => clearInterval(interval)
  }, [])

  // ── Generate Drafts ────────────────────────────────────────
  const handleGenerate = useCallback(() => {
    if (messages.length === 0 || isLoading) return

    setIsLoading(true)
    const contactName = getActiveContactName()

    chrome.runtime.sendMessage(
      {
        type: "GENERATE_REPLIES",
        messages,
        contactName,
      },
      (response) => {
        setIsLoading(false)
        if (response?.drafts?.length > 0) {
          setDrafts(response.drafts)
          saveCachedDrafts(contactName, messages, response.drafts).catch(() => {})
        }
        if (response?.error) {
          console.warn("[AutoDraft] Generation error:", response.error)
        }
      },
    )
  }, [messages, isLoading])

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

  // Don't render if not on an active WhatsApp chat
  if (!isOnWhatsApp) return null

  return (
    <Overlay
      messages={messages}
      drafts={drafts}
      isLoading={isLoading}
      modelStatus={modelStatus}
      onGenerate={handleGenerate}
      onInsert={handleInsert}
      onCopy={handleCopy}
    />
  )
}

export default WhatsAppOverlay

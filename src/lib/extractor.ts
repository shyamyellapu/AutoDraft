/**
 * Message Extractor — Parses last N visible text messages from WhatsApp DOM.
 * Multi-strategy selector approach for resilience against DOM changes.
 */

import type { Message } from "~/types"
import { isVisible } from "~/utils/dom"

const MAX_MESSAGES = 5

/**
 * Extract the last N text messages from the active conversation.
 * Uses a multi-fallback selector chain.
 */
export function extractMessages(): Message[] {
  // Strategy 1: data-testid selectors (most reliable)
  let messages = extractViaTestId()

  // Strategy 2: role-based + structural selectors
  if (messages.length === 0) {
    messages = extractViaStructure()
  }

  // Strategy 3: class-pattern fallback
  if (messages.length === 0) {
    messages = extractViaClassPatterns()
  }

  // Return the last N messages
  return messages.slice(-MAX_MESSAGES)
}

// ─── Strategy 1: data-testid ─────────────────────────────────────

function extractViaTestId(): Message[] {
  const containers = document.querySelectorAll(
    '[data-testid="msg-container"]',
  )
  if (containers.length === 0) return []

  const messages: Message[] = []

  containers.forEach((container) => {
    if (!isVisible(container)) return

    // Skip non-text messages (images, stickers, deleted, system)
    if (
      container.querySelector('[data-testid="media-url-container"]') ||
      container.querySelector('[data-testid="sticker-container"]') ||
      container.querySelector('[data-testid="msg-revoked"]') ||
      container.querySelector('[data-testid="notification-template"]')
    ) {
      return
    }

    const textEl = container.querySelector(
      '[data-testid="msg-text"] .selectable-text',
    ) || container.querySelector('.selectable-text')

    if (!textEl?.textContent?.trim()) return

    const sender = detectSender(container)
    messages.push({
      sender,
      text: textEl.textContent.trim(),
      timestamp: extractTimestamp(container),
    })
  })

  return messages
}

// ─── Strategy 2: Structural patterns ─────────────────────────────

function extractViaStructure(): Message[] {
  // Look for the message list container
  const messageList =
    document.querySelector('[data-testid="conversation-panel-messages"]') ||
    document.querySelector('[role="application"] [role="list"]') ||
    document.querySelector("#main .copyable-area")

  if (!messageList) return []

  const messages: Message[] = []
  const rows = messageList.querySelectorAll('[role="row"]')

  rows.forEach((row) => {
    const selectableText = row.querySelector(".selectable-text")
    if (!selectableText?.textContent?.trim()) return

    // Skip system messages
    if (row.querySelector('[data-testid^="notification"]')) return

    const sender = detectSender(row)
    messages.push({
      sender,
      text: selectableText.textContent.trim(),
      timestamp: extractTimestamp(row),
    })
  })

  return messages
}

// ─── Strategy 3: Class-pattern fallback ──────────────────────────

function extractViaClassPatterns(): Message[] {
  const messages: Message[] = []

  // Look for elements with class patterns common to WhatsApp messages
  const candidates = document.querySelectorAll(
    '#main [class*="message"] .selectable-text',
  )

  candidates.forEach((el) => {
    if (!el.textContent?.trim()) return

    // Walk up to find the message container
    const container = el.closest('[class*="message"]')
    if (!container) return

    const sender = detectSender(container)
    messages.push({
      sender,
      text: el.textContent.trim(),
    })
  })

  return messages
}

// ─── Helpers ─────────────────────────────────────────────────────

function detectSender(container: Element): "user" | "contact" {
  // Check data-testid for msg-out vs msg-in
  const testId = container.getAttribute("data-testid") || ""
  if (testId.includes("out")) return "user"
  if (testId.includes("in")) return "contact"

  // Check class names for message-out / message-in patterns
  const classes = container.className || ""
  if (classes.includes("message-out")) return "user"
  if (classes.includes("message-in")) return "contact"

  // Positional heuristic: outgoing messages are typically right-aligned
  const rect = container.getBoundingClientRect()
  const parentRect = container.parentElement?.getBoundingClientRect()
  if (parentRect) {
    const centerX = rect.left + rect.width / 2
    const parentCenterX = parentRect.left + parentRect.width / 2
    if (centerX > parentCenterX) return "user"
  }

  return "contact"
}

function extractTimestamp(container: Element): string | undefined {
  // Try data-testid="msg-meta" for timestamp
  const meta = container.querySelector('[data-testid="msg-meta"]')
  if (meta?.textContent) return meta.textContent.trim()

  // Try any time element
  const timeEl = container.querySelector("time")
  if (timeEl) return timeEl.getAttribute("datetime") || timeEl.textContent?.trim()

  return undefined
}

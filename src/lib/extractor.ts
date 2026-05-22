/**
 * Message Extractor — Parses last N visible text messages from WhatsApp DOM.
 * Multi-strategy selector approach for resilience against DOM changes.
 */

import type { Message } from "~/types"

const MAX_MESSAGES = 5

/**
 * Extract the last N text messages from the active conversation.
 * Uses a multi-fallback selector chain.
 */
export function extractMessages(): Message[] {
  // Strategy 0: data-pre-plain-text attribute (most reliable — survives CSS obfuscation)
  let messages = extractViaPrePlainText()

  // Strategy 1: data-testid="msg-container" (reliable when present)
  if (messages.length === 0) {
    messages = extractViaTestId()
  }

  // Strategy 2: data-testid="msg-in" / "msg-out" (newer WhatsApp builds)
  if (messages.length === 0) {
    messages = extractViaMsgInOut()
  }

  // Strategy 3: role-based + structural selectors
  if (messages.length === 0) {
    messages = extractViaStructure()
  }

  // Strategy 4: class-pattern fallback
  if (messages.length === 0) {
    messages = extractViaClassPatterns()
  }

  // Strategy 5: broad .selectable-text sweep inside the conversation panel
  if (messages.length === 0) {
    messages = extractViaBroadSweep()
  }

  console.debug('[Extractor] extractMessages result:', messages.length, 'messages')
  // Return the last N messages
  return messages.slice(-MAX_MESSAGES)
}

// ─── Strategy 0: data-pre-plain-text (survives CSS class obfuscation) ──────

function extractViaPrePlainText(): Message[] {
  const containers = document.querySelectorAll('[data-pre-plain-text]')
  if (containers.length === 0) return []

  const seen = new Set<string>()
  const messages: Message[] = []

  containers.forEach((container) => {
    // Get the message text from inside the container
    const textEl =
      container.querySelector('.selectable-text') ||
      container.querySelector('.copyable-text') ||
      container.querySelector('span[dir]')

    const text = textEl?.textContent?.trim()
    if (!text || seen.has(text)) return
    seen.add(text)

    // Skip system / notification messages (no real conversation text)
    if (
      container.querySelector('[data-testid="msg-revoked"]') ||
      container.querySelector('[data-testid="notification-template"]')
    ) return

    // Determine sender by walking up the ancestor chain
    let sender: "user" | "contact" = "contact"
    let el: Element | null = container
    for (let i = 0; i < 8 && el; i++, el = el.parentElement) {
      const testId = el.getAttribute("data-testid") || ""
      if (testId.includes("-out") || testId === "msg-out") { sender = "user"; break }
      if (testId.includes("-in") || testId === "msg-in") { sender = "contact"; break }
      const cls = typeof el.className === "string" ? el.className : ""
      if (cls.includes("message-out")) { sender = "user"; break }
      if (cls.includes("message-in")) { sender = "contact"; break }
    }

    messages.push({ sender, text, timestamp: extractTimestamp(container) })
  })

  return messages
}

// ─── Strategy 1: data-testid="msg-container" ─────────────────────

function extractViaTestId(): Message[] {
  const containers = document.querySelectorAll(
    '[data-testid="msg-container"]',
  )
  if (containers.length === 0) return []

  const messages: Message[] = []

  containers.forEach((container) => {
    // Skip non-text messages (images, stickers, deleted, system)
    if (
      container.querySelector('[data-testid="media-url-container"]') ||
      container.querySelector('[data-testid="sticker-container"]') ||
      container.querySelector('[data-testid="msg-revoked"]') ||
      container.querySelector('[data-testid="notification-template"]')
    ) {
      return
    }

    const textEl =
      container.querySelector('[data-testid="msg-text"] .selectable-text') ||
      container.querySelector('.selectable-text')

    const text = textEl?.textContent?.trim()
    if (!text) return

    const sender = detectSender(container)
    messages.push({
      sender,
      text,
      timestamp: extractTimestamp(container),
    })
  })

  return messages
}

// ─── Strategy 2: data-testid="msg-in" / "msg-out" ────────────────

function extractViaMsgInOut(): Message[] {
  const containers = document.querySelectorAll(
    '[data-testid="msg-in"], [data-testid="msg-out"]',
  )
  if (containers.length === 0) return []

  const messages: Message[] = []

  containers.forEach((container) => {
    if (
      container.querySelector('[data-testid="msg-revoked"]') ||
      container.querySelector('[data-testid="notification-template"]')
    ) {
      return
    }

    const textEl =
      container.querySelector('[data-testid="msg-text"] .selectable-text') ||
      container.querySelector('.selectable-text') ||
      container.querySelector('.copyable-text')

    const text = textEl?.textContent?.trim()
    if (!text) return

    const sender =
      container.getAttribute('data-testid') === 'msg-out' ? 'user' : 'contact'
    messages.push({
      sender,
      text,
      timestamp: extractTimestamp(container),
    })
  })

  return messages
}

// ─── Strategy 3: Structural patterns ─────────────────────────────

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
    const selectableText =
      row.querySelector(".selectable-text") ||
      row.querySelector(".copyable-text")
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

// ─── Strategy 4: Class-pattern fallback ──────────────────────────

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

// ─── Strategy 5: Broad .selectable-text / .copyable-text sweep ───

function extractViaBroadSweep(): Message[] {
  // Try multiple root containers across WhatsApp Web versions
  const main =
    document.querySelector("#main") ||
    document.querySelector('[data-testid="conversation-panel-wrapper"]') ||
    document.querySelector('[data-testid="conversation-panel-messages"]') ||
    document.querySelector('[role="application"]')
  if (!main) return []

  const seen = new Set<string>()
  const messages: Message[] = []

  // WhatsApp keeps both .selectable-text and .copyable-text on message spans
  const candidates = main.querySelectorAll(
    '.selectable-text, .copyable-text',
  )

  candidates.forEach((el) => {
    const text = el.textContent?.trim()
    if (!text || seen.has(text)) return
    seen.add(text)

    // Skip UI chrome: emoji-picker labels, search boxes, etc.
    const role = (el as HTMLElement).getAttribute("role") || el.parentElement?.getAttribute("role") || ""
    if (role === "textbox" || role === "searchbox") return

    // Skip the compose box
    if (el.closest('footer') || el.closest('[data-testid="compose-box"]')) return

    const container = el.closest('[data-id], [data-testid*="msg"]') || el.parentElement!
    const sender = detectSender(container)
    messages.push({ sender, text })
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
  if (parentRect && parentRect.width > 0) {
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

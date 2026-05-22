/**
 * WhatsApp-specific DOM utilities.
 * Handles text insertion into React-controlled inputs.
 */

/**
 * Insert text into WhatsApp's contenteditable input.
 * Uses native InputEvent dispatch to correctly trigger React state updates.
 */
export function insertTextIntoWhatsApp(text: string): boolean {
  // Strategy 1: data-testid selector
  let input = document.querySelector<HTMLElement>(
    '[data-testid="conversation-compose-box-input"]',
  )

  // Strategy 2: footer contenteditable with role
  if (!input) {
    input = document.querySelector<HTMLElement>(
      'footer [contenteditable="true"][role="textbox"]',
    )
  }

  // Strategy 3: compose-box data-testid
  if (!input) {
    input = document.querySelector<HTMLElement>(
      '[data-testid="compose-box"] [contenteditable="true"]',
    )
  }

  // Strategy 4: main footer contenteditable
  if (!input) {
    input = document.querySelector<HTMLElement>(
      '#main footer [contenteditable="true"]',
    )
  }

  // Strategy 5: broadest fallback — any textbox contenteditable in #main
  if (!input) {
    input = document.querySelector<HTMLElement>(
      '#main [contenteditable="true"][role="textbox"]',
    )
  }

  if (!input) {
    console.warn("[AutoDraft] Could not find WhatsApp input element")
    return false
  }

  try {
    // Focus the input
    input.focus()

    // Place cursor at the end of the content
    const range = document.createRange()
    range.selectNodeContents(input)
    range.collapse(false)
    const selection = window.getSelection()
    if (selection) {
      selection.removeAllRanges()
      selection.addRange(range)
    }

    // Use execCommand for contenteditable (triggers React's onChange)
    const inserted = document.execCommand("insertText", false, text)

    if (!inserted) {
      // Fallback: set textContent and dispatch input event
      input.textContent = text
      input.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: true,
          inputType: "insertText",
          data: text,
        }),
      )
    }

    return true
  } catch (err) {
    console.error("[AutoDraft] Failed to insert text:", err)
    return false
  }
}

/**
 * Extract the active conversation's contact name.
 * Uses multiple selector strategies.
 */
export function getActiveContactName(): string {
  // Strategy 1: Header title with data-testid
  const header = document.querySelector(
    '[data-testid="conversation-info-header-chat-title"] span',
  )
  if (header?.textContent) return header.textContent.trim()

  // Strategy 2: Conversation header with title attribute
  const headerTitle = document.querySelector(
    '#main header [title]',
  ) as HTMLElement | null
  if (headerTitle?.getAttribute("title")) {
    return headerTitle.getAttribute("title")!.trim()
  }

  // Strategy 3: Header span with dir="auto"
  const headerSpan = document.querySelector(
    '#main header span[dir="auto"][title]',
  )
  if (headerSpan?.getAttribute("title")) {
    return headerSpan.getAttribute("title")!.trim()
  }

  return "Unknown"
}

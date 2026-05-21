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

  // Strategy 2: footer contenteditable
  if (!input) {
    input = document.querySelector<HTMLElement>(
      'footer [contenteditable="true"][role="textbox"]',
    )
  }

  // Strategy 3: any contenteditable in the compose area
  if (!input) {
    input = document.querySelector<HTMLElement>(
      '[data-testid="compose-box"] [contenteditable="true"]',
    )
  }

  if (!input) {
    console.warn("[AutoDraft] Could not find WhatsApp input element")
    return false
  }

  try {
    // Focus the input
    input.focus()

    // Clear existing content
    const selection = window.getSelection()
    if (selection) {
      selection.selectAllChildren(input)
      selection.collapseToEnd()
    }

    // Use execCommand for contenteditable (triggers React's onChange)
    document.execCommand("insertText", false, text)

    // Dispatch input event as backup
    input.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: text,
      }),
    )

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

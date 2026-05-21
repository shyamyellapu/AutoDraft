/**
 * ChatObserver — MutationObserver for WhatsApp chat change detection.
 * Watches for: conversation switches, new messages, panel changes.
 */

export type ChatChangeCallback = (reason: "switch" | "message" | "init") => void

export class ChatObserver {
  private observer: MutationObserver | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private lastChatId: string | null = null
  private callback: ChatChangeCallback

  constructor(callback: ChatChangeCallback) {
    this.callback = callback
  }

  start(): void {
    if (this.observer) return

    this.observer = new MutationObserver((mutations) => {
      this.handleMutations(mutations)
    })

    // Watch the main app container for structural changes
    const target =
      document.querySelector('[data-testid="conversation-panel-wrapper"]') ||
      document.querySelector('[role="application"]') ||
      document.querySelector("#app") ||
      document.body

    this.observer.observe(target, {
      childList: true,
      subtree: true,
      characterData: false,
      attributes: false,
    })

    // Check for initial chat
    this.checkForChatSwitch("init")
  }

  stop(): void {
    if (this.observer) {
      this.observer.disconnect()
      this.observer = null
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
  }

  private handleMutations(mutations: MutationRecord[]): void {
    let hasRelevantChange = false

    for (const mutation of mutations) {
      // Check for new message additions
      if (mutation.type === "childList" && mutation.addedNodes.length > 0) {
        for (const node of mutation.addedNodes) {
          if (node instanceof HTMLElement) {
            // New message added
            if (
              node.querySelector?.('[data-testid="msg-container"]') ||
              node.getAttribute?.("data-testid") === "msg-container"
            ) {
              hasRelevantChange = true
              break
            }
            // Conversation panel changed (chat switch)
            if (
              node.querySelector?.('[data-testid="conversation-panel-wrapper"]') ||
              node.getAttribute?.("data-testid") === "conversation-panel-wrapper"
            ) {
              this.checkForChatSwitch("switch")
              return
            }
          }
        }
      }
    }

    if (hasRelevantChange) {
      this.debouncedNotify("message")
    }
  }

  private checkForChatSwitch(reason: "switch" | "init"): void {
    const headerEl =
      document.querySelector(
        '[data-testid="conversation-info-header-chat-title"] span',
      ) ||
      document.querySelector('#main header span[dir="auto"][title]')

    const currentChatId = headerEl?.textContent || null

    if (currentChatId && currentChatId !== this.lastChatId) {
      this.lastChatId = currentChatId
      this.debouncedNotify(reason)
    }
  }

  private debouncedNotify(reason: "switch" | "message" | "init"): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
    }
    this.debounceTimer = setTimeout(() => {
      this.callback(reason)
    }, 300) // 300ms debounce to avoid rapid-fire triggers
  }
}

/**
 * Storage Utilities — Wrappers around chrome.storage.local.
 */

import type { DraftReply } from "~/types"

// ─── Draft Cache ─────────────────────────────────────────────────

const DRAFT_CACHE_PREFIX = "draft_cache_"
const CACHE_TTL_MS = 5 * 60 * 1000 // 5 minutes

interface CachedDrafts {
  drafts: DraftReply[]
  timestamp: number
  conversationHash: string
}

/** Create a simple hash from conversation messages */
function hashConversation(messages: Array<{ text: string }>): string {
  const combined = messages.map((m) => m.text).join("|")
  let hash = 0
  for (let i = 0; i < combined.length; i++) {
    const char = combined.charCodeAt(i)
    hash = (hash << 5) - hash + char
    hash |= 0 // Convert to 32-bit integer
  }
  return hash.toString(36)
}

export async function getCachedDrafts(
  contactName: string,
  messages: Array<{ text: string }>,
): Promise<DraftReply[] | null> {
  try {
    const key = `${DRAFT_CACHE_PREFIX}${contactName}`
    const result = await chrome.storage.local.get(key)
    const cached = result[key] as CachedDrafts | undefined

    if (!cached) return null

    const hash = hashConversation(messages)
    const isExpired = Date.now() - cached.timestamp > CACHE_TTL_MS
    const isStale = cached.conversationHash !== hash

    if (isExpired || isStale) {
      await chrome.storage.local.remove(key)
      return null
    }

    return cached.drafts
  } catch {
    return null
  }
}

export async function saveCachedDrafts(
  contactName: string,
  messages: Array<{ text: string }>,
  drafts: DraftReply[],
): Promise<void> {
  try {
    const key = `${DRAFT_CACHE_PREFIX}${contactName}`
    const cached: CachedDrafts = {
      drafts,
      timestamp: Date.now(),
      conversationHash: hashConversation(messages),
    }
    await chrome.storage.local.set({ [key]: cached })
  } catch {
    // Silent fail — cache is a nice-to-have
  }
}

// ─── Settings ────────────────────────────────────────────────────

interface AutoDraftSettings {
  enabled: boolean
  shortcutKey: string
}

const SETTINGS_KEY = "autodraft_settings"

const DEFAULT_SETTINGS: AutoDraftSettings = {
  enabled: true,
  shortcutKey: "Alt+R",
}

export async function getSettings(): Promise<AutoDraftSettings> {
  try {
    const result = await chrome.storage.local.get(SETTINGS_KEY)
    return { ...DEFAULT_SETTINGS, ...result[SETTINGS_KEY] }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export async function saveSettings(
  settings: Partial<AutoDraftSettings>,
): Promise<void> {
  const current = await getSettings()
  await chrome.storage.local.set({
    [SETTINGS_KEY]: { ...current, ...settings },
  })
}

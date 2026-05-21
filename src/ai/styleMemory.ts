/**
 * Style Memory — Per-contact style profile persistence.
 * Uses chrome.storage.local with rolling averages.
 */

import type { StyleProfile } from "~/types"

const STORAGE_KEY_PREFIX = "style_profile_"

function profileKey(contactId: string): string {
  return `${STORAGE_KEY_PREFIX}${contactId.replace(/[^a-zA-Z0-9]/g, "_")}`
}

export async function getStyleProfile(
  contactId: string,
): Promise<StyleProfile | null> {
  try {
    const key = profileKey(contactId)
    const result = await chrome.storage.local.get(key)
    return result[key] || null
  } catch {
    return null
  }
}

export async function updateStyleProfile(
  contactId: string,
  newProfile: StyleProfile,
): Promise<void> {
  try {
    const existing = await getStyleProfile(contactId)
    const key = profileKey(contactId)

    if (!existing) {
      await chrome.storage.local.set({ [key]: newProfile })
      return
    }

    // Rolling average — blend existing with new (70% existing, 30% new)
    const blended: StyleProfile = {
      emojiDensity: lerp(existing.emojiDensity, newProfile.emojiDensity, 0.3),
      avgWordLength: lerp(existing.avgWordLength, newProfile.avgWordLength, 0.3),
      usesSlang: newProfile.usesSlang || existing.usesSlang,
      capsRatio: lerp(existing.capsRatio, newProfile.capsRatio, 0.3),
      punctuationStyle: newProfile.punctuationStyle,
      averageLength: lerp(existing.averageLength, newProfile.averageLength, 0.3),
      tone: newProfile.tone,
    }

    await chrome.storage.local.set({ [key]: blended })
  } catch (err) {
    console.warn("[AutoDraft] Failed to update style profile:", err)
  }
}

function lerp(a: number, b: number, t: number): number {
  return Math.round((a * (1 - t) + b * t) * 100) / 100
}

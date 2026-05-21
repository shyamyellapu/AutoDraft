/**
 * Generator Orchestrator
 * Takes messages → analyzes style → builds prompts → generates 3 drafts.
 * Falls back to templates when model isn't available.
 */

import type { DraftReply, Message, ToneType } from "~/types"
import { analyzeStyle } from "./toneAnalyzer"
import { getStyleProfile, updateStyleProfile } from "./styleMemory"
import { buildPrompt, getFallbackDrafts } from "./prompt"
import { generateText, isModelLoaded, loadModel } from "./model"

const TONES: ToneType[] = ["warm", "brief", "funny"]

export async function generateDrafts(
  messages: Message[],
  contactName: string,
): Promise<DraftReply[]> {
  console.debug('[GEN] generateDrafts called:', { msgCount: messages?.length || 0, contactName })
  const logDraft = (entry: Record<string, any>) => {
    try {
      const finalEntry = { ...entry, ts: Date.now() }
      console.debug('[GEN] logDraft:', finalEntry)
      chrome.storage.local.get(["autodraft_model_logs"], (res) => {
        try {
          const arr = Array.isArray(res?.autodraft_model_logs) ? res.autodraft_model_logs : []
          arr.push(finalEntry)
          if (arr.length > 150) arr.splice(0, arr.length - 150)
          chrome.storage.local.set({ autodraft_model_logs: arr }, () => {
            if (chrome.runtime.lastError) {
              console.error('[GEN] Storage set error:', chrome.runtime.lastError)
            }
          })
        } catch (e) {
          console.error('[GEN] logDraft storage error:', e)
        }
      })
    } catch (e) {
      console.error('[GEN] logDraft outer error:', e)
    }
  }

  logDraft({ event: "gen_start", msgCount: messages.length, contactName })
  console.debug('[GEN] generateDrafts: analyzing style...')

  // Analyze the contact's messaging style
  const contactMessages = messages.filter((m) => m.sender === "contact")
  const liveProfile = analyzeStyle(
    contactMessages.length > 0 ? contactMessages : messages,
  )

  // Blend with stored profile
  const storedProfile = await getStyleProfile(contactName)
  const styleProfile = storedProfile || liveProfile

  // Update stored profile for next time
  if (contactName) {
    updateStyleProfile(contactName, liveProfile).catch(() => {})
  }

  // If model isn't loaded, return template-based fallbacks
  if (!isModelLoaded()) {
    logDraft({ event: "gen_model_not_loaded", isLoaded: false })
    try {
      logDraft({ event: "gen_loading_model" })
      await loadModel()
      logDraft({ event: "gen_model_loaded_ok" })
    } catch (err) {
      logDraft({ event: "gen_model_load_error", error: err instanceof Error ? err.message : String(err) })
      return getFallbackDrafts().map((f) => ({
        ...f,
        confidence: 0.3,
      }))
    }
  }

  // Generate one draft per tone in parallel
  logDraft({ event: "gen_generating_drafts", toneCount: TONES.length })
  const drafts = await Promise.allSettled(
    TONES.map(async (tone): Promise<DraftReply> => {
      logDraft({ event: "gen_draft_start", tone })
      const prompt = buildPrompt(messages, tone, styleProfile)
      try {
        logDraft({ event: "gen_calling_generateText", tone })
        const text = await generateText(prompt, {
          maxTokens: 60,
          temperature: tone === "funny" ? 0.9 : 0.7,
          topP: 0.9,
        })
        logDraft({ event: "gen_generateText_ok", tone, textLen: text?.length ?? 0 })

        // Clean up the output
        const cleaned = cleanReply(text)

        return {
          text: cleaned || getFallbackForTone(tone),
          tone,
          confidence: cleaned ? 0.8 : 0.3,
        }
      } catch (err) {
        logDraft({ event: "gen_generateText_error", tone, error: err instanceof Error ? err.message : String(err) })
        return {
          text: getFallbackForTone(tone),
          tone,
          confidence: 0.2,
        }
      }
    }),
  )

  logDraft({ event: "gen_done", draftCount: drafts.length })
  return drafts.map((result) =>
    result.status === "fulfilled"
      ? result.value
      : { text: "Something went wrong", tone: "warm" as ToneType, confidence: 0 },
  )
}

function cleanReply(text: string): string {
  let cleaned = text.trim()
  // Remove any "Reply:" or "Response:" prefixes the model might add
  cleaned = cleaned.replace(/^(reply|response|answer|assistant)[:\s]*/i, "")
  // Remove surrounding quotes
  cleaned = cleaned.replace(/^["']|["']$/g, "")
  // Trim to first 2 sentences max
  const sentences = cleaned.match(/[^.!?]+[.!?]+/g)
  if (sentences && sentences.length > 2) {
    cleaned = sentences.slice(0, 2).join("").trim()
  }
  // Cap at 150 chars
  if (cleaned.length > 150) {
    cleaned = cleaned.substring(0, 147) + "..."
  }
  return cleaned
}

function getFallbackForTone(tone: ToneType): string {
  const fallbacks: Record<ToneType, string> = {
    warm: "That sounds great! 😊",
    brief: "Got it 👍",
    funny: "lol okay 😄",
  }
  return fallbacks[tone]
}

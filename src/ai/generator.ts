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
    try {
      await loadModel()
    } catch {
      return getFallbackDrafts().map((f) => ({
        ...f,
        confidence: 0.3,
      }))
    }
  }

  // Generate one draft per tone in parallel
  const drafts = await Promise.allSettled(
    TONES.map(async (tone): Promise<DraftReply> => {
      const prompt = buildPrompt(messages, tone, styleProfile)
      try {
        const text = await generateText(prompt, {
          maxTokens: 60,
          temperature: tone === "funny" ? 0.9 : 0.7,
          topP: 0.9,
        })

        // Clean up the output
        const cleaned = cleanReply(text)

        return {
          text: cleaned || getFallbackForTone(tone),
          tone,
          confidence: cleaned ? 0.8 : 0.3,
        }
      } catch {
        return {
          text: getFallbackForTone(tone),
          tone,
          confidence: 0.2,
        }
      }
    }),
  )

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

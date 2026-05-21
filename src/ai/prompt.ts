/**
 * Prompt Builder — Constructs chat-completion message arrays
 * for different tones with anti-AI-cliché rules.
 */

import type { Message, StyleProfile, ToneType } from "~/types"

const SYSTEM_BASE = `You are a casual texting assistant. Generate a short reply for a WhatsApp conversation.

STRICT RULES:
- Reply MUST be under 30 words
- Sound like a real human texting, NOT an AI
- NEVER use phrases like "I understand", "That's great!", "I appreciate", "Absolutely!", "I'd be happy to"
- Match the conversation's language and vibe
- Use contractions naturally (don't → don't, I'm, we're, etc.)
- One or two sentences max
- Output ONLY the reply text, nothing else`

const TONE_INSTRUCTIONS: Record<ToneType, string> = {
  warm: `Tone: Warm and friendly. Use a supportive, caring vibe. Add 1-2 relevant emoji if the other person uses them. Be genuine, not cheesy.`,

  brief: `Tone: Brief and direct. Get straight to the point. No filler words. Short and efficient, like someone busy but not rude.`,

  funny: `Tone: Light and witty. Add humor naturally — a playful comment, gentle sarcasm, or a funny take. Don't force jokes. Keep it conversational.`,
}

function formatStyleHints(profile: StyleProfile): string {
  const hints: string[] = []

  if (profile.emojiDensity > 0.3) {
    hints.push("They use emoji often — feel free to include 1-2")
  } else if (profile.emojiDensity === 0) {
    hints.push("They don't use emoji — avoid them")
  }

  if (profile.tone === "casual") {
    hints.push("Conversation is casual — use informal language")
  } else if (profile.tone === "formal") {
    hints.push("Conversation is somewhat formal — stay polished")
  }

  if (profile.usesSlang) {
    hints.push("Slang is used — match their style")
  }

  if (profile.capsRatio > 0.3) {
    hints.push("They capitalize a lot — it's OK to be expressive")
  }

  if (profile.averageLength < 30) {
    hints.push("Messages are very short — keep your reply short too")
  }

  return hints.length > 0
    ? `\nStyle notes: ${hints.join(". ")}.`
    : ""
}

function formatConversation(messages: Message[]): string {
  return messages
    .map((m) => {
      const label = m.sender === "user" ? "You" : m.contactName || "Them"
      return `${label}: ${m.text}`
    })
    .join("\n")
}

export function buildPrompt(
  messages: Message[],
  tone: ToneType,
  styleProfile?: StyleProfile,
): Array<{ role: string; content: string }> {
  const styleHints = styleProfile ? formatStyleHints(styleProfile) : ""
  const systemContent = `${SYSTEM_BASE}\n\n${TONE_INSTRUCTIONS[tone]}${styleHints}`
  const conversationText = formatConversation(messages)

  return [
    { role: "system", content: systemContent },
    {
      role: "user",
      content: `Conversation:\n${conversationText}\n\nGenerate a reply:`,
    },
  ]
}

// ─── Fallback Templates ──────────────────────────────────────────
// Used when model isn't available

const FALLBACK_TEMPLATES: Record<ToneType, string[]> = {
  warm: [
    "That sounds great! 😊",
    "Aww, love that!",
    "Totally get you, let's do it! ✨",
  ],
  brief: ["Got it", "Sure, works for me", "On it 👍"],
  funny: [
    "lol okay that's hilarious 😂",
    "You really said that with your whole chest huh",
    "I mean... you're not wrong 😄",
  ],
}

export function getFallbackDrafts(): Array<{ text: string; tone: ToneType }> {
  return (["warm", "brief", "funny"] as ToneType[]).map((tone) => {
    const templates = FALLBACK_TEMPLATES[tone]
    const text = templates[Math.floor(Math.random() * templates.length)]
    return { text, tone }
  })
}

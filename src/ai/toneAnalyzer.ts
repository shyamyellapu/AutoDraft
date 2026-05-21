/**
 * Rule-based Tone Analyzer — No model needed.
 * Analyzes emoji density, punctuation, capitalization, slang, and message length.
 */

import type { Message, StyleProfile } from "~/types"

const EMOJI_REGEX =
  /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F900}-\u{1F9FF}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu

const SLANG_MARKERS = [
  "lol",
  "lmao",
  "bruh",
  "ngl",
  "fr",
  "imo",
  "tbh",
  "omg",
  "smh",
  "ikr",
  "idk",
  "wyd",
  "haha",
  "hehe",
  "gonna",
  "wanna",
  "gotta",
  "kinda",
  "ya",
  "yep",
  "nope",
  "cuz",
  "tho",
  "rn",
  "btw",
  "dm",
  "nvm",
  "ight",
  "bet",
  "lowkey",
  "highkey",
  "deadass",
  "vibe",
  "slay",
  "cap",
  "no cap",
  "sus",
  "goat",
]

const EXPRESSIVE_PUNCT = /[!?]{2,}|\.{3,}|~+/g

export function analyzeStyle(messages: Message[]): StyleProfile {
  if (messages.length === 0) {
    return {
      emojiDensity: 0,
      avgWordLength: 4,
      usesSlang: false,
      capsRatio: 0,
      punctuationStyle: "normal",
      averageLength: 0,
      tone: "mixed",
    }
  }

  const texts = messages.map((m) => m.text)
  const allText = texts.join(" ")
  const words = allText.split(/\s+/).filter(Boolean)

  // ── Emoji Density ───────────────────────────────────────────
  const msgsWithEmoji = texts.filter((t) => EMOJI_REGEX.test(t)).length
  const emojiDensity = msgsWithEmoji / texts.length

  // ── Average Word Length ─────────────────────────────────────
  const totalWordChars = words.reduce((sum, w) => sum + w.replace(EMOJI_REGEX, "").length, 0)
  const avgWordLength = words.length > 0 ? totalWordChars / words.length : 4

  // ── Slang Detection ─────────────────────────────────────────
  const lowerWords = words.map((w) => w.toLowerCase().replace(/[^a-z]/g, ""))
  const usesSlang = lowerWords.some((w) => SLANG_MARKERS.includes(w))

  // ── Caps Ratio ──────────────────────────────────────────────
  const alphaChars = allText.replace(/[^a-zA-Z]/g, "")
  const upperChars = alphaChars.replace(/[^A-Z]/g, "")
  const capsRatio =
    alphaChars.length > 0 ? upperChars.length / alphaChars.length : 0

  // ── Punctuation Style ───────────────────────────────────────
  const expressiveCount = (allText.match(EXPRESSIVE_PUNCT) || []).length
  const hasPeriods = allText.includes(".")
  const punctuationStyle: StyleProfile["punctuationStyle"] =
    expressiveCount > texts.length * 0.3
      ? "expressive"
      : hasPeriods
        ? "normal"
        : "minimal"

  // ── Average Message Length ──────────────────────────────────
  const averageLength =
    texts.reduce((sum, t) => sum + t.length, 0) / texts.length

  // ── Overall Tone ────────────────────────────────────────────
  const formalSignals =
    (avgWordLength > 5 ? 1 : 0) +
    (capsRatio < 0.05 ? 1 : 0) +
    (!usesSlang ? 1 : 0) +
    (punctuationStyle === "normal" ? 1 : 0)

  const casualSignals =
    (usesSlang ? 2 : 0) +
    (emojiDensity > 0.2 ? 1 : 0) +
    (punctuationStyle === "expressive" ? 1 : 0) +
    (averageLength < 40 ? 1 : 0)

  const tone: StyleProfile["tone"] =
    casualSignals > formalSignals + 1
      ? "casual"
      : formalSignals > casualSignals + 1
        ? "formal"
        : "mixed"

  return {
    emojiDensity,
    avgWordLength: Math.round(avgWordLength * 10) / 10,
    usesSlang,
    capsRatio: Math.round(capsRatio * 100) / 100,
    punctuationStyle,
    averageLength: Math.round(averageLength),
    tone,
  }
}

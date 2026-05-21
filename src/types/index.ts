// ─── Message Types ───────────────────────────────────────────────

export interface Message {
  sender: "user" | "contact"
  text: string
  timestamp?: string
  contactName?: string
}

// ─── Style Analysis Types ────────────────────────────────────────

export interface StyleProfile {
  emojiDensity: number // 0–1 ratio of messages containing emoji
  avgWordLength: number
  usesSlang: boolean
  capsRatio: number // 0–1 ratio of uppercase characters
  punctuationStyle: "minimal" | "normal" | "expressive"
  averageLength: number // avg chars per message
  tone: "casual" | "formal" | "mixed"
}

// ─── Draft Types ─────────────────────────────────────────────────

export type ToneType = "warm" | "brief" | "funny"

export interface DraftReply {
  text: string
  tone: ToneType
  confidence: number
}

// ─── Model Types ─────────────────────────────────────────────────

export type ModelStatus = "idle" | "loading" | "ready" | "generating" | "error"

// ─── Chrome Message Types ────────────────────────────────────────

export interface GenerateRequest {
  type: "GENERATE_REPLIES"
  messages: Message[]
  contactName: string
}

export interface ModelStatusRequest {
  type: "MODEL_STATUS"
}

export interface WarmupRequest {
  type: "WARMUP_MODEL"
}

export type BackgroundRequest =
  | GenerateRequest
  | ModelStatusRequest
  | WarmupRequest

export interface GenerateResponse {
  type: "GENERATE_REPLIES_RESPONSE"
  drafts: DraftReply[]
  error?: string
}

export interface ModelStatusResponse {
  type: "MODEL_STATUS_RESPONSE"
  status: ModelStatus
  progress?: number
  error?: string
}

export type BackgroundResponse = GenerateResponse | ModelStatusResponse

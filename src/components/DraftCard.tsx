/**
 * DraftCard — Individual reply draft card with insert + copy actions.
 */

import React, { useState } from "react"
import type { DraftReply } from "~/types"

interface DraftCardProps {
  draft: DraftReply
  onInsert: (text: string) => void
  onCopy: (text: string) => void
  index: number
}

const TONE_CONFIG = {
  warm: { emoji: "💛", label: "Warm", className: "ad-draft-warm" },
  brief: { emoji: "⚡", label: "Brief", className: "ad-draft-brief" },
  funny: { emoji: "😄", label: "Funny", className: "ad-draft-funny" },
}

export const DraftCard: React.FC<DraftCardProps> = ({
  draft,
  onInsert,
  onCopy,
  index,
}) => {
  const [copied, setCopied] = useState(false)
  const config = TONE_CONFIG[draft.tone]

  const handleCopy = () => {
    onCopy(draft.text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div
      className={`ad-draft-card ${config.className}`}
      style={{ animationDelay: `${index * 80}ms` }}
    >
      {/* Tone badge */}
      <div className="ad-draft-badge">
        <span>{config.emoji}</span>
        <span>{config.label}</span>
      </div>

      {/* Draft text */}
      <p className="ad-draft-text">{draft.text}</p>

      {/* Action buttons */}
      <div className="ad-draft-actions">
        <button
          className="ad-btn-insert"
          onClick={() => onInsert(draft.text)}
          title="Insert into chat"
        >
          <span>↵</span> Insert
        </button>
        <button
          className="ad-btn-copy"
          onClick={handleCopy}
          title="Copy to clipboard"
        >
          {copied ? "✓ Copied" : "📋 Copy"}
        </button>
      </div>
    </div>
  )
}

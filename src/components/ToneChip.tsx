/**
 * ToneChip — Tone indicator pill with color-coded badges.
 */

import React from "react"
import type { ToneType } from "~/types"

interface ToneChipProps {
  tone: ToneType
  emoji: string
  active?: boolean
  onClick?: () => void
}

export const ToneChip: React.FC<ToneChipProps> = ({
  tone,
  emoji,
  active = false,
  onClick,
}) => {
  return (
    <span
      className={`ad-tone-chip ad-tone-${tone} ${active ? "ad-tone-active" : ""}`}
      onClick={onClick}
      role="button"
      tabIndex={0}
    >
      <span className="ad-tone-emoji">{emoji}</span>
      <span className="ad-tone-label">{tone}</span>
    </span>
  )
}

/**
 * Overlay — Main floating overlay container.
 * States: collapsed chip → expanded with drafts → loading shimmer.
 */

import React, { useState, useEffect, useRef, useCallback } from "react"
import type { DraftReply, Message, ModelStatus } from "~/types"
import { DraftCard } from "./DraftCard"
import { ToneChip } from "./ToneChip"
import { ShimmerLoader } from "./ShimmerLoader"

interface OverlayProps {
  messages: Message[]
  drafts: DraftReply[]
  isLoading: boolean
  modelStatus: ModelStatus
  onGenerate: () => void
  onInsert: (text: string) => void
  onCopy: (text: string) => void
  logs?: string[]
}

export const Overlay: React.FC<OverlayProps> = ({
  messages,
  drafts,
  isLoading,
  modelStatus,
  onGenerate,
  onInsert,
  onCopy,
  logs = [],
}) => {
  const [expanded, setExpanded] = useState(false)
  const overlayRef = useRef<HTMLDivElement>(null)

  // Click-outside to collapse
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const overlay = overlayRef.current
      if (!overlay) return

      const path = typeof e.composedPath === "function" ? e.composedPath() : []
      if (!path.includes(overlay) && !overlay.contains(e.target as Node)) {
        setExpanded(false)
      }
    }
    // Use `click` instead of `mousedown` so opening clicks are handled first
    document.addEventListener("click", handleClickOutside)
    return () => document.removeEventListener("click", handleClickOutside)
  }, [])

  // ESC to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false)
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [])

  const handleChipClick = useCallback(() => {
    setExpanded(true)
    if (drafts.length === 0 && !isLoading) {
      onGenerate()
    }
  }, [drafts.length, isLoading, onGenerate])

  const handleInsert = useCallback(
    (text: string) => {
      onInsert(text)
      setExpanded(false)
    },
    [onInsert],
  )

  const statusLabel =
    modelStatus === "loading"
      ? "Loading AI..."
      : modelStatus === "generating"
        ? "Thinking..."
        : modelStatus === "error"
          ? "AI Error"
          : null

  // ── Collapsed Chip ─────────────────────────────────────────
  if (!expanded) {
    return (
      <div ref={overlayRef} className="ad-chip" onClick={handleChipClick}>
        <span className="ad-chip-icon">✨</span>
        <span className="ad-chip-label">AutoDraft</span>
        {statusLabel && <span className="ad-chip-status">{statusLabel}</span>}
      </div>
    )
  }

  // ── Expanded Overlay ───────────────────────────────────────
  return (
    <div ref={overlayRef} className="ad-overlay">
      {/* Header */}
      <div className="ad-overlay-header">
        <div className="ad-overlay-title">
          <span className="ad-overlay-icon">✨</span>
          <span>AutoDraft</span>
          {statusLabel && (
            <span className="ad-overlay-status">{statusLabel}</span>
          )}
        </div>
        <div className="ad-overlay-actions">
          <button
            className="ad-btn-refresh"
            onClick={onGenerate}
            disabled={isLoading}
            title="Regenerate drafts"
          >
            ↻
          </button>
          <button
            className="ad-btn-close"
            onClick={() => setExpanded(false)}
            title="Close"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Tone indicators */}
      <div className="ad-tone-row">
        <ToneChip tone="warm" emoji="💛" active />
        <ToneChip tone="brief" emoji="⚡" active />
        <ToneChip tone="funny" emoji="😄" active />
      </div>

      {/* Draft cards or loading state */}
      <div className="ad-drafts-container">
        {isLoading ? (
          <ShimmerLoader />
        ) : drafts.length > 0 ? (
          drafts.map((draft, i) => (
            <DraftCard
              key={`${draft.tone}-${i}`}
              draft={draft}
              onInsert={handleInsert}
              onCopy={onCopy}
              index={i}
            />
          ))
        ) : (
          <div className="ad-empty-state">
            <p>Click the refresh button or press <kbd>Alt+R</kbd> to generate replies</p>
          </div>
        )}
      </div>

      {/* Recent logs (show when expanded) */}
      {logs && logs.length > 0 && (
        <div className="ad-logs-container">
          <div className="ad-logs-title">Logs</div>
          <div className="ad-logs-list">
            {logs
              .slice(-10)
              .reverse()
              .map((line, i) => (
                <div key={i} className="ad-log-line">
                  {line}
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Privacy footer */}
      <div className="ad-footer">
        <span className="ad-privacy-badge">🔒 100% Local — Nothing leaves your device</span>
      </div>
    </div>
  )
}

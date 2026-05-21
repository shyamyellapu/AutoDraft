/**
 * ShimmerLoader — Animated loading skeleton matching DraftCard dimensions.
 */

import React from "react"

export const ShimmerLoader: React.FC = () => {
  return (
    <div className="ad-shimmer-container">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="ad-shimmer-card"
          style={{ animationDelay: `${i * 150}ms` }}
        >
          <div className="ad-shimmer-badge" />
          <div className="ad-shimmer-lines">
            <div className="ad-shimmer-line ad-shimmer-line-long" />
            <div className="ad-shimmer-line ad-shimmer-line-short" />
          </div>
          <div className="ad-shimmer-actions">
            <div className="ad-shimmer-btn" />
            <div className="ad-shimmer-btn" />
          </div>
        </div>
      ))}
    </div>
  )
}

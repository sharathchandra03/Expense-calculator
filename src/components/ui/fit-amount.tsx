'use client'

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Shows an amount as large as possible (up to `max` px) and shrinks the font
 * (down to `min` px) only when the value is too wide for its box.
 * Small values like ₹4,500 stay big; ₹1,00,99,998 scales down instead of truncating.
 * The parent must give this a constrained width (e.g. a flex item with `min-w-0 flex-1`).
 */
export function FitAmount({
  children,
  max,
  min = 11,
  className,
}: {
  children: ReactNode
  max: number
  min?: number
  className?: string
}) {
  const boxRef = useRef<HTMLSpanElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)
  const [size, setSize] = useState(max)

  useLayoutEffect(() => {
    const box = boxRef.current
    const text = textRef.current
    if (!box || !text) return
    const fit = () => {
      // Measure at the max size, then scale down proportionally to the available width.
      text.style.fontSize = `${max}px`
      const available = box.clientWidth
      const needed = text.scrollWidth
      let next = needed > available && available > 0
        ? Math.max(min, Math.floor((max * available) / needed * 10) / 10)
        : max
      text.style.fontSize = `${next}px`
      // Glyph widths don't scale perfectly linearly, so nudge down until it really fits.
      while (next > min && text.scrollWidth > box.clientWidth) {
        next = Math.max(min, next - 0.5)
        text.style.fontSize = `${next}px`
      }
      setSize(next)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(box)
    // Re-measure once web fonts finish loading; the fallback font is narrower and would leave the value clipped.
    let alive = true
    document.fonts?.ready.then(() => { if (alive) fit() })
    return () => { alive = false; ro.disconnect() }
  }, [children, max, min])

  return (
    // contain: inline-size stops the long value from widening its grid/flex parent before we measure
    <span ref={boxRef} className={cn('block min-w-0 max-w-full overflow-hidden', className)} style={{ contain: 'inline-size' }}>
      <span ref={textRef} className="inline-block whitespace-nowrap" style={{ fontSize: size }}>
        {children}
      </span>
    </span>
  )
}

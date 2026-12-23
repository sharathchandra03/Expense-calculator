'use client'

import React, { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { cn } from '@/lib/utils'

/* ------------------------------------------------------------------ *
 * SegmentedControl: the app-wide switch (Week / Month / Year, Monthly /
 * Yearly, Expense / Income, …).
 *
 * The highlighted pill slides between options. Its position is measured from
 * the buttons and animated with x/width, rather than with a shared layoutId,
 * so it stays steady while the page scrolls, while screens cross-fade, and
 * when two controls are on screen at once.
 * ------------------------------------------------------------------ */

export interface SegmentOption<T extends string> {
  value: T
  label: React.ReactNode
  /** Accent for this option's pill (e.g. red for Expense). Defaults to brand purple. */
  color?: string
  disabled?: boolean
}

interface SegmentedControlProps<T extends string> {
  options: SegmentOption<T>[]
  value: T
  onChange: (value: T) => void
  size?: 'sm' | 'md' | 'lg'
  /** Stretch to the full width with equal-width segments (default) or hug the labels. */
  fill?: boolean
  ariaLabel?: string
  className?: string
  disabled?: boolean
}

const SIZE = {
  sm: { h: 'h-8', text: 'text-[12px]', pad: 'p-1', px: 'px-3' },
  md: { h: 'h-9', text: 'text-[13px]', pad: 'p-1', px: 'px-3.5' },
  lg: { h: 'h-10', text: 'text-[14px]', pad: 'p-1.5', px: 'px-4' },
}

const BRAND = { top: '#8a7dff', base: '#6d5efc', bottom: '#4c3fd6' }

// Mix a hex colour toward white (amt > 0) or black (amt < 0).
function shade(hex: string, amt: number) {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16)
  const mix = (c: number) => Math.round(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt))
  const r = mix((n >> 16) & 255), g = mix((n >> 8) & 255), b = mix(n & 255)
  return `rgb(${r}, ${g}, ${b})`
}

/** Raised, glossy pill: lighter top, deeper bottom. */
function pillBackground(color?: string) {
  const top = color ? shade(color, 0.22) : BRAND.top
  const bottom = color ? shade(color, -0.22) : BRAND.bottom
  return [
    'linear-gradient(180deg, rgba(255,255,255,0.26) 0%, rgba(255,255,255,0.08) 45%, rgba(255,255,255,0) 75%)',
    `linear-gradient(180deg, ${top} 0%, ${bottom} 100%)`,
  ].join(', ')
}

/** Lifted pill: thin dark rim, bright top edge, and layered shadows below so it floats. */
function pillShadow(color?: string) {
  const base = color ?? BRAND.base
  const rim = color ? shade(color, -0.35) : '#4335c9'
  return [
    `0 0 0 1px ${rim}`,
    'inset 0 1px 0 rgba(255,255,255,0.5)',
    'inset 0 -1px 0 rgba(0,0,0,0.12)',
    `0 3px 6px ${base}55`,
    `0 10px 20px -6px ${base}80`,
  ].join(', ')
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  fill = true,
  ariaLabel,
  className,
  disabled,
}: SegmentedControlProps<T>) {
  const reduce = useReducedMotion()
  const trackRef = useRef<HTMLDivElement>(null)
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [ready, setReady] = useState(false)
  // -1 when the value isn't one of the options (e.g. a custom range): no pill is shown.
  const activeIndex = options.findIndex(o => o.value === value)
  const active = activeIndex >= 0 ? options[activeIndex] : undefined
  const sz = SIZE[size]

  const measure = useCallback(() => {
    const btn = activeIndex >= 0 ? btnRefs.current[activeIndex] : null
    if (!btn) { setRect(null); setReady(false); return }
    setRect(prev => {
      const next = { x: btn.offsetLeft, y: btn.offsetTop, w: btn.offsetWidth, h: btn.offsetHeight }
      return prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h ? prev : next
    })
  }, [activeIndex])

  // Measure before paint so the pill never flashes in the wrong place.
  useLayoutEffect(() => {
    measure()
  }, [measure, options.length])

  // Re-measure when the control resizes (rotation, font load, container change).
  useLayoutEffect(() => {
    const el = trackRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => measure())
    ro.observe(el)
    return () => ro.disconnect()
  }, [measure])

  // Skip the slide on first paint; animate only real changes.
  useLayoutEffect(() => {
    if (rect && !ready) {
      const id = requestAnimationFrame(() => setReady(true))
      return () => cancelAnimationFrame(id)
    }
  }, [rect, ready])

  const select = (opt: SegmentOption<T>) => {
    if (disabled || opt.disabled || opt.value === value) return
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try { navigator.vibrate(8) } catch {}
    }
    onChange(opt.value)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const dir = e.key === 'ArrowRight' ? 1 : -1
    for (let i = 1; i <= options.length; i++) {
      const from = activeIndex < 0 ? (dir > 0 ? -1 : 0) : activeIndex
      const next = options[(from + dir * i + options.length) % options.length]
      if (!next.disabled) {
        select(next)
        btnRefs.current[options.indexOf(next)]?.focus()
        break
      }
    }
  }

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn(
        'relative isolate rounded-full border border-[#dcd6f3] dark:border-white/10',
        fill ? 'grid' : 'inline-flex',
        sz.pad,
        disabled && 'opacity-60',
        className
      )}
      style={{
        // Raised track: light top-to-bottom shade, bright top edge, soft shadow underneath.
        background: 'linear-gradient(180deg, var(--card) 0%, color-mix(in srgb, var(--secondary) 70%, var(--card)) 100%)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.9), 0 1px 2px rgba(36, 26, 82, 0.08), 0 6px 16px -6px rgba(76, 63, 214, 0.22)',
        ...(fill ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } : {}),
      }}
    >
      {rect && (
        <motion.span
          aria-hidden
          className="pointer-events-none absolute left-0 top-0 -z-10 rounded-full"
          style={{ background: pillBackground(active?.color), boxShadow: pillShadow(active?.color), transition: 'background 220ms ease, box-shadow 220ms ease' }}
          initial={false}
          animate={{ x: rect.x, y: rect.y - 1, width: rect.w, height: rect.h }}
          transition={
            ready && !reduce
              ? { type: 'spring', stiffness: 520, damping: 38, mass: 0.7 }
              : { duration: 0 }
          }
        />
      )}
      {options.map((opt, i) => {
        const on = i === activeIndex
        return (
          <button
            key={opt.value}
            ref={el => { btnRefs.current[i] = el }}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on || (activeIndex < 0 && i === 0) ? 0 : -1}
            disabled={disabled || opt.disabled}
            onClick={() => select(opt)}
            className={cn(
              'relative flex min-w-0 items-center justify-center whitespace-nowrap rounded-full font-semibold transition-colors duration-200 disabled:cursor-not-allowed',
              sz.h,
              sz.text,
              !fill && sz.px,
              on ? 'text-white [text-shadow:0_1px_1px_rgba(0,0,0,0.25)]' : 'text-muted-foreground hover:text-foreground active:translate-y-px'
            )}
          >
            <motion.span
              className="flex items-center gap-1.5 truncate"
              animate={on && ready && !reduce ? { scale: [0.94, 1] } : { scale: 1 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
            >
              {opt.label}
            </motion.span>
          </button>
        )
      })}
    </div>
  )
}

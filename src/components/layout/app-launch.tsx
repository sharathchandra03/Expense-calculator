'use client'

import React, { useEffect, useRef } from 'react'
import { motion, useReducedMotion } from 'framer-motion'

const BRAND = 'PennyFlow'.split('')
const EASE = [0.22, 1, 0.36, 1] as const

interface AppLaunchProps {
  ready: boolean
  onComplete: () => void
}

/** A short branded cold-launch sequence that also masks database startup. */
export function AppLaunch({ ready, onComplete }: AppLaunchProps) {
  const startedAt = useRef<number | null>(null)
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    startedAt.current = performance.now()
  }, [])

  useEffect(() => {
    if (!ready) return

    const minimumRunTime = reduceMotion ? 350 : 1850
    const elapsed = startedAt.current === null ? 0 : performance.now() - startedAt.current
    const remaining = Math.max(reduceMotion ? 80 : 260, minimumRunTime - elapsed)
    const timer = window.setTimeout(onComplete, remaining)
    return () => window.clearTimeout(timer)
  }, [onComplete, ready, reduceMotion])

  return (
    <motion.div
      className="absolute inset-0 z-[200] grid place-items-center overflow-hidden bg-background text-foreground"
      initial={{ opacity: 1, clipPath: 'circle(150% at 50% 45%)' }}
      animate={{ opacity: 1, clipPath: 'circle(150% at 50% 45%)' }}
      exit={reduceMotion
        ? { opacity: 0 }
        : { opacity: 0.98, clipPath: 'circle(0% at 50% 45%)' }}
      transition={reduceMotion
        ? { duration: 0.18 }
        : { duration: 0.72, ease: EASE }}
      role="status"
      aria-label={ready ? 'PennyFlow is ready' : 'PennyFlow is loading'}
    >
      {/* The ambient light moves only during this short launch sequence. */}
      <motion.div
        aria-hidden
        className="absolute -left-24 top-[18%] h-64 w-64 rounded-full bg-primary/18 blur-[72px]"
        initial={{ opacity: 0, scale: 0.72, x: -24 }}
        animate={{ opacity: [0, 0.82, 0.58], scale: [0.72, 1.12, 1], x: [-24, 10, 0] }}
        transition={{ duration: 1.55, times: [0, 0.6, 1], ease: EASE }}
      />
      <motion.div
        aria-hidden
        className="absolute -right-28 bottom-[14%] h-72 w-72 rounded-full bg-[#8b5cf6]/16 blur-[78px]"
        initial={{ opacity: 0, scale: 0.7, x: 26 }}
        animate={{ opacity: [0, 0.72, 0.48], scale: [0.7, 1.08, 1], x: [26, -8, 0] }}
        transition={{ duration: 1.65, delay: 0.08, times: [0, 0.62, 1], ease: EASE }}
      />

      <div className="relative flex -translate-y-3 flex-col items-center">
        <div className="relative grid h-32 w-32 place-items-center">
          {!reduceMotion && (
            <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 128 128" aria-hidden>
              <motion.circle
                cx="64"
                cy="64"
                r="57"
                fill="none"
                stroke="color-mix(in srgb, var(--primary) 16%, transparent)"
                strokeWidth="1"
                initial={{ pathLength: 0, opacity: 0 }}
                animate={{ pathLength: 1, opacity: [0, 0.9, 0.55] }}
                transition={{ pathLength: { duration: 1.05, delay: 0.18, ease: EASE }, opacity: { duration: 1.3 } }}
              />
              <motion.circle
                cx="64"
                cy="64"
                r="49"
                fill="none"
                stroke="var(--primary)"
                strokeLinecap="round"
                strokeWidth="2"
                strokeDasharray="18 290"
                initial={{ rotate: 0, opacity: 0 }}
                animate={{ rotate: 255, opacity: [0, 0.8, 0.34] }}
                transition={{ duration: 1.5, delay: 0.12, ease: EASE }}
                style={{ transformOrigin: '64px 64px' }}
              />
            </svg>
          )}

          <motion.div
            className="launch-logo relative grid h-[86px] w-[86px] place-items-center overflow-hidden rounded-[26px] bg-white shadow-[0_20px_55px_rgba(79,70,229,0.24)] ring-1 ring-black/[0.035]"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.56, rotate: -9, y: 12 }}
            animate={{ opacity: 1, scale: 1, rotate: 0, y: 0 }}
            transition={reduceMotion
              ? { duration: 0.15 }
              : { type: 'spring', stiffness: 245, damping: 18, mass: 0.82, delay: 0.08 }}
          >
            <motion.img
              src="/app-assets/pennyflow-logo.png"
              alt=""
              className="h-full w-full object-cover"
              initial={{ scale: 1.12 }}
              animate={{ scale: 1 }}
              transition={{ duration: 0.8, ease: EASE, delay: 0.14 }}
            />
            {!reduceMotion && (
              <motion.span
                aria-hidden
                className="absolute -inset-y-6 w-8 rotate-[18deg] bg-gradient-to-r from-transparent via-white/75 to-transparent blur-[1px]"
                initial={{ left: '-45%', opacity: 0 }}
                animate={{ left: '130%', opacity: [0, 0.75, 0] }}
                transition={{ duration: 0.72, delay: 0.72, ease: EASE }}
              />
            )}
          </motion.div>
        </div>

        <motion.h1
          className="mt-4 flex text-[29px] font-bold tracking-[-0.055em]"
          initial="hidden"
          animate="show"
          aria-label="PennyFlow"
        >
          {BRAND.map((letter, index) => (
            <motion.span
              key={`${letter}-${index}`}
              variants={{
                hidden: { opacity: 0, y: 13, filter: 'blur(5px)' },
                show: { opacity: 1, y: 0, filter: 'blur(0px)' },
              }}
              transition={{ duration: reduceMotion ? 0.01 : 0.42, delay: reduceMotion ? 0 : 0.48 + index * 0.035, ease: EASE }}
            >
              {letter}
            </motion.span>
          ))}
        </motion.h1>

        <motion.p
          className="mt-1.5 text-[11px] font-medium tracking-[0.11em] text-muted-foreground"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.42, delay: reduceMotion ? 0 : 0.92, ease: EASE }}
        >
          Money, beautifully organized
        </motion.p>

        <div className="mt-9 h-[3px] w-[116px] overflow-hidden rounded-full bg-primary/10">
          <motion.div
            className="h-full origin-left rounded-full bg-gradient-to-r from-primary via-[#7c5cff] to-[#9b7cff]"
            initial={{ scaleX: 0 }}
            animate={{ scaleX: ready ? 1 : 0.72 }}
            transition={{ duration: ready ? 0.32 : 1.25, delay: ready ? 0 : 0.32, ease: EASE }}
          />
        </div>
      </div>

      <motion.p
        className="absolute safe-area-launch-bottom text-[9px] font-semibold uppercase tracking-[0.28em] text-muted-foreground/65"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5, delay: reduceMotion ? 0 : 1.08 }}
      >
        Private by design
      </motion.p>
    </motion.div>
  )
}

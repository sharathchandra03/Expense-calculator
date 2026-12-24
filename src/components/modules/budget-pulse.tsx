'use client'

import { useEffect, useMemo } from 'react'
import { animate, motion, useMotionValue, useTransform } from 'framer-motion'
import { ChevronRight, Flame, ShieldCheck, TriangleAlert } from 'lucide-react'
import { Amount } from '@/components/ui/amount'
import { cn } from '@/lib/utils'
import { formatCurrency } from '@/lib/utils'

type Tone = 'good' | 'watch' | 'high' | 'over'

const TONES: Record<Tone, { hex: string; text: string; chip: string; label: string; Icon: typeof ShieldCheck }> = {
  good: { hex: '#10b981', text: 'text-emerald-500', chip: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400', label: 'On track', Icon: ShieldCheck },
  watch: { hex: '#f59e0b', text: 'text-amber-500', chip: 'bg-amber-500/12 text-amber-600 dark:text-amber-400', label: 'Slow down', Icon: Flame },
  high: { hex: '#f43f5e', text: 'text-rose-500', chip: 'bg-rose-500/12 text-rose-600 dark:text-rose-400', label: 'Almost used', Icon: TriangleAlert },
  over: { hex: '#f43f5e', text: 'text-rose-500', chip: 'bg-rose-500/12 text-rose-600 dark:text-rose-400', label: 'Over budget', Icon: TriangleAlert },
}

const RADIUS = 38
const CIRC = 2 * Math.PI * RADIUS

/** Monthly budget as an animated ring, a pace marker and a daily allowance. */
export function BudgetPulse({ spent, limit, onClick }: { spent: number; limit: number; onClick: () => void }) {
  const { pct, remaining, pace, daysLeft, perDay, tone } = useMemo(() => {
    const now = new Date()
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
    const left = daysInMonth - now.getDate() + 1
    const used = limit > 0 ? (spent / limit) * 100 : 0
    const expected = (now.getDate() / daysInMonth) * 100
    const rem = limit - spent
    // Colour follows how much of the budget is used: up to 50% green, above 50% orange, above 70% red.
    const t: Tone = rem < 0 ? 'over' : used > 70 ? 'high' : used > 50 ? 'watch' : 'good'
    return { pct: used, remaining: rem, pace: expected, daysLeft: left, perDay: rem > 0 ? rem / left : 0, tone: t }
  }, [spent, limit])

  const tc = TONES[tone]
  const shown = Math.min(100, pct)

  const progress = useMotionValue(0)
  const dash = useTransform(progress, v => CIRC * (1 - v / 100))
  const label = useTransform(progress, v => `${Math.round(v)}%`)
  const angle = useTransform(progress, v => v * 3.6)
  const barWidth = useTransform(progress, v => `${v}%`)
  useEffect(() => {
    const controls = animate(progress, shown, { type: 'spring', stiffness: 38, damping: 11, mass: 1.1, restDelta: 0.01 })
    return () => controls.stop()
  }, [progress, shown])

  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileTap={{ scale: 0.985 }}
      aria-label="View budgets"
      className="group relative mt-3 w-full overflow-hidden rounded-[22px] border border-border/60 p-4 text-left"
      style={{ background: `linear-gradient(135deg, ${tc.hex}1f 0%, transparent 60%)` }}
    >
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Monthly budget <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" /></p>
        <span className={cn('flex items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-bold', tc.chip)}>
          <tc.Icon className="h-3 w-3" />
          {tc.label}
        </span>
      </div>

      <div className="mt-3 flex items-center gap-5">
        <div className="relative h-[124px] w-[124px] flex-shrink-0">
          {/* slow-turning dashed orbit */}
          <motion.svg
            aria-hidden viewBox="0 0 100 100" className="absolute inset-0 h-full w-full"
            animate={{ rotate: 360 }} transition={{ duration: 30, ease: 'linear', repeat: Infinity }}
          >
            <circle cx="50" cy="50" r="48.5" fill="none" stroke={tc.hex} strokeOpacity={0.35} strokeWidth="0.8" strokeDasharray="1.5 5" strokeLinecap="round" />
          </motion.svg>
          {/* breathing glow */}
          <motion.span
            aria-hidden className="absolute inset-3 rounded-full"
            style={{ background: `radial-gradient(circle, ${tc.hex}30 0%, transparent 70%)` }}
            animate={{ opacity: [0.35, 1, 0.35], scale: [0.92, 1.04, 0.92] }}
            transition={{ duration: 3.2, ease: 'easeInOut', repeat: Infinity }}
          />
          <svg viewBox="0 0 100 100" className="relative h-full w-full -rotate-90">
            <circle cx="50" cy="50" r={RADIUS} fill="none" stroke="currentColor" strokeOpacity={0.08} strokeWidth="8" />
            <motion.circle
              cx="50" cy="50" r={RADIUS} fill="none" stroke={tc.hex} strokeWidth="8" strokeLinecap="round"
              strokeDasharray={CIRC} style={{ strokeDashoffset: dash, filter: `drop-shadow(0 0 5px ${tc.hex}88)` }}
            />
            {/* glowing head that travels with the arc */}
            <motion.g style={{ rotate: angle, originX: '50px', originY: '50px' }}>
              <motion.circle
                cx={50 + RADIUS} cy="50" r="3.2" fill="#fff"
                style={{ filter: `drop-shadow(0 0 4px ${tc.hex})` }}
                animate={{ r: [3.2, 4.2, 3.2] }} transition={{ duration: 1.8, ease: 'easeInOut', repeat: Infinity }}
              />
            </motion.g>
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <motion.span className="text-[22px] font-extrabold leading-none tabular-nums text-foreground">{label}</motion.span>
            <span className="mt-0.5 text-[10.5px] font-medium text-muted-foreground">used</span>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col items-end space-y-3 text-right">
          <div className="flex flex-col items-end">
            <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">Spent</p>
            <Amount value={spent} size="md" className="font-bold text-foreground" />
            <p className="text-[10.5px] text-muted-foreground">of {formatCurrency(limit)}</p>
          </div>
          <div className="h-px w-full bg-border/60" />
          <div className="flex flex-col items-end">
            <p className="text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">{remaining < 0 ? 'Over by' : 'Left'}</p>
            <Amount value={Math.abs(remaining)} size="md" className={cn('font-bold', tc.text)} />
          </div>
        </div>
      </div>

      {/* Pace bar: the tick marks where you should be by today */}
      <div className="mt-4">
        <div className="relative h-2 rounded-full bg-secondary">
          <motion.div className="absolute inset-y-0 left-0 overflow-hidden rounded-full" style={{ width: barWidth, background: `linear-gradient(90deg, ${tc.hex}aa, ${tc.hex})` }}>
            <motion.span
              aria-hidden
              className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/50 to-transparent"
              initial={{ x: '-120%' }}
              animate={{ x: '420%' }}
              transition={{ duration: 1.6, delay: 1.1, ease: 'easeInOut', repeat: Infinity, repeatDelay: 4 }}
            />
          </motion.div>
          <span className="absolute -top-1 h-4 w-0.5 rounded-full bg-foreground/60" style={{ left: `${Math.min(99, pace)}%` }} />
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-muted-foreground">
          <span>Today’s pace {Math.round(pace)}%</span>
          <span>{daysLeft} {daysLeft === 1 ? 'day' : 'days'} left</span>
        </div>
      </div>

      <div className="mt-3 rounded-xl bg-foreground/[0.04] px-3 py-2 text-[11.5px] text-muted-foreground">
        {remaining < 0
          ? 'You are past your limit for this month.'
          : <>You can spend about <span className="font-bold text-foreground">{formatCurrency(perDay)}</span> a day for the rest of the month.</>}
      </div>
    </motion.button>
  )
}

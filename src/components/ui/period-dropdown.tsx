'use client'

import React, { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CalendarDays, CalendarRange, Check, ChevronDown, Infinity as InfinityIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export type HeroPeriod = 'month' | 'year' | 'all'

export const HERO_PERIODS: { value: HeroPeriod; label: string; hint: string; icon: React.ElementType }[] = [
  { value: 'month', label: 'This month', hint: 'Since the 1st', icon: CalendarDays },
  { value: 'year', label: 'This year', hint: 'Since 1 January', icon: CalendarRange },
  { value: 'all', label: 'All time', hint: 'Everything recorded', icon: InfinityIcon },
]

/** Glass pill + floating menu, designed to sit on the purple hero card. */
export function PeriodDropdown({ value, onChange }: { value: HeroPeriod; onChange: (v: HeroPeriod) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const current = HERO_PERIODS.find(p => p.value === value) ?? HERO_PERIODS[0]

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  return (
    <div ref={ref} className="relative">
      <motion.button
        type="button"
        whileTap={{ scale: 0.95 }}
        onClick={() => setOpen(o => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex h-8 items-center gap-1 whitespace-nowrap rounded-full pl-2.5 pr-1.5 text-[11.5px] font-semibold text-white ring-1 ring-white/30 backdrop-blur-md"
        style={{
          background: 'linear-gradient(180deg, rgba(255,255,255,0.26) 0%, rgba(255,255,255,0.12) 100%)',
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.4), 0 4px 12px -4px rgba(20,10,60,0.45)',
        }}
      >
        {current.label}
        <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ duration: 0.2 }} className="flex h-4 w-4 items-center justify-center rounded-full bg-white/20">
          <ChevronDown className="h-3 w-3" strokeWidth={2.8} />
        </motion.span>
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.ul
            role="listbox"
            aria-label="Period"
            initial={{ opacity: 0, scale: 0.92, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -4 }}
            transition={{ type: 'spring', stiffness: 520, damping: 32 }}
            style={{ transformOrigin: 'top right' }}
            className="absolute right-0 top-10 z-30 w-[208px] overflow-hidden rounded-[20px] border border-border bg-card p-1.5 text-foreground shadow-elevated"
          >
            {HERO_PERIODS.map((p, i) => {
              const on = p.value === value
              return (
                <motion.li
                  key={p.value}
                  initial={{ opacity: 0, x: 6 }}
                  animate={{ opacity: 1, x: 0, transition: { delay: 0.03 * i } }}
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={on}
                    onClick={() => { onChange(p.value); setOpen(false) }}
                    className={cn(
                      'flex min-h-[48px] w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left transition-colors',
                      on ? 'bg-primary/10' : 'hover:bg-secondary'
                    )}
                  >
                    <span className={cn('flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl', on ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground')}>
                      <p.icon className="h-4 w-4" strokeWidth={2.2} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-[13.5px] font-semibold', on ? 'text-primary' : 'text-foreground')}>{p.label}</span>
                      <span className="block text-[11px] text-muted-foreground">{p.hint}</span>
                    </span>
                    {on && <Check className="h-4 w-4 flex-shrink-0 text-primary" strokeWidth={2.8} />}
                  </button>
                </motion.li>
              )
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  )
}

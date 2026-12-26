'use client'
import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

interface CalendarRangePickerProps {
  open: boolean
  /** Current range start, YYYY-MM-DD */
  start: string
  /** Current range end, YYYY-MM-DD */
  end: string
  /** Called with the confirmed range (start <= end) when the user taps OK */
  onConfirm: (start: string, end: string) => void
  onCancel: () => void
  /** Latest selectable day (YYYY-MM-DD). Later days are disabled. */
  max?: string
  /** Earliest selectable day (YYYY-MM-DD). Earlier days are disabled. */
  min?: string
  accent?: string
}

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

const ymd = (y: number, m: number, d: number) =>
  `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`

function parseValue(value: string): Date {
  if (value) {
    const d = new Date(value + 'T00:00:00')
    if (!isNaN(d.getTime())) return d
  }
  return new Date()
}

const toYMD = (d: Date) => ymd(d.getFullYear(), d.getMonth(), d.getDate())

const fmtShort = (value: string) =>
  parseValue(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/**
 * Single calendar for choosing a date range. The first tap sets the start day,
 * the second tap sets the end day, and everything in between is highlighted.
 * A third tap starts a new range. Same dialog surface as CalendarDatePicker.
 */
export function CalendarRangePicker({ open, start, end, onConfirm, onCancel, max, min, accent }: CalendarRangePickerProps) {
  const [from, setFrom] = useState(start)
  const [to, setTo] = useState(end)
  // 'end' means the start day is chosen and the next tap picks the end day.
  const [step, setStep] = useState<'start' | 'end'>('start')
  const [viewDate, setViewDate] = useState<Date>(() => parseValue(start))
  const [view, setView] = useState<'day' | 'month' | 'year'>('day')

  useEffect(() => {
    if (!open) return
    const s = start <= end ? start : end
    const e = start <= end ? end : start
    setFrom(s)
    setTo(e)
    setStep('start')
    setViewDate(parseValue(s))
    setView('day')
  }, [open, start, end])

  const accentColor = accent || 'var(--primary, #6d5efc)'
  const year = viewDate.getFullYear()
  const month = viewDate.getMonth()
  const firstDay = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const years = Array.from({ length: 12 }, (_, i) => year - 7 + i)
  const todayKey = toYMD(new Date())

  const stepBack = () =>
    setViewDate(view === 'day' ? new Date(year, month - 1, 1) : new Date(year - (view === 'year' ? 12 : 1), month, 1))
  const stepForward = () =>
    setViewDate(view === 'day' ? new Date(year, month + 1, 1) : new Date(year + (view === 'year' ? 12 : 1), month, 1))

  const disabled = (key: string) => (!!max && key > max) || (!!min && key < min)

  const pick = (day: number) => {
    const key = ymd(year, month, day)
    if (disabled(key)) return
    if (step === 'start') {
      setFrom(key)
      setTo(key)
      setStep('end')
    } else {
      if (key < from) {
        setTo(from)
        setFrom(key)
      } else {
        setTo(key)
      }
      setStep('start')
    }
  }

  const cells: (number | null)[] = []
  for (let i = 0; i < firstDay; i++) cells.push(null)
  for (let d = 1; d <= daysInMonth; d++) cells.push(d)

  const headerLabel = from === to ? fmtShort(from) : `${fmtShort(from)} – ${fmtShort(to)}`
  const hint = step === 'end' ? 'Now tap the end date' : 'Tap a start date, then an end date'

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onCancel}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ type: 'spring', damping: 26, stiffness: 320 }}
            className="relative w-full max-w-[340px] overflow-hidden rounded-3xl border border-border bg-popover text-popover-foreground shadow-elevated"
          >
            <div className="px-6 pb-4 pt-5">
              <p className="mb-3 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">Select date range</p>
              <h2 className="text-[28px] font-bold leading-tight text-foreground">{headerLabel}</h2>
              <p className="mt-1 text-[12px] text-muted-foreground">{hint}</p>
            </div>
            <div className="h-px bg-border" />
            <div className="px-5 py-4">
              <div className="mb-3 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setView(v => (v === 'day' ? 'year' : 'day'))}
                  className="-ml-1.5 flex items-center gap-1 rounded-lg px-1.5 py-1 text-[15px] font-semibold text-foreground transition-colors hover:bg-secondary"
                  aria-label="Switch between day, month and year"
                >
                  {view === 'day' ? `${MONTHS[month]} ${year}` : view === 'month' ? year : 'Select year'}
                  <ChevronDown className={cn('h-4 w-4 transition-transform', view !== 'day' && 'rotate-180')} />
                </button>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={stepBack} aria-label="Previous" className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button type="button" onClick={stepForward} aria-label="Next" className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {view === 'year' && (
                <div className="grid max-h-[232px] grid-cols-4 gap-1.5 overflow-y-auto py-1">
                  {years.map(y => {
                    const sel = y === year
                    return (
                      <button
                        key={y}
                        type="button"
                        onClick={() => { setViewDate(new Date(y, month, 1)); setView('month') }}
                        className={cn('flex h-11 items-center justify-center rounded-xl text-[14px] font-semibold transition-colors', sel ? 'text-white' : 'text-foreground hover:bg-secondary')}
                        style={sel ? { backgroundColor: accentColor } : undefined}
                      >
                        {y}
                      </button>
                    )
                  })}
                </div>
              )}

              {view === 'month' && (
                <div className="grid grid-cols-3 gap-1.5 py-1">
                  {MONTHS.map((name, idx) => {
                    const sel = idx === month
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => { setViewDate(new Date(year, idx, 1)); setView('day') }}
                        className={cn('flex h-12 items-center justify-center rounded-xl text-[13.5px] font-semibold transition-colors', sel ? 'text-white' : 'text-foreground hover:bg-secondary')}
                        style={sel ? { backgroundColor: accentColor } : undefined}
                      >
                        {name.slice(0, 3)}
                      </button>
                    )
                  })}
                </div>
              )}

              {view === 'day' && (
                <>
                  <div className="mb-1 grid grid-cols-7">
                    {WEEKDAYS.map((wd, i) => (
                      <div key={i} className="py-1 text-center text-[12px] font-medium text-muted-foreground/70">{wd}</div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-y-1">
                    {cells.map((day, idx) => {
                      if (day === null) return <div key={idx} />
                      const key = ymd(year, month, day)
                      const isFrom = key === from
                      const isTo = key === to
                      const edge = isFrom || isTo
                      const between = key > from && key < to
                      const multi = from !== to
                      const col = idx % 7
                      const off = disabled(key)
                      return (
                        <div key={idx} className="relative flex justify-center">
                          {multi && (between || edge) && (
                            <span
                              aria-hidden
                              className={cn(
                                'absolute inset-y-0',
                                between && 'inset-x-0',
                                between && col === 0 && 'rounded-l-full',
                                between && col === 6 && 'rounded-r-full',
                                isFrom && 'left-1/2 right-0',
                                isTo && 'left-0 right-1/2',
                              )}
                              style={{ backgroundColor: `color-mix(in srgb, ${accentColor} 18%, transparent)` }}
                            />
                          )}
                          <button
                            type="button"
                            disabled={off}
                            onClick={() => pick(day)}
                            className={cn(
                              'relative flex h-10 w-10 items-center justify-center rounded-full text-[15px] font-medium transition-colors',
                              edge ? 'text-white' : 'text-foreground',
                              !edge && !off && 'hover:bg-secondary',
                              !edge && key === todayKey && 'ring-1 ring-ring/40',
                              off && 'cursor-default opacity-30',
                            )}
                            style={edge ? { backgroundColor: accentColor } : undefined}
                          >
                            {day}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
            <div className="flex items-center justify-end gap-6 px-6 pb-5 pt-2">
              <button type="button" onClick={onCancel} className="text-sm font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => onConfirm(from, to)}
                className="text-sm font-semibold uppercase tracking-wide transition-colors hover:brightness-125"
                style={{ color: accentColor }}
              >
                OK
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}

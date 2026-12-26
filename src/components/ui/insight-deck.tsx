'use client'

import { useEffect, useState } from 'react'
import { AnimatePresence, motion, PanInfo } from 'framer-motion'
import { AlertCircle, ChevronRight, Lightbulb, Sparkles, Target, TrendingDown, X, type LucideIcon } from 'lucide-react'

export interface DeckInsight {
  id: string
  title: string
  message: string
  severity?: string
  /** Optional extras from InsightEngine. */
  recommendation?: string
  metric?: string
  basis?: string
}

const INFO_THEMES = [
  { from: '#7c5cff', to: '#5b3df5' },
  { from: '#0ea5e9', to: '#2563eb' },
  { from: '#ec4899', to: '#be185d' },
]
const INFO_ICONS: LucideIcon[] = [Sparkles, Lightbulb, Target]

function themeFor(insight: DeckInsight, index: number) {
  if (insight.severity === 'warning') return { from: '#f59e0b', to: '#ea580c', Icon: AlertCircle, label: 'Needs attention' }
  if (insight.severity === 'positive') return { from: '#10b981', to: '#047857', Icon: TrendingDown, label: 'On track' }
  const t = INFO_THEMES[index % INFO_THEMES.length]
  return { ...t, Icon: INFO_ICONS[index % INFO_ICONS.length], label: 'Observation' }
}

/** Long headlines step down in size instead of overflowing. */
const titleSize = (t: string) => (t.length <= 38 ? 'text-[16px]' : t.length <= 56 ? 'text-[15px]' : 'text-[14px]')

/**
 * Swipeable stack of coloured insight cards. Each card shows a 2-line headline
 * and a 2-line summary; "Details" opens the full text and recommendation in a
 * sheet, so long insights never cram the card.
 */
export function InsightDeck({ insights }: { insights: DeckInsight[] }) {
  const [top, setTop] = useState(0)
  const [detail, setDetail] = useState<DeckInsight | null>(null)
  const n = insights.length
  const go = (dir: 1 | -1) => setTop(t => (t + dir + n) % n)
  useEffect(() => { if (top >= n) setTop(0) }, [n, top])

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (Math.abs(info.offset.x) > 55 || Math.abs(info.velocity.x) > 350) go(info.offset.x < 0 ? 1 : -1)
  }

  return (
    <div>
      <div className="relative h-[176px]" style={{ perspective: 900 }}>
        {insights.map((insight, i) => {
          const depth = (i - top + n) % n
          const visible = depth < 3
          const th = themeFor(insight, i)
          const isTop = depth === 0
          return (
            <motion.div
              key={insight.id}
              drag={isTop && n > 1 ? 'x' : false}
              dragDirectionLock
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.85}
              onDragEnd={onDragEnd}
              whileDrag={{ rotate: 0, cursor: 'grabbing' }}
              initial={false}
              animate={{
                x: 0,
                y: depth * 12,
                scale: 1 - depth * 0.06,
                rotate: isTop ? 0 : depth % 2 ? 2.5 : -2.5,
                opacity: visible ? 1 - depth * 0.2 : 0,
              }}
              transition={{ type: 'spring', stiffness: 320, damping: 28 }}
              style={{
                zIndex: n - depth,
                pointerEvents: isTop ? 'auto' : 'none',
                touchAction: 'pan-y',
                background: `linear-gradient(135deg, ${th.from}, ${th.to})`,
                boxShadow: `0 12px 24px -10px ${th.to}88`,
              }}
              className="absolute inset-x-0 top-0 flex h-[152px] cursor-grab flex-col overflow-hidden rounded-[22px] p-4 text-white"
              aria-hidden={!isTop}
            >
              <th.Icon className="pointer-events-none absolute -bottom-5 -right-4 h-24 w-24 text-white/12" strokeWidth={1.6} />
              <div className="relative flex items-center gap-2">
                <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-white/20">
                  <th.Icon className="h-3.5 w-3.5" strokeWidth={2.4} />
                </span>
                <span className="flex-1 truncate text-[10.5px] font-semibold uppercase tracking-wider text-white/80">{th.label}</span>
                {insight.metric && (
                  <span className="max-w-[45%] truncate rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-bold tabular-nums">{insight.metric}</span>
                )}
              </div>
              <p className={`relative mt-2 line-clamp-2 font-semibold leading-snug ${titleSize(insight.title)}`}>{insight.title}</p>
              <p className="relative mt-1 line-clamp-2 text-[12px] leading-snug text-white/85">{insight.message}</p>
              <div className="relative mt-auto flex items-center justify-between gap-2 pt-1">
                <span className="min-w-0 truncate text-[10.5px] font-medium text-white/70">{insight.basis ? `Read from ${insight.basis.toLowerCase()}` : 'Based on your history'}</span>
                <button
                  type="button"
                  onPointerDown={e => e.stopPropagation()}
                  onClick={() => setDetail(insight)}
                  className="flex h-7 items-center gap-0.5 rounded-full bg-white/20 pl-2.5 pr-1.5 text-[11.5px] font-semibold hover:bg-white/30"
                  aria-label={`Details: ${insight.title}`}
                >
                  Details <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.6} />
                </button>
              </div>
            </motion.div>
          )
        })}
      </div>
      {n > 1 && (
        <div className="mt-1 flex items-center justify-center gap-1.5" role="tablist" aria-label="Insights">
          {insights.map((ins, i) => (
            <button
              key={ins.id}
              type="button"
              aria-label={`Show insight ${i + 1}`}
              onClick={() => setTop(i)}
              className="h-1.5 rounded-full bg-primary transition-all"
              style={{ width: i === top ? 18 : 6, opacity: i === top ? 1 : 0.25 }}
            />
          ))}
        </div>
      )}

      {/* Full insight sheet */}
      <AnimatePresence>
        {detail && (() => {
          const th = themeFor(detail, insights.indexOf(detail))
          return (
            <>
              <motion.div
                key="bd"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                className="fixed inset-0 z-[9000] bg-black/50 backdrop-blur-[2px]"
                onClick={() => setDetail(null)}
              />
              <div key="wrap" className="pointer-events-none fixed inset-0 z-[9001] flex items-end justify-center sm:items-center sm:p-4">
                <motion.div
                  role="dialog"
                  aria-modal="true"
                  aria-label={detail.title}
                  initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
                  transition={{ type: 'spring', damping: 32, stiffness: 320 }}
                  className="pointer-events-auto max-h-[80dvh] w-full max-w-md overflow-y-auto rounded-t-[28px] bg-card pb-6 shadow-elevated sm:rounded-[28px]"
                >
                  <div className="relative overflow-hidden rounded-t-[28px] px-5 pb-5 pt-5 text-white" style={{ background: `linear-gradient(135deg, ${th.from}, ${th.to})` }}>
                    <th.Icon className="pointer-events-none absolute -bottom-6 -right-4 h-28 w-28 text-white/12" strokeWidth={1.6} />
                    <div className="relative flex items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20"><th.Icon className="h-4 w-4" /></span>
                      <span className="flex-1 text-[11px] font-semibold uppercase tracking-wider text-white/85">{th.label}</span>
                      <button onClick={() => setDetail(null)} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <p className="relative mt-3 text-[18px] font-bold leading-snug">{detail.title}</p>
                    {detail.metric && (
                      <span className="relative mt-2 inline-block rounded-full bg-white/20 px-2.5 py-0.5 text-[12px] font-bold tabular-nums">{detail.metric}</span>
                    )}
                  </div>
                  <div className="space-y-3 px-5 pt-4">
                    <p className="text-[13.5px] leading-relaxed text-foreground">{detail.message}</p>
                    {detail.recommendation && (
                      <div className="flex items-center gap-3 rounded-2xl bg-secondary/70 px-3.5 py-3">
                        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-xl bg-amber-500/15"><Lightbulb className="h-4 w-4 text-amber-500" /></span>
                        <p className="text-[13px] leading-relaxed text-foreground"><span className="font-semibold">Recommended: </span>{detail.recommendation}</p>
                      </div>
                    )}
                  </div>
                </motion.div>
              </div>
            </>
          )
        })()}
      </AnimatePresence>
    </div>
  )
}

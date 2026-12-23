'use client'

import React, { useState } from 'react'
import { motion, PanInfo } from 'framer-motion'
import { AlertCircle, Sparkles, TrendingDown, Lightbulb, Target, type LucideIcon } from 'lucide-react'

export interface DeckInsight {
  id: string
  title: string
  message: string
  severity?: string
}

const INFO_THEMES = [
  { from: '#7c5cff', to: '#5b3df5' },
  { from: '#0ea5e9', to: '#2563eb' },
  { from: '#ec4899', to: '#be185d' },
]
const INFO_ICONS: LucideIcon[] = [Sparkles, Lightbulb, Target]

function themeFor(insight: DeckInsight, index: number) {
  if (insight.severity === 'warning') return { from: '#f59e0b', to: '#ea580c', Icon: AlertCircle, label: 'Heads up' }
  if (insight.severity === 'positive') return { from: '#10b981', to: '#047857', Icon: TrendingDown, label: 'Good news' }
  const t = INFO_THEMES[index % INFO_THEMES.length]
  return { ...t, Icon: INFO_ICONS[index % INFO_ICONS.length], label: 'Tip' }
}

/** Swipeable stack of coloured insight cards. Swipe the top card away to bring the next one forward. */
export function InsightDeck({ insights, onOpen }: { insights: DeckInsight[]; onOpen?: () => void }) {
  const [top, setTop] = useState(0)
  const n = insights.length
  const go = (dir: 1 | -1) => setTop(t => (t + dir + n) % n)

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (Math.abs(info.offset.x) > 80 || Math.abs(info.velocity.x) > 500) go(info.offset.x < 0 ? 1 : -1)
  }

  return (
    <div>
      <div className="relative h-[150px]" style={{ perspective: 900 }}>
        {insights.map((insight, i) => {
          const depth = (i - top + n) % n
          const visible = depth < 3
          const th = themeFor(insight, i)
          const isTop = depth === 0
          return (
            <motion.div
              key={insight.id}
              drag={isTop && n > 1 ? 'x' : false}
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.7}
              onDragEnd={onDragEnd}
              onTap={isTop && onOpen ? onOpen : undefined}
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
              className="absolute inset-x-0 top-0 h-[128px] cursor-grab overflow-hidden rounded-[22px] p-4 text-white"
              aria-hidden={!isTop}
            >
              <th.Icon className="pointer-events-none absolute -bottom-4 -right-3 h-24 w-24 text-white/15" strokeWidth={1.6} />
              <div className="relative flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20">
                  <th.Icon className="h-4 w-4" strokeWidth={2.2} />
                </span>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-white/80">{th.label}</span>
              </div>
              <p className="relative mt-2 text-[15px] font-semibold leading-tight">{insight.title}</p>
              <p className="relative mt-1 line-clamp-2 text-[12.5px] leading-snug text-white/85">{insight.message}</p>
            </motion.div>
          )
        })}
      </div>
      {n > 1 && (
        <div className="mt-2 flex items-center justify-center gap-1.5" role="tablist" aria-label="Insights">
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
    </div>
  )
}

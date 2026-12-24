'use client'

import React, { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowDownRight, ArrowUpRight, ArrowLeftRight, Wallet, PiggyBank, Target, CalendarClock, TrendingDown,
  HeartHandshake, Users, Camera, BarChart3, TrendingUp, RefreshCw, Plus, Check, ChevronUp, ChevronDown, X, Pencil, RotateCcw,
} from 'lucide-react'
import { CurrencyReceiptIcon } from '@/components/ui/currency-icon'
import { BottomSheet } from '@/components/modules/ledger/ledger-ui'
import type { TabType } from '@/components/layout/bottom-nav'
import { cn } from '@/lib/utils'

type QuickAddMode = 'expense' | 'income' | 'transfer'
type Target_ = { quickAdd: QuickAddMode } | { tab: TabType }
type Catalog = { id: string; label: string; icon: React.ElementType; hue: string; to: Target_ }

/** hue is an rgb triplet so the tile gradient, icon and glow share one colour. */
const CATALOG: Catalog[] = [
  { id: 'expense', label: 'Add Expense', icon: ArrowDownRight, hue: '244 63 94', to: { quickAdd: 'expense' } },
  { id: 'income', label: 'Add Income', icon: ArrowUpRight, hue: '16 185 129', to: { quickAdd: 'income' } },
  { id: 'transfer', label: 'Transfer', icon: ArrowLeftRight, hue: '99 102 241', to: { quickAdd: 'transfer' } },
  { id: 'ledger', label: 'Transactions', icon: CurrencyReceiptIcon, hue: '245 158 11', to: { tab: 'ledger' } },
  { id: 'wallet', label: 'Accounts', icon: Wallet, hue: '109 94 252', to: { tab: 'wallet' } },
  { id: 'budgets', label: 'Budgets', icon: PiggyBank, hue: '20 184 166', to: { tab: 'budgets' } },
  { id: 'goals', label: 'Goals', icon: Target, hue: '236 72 153', to: { tab: 'goals' } },
  { id: 'bills', label: 'Bills', icon: CurrencyReceiptIcon, hue: '249 115 22', to: { tab: 'bills' } },
  { id: 'planned', label: 'Planned', icon: CalendarClock, hue: '14 165 233', to: { tab: 'plannedpayments' } },
  { id: 'subscriptions', label: 'Subscriptions', icon: RefreshCw, hue: '139 92 246', to: { tab: 'subscriptions' } },
  { id: 'debt', label: 'Debt Planner', icon: TrendingDown, hue: '239 68 68', to: { tab: 'debtplanner' } },
  { id: 'lending', label: 'Lending', icon: HeartHandshake, hue: '217 70 239', to: { tab: 'lending' } },
  { id: 'splits', label: 'Split', icon: Users, hue: '6 182 212', to: { tab: 'splits' } },
  { id: 'receipts', label: 'Receipts', icon: Camera, hue: '132 204 22', to: { tab: 'receipts' } },
  { id: 'analytics', label: 'Analysis', icon: BarChart3, hue: '59 130 246', to: { tab: 'analytics' } },
  { id: 'investments', label: 'Investments', icon: TrendingUp, hue: '34 197 94', to: { tab: 'investments' } },
]

const BY_ID = new Map(CATALOG.map(c => [c.id, c]))
const DEFAULTS = ['expense', 'income', 'ledger', 'wallet']
const MAX = 8
const KEY = 'pennyflow-quick-actions'

function load(): string[] {
  if (typeof window === 'undefined') return DEFAULTS
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (Array.isArray(raw)) {
      const ids = raw.filter((id): id is string => typeof id === 'string' && BY_ID.has(id))
      if (ids.length) return Array.from(new Set(ids)).slice(0, MAX)
    }
  } catch {}
  return DEFAULTS
}

function Tile({ a, size = 'lg' }: { a: Catalog; size?: 'lg' | 'sm' }) {
  const rgb = a.hue
  return (
    <span
      className={cn('relative flex items-center justify-center overflow-hidden', size === 'lg' ? 'h-[56px] w-[56px] rounded-[20px]' : 'h-10 w-10 rounded-[14px]')}
      style={{
        background: `linear-gradient(145deg, rgb(${rgb} / 0.22), rgb(${rgb} / 0.07))`,
        boxShadow: `inset 0 1px 0 rgb(255 255 255 / 0.35), 0 8px 18px -10px rgb(${rgb} / 0.7)`,
        border: `1px solid rgb(${rgb} / 0.22)`,
      }}
    >
      <span aria-hidden className="absolute -right-3 -top-3 h-8 w-8 rounded-full blur-xl" style={{ background: `rgb(${rgb} / 0.45)` }} />
      <a.icon className={size === 'lg' ? 'relative h-[22px] w-[22px]' : 'relative h-[18px] w-[18px]'} strokeWidth={2.2} style={{ color: `rgb(${rgb})` }} />
    </span>
  )
}

export function QuickActions({
  onQuickAdd,
  onNavigateToTab,
}: {
  onQuickAdd?: (mode?: QuickAddMode) => void
  onNavigateToTab: (tab: string) => void
}) {
  const [ids, setIds] = useState<string[]>(load)
  const [editing, setEditing] = useState(false)

  const save = (next: string[]) => {
    setIds(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch {}
  }
  const run = (a: Catalog) => {
    if ('quickAdd' in a.to) onQuickAdd ? onQuickAdd(a.to.quickAdd) : onNavigateToTab('wallet')
    else onNavigateToTab(a.to.tab)
  }
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= ids.length) return
    const next = [...ids]
    ;[next[i], next[j]] = [next[j], next[i]]
    save(next)
  }
  const toggle = (id: string) => {
    if (ids.includes(id)) save(ids.length > 1 ? ids.filter(x => x !== id) : ids)
    else if (ids.length < MAX) save([...ids, id])
  }

  const items = ids.map(id => BY_ID.get(id)).filter((a): a is Catalog => !!a)

  return (
    <section aria-label="Quick actions">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground">Quick Actions</h2>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1.5 text-[11.5px] font-semibold text-primary active:scale-95"
        >
          <Pencil className="h-3 w-3" /> Edit
        </button>
      </div>

      <div className="grid grid-cols-4 gap-x-2 gap-y-4">
        <AnimatePresence initial={false} mode="popLayout">
          {items.map((a, i) => (
            <motion.button
              layout
              key={a.id}
              type="button"
              initial={{ opacity: 0, scale: 0.85, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.85 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30, delay: i * 0.025 }}
              whileTap={{ scale: 0.92 }}
              onClick={() => run(a)}
              className="flex min-h-[44px] flex-col items-center gap-2"
            >
              <Tile a={a} />
              <span className="w-full truncate text-center text-[11.5px] font-medium text-foreground/75">{a.label}</span>
            </motion.button>
          ))}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {editing && (
          <BottomSheet
            title="Edit quick actions"
            subtitle={`${ids.length} of ${MAX} shown on Home. The first four fill the top row.`}
            onClose={() => setEditing(false)}
            tall
            footer={
              <button
                type="button"
                onClick={() => save(DEFAULTS)}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-secondary text-[13px] font-semibold text-foreground"
              >
                <RotateCcw className="h-4 w-4" /> Reset to default
              </button>
            }
          >
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">On Home · set the order</p>
            <div className="space-y-2">
              {items.map((a, i) => (
                <div key={a.id} className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card p-2.5">
                  <span className="w-5 text-center text-[12px] font-bold tabular-nums text-muted-foreground">{i + 1}</span>
                  <Tile a={a} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground">{a.label}</span>
                  <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary disabled:opacity-30"><ChevronUp className="h-4 w-4" /></button>
                  <button type="button" aria-label="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)} className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary disabled:opacity-30"><ChevronDown className="h-4 w-4" /></button>
                  <button type="button" aria-label={`Remove ${a.label}`} disabled={items.length === 1} onClick={() => toggle(a.id)} className="flex h-8 w-8 items-center justify-center rounded-full bg-rose-500/10 text-rose-500 disabled:opacity-30"><X className="h-4 w-4" /></button>
                </div>
              ))}
            </div>

            <p className="mb-2 mt-5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Add more {ids.length >= MAX && '· limit reached'}
            </p>
            <div className="grid grid-cols-4 gap-x-2 gap-y-4 pb-2">
              {CATALOG.filter(c => !ids.includes(c.id)).map(a => (
                <button
                  key={a.id}
                  type="button"
                  disabled={ids.length >= MAX}
                  onClick={() => toggle(a.id)}
                  className="relative flex flex-col items-center gap-1.5 disabled:opacity-40"
                >
                  <Tile a={a} />
                  <span className="absolute right-1 top-[-4px] flex h-5 w-5 items-center justify-center rounded-full bg-primary text-white shadow"><Plus className="h-3 w-3" strokeWidth={3} /></span>
                  <span className="w-full truncate text-center text-[11px] font-medium text-foreground/75">{a.label}</span>
                </button>
              ))}
              {CATALOG.every(c => ids.includes(c.id)) && (
                <p className="col-span-4 flex items-center justify-center gap-1 text-[12px] text-muted-foreground"><Check className="h-3.5 w-3.5" /> Everything is on Home</p>
              )}
            </div>
          </BottomSheet>
        )}
      </AnimatePresence>
    </section>
  )
}

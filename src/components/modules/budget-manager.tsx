'use client'

import { useState, useMemo, useEffect, useId } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, Budget, Transaction, generateUUID } from '@/db/schema'
import { AmountInput } from '@/components/ui/amount-input'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { CategoryIcon } from '@/components/ui/category-icon'
import { Amount } from '@/components/ui/amount'
import { formatCurrency, getCurrencySymbol, cn } from '@/lib/utils'
import {
  Plus, ArrowLeft, Bell, Calendar, ChevronRight, ChevronLeft, Pencil, Check, X,
  Search, Trash2, PiggyBank, History, ChevronDown, ChevronUp,
} from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { BudgetManagementService } from '@/services/BudgetManagementService'
import { useToast } from '@/components/ui/toast-notification'
import { useUndo } from '@/components/ui/undo-toast'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useCategoryItems } from '@/components/modules/custom-categories'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { goBack } from '@/lib/navigation'

type Period = 'monthly' | 'yearly'
type View = 'list' | 'add' | 'analysis'

/** Local YYYY-MM-DD for a Date (no timezone drift). */
function toLocalYMD(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** First day of a given month (YYYY-MM-01) */
function monthStart(year: number, month: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-01`
}
/** First day of the next month — exclusive end used by the budget period */
function monthEnd(year: number, month: number): string {
  const d = new Date(year, month + 1, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}
function yearStart(year: number): string {
  return `${year}-01-01`
}
function yearEnd(year: number): string {
  return `${year + 1}-01-01`
}

function periodWindow(anchor: Date, period: Period): { start: string; end: string } {
  return period === 'monthly'
    ? { start: monthStart(anchor.getFullYear(), anchor.getMonth()), end: monthEnd(anchor.getFullYear(), anchor.getMonth()) }
    : { start: yearStart(anchor.getFullYear()), end: yearEnd(anchor.getFullYear()) }
}

function shiftPeriod(anchor: Date, period: Period, amount: number): Date {
  return period === 'monthly'
    ? new Date(anchor.getFullYear(), anchor.getMonth() + amount, 1)
    : new Date(anchor.getFullYear() + amount, 0, 1)
}

function periodTitle(anchor: Date, period: Period): string {
  return period === 'monthly'
    ? anchor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : String(anchor.getFullYear())
}

function isCurrentAnchor(anchor: Date, period: Period): boolean {
  const now = new Date()
  return period === 'monthly'
    ? anchor.getFullYear() === now.getFullYear() && anchor.getMonth() === now.getMonth()
    : anchor.getFullYear() === now.getFullYear()
}

type LiquidTone = 'green' | 'purple' | 'orange' | 'red'

const LIQUID_PALETTE: Record<LiquidTone, {
  top: string
  middle: string
  bottom: string
  shadow: string
  label: string
}> = {
  green: {
    top: '#6ee7b7', middle: '#10b981', bottom: '#047857', shadow: '#059669', label: 'Plenty available',
  },
  purple: {
    top: '#a99bff', middle: '#6d5efc', bottom: '#4b3fc9', shadow: '#5145cd', label: 'Available',
  },
  orange: {
    top: '#fcd34d', middle: '#f59e0b', bottom: '#c2410c', shadow: '#d97706', label: 'Getting low',
  },
  red: {
    top: '#fb7185', middle: '#ef4444', bottom: '#be123c', shadow: '#dc2626', label: 'Low budget',
  },
}

function getLiquidTone(limit: number, spent: number): LiquidTone {
  const remainingPercent = limit > 0 ? ((limit - spent) / limit) * 100 : 0
  if (remainingPercent > 80) return 'green'
  if (remainingPercent < 40) return 'red'
  if (remainingPercent >= 40 && remainingPercent < 60) return 'orange'
  return 'purple'
}

function buildWavePath(y: number): string {
  return [
    `M -320 ${y}`,
    `C -300 ${y - 9}, -260 ${y - 9}, -240 ${y}`,
    `C -220 ${y + 9}, -180 ${y + 9}, -160 ${y}`,
    `C -140 ${y - 9}, -100 ${y - 9}, -80 ${y}`,
    `C -60 ${y + 9}, -20 ${y + 9}, 0 ${y}`,
    `C 20 ${y - 9}, 60 ${y - 9}, 80 ${y}`,
    `C 100 ${y + 9}, 140 ${y + 9}, 160 ${y}`,
    `C 180 ${y - 9}, 220 ${y - 9}, 240 ${y}`,
    `C 260 ${y + 9}, 300 ${y + 9}, 320 ${y}`,
    `C 340 ${y - 9}, 380 ${y - 9}, 400 ${y}`,
    `C 420 ${y + 9}, 460 ${y + 9}, 480 ${y}`,
    'L 480 800 L -320 800 Z',
  ].join(' ')
}

/* ------------------------------------------------------------------ *
 * Liquid budget sphere. The water level is the remaining budget ratio,
 * while two repeating waves keep the surface flowing continuously.
 * ------------------------------------------------------------------ */
function LiquidBudgetSphere({ limit, spent, detail, interactive = true }: { limit: number; spent: number; detail: string; interactive?: boolean }) {
  const clipId = useId().replace(/:/g, '')
  // 'left': the water is the money still available. 'spent': the water is what has been spent.
  const [mode, setMode] = useState<'left' | 'spent'>('left')
  const remaining = limit - spent
  const availableRatio = limit > 0 ? Math.max(0, Math.min(1, remaining / limit)) : 0
  const spentRatio = limit > 0 ? Math.max(0, Math.min(1, spent / limit)) : 0
  const level = mode === 'left' ? availableRatio : spentRatio
  const BASE_Y = 216
  const tone = getLiquidTone(limit, spent)
  const palette = LIQUID_PALETTE[tone]
  const frontWave = buildWavePath(BASE_Y)
  const backWave = buildWavePath(BASE_Y - 4)
  const label = mode === 'spent'
    ? (remaining < 0 ? 'Spent · over limit' : `Spent · ${Math.round(spentRatio * 100)}%`)
    : remaining < 0 ? 'Over by' : palette.label
  const shown = mode === 'spent' ? spent : Math.abs(remaining)

  const sphere = (
    <div className="relative mx-auto aspect-square w-full max-w-[252px]">
      <svg viewBox="0 0 240 240" className="h-full w-full overflow-visible" aria-hidden="true">
        <defs>
          <radialGradient id={`${clipId}-bowl`} cx="35%" cy="25%" r="80%">
            <stop offset="0%" stopColor="#514a78" />
            <stop offset="62%" stopColor="#29253f" />
            <stop offset="100%" stopColor="#171522" />
          </radialGradient>
          <linearGradient id={`${clipId}-water`} x1="0" y1="0" x2="0" y2="1">
            <motion.stop offset="0%" animate={{ stopColor: palette.top }} transition={{ duration: 0.45 }} />
            <motion.stop offset="55%" animate={{ stopColor: palette.middle }} transition={{ duration: 0.45 }} />
            <motion.stop offset="100%" animate={{ stopColor: palette.bottom }} transition={{ duration: 0.45 }} />
          </linearGradient>
          <clipPath id={`${clipId}-clip`}>
            <circle cx="120" cy="120" r="98" />
          </clipPath>
          <filter id={`${clipId}-shadow`} x="-30%" y="-30%" width="160%" height="170%">
            <feDropShadow dx="0" dy="11" stdDeviation="10" floodColor={palette.shadow} floodOpacity="0.34" />
          </filter>
        </defs>
        <circle cx="120" cy="120" r="99" fill={`url(#${clipId}-bowl)`} filter={`url(#${clipId}-shadow)`} />
        <g clipPath={`url(#${clipId}-clip)`}>
          {/* The level moves the whole water body. The wave drift is plain CSS so it also runs on phones. */}
          <motion.g
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: -level * 192 }}
            transition={{ type: 'spring', stiffness: 70, damping: 16, mass: 1 }}
          >
            <path d={backWave} fill={`url(#${clipId}-water)`} opacity="0.42" className="pf-wave-back" />
            <path d={frontWave} fill={`url(#${clipId}-water)`} className="pf-wave-front" />
            <path d={frontWave} fill="none" stroke="rgba(255,255,255,0.30)" strokeWidth="1.35" className="pf-wave-front" />
            {level > 0 && <ellipse cx="94" cy={BASE_Y + 16} rx="55" ry="13" fill="rgba(255,255,255,0.10)" className="pf-wave-glow" />}
          </motion.g>
        </g>
        <circle cx="120" cy="120" r="99" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />
        <ellipse cx="88" cy="67" rx="39" ry="18" fill="rgba(255,255,255,0.08)" transform="rotate(-22 88 67)" />
      </svg>
      <div
        className="pointer-events-none absolute inset-[16%] flex flex-col items-center justify-center text-center text-white"
        style={{ textShadow: '0 1px 3px rgba(17, 12, 36, 0.7)' }}
      >
        <p className="text-[13px] font-semibold text-white/90">{label}</p>
        <Amount value={shown} size="hero" className="mt-1 text-white" />
        <p className="mt-1 max-w-[180px] text-[11.5px] font-semibold leading-snug text-white/90">{detail}</p>
      </div>
    </div>
  )

  if (!interactive) return sphere
  return (
    <div>
      <motion.button
        type="button"
        onClick={e => { e.stopPropagation(); setMode(m => (m === 'left' ? 'spent' : 'left')) }}
        whileTap={{ scale: 0.97 }}
        aria-label={mode === 'left' ? 'Showing money left. Tap to show money spent' : 'Showing money spent. Tap to show money left'}
        className="block w-full rounded-full"
      >
        {sphere}
      </motion.button>
      <p className="mt-2 text-center text-[11px] font-medium text-muted-foreground">
        {mode === 'left' ? 'Showing money left' : 'Showing money spent'} · tap the ball to switch
      </p>
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * Category multi-select sheet
 * ------------------------------------------------------------------ */
function CategoryPickerBody({
  selected, onClose, onDone,
}: {
  selected: string[]
  onClose: () => void
  onDone: (cats: string[]) => void
}) {
  const [local, setLocal] = useState<string[]>(selected)
  const [query, setQuery] = useState('')

  // Same live list as the Categories screen: your custom categories are
  // included and defaults you removed are not offered.
  const { expenseItems } = useCategoryItems()
  const itemByName = useMemo(() => new Map(expenseItems.map(i => [i.name, i])), [expenseItems])
  const all = useMemo(() => expenseItems.map(i => i.name), [expenseItems])
  const filtered = useMemo(
    () => all.filter(c => c.toLowerCase().includes(query.toLowerCase())),
    [all, query]
  )
  const allSet = useMemo(() => new Set(all.map(category => category.toLowerCase())), [all])
  const validLocal = useMemo(
    () => local.filter(category => allSet.has(category.toLowerCase())),
    [local, allSet]
  )
  const allSelected = all.length > 0 && all.every(c => validLocal.includes(c))

  const toggle = (c: string) =>
    setLocal(prev => (prev.includes(c) ? prev.filter(x => x !== c) : [...prev, c]))

  const toggleAll = () => setLocal(allSelected ? [] : [...all])

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 bg-black/60 z-40" onClick={onClose}
      />
      {/* Centering overlay keeps the sheet frame-width on desktop and
          bottom-anchored on mobile (matches the app's Dialog pattern). */}
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 pointer-events-none">
      <motion.div
        initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 32, stiffness: 320 }}
        className="pointer-events-auto w-full max-w-md bg-card rounded-t-3xl sm:rounded-3xl p-5 max-h-[85vh] flex flex-col"
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[18px] font-bold text-foreground">Select Included Categories</h3>
          <button onClick={onClose} className="h-8 w-8 rounded-full bg-secondary flex items-center justify-center">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2 h-11 px-3 rounded-2xl bg-secondary/70 border border-border/50 mb-3">
          <Search className="w-4 h-4 text-muted-foreground flex-shrink-0" />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search"
            className="flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-muted-foreground"
          />
        </div>

        <div className="flex items-center justify-between mb-3">
          <span className="text-[13px] text-muted-foreground">{validLocal.length} categories selected</span>
          <button onClick={toggleAll} className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
            <span className={cn(
              'w-5 h-5 rounded-md flex items-center justify-center border',
              allSelected ? 'bg-primary border-primary' : 'border-border'
            )}>
              {allSelected && <Check className="w-3.5 h-3.5 text-primary-foreground" />}
            </span>
            Select all
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2 pb-2">
          {filtered.map(cat => {
            const on = validLocal.includes(cat)
            return (
              <button
                key={cat}
                onClick={() => toggle(cat)}
                className="w-full flex items-center gap-3 p-3 rounded-2xl bg-secondary/40 hover:bg-secondary/70 transition-colors"
              >
                <CategoryIcon
                  name={cat}
                  type="expense"
                  isCustom={itemByName.get(cat)?.isCustom}
                  icon={itemByName.get(cat)?.icon}
                  color={itemByName.get(cat)?.color}
                  size={38}
                  iconSize={18}
                />
                <span className="flex-1 text-left text-[14px] font-medium text-foreground">{cat}</span>
                <span className={cn(
                  'w-6 h-6 rounded-full flex items-center justify-center border-2 transition-colors',
                  on ? 'bg-primary border-primary' : 'border-border'
                )}>
                  {on && <Check className="w-3.5 h-3.5 text-primary-foreground" />}
                </span>
              </button>
            )
          })}
        </div>

        <Button onClick={() => onDone(validLocal)} size="pill" className="w-full mt-3">
          Done
        </Button>
      </motion.div>
      </div>
    </>
  )
}

function CategoryPickerSheet({
  open, selected, onClose, onDone,
}: {
  open: boolean
  selected: string[]
  onClose: () => void
  onDone: (cats: string[]) => void
}) {
  // Keyed remount on each open so the body's local selection initializes
  // fresh from `selected` without a setState-in-effect.
  return (
    <AnimatePresence>
      {open && (
        <CategoryPickerBody selected={selected} onClose={onClose} onDone={onDone} />
      )}
    </AnimatePresence>
  )
}

/* ------------------------------------------------------------------ *
 * Page header
 * ------------------------------------------------------------------ */
function Header({ title, onBack, onAdd, onNotifications }: {
  title: string
  onBack?: () => void
  onAdd?: () => void
  onNotifications?: () => void
}) {
  return (
    <div className="mb-5 flex items-center justify-between px-1">
      <div className="flex items-center gap-3">
        {onBack && (
          <button onClick={onBack} className="flex h-10 w-10 items-center justify-center rounded-full bg-secondary" aria-label="Go back">
            <ArrowLeft className="h-5 w-5 text-foreground" />
          </button>
        )}
        <h1 className="text-[24px] font-extrabold tracking-tight text-foreground">{title}</h1>
      </div>
      <div className="flex items-center gap-2">
        {onNotifications && (
          <button
            onClick={onNotifications}
            className="relative flex h-10 w-10 items-center justify-center rounded-full bg-secondary text-foreground"
            aria-label="Open notifications"
          >
            <Bell className="h-5 w-5" />
            <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-500 ring-2 ring-background" />
          </button>
        )}
        {onAdd && (
          <button
            onClick={onAdd}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-card"
            aria-label="Add budget"
            title="Add budget"
          >
            <Plus className="h-5 w-5" />
          </button>
        )}
      </div>
    </div>
  )
}

function normalizeBudgetCategories(budget: Budget, availableByLower: Map<string, string>): Budget {
  if (!Array.isArray(budget.categories)) {
    if (!budget.category) return budget
    const canonical = availableByLower.get(budget.category.toLowerCase())
    return canonical
      ? { ...budget, category: canonical }
      : { ...budget, category: '', categories: [], categoryLimits: {} }
  }

  const categories = budget.categories
    .map(category => availableByLower.get(category.toLowerCase()))
    .filter((category): category is string => Boolean(category))
  const categoryLimits: Record<string, number> = {}
  for (const [category, amount] of Object.entries(budget.categoryLimits || {})) {
    const canonical = availableByLower.get(category.toLowerCase())
    if (canonical && categories.includes(canonical)) categoryLimits[canonical] = amount
  }

  return {
    ...budget,
    categories,
    category: categories[0] || '',
    categoryLimits,
  }
}

function PeriodNavigator({ period, anchor, onChange }: {
  period: Period
  anchor: Date
  onChange: (date: Date) => void
}) {
  const current = isCurrentAnchor(anchor, period)
  return (
    <div className="mb-4">
      <div className="flex items-center gap-2 rounded-2xl border border-border/70 bg-card p-1.5 shadow-card">
        <button
          type="button"
          onClick={() => onChange(shiftPeriod(anchor, period, -1))}
          className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-secondary text-foreground active:translate-y-px"
          aria-label={`Previous ${period === 'monthly' ? 'month' : 'year'}`}
        >
          <ChevronLeft className="h-4.5 w-4.5" />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={`${period}-${periodTitle(anchor, period)}`}
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -5 }}
              className="truncate text-[14px] font-bold text-foreground"
            >
              {periodTitle(anchor, period)}
            </motion.p>
          </AnimatePresence>
          <p className="text-[10.5px] text-muted-foreground">{current ? `This ${period === 'monthly' ? 'month' : 'year'}` : 'Saved budget period'}</p>
        </div>
        <button
          type="button"
          onClick={() => onChange(shiftPeriod(anchor, period, 1))}
          className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-secondary text-foreground active:translate-y-px"
          aria-label={`Next ${period === 'monthly' ? 'month' : 'year'}`}
        >
          <ChevronRight className="h-4.5 w-4.5" />
        </button>
      </div>
      {!current && (
        <button
          type="button"
          onClick={() => onChange(new Date())}
          className="mx-auto mt-2 flex h-8 items-center gap-1.5 rounded-full bg-primary/10 px-3 text-[11.5px] font-bold text-primary"
        >
          <Calendar className="h-3.5 w-3.5" />
          {period === 'monthly' ? 'This month' : 'This year'}
        </button>
      )}
    </div>
  )
}

export function BudgetManager({ onNavigateToTab }: { onNavigateToTab?: (tab: string) => void }) {
  const { showToast } = useToast()
  const { showUndo } = useUndo()
  const { expenseItems, categoriesReady } = useCategoryItems()

  const allBudgets = useLiveQuery(() => db.budgets.toArray())
  const allTransactions = useLiveQuery(() => db.transactions.toArray())
  const safeBudgets = useMemo(() => (Array.isArray(allBudgets) ? allBudgets : []), [allBudgets])
  const safeTransactions = useMemo(() => (Array.isArray(allTransactions) ? allTransactions : []), [allTransactions])
  const availableByLower = useMemo(
    () => new Map(expenseItems.map(item => [item.name.toLowerCase(), item.name])),
    [expenseItems]
  )
  const itemByName = useMemo(() => new Map(expenseItems.map(item => [item.name, item])), [expenseItems])
  const categorySignature = useMemo(() => expenseItems.map(item => item.name.toLowerCase()).sort().join('|'), [expenseItems])

  const [period, setPeriod] = useState<Period>('monthly')
  const [anchor, setAnchor] = useState(() => new Date())
  const [view, setView] = useState<View>('list')
  const [selectedBudgetId, setSelectedBudgetId] = useState<string | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id?: string; name?: string }>({ open: false })

  const window = useMemo(() => periodWindow(anchor, period), [anchor, period])

  // Repair older budgets that still reference categories removed before the
  // category system became shared. Dexie's live query updates every consumer.
  useEffect(() => {
    if (!Array.isArray(allBudgets) || !categoriesReady) return
    void Promise.all(allBudgets.map(async budget => {
      if (!Array.isArray(budget.categories)) return
      const normalized = normalizeBudgetCategories(budget, availableByLower)
      const categoriesChanged = JSON.stringify(normalized.categories) !== JSON.stringify(budget.categories)
      const limitsChanged = JSON.stringify(normalized.categoryLimits || {}) !== JSON.stringify(budget.categoryLimits || {})
      if (!categoriesChanged && !limitsChanged && normalized.category === budget.category) return
      await db.budgets.update(budget.id, {
        category: normalized.category,
        categories: normalized.categories,
        categoryLimits: normalized.categoryLimits,
      })
    }))
  }, [allBudgets, availableByLower, categorySignature, categoriesReady])

  const periodBudgets = useMemo(() => safeBudgets
    .filter(budget => {
      if (budget.period !== period) return false
      if (budget.endDate) return budget.startDate < window.end && budget.endDate > window.start
      return budget.startDate <= window.start
    })
    .map(budget => {
      const normalized = normalizeBudgetCategories(budget, availableByLower)
      return budget.endDate ? normalized : { ...normalized, startDate: window.start, endDate: window.end }
    })
    .sort((a, b) => a.name.localeCompare(b.name)), [safeBudgets, period, window, availableByLower])

  const historyAnchors = useMemo(() => {
    const seen = new Set<string>()
    return safeBudgets
      .filter(budget => budget.period === period)
      .map(budget => new Date(`${budget.startDate}T00:00:00`))
      .filter(date => !Number.isNaN(date.getTime()))
      .filter(date => {
        const key = period === 'monthly'
          ? `${date.getFullYear()}-${date.getMonth()}`
          : String(date.getFullYear())
        if (seen.has(key)) return false
        seen.add(key)
        return !(
          date.getFullYear() === anchor.getFullYear()
          && (period === 'yearly' || date.getMonth() === anchor.getMonth())
        )
      })
      .sort((a, b) => b.getTime() - a.getTime())
      .slice(0, 8)
  }, [safeBudgets, period, anchor])

  const selectedBudget = useMemo(() => {
    if (!selectedBudgetId) return null
    const inWindow = periodBudgets.find(budget => budget.id === selectedBudgetId)
    if (inWindow) return inWindow
    const stored = safeBudgets.find(budget => budget.id === selectedBudgetId)
    return stored ? normalizeBudgetCategories(stored, availableByLower) : null
  }, [selectedBudgetId, periodBudgets, safeBudgets, availableByLower])

  const handleDelete = (id: string) => {
    const budget = safeBudgets.find(item => item.id === id)
    setDeleteConfirm({ open: true, id, name: budget?.name || 'this budget' })
  }
  const confirmDelete = async () => {
    const id = deleteConfirm.id
    if (!id) return
    const budget = safeBudgets.find(item => item.id === id)
    await db.budgets.delete(id)
    if (budget) showUndo(`"${budget.name}" deleted`, async () => { await db.budgets.add(budget) })
    setDeleteConfirm({ open: false })
    if (view === 'analysis') setView('list')
  }

  if (view === 'analysis' && selectedBudget) {
    return (
      <BudgetAnalysis
        budget={selectedBudget}
        transactions={safeTransactions}
        onBack={() => { setView('list'); setSelectedBudgetId(null) }}
        onEdit={() => setView('add')}
        onDelete={() => handleDelete(selectedBudget.id)}
        deleteConfirm={deleteConfirm}
        confirmDelete={confirmDelete}
        cancelDelete={() => setDeleteConfirm({ open: false })}
      />
    )
  }

  if (view === 'add') {
    return (
      <AddBudgetFlow
        period={period}
        initialDate={anchor}
        existing={selectedBudget}
        onCancel={() => { setView('list'); setSelectedBudgetId(null) }}
        onSaved={(id) => {
          setSelectedBudgetId(id)
          setView('analysis')
          showToast('Budget saved')
        }}
      />
    )
  }

  return (
    <div className="relative flex min-h-[70vh] flex-col pb-24">
      <Header
        title="Budgets"
        onBack={goBack}
        onNotifications={onNavigateToTab ? () => onNavigateToTab('notifications') : undefined}
        onAdd={() => { setSelectedBudgetId(null); setView('add') }}
      />

      <SegmentedControl
        ariaLabel="Budget period"
        size="lg"
        className="mb-4"
        value={period}
        onChange={(next) => { setPeriod(next); setAnchor(new Date()) }}
        options={[
          { value: 'monthly' as Period, label: 'Monthly' },
          { value: 'yearly' as Period, label: 'Yearly' },
        ]}
      />

      <PeriodNavigator period={period} anchor={anchor} onChange={setAnchor} />

      {historyAnchors.length > 0 && (
        <div className="-mx-1 mb-5 flex items-center gap-2 overflow-x-auto px-1 pb-1 no-scrollbar">
          <span className="flex flex-shrink-0 items-center gap-1 text-[11px] font-semibold text-muted-foreground">
            <History className="h-3.5 w-3.5" /> Previous
          </span>
          {historyAnchors.map(date => (
            <button
              key={`${date.getFullYear()}-${date.getMonth()}`}
              type="button"
              onClick={() => setAnchor(date)}
              className="h-8 flex-shrink-0 rounded-full border border-border/70 bg-card px-3 text-[11px] font-semibold text-foreground shadow-sm"
            >
              {period === 'monthly'
                ? date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
                : date.getFullYear()}
            </button>
          ))}
        </div>
      )}

      {periodBudgets.length === 0 ? (
        <div className="flex flex-1 flex-col items-center px-6 pt-8 text-center">
          <div className="mb-6 flex h-24 w-24 items-center justify-center rounded-full bg-primary/10">
            <PiggyBank className="h-12 w-12 text-primary" />
          </div>
          <h2 className="text-[22px] font-extrabold leading-tight text-foreground">No budget for {periodTitle(anchor, period)}</h2>
          <p className="mt-2 max-w-xs text-[13px] leading-relaxed text-muted-foreground">
            Create a {period === 'monthly' ? 'monthly' : 'yearly'} budget here, or choose a previous period above to review its results.
          </p>
          <Button onClick={() => { setSelectedBudgetId(null); setView('add') }} size="lg" className="mt-8 w-full">
            Create {period === 'monthly' ? 'monthly' : 'yearly'} budget
          </Button>
        </div>
      ) : (
        <div className="space-y-8">
          {periodBudgets.map((budget, index) => (
            <section key={budget.id} className="space-y-5">
              {periodBudgets.length > 1 && (
                <p className="px-1 text-[12px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Budget {index + 1}</p>
              )}
              <LiquidBudgetCard
                budget={budget}
                transactions={safeTransactions}
                onClick={() => { setSelectedBudgetId(budget.id); setView('analysis') }}
                onEdit={() => { setSelectedBudgetId(budget.id); setView('add') }}
              />
              <CategoryBudgetPanel
                budget={budget}
                transactions={safeTransactions}
                itemByName={itemByName}
                onEdit={() => { setSelectedBudgetId(budget.id); setView('add') }}
              />
            </section>
          ))}
        </div>
      )}

      <ConfirmDialog
        isOpen={deleteConfirm.open}
        title="Delete Budget?"
        message={`Are you sure you want to delete "${deleteConfirm.name}"? You can undo this action.`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteConfirm({ open: false })}
      />
    </div>
  )
}

function LiquidBudgetCard({ budget, transactions, onClick, onEdit }: {
  budget: Budget
  transactions: Transaction[]
  onClick: () => void
  onEdit: () => void
}) {
  const status = BudgetManagementService.getAggregateStatus(budget, transactions)
  const { start, end } = BudgetManagementService.getCurrentPeriod(budget)
  const today = toLocalYMD(new Date())
  const timing = today < start ? 'upcoming' : today >= end ? 'past' : 'active'
  const remaining = budget.limit - status.spent
  const endDate = new Date(`${end}T00:00:00`)
  const daysLeft = Math.max(0, Math.ceil((endDate.getTime() - new Date(`${today}T00:00:00`).getTime()) / 86_400_000))
  const safePerDay = timing === 'active' && remaining > 0 ? remaining / Math.max(1, daysLeft) : 0
  const detail = timing === 'past'
    ? 'Period complete'
    : timing === 'upcoming'
      ? `Starts ${new Date(`${start}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short' })}`
      : `${formatCurrency(safePerDay)}/day · ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`
  const liquidTone = getLiquidTone(budget.limit, status.spent)
  const statusLabel = timing === 'past'
    ? (remaining < 0 ? 'Finished over budget' : 'Period completed')
    : remaining < 0
      ? 'Over budget'
      : liquidTone === 'green'
        ? 'Healthy budget'
        : liquidTone === 'orange'
          ? 'Budget getting low'
          : liquidTone === 'red'
            ? 'Low budget'
            : 'On track'

  return (
    <div className="relative w-full overflow-hidden rounded-[1.7rem] border border-border/70 bg-card p-5 text-left shadow-card">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-muted-foreground">Total budget</p>
          <p className="truncate text-[12px] text-muted-foreground/75">
            {budget.name.toLowerCase() === budget.period ? '' : `${budget.name} · `}From day {new Date(`${start}T00:00:00`).getDate()}
          </p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onEdit}
            className="flex h-9 items-center gap-1.5 rounded-full bg-primary/10 px-3 text-[12px] font-semibold text-primary active:scale-95"
            aria-label="Edit budget"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit
          </button>
          <button
            type="button"
            onClick={onClick}
            className="flex h-9 items-center gap-0.5 rounded-full bg-secondary px-3 text-[12px] font-semibold text-foreground active:scale-95"
            aria-label="Open budget analysis"
          >
            Analysis <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <LiquidBudgetSphere limit={budget.limit} spent={status.spent} detail={detail} />

      <div className="flex justify-center">
        <span className={cn(
          'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11.5px] font-bold',
          liquidTone === 'green' && 'border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
          liquidTone === 'purple' && 'border-primary/25 bg-primary/10 text-primary',
          liquidTone === 'orange' && 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
          liquidTone === 'red' && 'border-red-500/25 bg-red-500/10 text-red-500'
        )}>
          <span className={cn(
            'h-1.5 w-1.5 rounded-full',
            liquidTone === 'green' && 'bg-emerald-500',
            liquidTone === 'purple' && 'bg-primary',
            liquidTone === 'orange' && 'bg-amber-500',
            liquidTone === 'red' && 'bg-red-500'
          )} />
          {statusLabel}
        </span>
      </div>

      <div className="mt-4 space-y-2 border-t border-border/60 pt-4">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[14px] font-medium text-muted-foreground">Budget</span>
          <Amount value={budget.limit} size="md" className="text-primary" />
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[14px] font-medium text-muted-foreground">Spent</span>
          <Amount value={status.spent} size="md" className={remaining < 0 ? 'text-red-500' : 'text-foreground'} />
        </div>
      </div>
    </div>
  )
}

function CategoryBudgetPanel({ budget, transactions, itemByName, onEdit }: {
  budget: Budget
  transactions: Transaction[]
  itemByName: Map<string, ReturnType<typeof useCategoryItems>['expenseItems'][number]>
  onEdit: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const breakdown = BudgetManagementService.getCategoryBreakdown(budget, transactions)
  const assigned = breakdown.reduce((sum, row) => sum + row.limit, 0)
  const leftToAssign = budget.limit - assigned
  const assignmentPct = budget.limit > 0 ? Math.min(100, (assigned / budget.limit) * 100) : 0
  const visible = expanded ? breakdown : breakdown.slice(0, 5)
  const hiddenCount = Math.max(0, breakdown.length - 5)

  return (
    <div>
      <div className="mb-3 flex items-center justify-between px-1">
        <h2 className="text-[21px] font-extrabold tracking-tight text-foreground">Category budgets</h2>
        <button type="button" onClick={onEdit} className="text-[12px] font-bold text-primary">Edit</button>
      </div>
      <div className="overflow-hidden rounded-[1.7rem] border border-border/70 bg-card shadow-card">
        <div className="p-5 pb-4">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[14px] font-medium text-muted-foreground">Left to assign</span>
            <Amount value={Math.abs(leftToAssign)} size="md" className={leftToAssign < 0 ? 'text-red-500' : 'text-primary'} />
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-secondary">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${assignmentPct}%` }}
              transition={{ duration: 0.55, ease: 'easeOut' }}
              className="h-full rounded-full bg-primary"
            />
          </div>
        </div>

        {breakdown.length === 0 ? (
          <button type="button" onClick={onEdit} className="flex w-full flex-col items-center border-t border-border/60 px-5 py-8 text-center">
            <span className="text-[14px] font-bold text-foreground">Choose categories for this budget</span>
            <span className="mt-1 text-[12px] text-muted-foreground">Deleted categories were removed. Select at least one current category.</span>
          </button>
        ) : (
          <div className={cn('border-t border-border/60 px-3', expanded && 'max-h-[360px] overflow-y-auto')}>
            {visible.map(row => {
              const item = itemByName.get(row.category)
              const remaining = row.limit > 0 ? row.limit - row.spent : 0
              return (
                <button
                  key={row.category}
                  type="button"
                  onClick={onEdit}
                  className="flex w-full items-center gap-3 border-b border-border/50 px-2 py-3.5 text-left last:border-b-0"
                >
                  <CategoryIcon
                    name={row.category}
                    type="expense"
                    isCustom={item?.isCustom}
                    icon={item?.icon}
                    color={item?.color}
                    size={40}
                    iconSize={19}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-bold text-foreground">{row.category}</p>
                    {row.limit > 0 ? (
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-secondary">
                        <div
                          className={cn('h-full rounded-full', row.status === 'exceeded' ? 'bg-red-500' : row.status === 'warning' ? 'bg-amber-500' : 'bg-primary')}
                          style={{ width: `${Math.min(100, row.percentUsed)}%` }}
                        />
                      </div>
                    ) : (
                      <p className="mt-0.5 text-[11px] text-muted-foreground">No category limit</p>
                    )}
                  </div>
                  <div className="flex-shrink-0 text-right">
                    <Amount value={row.spent} size="sm" className="text-foreground" />
                    <p className={cn('mt-0.5 text-[10.5px] font-semibold', row.limit > 0 ? (remaining < 0 ? 'text-red-500' : 'text-primary') : 'text-primary')}>
                      {row.limit > 0 ? `${formatCurrency(Math.abs(remaining))} ${remaining < 0 ? 'over' : 'left'}` : 'Set budget'}
                    </p>
                  </div>
                </button>
              )
            })}
          </div>
        )}

        {hiddenCount > 0 && (
          <button
            type="button"
            onClick={() => setExpanded(value => !value)}
            className="flex h-11 w-full items-center justify-center gap-1.5 border-t border-border/60 text-[12px] font-bold text-primary"
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            {expanded ? 'Show less' : `Show ${hiddenCount} more`}
          </button>
        )}
      </div>
    </div>
  )
}

/* ================================================================== *
 * Budget Analysis — per-category fill bars
 * ================================================================== */
function BudgetAnalysis({
  budget, transactions, onBack, onEdit, onDelete, deleteConfirm, confirmDelete, cancelDelete,
}: {
  budget: Budget
  transactions: Transaction[]
  onBack: () => void
  onEdit: () => void
  onDelete: () => void
  deleteConfirm: { open: boolean; name?: string }
  confirmDelete: () => void
  cancelDelete: () => void
}) {
  const status = BudgetManagementService.getAggregateStatus(budget, transactions)
  const breakdown = BudgetManagementService.getCategoryBreakdown(budget, transactions)
  const label = BudgetManagementService.getPeriodLabel(budget)
  const { expenseItems } = useCategoryItems()
  const itemByName = useMemo(() => new Map(expenseItems.map(item => [item.name, item])), [expenseItems])
  const { start, end } = BudgetManagementService.getCurrentPeriod(budget)
  const today = toLocalYMD(new Date())
  const timing = today < start ? 'upcoming' : today >= end ? 'past' : 'active'
  const remaining = budget.limit - status.spent
  const daysLeft = Math.max(0, Math.ceil((new Date(`${end}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86_400_000))
  const detail = timing === 'past'
    ? 'Period complete'
    : timing === 'upcoming'
      ? `Starts ${new Date(`${start}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short' })}`
      : `${formatCurrency(remaining > 0 ? remaining / Math.max(1, daysLeft) : 0)}/day · ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`

  return (
    <div className="flex flex-col pb-24 relative">
      <Header title="Budget Analysis" onBack={onBack} />

      {/* Summary gauge card */}
      <div className="card-surface p-5 rounded-[1.5rem] mb-5">
        <div className="mb-2">
          <h3 className="text-[20px] font-bold text-foreground leading-tight">{budget.name}</h3>
          <p className="text-[13px] text-muted-foreground">{label}</p>
          {budget.trackFrom && budget.trackFrom > BudgetManagementService.getCurrentPeriod(budget).start && (
            <p className="mt-1 text-[12px] text-muted-foreground">
              Counting spending from {new Date(budget.trackFrom + 'T00:00:00').toLocaleDateString('en-US', { day: 'numeric', month: 'short' })}
            </p>
          )}
        </div>
        <div className="mb-3 flex items-center gap-2">
          <button onClick={onEdit} className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-primary/10 text-[12.5px] font-semibold text-primary active:scale-95" aria-label="Edit budget">
            <Pencil className="h-3.5 w-3.5" /> Edit budget
          </button>
          <button onClick={onDelete} className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-red-500/10 text-[12.5px] font-semibold text-red-500 active:scale-95" aria-label="Delete budget">
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        </div>
        <LiquidBudgetSphere limit={budget.limit} spent={status.spent} detail={detail} />
        <div className="flex items-end justify-between mt-3">
          <div>
            <p className="text-[12px] text-muted-foreground">Spent</p>
            <p className="text-[16px] font-extrabold text-foreground">{formatCurrency(status.spent)}</p>
          </div>
          <div className="text-right">
            <p className="text-[12px] text-muted-foreground">Limit</p>
            <p className="text-[16px] font-extrabold text-foreground">{formatCurrency(budget.limit)}</p>
          </div>
        </div>
      </div>

      {/* Budgeted categories */}
      <div className="flex items-center justify-between mb-3 px-1">
        <h3 className="text-[18px] font-bold text-foreground">Budgeted categories</h3>
        <span className="text-[13px] text-muted-foreground">
          {breakdown.length} {breakdown.length === 1 ? 'category' : 'categories'}
        </span>
      </div>

      <div className="space-y-3">
        {breakdown.map(row => {
          const hasLimit = row.limit > 0
          const pct = hasLimit ? Math.min(100, row.percentUsed) : 0
          const barColor = row.status === 'exceeded' ? 'bg-red-500'
            : row.status === 'warning' ? 'bg-amber-500' : 'bg-emerald-500'
          return (
            <div key={row.category} className="card-surface p-4 rounded-[1.25rem]">
              <div className="flex items-start justify-between mb-2">
                <div className="flex items-center gap-3">
                  <CategoryIcon
                    name={row.category}
                    type="expense"
                    isCustom={itemByName.get(row.category)?.isCustom}
                    icon={itemByName.get(row.category)?.icon}
                    color={itemByName.get(row.category)?.color}
                    size={40}
                    iconSize={20}
                  />
                  <div>
                    <p className="text-[15px] font-bold text-foreground">{row.category}</p>
                    <p className="text-[12px] text-muted-foreground">
                      {hasLimit ? `Budget: ${formatCurrency(row.limit)}` : 'No limit set'}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-[15px] font-extrabold text-foreground">{formatCurrency(row.spent)}</p>
                  <p className="text-[11px] text-muted-foreground">Spent</p>
                </div>
              </div>

              {hasLimit && (
                <>
                  <div className="flex items-center justify-end mb-1.5">
                    <span className={cn('text-[12px] font-semibold',
                      row.status === 'exceeded' ? 'text-red-500' : row.status === 'warning' ? 'text-amber-500' : 'text-positive')}>
                      {Math.round(row.percentUsed)}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-secondary overflow-hidden">
                    <motion.div className={cn('h-full rounded-full', barColor)}
                      initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.5 }} />
                  </div>
                  <p className={cn('text-[12px] mt-2 flex items-center gap-1',
                    row.remaining >= 0 ? 'text-positive' : 'text-red-500')}>
                    {row.remaining >= 0 ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                    {row.remaining >= 0
                      ? `You are ${formatCurrency(row.remaining)} under your limit.`
                      : `You are ${formatCurrency(Math.abs(row.remaining))} over your limit.`}
                  </p>
                </>
              )}
            </div>
          )
        })}
      </div>

      <ConfirmDialog
        isOpen={deleteConfirm.open}
        title="Delete Budget?"
        message={`Are you sure you want to delete "${deleteConfirm.name}"? You can undo this action.`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={cancelDelete}
      />
    </div>
  )
}

/** Radio-style option card used to choose how spending is counted. */
function TrackOption({
  selected, onSelect, title, description,
}: { selected: boolean; onSelect: () => void; title: string; description: string }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      role="radio"
      aria-checked={selected}
      className={cn(
        'w-full flex items-start gap-3 rounded-2xl border p-4 text-left transition-colors',
        selected ? 'border-primary/50 bg-primary/5' : 'border-border/60 bg-secondary/30 hover:border-border'
      )}
    >
      <span
        className={cn(
          'mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border-2',
          selected ? 'border-primary bg-primary' : 'border-border'
        )}
      >
        {selected && <Check className="h-3 w-3 text-primary-foreground" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-foreground">{title}</span>
        <span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground">{description}</span>
      </span>
    </button>
  )
}

/* ================================================================== *
 * Add / Edit budget flow — two steps
 *  Step 1: period + total limit + category selection
 *  Step 2: divide the budget into category-wise limits (optional)
 * ================================================================== */
function AddBudgetFlow({
  period: initialPeriod, initialDate, existing, onCancel, onSaved,
}: {
  period: Period
  initialDate: Date
  existing: Budget | null
  onCancel: () => void
  onSaved: (id: string) => void
}) {
  const { showToast } = useToast()
  const now = new Date()

  const [step, setStep] = useState<1 | 2>(1)
  const [name, setName] = useState<string>(existing?.name ?? '')
  const [period, setPeriod] = useState<Period>(existing?.period === 'yearly' ? 'yearly' : initialPeriod)
  const [year, setYear] = useState(() => existing ? new Date(existing.startDate + 'T00:00:00').getFullYear() : initialDate.getFullYear())
  const [month, setMonth] = useState(() => existing ? new Date(existing.startDate + 'T00:00:00').getMonth() : initialDate.getMonth())
  const [limit, setLimit] = useState<string>(existing ? String(existing.limit) : '')
  // Live, hidden-aware category list (same source as the Categories screen).
  const { expenseItems } = useCategoryItems()
  const allNames = useMemo(() => expenseItems.map(i => i.name), [expenseItems])
  const itemByName = useMemo(() => new Map(expenseItems.map(i => [i.name, i])), [expenseItems])
  // New budgets start empty. The user explicitly chooses every included category.
  const [pickedCategories, setPickedCategories] = useState<string[]>(() => {
    if (Array.isArray(existing?.categories)) return existing.categories
    return existing?.category ? [existing.category] : []
  })
  const availableNamesByLower = useMemo(
    () => new Map(allNames.map(category => [category.toLowerCase(), category])),
    [allNames]
  )
  const categories = useMemo(
    () => pickedCategories
      .map(category => availableNamesByLower.get(category.toLowerCase()))
      .filter((category): category is string => Boolean(category)),
    [pickedCategories, availableNamesByLower]
  )
  const [trackMode, setTrackMode] = useState<'include' | 'fresh'>(existing?.trackFrom ? 'fresh' : 'include')
  const allTransactions = useLiveQuery(() => db.transactions.toArray())
  const [catLimits, setCatLimits] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {}
    if (existing?.categoryLimits) {
      for (const [k, v] of Object.entries(existing.categoryLimits)) init[k] = String(v)
    }
    return init
  })
  const [pickerOpen, setPickerOpen] = useState(false)

  const totalLimit = parseFloat(limit) || 0
  const assigned = categories.reduce((sum, c) => sum + (parseFloat(catLimits[c]) || 0), 0)
  const remaining = totalLimit - assigned

  const periodLabel = period === 'monthly'
    ? new Date(year, month, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    : String(year)
  const yearOptions = Array.from({ length: 21 }, (_, index) => now.getFullYear() - 10 + index)
  if (!yearOptions.includes(year)) yearOptions.push(year)
  yearOptions.sort((a, b) => a - b)

  // Period window and whether it is already underway (spending may exist before today).
  const periodStartStr = period === 'monthly' ? monthStart(year, month) : yearStart(year)
  const periodEndStr = period === 'monthly' ? monthEnd(year, month) : yearEnd(year)
  const todayStr = toLocalYMD(now)
  const midPeriod = todayStr >= periodStartStr && todayStr < periodEndStr && todayStr > periodStartStr
  const startLabel = new Date(periodStartStr + 'T00:00:00').toLocaleDateString('en-US', { day: 'numeric', month: 'short' })

  // What is already spent in the chosen categories since the period began.
  const wantedCategories = new Set(categories.map(category => category.toLowerCase()))
  const spentSoFar = !midPeriod || !Array.isArray(allTransactions)
    ? 0
    : allTransactions
      .filter(transaction => (
        transaction.type === 'expense'
        && transaction.date >= periodStartStr
        && transaction.date <= todayStr
        && wantedCategories.has(transaction.category.toLowerCase())
      ))
      .reduce((sum, transaction) => sum + transaction.amount, 0)

  const handleNext = () => {
    if (!name.trim()) { showToast('Give this budget a name'); return }
    if (totalLimit <= 0) { showToast('Enter a total budget limit'); return }
    if (categories.length === 0) { showToast('Select at least one category'); return }
    setStep(2)
  }

  const handleSave = async () => {
    if (remaining < 0) { showToast('Category limits exceed the total budget'); return }

    const start = period === 'monthly' ? monthStart(year, month) : yearStart(year)
    const end = period === 'monthly' ? monthEnd(year, month) : yearEnd(year)

    // Build the category-limits map (only categories with an explicit amount)
    const limitsMap: Record<string, number> = {}
    categories.forEach(c => {
      const v = parseFloat(catLimits[c]) || 0
      if (v > 0) limitsMap[c] = v
    })

    // 'Start fresh' only applies while the period is underway; keep the original
    // start date if this budget was already fresh so editing doesn't reset it.
    const trackFrom = midPeriod && trackMode === 'fresh'
      ? (existing?.trackFrom && existing.trackFrom > start ? existing.trackFrom : todayStr)
      : undefined

    const payload = {
      trackFrom,
      name: name.trim() || `${periodLabel} Budget`,
      category: categories[0] || '',
      categories,
      categoryLimits: limitsMap,
      limit: totalLimit,
      period,
      alertThreshold: 80,
    }

    try {
      if (existing) {
        await db.budgets.update(existing.id, { ...payload, startDate: start, endDate: end })
        onSaved(existing.id)
      } else {
        const id = generateUUID()
        await db.budgets.add({
          id,
          ...payload,
          spent: 0,
          startDate: start,
          endDate: end,
          isActive: true,
        })
        onSaved(id)
      }
    } catch (err) {
      console.error('Error saving budget:', err)
      showToast('Could not save budget')
    }
  }

  /* ---------- STEP 2: divide budget ---------- */
  if (step === 2) {
    return (
      <div className="flex flex-col pb-28">
        <Header title="Add budget" onBack={() => setStep(1)} />

        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-bold text-foreground">Set category-wise limits <span className="text-muted-foreground font-normal">(optional)</span></h2>
            <p className="text-[13px] text-muted-foreground mt-1">Set limits on categories within your budget, if you want.</p>
          </div>
          <button onClick={handleSave} className="flex-shrink-0 text-[13px] font-semibold text-primary mt-0.5">
            Skip
          </button>
        </div>

        {/* Total / remaining banner */}
        <div className="card-surface p-4 rounded-2xl mt-4 flex items-center justify-between">
          <div>
            <p className="text-[12px] text-muted-foreground">Total Budget</p>
            <p className="text-[18px] font-extrabold text-foreground">{formatCurrency(totalLimit)}</p>
          </div>
          <div className="text-right">
            <p className="text-[12px] text-muted-foreground">Remaining</p>
            <p className={cn('text-[18px] font-extrabold', remaining < 0 ? 'text-red-500' : 'text-foreground')}>
              {formatCurrency(remaining)}
            </p>
          </div>
        </div>

        <p className="text-[13px] text-muted-foreground mt-4 mb-3">{categories.length} categories included</p>

        <div className="space-y-3">
          {categories.map(cat => (
            <div key={cat} className="card-surface p-3 rounded-2xl flex items-center gap-3">
              <CategoryIcon name={cat} type="expense" isCustom={itemByName.get(cat)?.isCustom} icon={itemByName.get(cat)?.icon} color={itemByName.get(cat)?.color} size={40} iconSize={20} />
              <span className="flex-1 text-[15px] font-semibold text-foreground">{cat}</span>
              <div className="w-32">
                <AmountInput
                  placeholder="No Limit"
                  value={catLimits[cat] || ''}
                  onChange={(v) => setCatLimits(prev => ({ ...prev, [cat]: v }))}
                  prefixSymbol={getCurrencySymbol()}
                />
              </div>
            </div>
          ))}
        </div>

        <div className="pt-6">
          <Button onClick={handleSave} size="lg" className="w-full" disabled={remaining < 0}>
            {existing ? 'Save Changes' : 'Save Budget'}
          </Button>
        </div>
      </div>
    )
  }

  /* ---------- STEP 1: period + limit + categories ---------- */
  return (
    <div className="flex flex-col pb-28">
      <Header title="Add budget" onBack={onCancel} />

      {/* Monthly / Yearly tabs */}
      <SegmentedControl
        ariaLabel="Budget period"
        size="lg"
        className="mb-6"
        value={period}
        onChange={setPeriod}
        options={[
          { value: 'monthly' as Period, label: 'Monthly' },
          { value: 'yearly' as Period, label: 'Yearly' },
        ]}
      />

      {/* Budget name */}
      <div className="card-surface p-5 rounded-2xl mb-4">
        <p className="text-[16px] font-bold text-foreground mb-3">Budget name</p>
        <Input
          placeholder="e.g. Household, Personal, Groceries"
          value={name}
          onChange={e => setName(e.target.value)}
          maxLength={40}
        />
      </div>

      {/* Budget for (period selector) */}
      <div className="card-surface p-5 rounded-2xl mb-4">
        <p className="text-[16px] font-bold text-foreground mb-3">Budget for</p>
        {period === 'monthly' ? (
          <div className="flex items-center gap-2">
            <div className="flex-1 flex items-center gap-2 h-12 px-4 rounded-2xl bg-secondary border border-border/60">
              <Calendar className="w-4 h-4 text-muted-foreground" />
              <select
                value={month}
                onChange={e => setMonth(Number(e.target.value))}
                className="flex-1 bg-transparent text-[14px] font-medium text-foreground outline-none"
              >
                {Array.from({ length: 12 }).map((_, i) => (
                  <option key={i} value={i}>
                    {new Date(2000, i, 1).toLocaleDateString('en-US', { month: 'long' })}
                  </option>
                ))}
              </select>
              <select
                value={year}
                onChange={e => setYear(Number(e.target.value))}
                className="bg-transparent text-[14px] font-medium text-foreground outline-none"
              >
                {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 h-12 px-4 rounded-2xl bg-secondary border border-border/60">
            <Calendar className="w-4 h-4 text-muted-foreground" />
            <select
              value={year}
              onChange={e => setYear(Number(e.target.value))}
              className="flex-1 bg-transparent text-[14px] font-medium text-foreground outline-none"
            >
              {Array.from({ length: 5 }).map((_, i) => {
                const y = now.getFullYear() + i
                return <option key={y} value={y}>{y}</option>
              })}
            </select>
          </div>
        )}
      </div>

      {/* Total limit */}
      <div className="card-surface p-5 rounded-2xl mb-4">
        <p className="text-[16px] font-bold text-foreground mb-3">What&apos;s your total budget limit?</p>
        <AmountInput
          placeholder="Enter your total budget limit"
          value={limit}
          onChange={setLimit}
          prefixSymbol={getCurrencySymbol()}
        />
      </div>

      {/* Included categories */}
      <button onClick={() => setPickerOpen(true)} className="w-full text-left card-surface p-5 rounded-2xl">
        <div className="flex items-center justify-between mb-1">
          <p className="text-[16px] font-bold text-foreground">Included Categories</p>
          <ChevronRight className="w-5 h-5 text-muted-foreground" />
        </div>
        <p className="text-[13px] text-muted-foreground mb-4">
          {categories.length === 0
            ? 'No categories selected yet'
            : `${categories.length} ${categories.length === 1 ? 'category' : 'categories'} included`}
        </p>
        {categories.length > 0 ? (
          <div className="flex gap-4 overflow-x-auto pb-1">
            {categories.slice(0, 6).map(cat => (
              <div key={cat} className="flex flex-col items-center gap-1.5 flex-shrink-0 w-16">
                <CategoryIcon name={cat} type="expense" isCustom={itemByName.get(cat)?.isCustom} icon={itemByName.get(cat)?.icon} color={itemByName.get(cat)?.color} size={46} iconSize={22} />
                <span className="text-[10px] text-muted-foreground text-center leading-tight line-clamp-2">{cat}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex h-14 items-center justify-center rounded-2xl border border-dashed border-primary/35 bg-primary/5 text-[12px] font-semibold text-primary">
            Tap to choose categories
          </div>
        )}
      </button>

      {/* Mid-period: let the user choose whether earlier spending counts */}
      {midPeriod && (
        <div className="card-surface p-5 rounded-2xl mt-4">
          <p className="text-[16px] font-bold text-foreground">What should count toward this budget?</p>
          <p className="text-[13px] text-muted-foreground mt-1 mb-4">
            This {period === 'monthly' ? 'month' : 'year'} started on {startLabel}, so you may have already spent some money.
          </p>
          <div className="space-y-3">
            <TrackOption
              selected={trackMode === 'include'}
              onSelect={() => setTrackMode('include')}
              title={`Include spending since ${startLabel}`}
              description={
                spentSoFar > 0
                  ? `${formatCurrency(spentSoFar)} already spent in these categories will count toward your limit.`
                  : 'Nothing spent in these categories yet, so both options start at zero.'
              }
            />
            <TrackOption
              selected={trackMode === 'fresh'}
              onSelect={() => setTrackMode('fresh')}
              title="Start fresh from today"
              description="Ignore anything spent before today. Only new expenses count toward this budget."
            />
          </div>
        </div>
      )}

      <div className="pt-6">
        <Button onClick={handleNext} size="lg" className="w-full">Next</Button>
      </div>

      <CategoryPickerSheet
        open={pickerOpen}
        selected={categories}
        onClose={() => setPickerOpen(false)}
        onDone={(cats) => {
          setPickedCategories(cats)
          // Drop limits for removed categories
          setCatLimits(prev => {
            const next: Record<string, string> = {}
            cats.forEach(c => { if (prev[c]) next[c] = prev[c] })
            return next
          })
          setPickerOpen(false)
        }}
      />
    </div>
  )
}

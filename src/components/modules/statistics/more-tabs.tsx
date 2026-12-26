'use client'

import { InfoTip } from '@/components/ui/info-tip'
import React from 'react'
import { Download, Share2 } from 'lucide-react'
import type { Account } from '@/db/schema'
import { cn, formatCurrency } from '@/lib/utils'
import { Amount } from '@/components/ui/amount'
import { CategoryBreakdown } from '@/components/ui/category-breakdown'
import { CategoryDrillSheet } from './category-drill-sheet'
import { NetWorthCard } from '@/components/ui/net-worth-card'
import { CHART_COLORS } from '@/lib/category-icons'
import { cardOutstanding } from '@/services/AccountBalanceService'
import { isConsumption } from '@/services/LedgerAccountingService'
import { buildBuckets, categoryRows, pctChange } from '@/lib/statistics-engine'
import {
  Card, CardHead, DeltaChip, EmptyBlock, Eyebrow, StatTile, signedText, useShare, type StatData,
} from './primitives'
import { ShareBars } from './charts'

/* ================================================================== *
 * CREDIT
 * ================================================================== */

/** Next occurrence of a day-of-month (clamped to short months), as days from today. */
function daysUntilDay(day: number, now: Date = new Date()): number {
  const make = (y: number, m: number) => {
    const last = new Date(y, m + 1, 0).getDate()
    return new Date(y, m, Math.min(Math.max(1, day), last))
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  let due = make(today.getFullYear(), today.getMonth())
  if (due < today) due = make(today.getFullYear(), today.getMonth() + 1)
  return Math.round((due.getTime() - today.getTime()) / 86_400_000)
}

/** <30% healthy, 30-60% watch, above that high. */
const utilTone = (u: number) => (u > 60 ? 'bad' : u > 30 ? 'warn' : 'good') as 'good' | 'warn' | 'bad'
const TONE_BAR = { good: 'bg-positive', warn: 'bg-amber-400', bad: 'bg-negative' }
const TONE_TEXT = { good: 'text-positive', warn: 'text-amber-400', bad: 'text-negative' }
const TONE_LABEL = { good: 'Healthy', warn: 'Keep an eye', bad: 'High' }

function UtilBar({ pct }: { pct: number }) {
  const tone = utilTone(pct)
  return (
    <div className="relative h-2.5 rounded-full bg-secondary overflow-hidden">
      <div className={cn('h-full rounded-full transition-[width] duration-500', TONE_BAR[tone])} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
      {/* 30% marker */}
      <span className="absolute inset-y-0 left-[30%] w-px bg-foreground/30" />
    </div>
  )
}

export function CreditTab({ d }: { d: StatData }) {
  const share = useShare()
  const cards = d.accounts.filter(a => a.type === 'card')

  const rows = React.useMemo(() => cards.map(card => {
    const limit = card.creditLimit ?? 0
    const outstanding = cardOutstanding(card)
    const spent = d.curTx.filter(t => t.accountId === card.id && isConsumption(t)).reduce((s, t) => s + Math.abs(t.amount), 0)
    const util = limit > 0 ? (outstanding / limit) * 100 : null
    return { card, limit, outstanding, spent, util, due: card.paymentDueDay ? daysUntilDay(card.paymentDueDay) : null }
  }), [cards, d.curTx])

  if (cards.length === 0) {
    return (
      <Card>
        <CardHead title="Credit" subtitle="Cards, limits and utilisation" />
        <EmptyBlock title="No credit cards yet" text="Add a credit card in Accounts to track utilisation and due dates." />
      </Card>
    )
  }

  const totalOut = rows.reduce((s, r) => s + r.outstanding, 0)
  const totalLimit = rows.reduce((s, r) => s + r.limit, 0)
  const totalSpent = rows.reduce((s, r) => s + r.spent, 0)
  const totalUtil = totalLimit > 0 ? (totalOut / totalLimit) * 100 : null
  const tone = totalUtil === null ? null : utilTone(totalUtil)

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Eyebrow>Total card dues</Eyebrow>
            <Amount value={totalOut} size="hero" className={cn('mt-1.5 block', totalOut > 0 ? 'text-negative' : 'text-foreground')} />
          </div>
          <button
            type="button"
            aria-label="Share credit summary"
            onClick={() => share('Credit cards', [
              `Dues: ${formatCurrency(totalOut)}`,
              totalLimit > 0 ? `Limit: ${formatCurrency(totalLimit)}` : '',
              totalUtil !== null ? `Utilisation: ${totalUtil.toFixed(0)}%` : '',
              'Shared from PennyFlow',
            ].filter(Boolean).join('\n'))}
            className="-mr-2.5 -mt-2 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary active:scale-95 transition"
          >
            <Share2 className="h-[17px] w-[17px]" strokeWidth={2.2} />
          </button>
        </div>

        {totalUtil !== null && tone && (
          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between text-[12px] font-semibold">
              <span className="text-muted-foreground">Utilisation across {cards.length} {cards.length === 1 ? 'card' : 'cards'}</span>
              <span className={cn('tabular-nums', TONE_TEXT[tone])}>{totalUtil.toFixed(0)}% · {totalUtil > 100 ? 'Over limit' : TONE_LABEL[tone]}</span>
            </div>
            <UtilBar pct={totalUtil} />
            <p className="mt-1.5 text-[11px] text-muted-foreground">Staying under 30% (the tick) is best for your credit score.</p>
          </div>
        )}

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <StatTile label="Total limit">{totalLimit > 0 ? <Amount value={totalLimit} size="sm" className="text-foreground" /> : <span className="text-[14px] font-bold text-muted-foreground">Not set</span>}</StatTile>
          <StatTile label={`Spent · ${d.periodLabel}`}><Amount value={totalSpent} size="sm" className="text-foreground" /></StatTile>
        </div>
      </Card>

      {rows.map(r => {
        const t = r.util === null ? null : utilTone(r.util)
        const available = r.limit > 0 ? Math.max(0, r.limit - r.outstanding) : null
        return (
          <Card key={r.card.id}>
            <CardHead
              title={r.card.name}
              subtitle={r.card.maskedNumber ? `•••• ${r.card.maskedNumber.slice(-4)}` : 'Credit card'}
              right={r.due !== null ? (
                <span className={cn('shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold whitespace-nowrap', r.outstanding > 0 && r.due <= 5 ? 'bg-negative/12 text-negative' : 'bg-secondary text-muted-foreground')}>
                  {r.due === 0 ? 'Due today' : `Due in ${r.due}d`}
                </span>
              ) : undefined}
            />
            <div className="px-5 pb-5">
              <div className="grid grid-cols-2 gap-x-4">
                <div className="min-w-0">
                  <p className="text-[11.5px] font-semibold text-muted-foreground">Outstanding</p>
                  <Amount value={r.outstanding} size="lg" className="mt-0.5 block text-foreground" />
                </div>
                <div className="min-w-0 text-right">
                  <p className="text-[11.5px] font-semibold text-muted-foreground">Limit</p>
                  {r.limit > 0
                    ? <Amount value={r.limit} size="md" className="mt-0.5 block text-foreground" />
                    : <p className="mt-0.5 text-[15px] font-bold text-muted-foreground">Not set</p>}
                </div>
              </div>

              {r.util !== null && t && (
                <div className="mt-4">
                  <UtilBar pct={r.util} />
                  <div className="mt-1.5 flex items-center justify-between text-[12px]">
                    <span className={cn('font-bold tabular-nums', TONE_TEXT[t])}>{r.util.toFixed(0)}% used{r.util > 100 ? ' · over limit' : ''}</span>
                    {available !== null && <span className="text-muted-foreground">Available <span className="font-semibold text-foreground">{formatCurrency(available)}</span></span>}
                  </div>
                </div>
              )}

              <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-secondary/60 px-4 py-3">
                <span className="shrink-0 text-[13px] font-semibold text-muted-foreground">Spent in period</span>
                <Amount value={r.spent} size="md" className="text-foreground" />
              </div>
            </div>
          </Card>
        )
      })}
    </div>
  )
}

/* ================================================================== *
 * REPORTS
 * ================================================================== */
export function ReportsTab({ d }: { d: StatData }) {
  const share = useShare()
  const { cur, prev, window: w } = d

  const expenseRows = React.useMemo(() => categoryRows(d.curTx, d.prevTx, 'expense'), [d.curTx, d.prevTx])
  const incomeRows = React.useMemo(() => categoryRows(d.curTx, d.prevTx, 'income'), [d.curTx, d.prevTx])
  const [drill, setDrill] = React.useState<{ side: 'income' | 'expense'; category: string } | null>(null)
  const months = React.useMemo(
    () => (w.days > 31 ? buildBuckets(d.curTx, w.startYMD, w.endYMD, 'month') : []),
    [d.curTx, w],
  )

  const compare: { label: string; a: number; b: number; invert?: boolean; signed?: boolean }[] = [
    { label: 'Income', a: cur.income, b: prev.income },
    { label: 'Expenses', a: cur.expense, b: prev.expense, invert: true },
    { label: 'Net cash flow', a: cur.net, b: prev.net, signed: true },
  ]

  const summary = [
    `Period: ${w.startYMD} to ${w.endYMD} (${w.days} days)`,
    `Income: ${formatCurrency(cur.income)}`,
    `Expenses: ${formatCurrency(cur.expense)}`,
    `Net: ${signedText(cur.net, formatCurrency)}`,
    cur.savingsRate !== null ? `Savings rate: ${Math.round(cur.savingsRate)}%` : '',
    expenseRows[0] ? `Top expense: ${expenseRows[0].name} (${formatCurrency(expenseRows[0].value)})` : '',
    'Shared from PennyFlow',
  ].filter(Boolean).join('\n')

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <Eyebrow>Download your data</Eyebrow>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
          Pick dates and file type (CSV or Excel). You see a preview first.
        </p>
        <div className="mt-4 grid grid-cols-[1fr_auto] gap-2.5">
          <button
            type="button"
            onClick={d.onExport}
            className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary px-4 text-[14px] font-bold text-primary-foreground shadow-card active:scale-[0.98] transition"
          >
            <Download className="h-[18px] w-[18px]" strokeWidth={2.4} /> Export transactions
          </button>
          <button
            type="button"
            onClick={() => share(`Statistics · ${d.periodLabel}`, summary)}
            aria-label="Share summary"
            className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border/70 bg-secondary/60 text-foreground active:scale-95 transition"
          >
            <Share2 className="h-[18px] w-[18px]" strokeWidth={2.2} />
          </button>
        </div>
      </Card>

      <Card>
        <CardHead title="Period comparison" subtitle={`${w.startYMD} to ${w.endYMD} vs the ${w.days} days before`} />
        <div className="px-5 pb-5">
          {compare.map(c => (
            <div key={c.label} className="border-b border-border/40 py-3 last:border-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13.5px] font-bold text-foreground">{c.label}</p>
                <DeltaChip value={pctChange(c.a, c.b)} invert={c.invert} />
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-x-4">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-muted-foreground">This period</p>
                  <Amount value={c.a} signed={c.signed} size="sm" className="text-foreground" />
                </div>
                <div className="min-w-0 text-right">
                  <p className="text-[11px] font-semibold text-muted-foreground">Previous</p>
                  <Amount value={c.b} signed={c.signed} size="sm" className="text-muted-foreground" />
                </div>
              </div>
            </div>
          ))}
          <div className="mt-2 grid grid-cols-2 gap-2.5">
            <StatTile label="Savings rate">
              <span className={cn('text-[15px] font-extrabold tabular-nums', cur.savingsRate === null ? 'text-muted-foreground' : cur.savingsRate < 0 ? 'text-negative' : 'text-foreground')}>
                {cur.savingsRate === null ? '—' : `${Math.round(cur.savingsRate)}%`}
              </span>
            </StatTile>
            <StatTile label="Transactions">
              <span className="text-[15px] font-extrabold tabular-nums text-foreground">{(cur.incomeCount + cur.expenseCount).toLocaleString()}</span>
            </StatTile>
          </div>
        </div>
      </Card>

      {months.length > 1 && (
        <Card>
          <CardHead title="Month by month" subtitle="Income, expenses and what was left" />
          <div className="px-5 pb-4">
            {months.map(m => (
              <div key={m.key} className="border-b border-border/40 py-3 last:border-0">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[13.5px] font-bold text-foreground">{m.fullLabel}</p>
                  <Amount value={m.net} signed size="sm" className={m.net >= 0 ? 'text-positive' : 'text-negative'} />
                </div>
                <div className="mt-1 grid grid-cols-2 gap-x-4 text-[12px]">
                  <div className="min-w-0"><span className="text-muted-foreground">In </span><Amount value={m.income} size="sm" className="text-foreground" /></div>
                  <div className="min-w-0 text-right"><span className="text-muted-foreground">Out </span><Amount value={m.expense} size="sm" className="text-foreground" /></div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <CardHead title="Expense categories" subtitle="Share of total spending" />
        <div className="px-5 pb-5">
          <CategoryBreakdown items={expenseRows.map(r => ({ name: r.name, value: r.value }))} type="expense" variant="bar" emptyText="No expenses in this period." onDrill={(category) => setDrill({ side: 'expense', category })} />
        </div>
      </Card>

      <Card>
        <CardHead title="Income categories" subtitle="Share of total income" />
        <div className="px-5 pb-5">
          <CategoryBreakdown items={incomeRows.map(r => ({ name: r.name, value: r.value }))} type="income" variant="bar" emptyText="No income in this period." onDrill={(category) => setDrill({ side: 'income', category })} />
          <CategoryDrillSheet category={drill?.category ?? null} side={drill?.side ?? 'expense'} transactions={d.curTx} accounts={d.accounts} periodLabel={d.periodLabel} onClose={() => setDrill(null)} />
        </div>
      </Card>
    </div>
  )
}

/* ================================================================== *
 * ASSETS
 * ================================================================== */
const TYPE_LABEL: Record<Account['type'], string> = {
  cash: 'Cash', bank: 'Bank', wallet: 'Wallets', card: 'Cards', investment: 'Investments', crypto: 'Crypto',
}

export function AssetsTab({ d }: { d: StatData }) {
  const owned = d.accounts.filter(a => a.type !== 'card')
  const total = owned.reduce((s, a) => s + (Number(a.balance) || 0), 0)

  const groups = React.useMemo(() => {
    const map = new Map<string, number>()
    for (const a of owned) {
      const v = Number(a.balance) || 0
      if (v > 0) map.set(a.type, (map.get(a.type) ?? 0) + v)
    }
    return [...map.entries()].map(([type, value], i) => ({
      key: type, label: TYPE_LABEL[type as Account['type']] ?? type, value, color: CHART_COLORS[i % CHART_COLORS.length],
    })).sort((a, b) => b.value - a.value)
  }, [owned])

  return (
    <div className="space-y-5">
      <NetWorthCard />

      <Card className="p-5">
        <Eyebrow>Money in accounts</Eyebrow>
        <Amount value={total} signed size="hero" className={cn('mt-1.5 block', total < 0 ? 'text-negative' : 'text-foreground')} />
        {groups.length > 0 && (
          <div className="mt-5">
            <ShareBars rows={groups} />
          </div>
        )}
      </Card>

      <Card>
        <CardHead title="Accounts" subtitle="Cash, bank, wallets and more" />
        <div className="px-5 pb-4">
          {owned.length === 0
            ? <p className="py-6 text-center text-[13px] text-muted-foreground">No accounts yet.</p>
            : owned.slice().sort((a, b) => b.balance - a.balance).map(a => (
              <div key={a.id} className="flex items-center gap-3 border-b border-border/40 py-3 last:border-0">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-lg">{a.icon || '🏦'}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold text-foreground">{a.name}</p>
                  <p className="text-[12px] text-muted-foreground">{TYPE_LABEL[a.type] ?? a.type}</p>
                </div>
                <Amount value={a.balance} signed size="sm" className={cn('shrink-0', a.balance < 0 ? 'text-negative' : 'text-foreground')} />
              </div>
            ))}
        </div>
      </Card>
    </div>
  )
}

'use client'

import React, { useMemo, useState } from 'react'
import {
  ArrowDownRight, ArrowLeftRight, ArrowUpRight, Banknote, Bitcoin, CalendarCheck, ChevronRight, CreditCard, Download,
  Landmark, PiggyBank, Receipt, Target, TrendingUp, Trophy, Wallet,
} from 'lucide-react'
import type { Account, Budget, Transaction } from '@/db/schema'
import { Amount } from '@/components/ui/amount'
import { CategoryBreakdown } from '@/components/ui/category-breakdown'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { BudgetManagementService } from '@/services/BudgetManagementService'
import { cn } from '@/lib/utils'
import { incomeAmount, isConsumption } from '@/services/LedgerAccountingService'
import { EmptyBlock, Panel, SectionTitle } from './ledger-ui'
import {
  buildCSV, daysBetween, downloadFile, inRange, isTransferRow, longDate, periodLabel, shiftPeriod, summarize, todayISO, type FlowColors, type LedgerRow, type Period,
} from './ledger-utils'

const TYPE_ICON: Record<string, React.ElementType> = {
  bank: Landmark, card: CreditCard, cash: Banknote, wallet: Wallet, investment: TrendingUp, crypto: Bitcoin,
}

export function LedgerTotal({
  period, startDay, rows, allRows, accounts, budgets, rawTransactions, colors, filtered, onNavigate, onToast,
}: {
  period: Period
  startDay: number
  rows: LedgerRow[]
  allRows: LedgerRow[]
  accounts: Account[]
  budgets: Budget[]
  rawTransactions: Transaction[]
  colors: FlowColors
  filtered: boolean
  onNavigate?: (tab: string) => void
  onToast: (msg: string) => void
}) {
  const [catType, setCatType] = useState<'expense' | 'income'>('expense')
  const accountsById = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])
  const totals = useMemo(() => summarize(rows), [rows])
  // Net matches Overview (investing lowers what is left); savings rate counts investing as saving.
  const net = totals.income - totals.expense - totals.invested
  // Previous period, for the comparison chip.
  const prev = useMemo(() => {
    const p = shiftPeriod(period, -1, startDay)
    return { p, ...summarize(allRows.filter(r => inRange(r.date, p.start, p.end))) }
  }, [allRows, period, startDay])
  const expenseDelta = prev.expense > 0 ? ((totals.expense - prev.expense) / prev.expense) * 100 : null

  // Averages use days elapsed so a half-finished month is not diluted.
  const today = todayISO()
  const daysInPeriod = daysBetween(period.start, period.end) + 1
  const elapsed = today < period.start ? 0 : today > period.end ? daysInPeriod : daysBetween(period.start, today) + 1
  const avgPerDay = elapsed > 0 ? totals.expense / elapsed : 0
  const savingsRate = totals.income > 0 ? ((totals.income - totals.expense) / totals.income) * 100 : null

  const real = useMemo(() => rows.filter(r => !isTransferRow(r)), [rows])
  const biggest = real.filter(r => isConsumption(r.tx)).sort((a, b) => b.amount - a.amount)[0]
  const spendDays = new Set(real.filter(r => isConsumption(r.tx) && r.date <= today).map(r => r.date)).size
  const noSpend = Math.max(0, elapsed - spendDays)

  const categoryItems = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of real) {
      const value = catType === 'income' ? incomeAmount(r.tx) : isConsumption(r.tx) ? r.amount : 0
      if (value > 0) m.set(r.tx.category, (m.get(r.tx.category) ?? 0) + value)
    }
    return Array.from(m, ([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  }, [real, catType])

  const byAccount = useMemo(() => {
    const m = new Map<string, { expense: number; income: number; count: number }>()
    for (const r of rows) {
      if (isTransferRow(r)) continue
      const e = m.get(r.tx.accountId) ?? { expense: 0, income: 0, count: 0 }
      if (r.tx.type === 'expense') e.expense += r.amount
      else e.income += r.amount
      e.count++
      m.set(r.tx.accountId, e)
    }
    return Array.from(m, ([id, v]) => ({ account: accountsById.get(id), id, ...v }))
      .sort((a, b) => b.expense + b.income - (a.expense + a.income))
  }, [rows, accountsById])
  const maxAccount = Math.max(1, ...byAccount.map(a => Math.max(a.expense, a.income)))

  const statuses = useMemo(
    () => BudgetManagementService.getAllBudgetStatuses(budgets, rawTransactions).sort((a, b) => b.percentUsed - a.percentUsed),
    [budgets, rawTransactions]
  )
  const budgetLimit = statuses.reduce((s, b) => s + b.limit, 0)
  const budgetSpent = statuses.reduce((s, b) => s + b.spent, 0)

  const exportRows = (list: LedgerRow[], name: string) => {
    if (!list.length) { onToast('No transactions to export'); return }
    downloadFile(name, buildCSV(list, accountsById))
    onToast(`Exported ${list.length} transactions`)
  }

  return (
    <div className="space-y-5 px-4 pt-4">
      {filtered && (
        <p className="rounded-xl bg-primary/10 px-3 py-2 text-center text-[11.5px] font-semibold text-primary">Filters are applied to these figures</p>
      )}

      {/* Overview */}
      <Panel>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-muted-foreground">Total spent · {periodLabel(period)}</p>
            <div className="mt-1.5" style={{ color: colors.expense }}><Amount value={totals.expense} size="lg" /></div>
          </div>
          {expenseDelta !== null ? (
            <span
              className={cn('flex flex-shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-bold', expenseDelta > 0 ? 'bg-red-500/10 text-red-500' : 'bg-emerald-500/10 text-emerald-600')}
              title={`Last period: ${periodLabel(prev.p)}`}
            >
              {expenseDelta > 0 ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
              {Math.abs(expenseDelta) > 999 ? '999+' : Math.abs(Math.round(expenseDelta))}% vs {periodLabel(prev.p).split(' ')[0]}
            </span>
          ) : (
            <span className="flex-shrink-0 rounded-full bg-secondary px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">No earlier data</span>
          )}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="min-w-0 rounded-2xl bg-secondary/60 p-3">
            <p className="text-[11px] font-semibold text-muted-foreground">Income</p>
            <div className="mt-1" style={{ color: colors.income }}><Amount value={totals.income} size="md" /></div>
          </div>
          <div className="min-w-0 rounded-2xl bg-secondary/60 p-3">
            <p className="text-[11px] font-semibold text-muted-foreground">Net</p>
            <div className="mt-1" style={{ color: net >= 0 ? colors.income : colors.expense }}><Amount value={net} size="md" signed /></div>
          </div>
        </div>
      </Panel>

      {/* Quick stats */}
      <div className="grid grid-cols-2 gap-3">
        <Tile icon={Receipt} label="Transactions" value={String(totals.count)} hint={totals.transfer > 0 ? 'incl. transfers' : undefined} />
        <Tile icon={CalendarCheck} label="Avg. per day" amount={avgPerDay} />
        <Tile icon={PiggyBank} label="Savings rate" value={savingsRate === null ? '–' : `${Math.round(savingsRate)}%`} hint={savingsRate === null ? 'No income yet' : savingsRate < 0 ? 'Spending exceeds income' : undefined} />
        <Tile icon={Trophy} label="No-spend days" value={String(noSpend)} />
      </div>
      {biggest && (
        <Panel className="flex items-center gap-3 p-3.5">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-orange-500/15"><TrendingUp className="h-5 w-5 text-orange-500" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold text-muted-foreground">Biggest expense</p>
            <p className="truncate text-[14px] font-bold text-foreground">{biggest.tx.description || biggest.tx.category}</p>
            <p className="text-[11px] text-muted-foreground">{longDate(biggest.date)}</p>
          </div>
          <span style={{ color: colors.expense }}><Amount value={biggest.amount} size="md" /></span>
        </Panel>
      )}

      {/* Budget */}
      <section>
        <SectionTitle right={
          <button onClick={() => onNavigate?.('budgets')} className="flex items-center gap-0.5 text-[12px] font-bold text-primary">
            Budget settings <ChevronRight className="h-3.5 w-3.5" />
          </button>
        }>Budget</SectionTitle>
        {statuses.length === 0 ? (
          <Panel className="p-0">
            <EmptyBlock
              icon={Target}
              title="No budgets yet"
              text="Set a monthly limit for a category and track it here."
              action={<button onClick={() => onNavigate?.('budgets')} className="rounded-full bg-primary px-5 py-2.5 text-[13px] font-bold text-primary-foreground active:scale-95">Create a budget</button>}
            />
          </Panel>
        ) : (
          <Panel>
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-muted-foreground">Spent of total limits</p>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-foreground">
                  <Amount value={budgetSpent} size="md" />
                  <span className="text-[11px] text-muted-foreground">of</span>
                  <Amount value={budgetLimit} size="sm" className="font-semibold text-muted-foreground" />
                </div>
              </div>
              <span className="text-[13px] font-extrabold tabular-nums text-foreground">{budgetLimit > 0 ? Math.round((budgetSpent / budgetLimit) * 100) : 0}%</span>
            </div>
            <div className="mt-4 space-y-3.5">
              {statuses.slice(0, 5).map(b => {
                const pct = Math.min(100, b.percentUsed)
                const bar = b.status === 'exceeded' ? '#ef4444' : b.status === 'warning' ? '#f59e0b' : '#10b981'
                return (
                  <div key={b.budgetId}>
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-[12.5px]">
                      <span className="min-w-0 truncate font-semibold text-foreground">{b.budgetName}</span>
                      <span className="flex-shrink-0 font-bold tabular-nums" style={{ color: bar }}>{Math.round(b.percentUsed)}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-secondary">
                      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: bar }} />
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {b.status === 'exceeded' ? 'Over by ' : 'Left: '}
                      <span className="font-semibold text-foreground">{Math.abs(b.remaining).toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
                      {' · '}{b.daysLeftInPeriod} {b.daysLeftInPeriod === 1 ? 'day' : 'days'} left
                    </p>
                  </div>
                )
              })}
              {statuses.length > 5 && (
                <button onClick={() => onNavigate?.('budgets')} className="w-full rounded-xl bg-secondary py-2.5 text-[12.5px] font-bold text-primary">See all {statuses.length} budgets</button>
              )}
            </div>
          </Panel>
        )}
      </section>

      {/* Categories */}
      <section>
        <SectionTitle>Categories</SectionTitle>
        <Panel>
          <SegmentedControl
            size="sm"
            ariaLabel="Category type"
            value={catType}
            onChange={setCatType}
            options={[{ value: 'expense', label: 'Spending', color: '#ef4444' }, { value: 'income', label: 'Income', color: '#10b981' }]}
          />
          <div className="mt-4">
            <CategoryBreakdown items={categoryItems} type={catType} variant="donut" emptyText={catType === 'expense' ? 'No spending in this period.' : 'No income in this period.'} />
          </div>
        </Panel>
      </section>

      {/* Accounts */}
      <section>
        <SectionTitle>Accounts</SectionTitle>
        <Panel className="p-0">
          {byAccount.length === 0 ? (
            <p className="px-4 py-6 text-center text-[12.5px] text-muted-foreground">No account activity in this period.</p>
          ) : (
            <div className="divide-y divide-border">
              {byAccount.map(a => {
                const Icon = TYPE_ICON[a.account?.type ?? 'bank'] ?? Wallet
                return (
                  <div key={a.id} className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-primary/10"><Icon className="h-4 w-4 text-primary" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] font-semibold text-foreground">{a.account?.name ?? 'Deleted account'}</p>
                        <p className="text-[11px] capitalize text-muted-foreground">{a.account?.type ?? 'account'} · {a.count} {a.count === 1 ? 'entry' : 'entries'}</p>
                      </div>
                      <div className="flex flex-col items-end gap-0.5">
                        <span style={{ color: colors.expense }}><Amount value={a.expense} size="sm" className="font-bold" /></span>
                        {a.income > 0 && (
                          <span className="inline-flex items-baseline text-[11px] tabular-nums" style={{ color: colors.income }}>
                            +<Amount value={a.income} size="sm" className="!text-[11px] font-semibold" />
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="ml-12 mt-2 h-1.5 overflow-hidden rounded-full bg-secondary">
                      <div className="h-full rounded-full" style={{ width: `${(a.expense / maxAccount) * 100}%`, background: colors.expense }} />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          <div className="flex items-center gap-3 border-t border-border bg-sky-500/[0.06] px-4 py-3">
            <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-sky-500/15"><ArrowLeftRight className="h-4 w-4 text-sky-500" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-semibold text-foreground">Transfers</p>
              <p className="text-[11px] text-muted-foreground">Between your own accounts, not counted as spending</p>
            </div>
            <span className="text-sky-500"><Amount value={totals.transfer} size="sm" className="font-bold" /></span>
          </div>
        </Panel>
      </section>

      {/* Export */}
      <section>
        <SectionTitle>Export</SectionTitle>
        <div className="grid grid-cols-2 gap-3">
          <ExportButton label="This period" sub={`${rows.length} entries`} onClick={() => exportRows(rows, `PennyFlow_${period.year}_${String(period.month + 1).padStart(2, '0')}.csv`)} />
          <ExportButton label="All time" sub={`${allRows.length} entries`} onClick={() => exportRows(allRows, `PennyFlow_all_${todayISO()}.csv`)} />
        </div>
      </section>
    </div>
  )
}

function Tile({ icon: Icon, label, value, amount, hint }: { icon: React.ElementType; label: string; value?: string; amount?: number; hint?: string }) {
  return (
    <Panel className="p-3.5">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground"><Icon className="h-3.5 w-3.5 text-primary" />{label}</p>
      <div className="mt-1.5 text-foreground">
        {amount !== undefined ? <Amount value={amount} size="md" /> : <span className="text-[18px] font-extrabold tabular-nums">{value}</span>}
      </div>
      {hint && <p className="mt-0.5 text-[10.5px] text-muted-foreground">{hint}</p>}
    </Panel>
  )
}

function ExportButton({ label, sub, onClick }: { label: string; sub: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-3 rounded-[20px] border border-border bg-card p-3.5 text-left shadow-card transition-transform active:scale-[0.97]"
    >
      <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-primary/10"><Download className="h-5 w-5 text-primary" /></span>
      <span className="min-w-0">
        <span className="block text-[13px] font-bold text-foreground">{label}</span>
        <span className="block text-[11px] text-muted-foreground">CSV · {sub}</span>
      </span>
    </button>
  )
}

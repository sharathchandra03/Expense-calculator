'use client'

import React from 'react'
import type { Transaction } from '@/db/schema'
import { cn, formatCurrency } from '@/lib/utils'
import { Amount } from '@/components/ui/amount'
import { CategoryBreakdown } from '@/components/ui/category-breakdown'
import { CategoryDrillSheet } from './category-drill-sheet'
import { CategoryIcon } from '@/components/ui/category-icon'
import { CHART_COLORS } from '@/lib/category-icons'
import {
  buildBuckets, buildInsights, categoryRows, dailyIncome, dailySpend, granularityFor, parseYMD,
  pctChange, spendByAccount, toYMD, topTransactions, weekdayPattern,
} from '@/lib/statistics-engine'
import {
  Card, CardHead, DeltaChip, EmptyBlock, Eyebrow, InsightsCard, LegendDot, StatTile,
  signedText, useShare, type StatData,
} from './primitives'
import { FlowChart, Heatmap, ShareBars, TrendChart, WeekdayChart } from './charts'

const POSITIVE = 'var(--positive)'
const NEGATIVE = 'var(--negative)'

/** Current + previous buckets on the same granularity so they line up by index. */
function useSeries(d: StatData) {
  const { window: w, curTx, prevTx } = d
  return React.useMemo(() => {
    const g = granularityFor(w.days)
    return {
      g,
      cur: buildBuckets(curTx, w.startYMD, w.endYMD, g),
      prev: buildBuckets(prevTx, w.prevStartYMD, w.prevEndYMD, g),
    }
  }, [curTx, prevTx, w])
}

const GRAN_TEXT = { day: 'Daily', week: 'Weekly', month: 'Monthly' } as const

const shortDate = (ymd: string) =>
  parseYMD(ymd).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })

/* ------------------------------------------------------------------ *
 * Hero card: the one big number for a tab.
 * ------------------------------------------------------------------ */
function Hero({
  eyebrow, children, aside, tiles, footer,
}: {
  eyebrow: string
  children: React.ReactNode
  aside?: React.ReactNode
  tiles?: React.ReactNode
  footer?: React.ReactNode
}) {
  return (
    <section className="relative overflow-hidden rounded-[1.8rem] border border-border/70 shadow-card p-5"
      style={{ background: 'linear-gradient(150deg, color-mix(in srgb, var(--primary) 20%, var(--card)) 0%, var(--card) 62%)' }}>
      <div className="pointer-events-none absolute -top-16 -right-16 h-44 w-44 rounded-full bg-primary/25 blur-3xl" />
      <div className="relative">
        <Eyebrow>{eyebrow}</Eyebrow>
        <div className="mt-1.5 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 overflow-hidden">{children}</div>
          {aside && <div className="shrink-0 pt-1">{aside}</div>}
        </div>
        {footer && <div className="mt-1.5">{footer}</div>}
        {tiles && <div className="mt-4 grid grid-cols-2 gap-2.5">{tiles}</div>}
      </div>
    </section>
  )
}

/* ================================================================== *
 * CASH-FLOW
 * ================================================================== */
export function CashFlowTab({ d }: { d: StatData }) {
  const share = useShare()
  const series = useSeries(d)
  const { cur, prev, window: w } = d
  const hasPrev = prev.income > 0 || prev.expense > 0
  const diff = cur.net - prev.net

  const insights = React.useMemo(
    () => buildInsights({ cur: d.curTx, prev: d.prevTx, window: w, todayYMD: toYMD(new Date()), money: formatCurrency }),
    [d.curTx, d.prevTx, w],
  )

  const rate = cur.savingsRate
  const rateTone = rate === null ? 'text-muted-foreground' : rate < 0 ? 'text-negative' : rate >= 20 ? 'text-positive' : 'text-foreground'

  const shareFlow = () => share(
    `Cash flow · ${d.periodLabel}`,
    [
      `Income: ${formatCurrency(cur.income)}`,
      `Expenses: ${formatCurrency(cur.expense)}`,
      `Net cash flow: ${signedText(cur.net, formatCurrency)}`,
      rate !== null ? `Savings rate: ${Math.round(rate)}%` : '',
      'Shared from PennyFlow',
    ].filter(Boolean).join('\n'),
  )

  const rows: { label: string; inc: React.ReactNode; exp: React.ReactNode }[] = [
    { label: 'Entries', inc: <Count n={cur.incomeCount} />, exp: <Count n={cur.expenseCount} negative /> },
    { label: 'Average per day', inc: <Amount value={cur.avgIncomePerDay} size="sm" className="text-foreground" />, exp: <Amount value={cur.avgExpensePerDay} size="sm" className="text-foreground" /> },
    { label: 'Average per entry', inc: <Amount value={cur.avgIncomePerEntry} size="sm" className="text-foreground" />, exp: <Amount value={cur.avgExpensePerEntry} size="sm" className="text-foreground" /> },
    { label: 'Total', inc: <Amount value={cur.income} size="sm" className="text-positive" />, exp: <Amount value={cur.expense} size="sm" className="text-negative" /> },
  ]

  return (
    <div className="space-y-5">
      <Hero
        eyebrow={`Net cash flow · ${d.periodLabel}`}
        footer={
          <p className="text-[12.5px] text-muted-foreground">
            {hasPrev
              ? <>
                  <span className={cn('font-bold', diff >= 0 ? 'text-positive' : 'text-negative')}>{diff >= 0 ? '+' : '-'}{formatCurrency(Math.abs(diff))}</span>
                  {' '}vs the previous {w.days} days
                </>
              : 'No earlier data to compare with yet'}
          </p>
        }
        tiles={
          <>
            <StatTile label="Income" hint={hasPrev ? <DeltaChip value={pctChange(cur.income, prev.income)} /> : undefined}>
              <Amount value={cur.income} size="sm" className="text-positive" />
            </StatTile>
            <StatTile label="Expenses" hint={hasPrev ? <DeltaChip value={pctChange(cur.expense, prev.expense)} invert /> : undefined}>
              <Amount value={cur.expense} size="sm" className="text-negative" />
            </StatTile>
            <div className="col-span-2 rounded-2xl bg-secondary/60 px-3.5 py-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11.5px] font-semibold text-muted-foreground">Savings rate</p>
                <p className={cn('text-[15px] font-extrabold tabular-nums', rateTone)}>
                  {rate === null ? 'No income yet' : `${Math.round(rate)}%`}
                </p>
              </div>
              <div className="relative mt-2 h-1.5 rounded-full bg-background/60 overflow-hidden">
                <div
                  className={cn('h-full rounded-full', rate !== null && rate < 0 ? 'bg-negative' : 'bg-positive')}
                  style={{ width: `${rate === null ? 0 : Math.max(0, Math.min(100, rate))}%` }}
                />
              </div>
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                {rate === null ? 'Add income to see how much you keep.'
                  : rate < 0 ? 'Spending is above income in this period.'
                  : rate >= 20 ? 'Above the 20% healthy target.' : 'Target is 20% or more.'}
              </p>
            </div>
          </>
        }
      >
        <Amount value={cur.net} signed size="hero" className={cur.net < 0 ? 'text-negative' : 'text-foreground'} />
      </Hero>

      <Card>
        <CardHead
          title="Income vs expenses"
          subtitle={`${GRAN_TEXT[series.g]} view · line shows net`}
          onShare={shareFlow}
        />
        <FlowChart buckets={series.cur} totals={{ income: cur.income, expense: cur.expense, net: cur.net }} />
        <div className="flex items-center gap-4 px-5 pb-4 pt-1">
          <LegendDot color={POSITIVE} label="Income" />
          <LegendDot color={NEGATIVE} label="Expenses" />
          <LegendDot color="var(--primary)" label="Net" />
        </div>
      </Card>

      <InsightsCard items={insights} onShare={() => share(`Insights · ${d.periodLabel}`, insights.map(i => `• ${i.title}. ${i.detail}`).join('\n'))} />

      <Card>
        <CardHead title="Cash flow table" subtitle="Am I spending too much?" onShare={shareFlow} />
        <div className="px-5 pb-5">
          <div className="grid grid-cols-2 gap-x-4 border-b border-border/60 pb-2">
            <span className="text-[13px] font-bold text-positive">Income</span>
            <span className="text-[13px] font-bold text-negative text-right">Expenses</span>
          </div>
          {rows.map(r => (
            <div key={r.label} className="border-b border-border/40 py-2.5 last:border-0">
              <p className="text-[11.5px] font-semibold text-muted-foreground">{r.label}</p>
              <div className="mt-1 grid grid-cols-2 gap-x-4">
                <div className="min-w-0">{r.inc}</div>
                <div className="min-w-0 text-right">{r.exp}</div>
              </div>
            </div>
          ))}
          <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-secondary/60 px-4 py-3.5">
            <span className="text-[13.5px] font-semibold text-muted-foreground shrink-0">Net cash flow</span>
            <Amount value={cur.net} signed size="lg" className={cur.net >= 0 ? 'text-positive' : 'text-negative'} />
          </div>
          {cur.refunds > 0 && (
            <p className="mt-2.5 text-[11.5px] text-muted-foreground">
              Includes {formatCurrency(cur.refunds)} of refunds, already deducted from expenses.
            </p>
          )}
        </div>
      </Card>
    </div>
  )
}

function Count({ n, negative }: { n: number; negative?: boolean }) {
  return <span className={cn('text-[14px] font-bold tabular-nums', negative ? 'text-foreground' : 'text-foreground')}>{n.toLocaleString()}</span>
}

/* ================================================================== *
 * SPENDING / INCOME (same anatomy, different side)
 * ================================================================== */
function SideTab({ d, side }: { d: StatData; side: 'expense' | 'income' }) {
  const share = useShare()
  const series = useSeries(d)
  const isExp = side === 'expense'
  const { cur, prev, window: w } = d
  const total = isExp ? cur.expense : cur.income
  const prevTotal = isExp ? prev.expense : prev.income
  const count = isExp ? cur.expenseCount : cur.incomeCount
  const perDay = isExp ? cur.avgExpensePerDay : cur.avgIncomePerDay
  const perEntry = isExp ? cur.avgExpensePerEntry : cur.avgIncomePerEntry
  const color = isExp ? NEGATIVE : POSITIVE
  const noun = isExp ? 'spending' : 'income'

  const rows = React.useMemo(() => categoryRows(d.curTx, d.prevTx, side), [d.curTx, d.prevTx, side])
  const [drillCategory, setDrillCategory] = React.useState<string | null>(null)
  const top = React.useMemo(() => topTransactions(d.curTx, side, 5), [d.curTx, side])
  const biggest = top[0] ? Math.abs(top[0].amount) : 0

  const weekday = React.useMemo(() => weekdayPattern(d.curTx, w.startYMD, w.endYMD), [d.curTx, w])
  const spendMap = React.useMemo(() => dailySpend(d.curTx), [d.curTx])
  const incomeMap = React.useMemo(() => dailyIncome(d.curTx), [d.curTx])
  const byAccount = React.useMemo(() => {
    const map = spendByAccount(d.curTx)
    return [...map.entries()]
      .map(([id, value]) => ({ id, value, account: d.accounts.find(a => a.id === id) }))
      .sort((a, b) => b.value - a.value)
  }, [d.curTx, d.accounts])

  const shareSide = () => share(
    `${isExp ? 'Spending' : 'Income'} · ${d.periodLabel}`,
    [
      `Total ${noun}: ${formatCurrency(total)}`,
      ...rows.slice(0, 5).map(r => `${r.name}: ${formatCurrency(r.value)} (${r.pct.toFixed(0)}%)`),
      'Shared from PennyFlow',
    ].join('\n'),
  )

  if (total === 0 && prevTotal === 0 && count === 0) {
    return (
      <Card>
        <CardHead title={isExp ? 'Spending' : 'Income'} subtitle={d.periodLabel} />
        <EmptyBlock
          title={`No ${noun} in this period`}
          text={`Try a longer range, or add ${isExp ? 'an expense' : 'income'} from the + button.`}
        />
      </Card>
    )
  }

  return (
    <div className="space-y-5">
      <Hero
        eyebrow={`${isExp ? 'Total spent' : 'Total income'} · ${d.periodLabel}`}
        aside={prevTotal > 0 || total > 0 ? <DeltaChip value={pctChange(total, prevTotal)} invert={isExp} /> : undefined}
        footer={<p className="text-[12.5px] text-muted-foreground">{prevTotal > 0 ? `Previous ${w.days} days: ${formatCurrency(prevTotal)}` : 'Nothing recorded in the previous period'}</p>}
        tiles={
          <>
            <StatTile label="Per day"><Amount value={perDay} size="sm" className="text-foreground" /></StatTile>
            <StatTile label={isExp ? 'Per purchase' : 'Per entry'}><Amount value={perEntry} size="sm" className="text-foreground" /></StatTile>
            <StatTile label={isExp ? 'Purchases' : 'Entries'}><span className="text-[14px] font-extrabold tabular-nums text-foreground">{count.toLocaleString()}</span></StatTile>
            <StatTile label={isExp ? 'Largest purchase' : 'Largest entry'}><Amount value={biggest} size="sm" className="text-foreground" /></StatTile>
          </>
        }
      >
        <Amount value={total} size="hero" className={isExp ? 'text-negative' : 'text-positive'} />
      </Hero>

      <Card>
        <CardHead title={`${isExp ? 'Spending' : 'Income'} trend`} subtitle={`${GRAN_TEXT[series.g]} · compared with the previous period`} onShare={shareSide} />
        <TrendChart buckets={series.cur} prevBuckets={series.prev} side={side} color={color} total={total} prevTotal={prevTotal} />
        <div className="flex items-center gap-4 px-5 pb-4 pt-1">
          <LegendDot color={color} label="This period" />
          <LegendDot color="var(--muted-foreground)" label="Previous" dashed />
        </div>
      </Card>

      <Card>
        <CardHead title={isExp ? 'Where it went' : 'Where it came from'} subtitle="By category, with change vs previous period" onShare={shareSide} />
        <div className="px-5 pb-5">
          <CategoryBreakdown
            items={rows.map(r => ({ name: r.name, value: r.value, delta: r.delta }))}
            type={side}
            variant="donut"
            emptyText={`No ${noun} in this period.`}
            renderDelta={item => <DeltaChip value={item.delta ?? null} invert={isExp} />}
            onDrill={setDrillCategory}
          />
          <CategoryDrillSheet category={drillCategory} side={side} transactions={d.curTx} accounts={d.accounts} periodLabel={d.periodLabel} onClose={() => setDrillCategory(null)} />
        </div>
      </Card>

      {isExp && (
        <>
          <Card>
            <CardHead title="Weekday pattern" subtitle="Average spend on each day of the week" />
            <WeekdayChart stats={weekday} />
            <div className="h-3" />
          </Card>

          {w.days <= 120 && (
            <Card>
              <CardHead title="Spending calendar" subtitle="Every day at a glance" />
              <Heatmap startYMD={w.startYMD} endYMD={w.endYMD} todayYMD={toYMD(new Date())} spend={spendMap} tone="spend" />
            </Card>
          )}

          {byAccount.length > 0 && (
            <Card>
              <CardHead title="Paid from" subtitle="Spending by account" />
              <div className="px-5 pb-5">
                <ShareBars
                  rows={byAccount.map((r, i) => ({
                    key: r.id,
                    label: r.account?.name ?? 'Unknown account',
                    sub: r.account ? r.account.type : undefined,
                    value: r.value,
                    color: CHART_COLORS[i % CHART_COLORS.length],
                    icon: (
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-[17px]">
                        {r.account?.icon || '🏦'}
                      </span>
                    ),
                  }))}
                />
              </div>
            </Card>
          )}
        </>
      )}

      {!isExp && w.days <= 120 && (
        <Card>
          <CardHead title="Income calendar" subtitle="Which days money came in" />
          <Heatmap startYMD={w.startYMD} endYMD={w.endYMD} todayYMD={toYMD(new Date())} spend={incomeMap} tone="income" />
        </Card>
      )}
      <Card>
        <CardHead title={isExp ? 'Largest expenses' : 'Largest income'} subtitle="Top 5 in this period" />
        <div className="px-5 pb-4">
          {top.length === 0
            ? <p className="py-6 text-center text-[13px] text-muted-foreground">Nothing yet.</p>
            : top.map(t => <TxRow key={t.id} t={t} side={side} />)}
        </div>
      </Card>
    </div>
  )
}

function TxRow({ t, side }: { t: Transaction; side: 'expense' | 'income' }) {
  return (
    <div className="flex items-center gap-3 border-b border-border/40 py-3 last:border-0">
      <CategoryIcon name={t.category} type={side} size={38} />
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-semibold text-foreground truncate">{t.description?.trim() || t.category}</p>
        <p className="text-[11.5px] text-muted-foreground truncate">{t.category} · {shortDate(t.date)}</p>
      </div>
      <Amount value={Math.abs(t.amount)} size="sm" className={cn('shrink-0', side === 'expense' ? 'text-negative' : 'text-positive')} />
    </div>
  )
}

export const SpendingTab = ({ d }: { d: StatData }) => <SideTab d={d} side="expense" />
export const IncomeTab = ({ d }: { d: StatData }) => <SideTab d={d} side="income" />

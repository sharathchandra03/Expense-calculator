'use client'

import { InfoTip } from '@/components/ui/info-tip'
import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence } from 'framer-motion'
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  ChevronRight,
  Coins,
  Landmark,
  LineChart,
  Link2,
  Pencil,
  Plus,
  ReceiptText,
  Repeat,
  Search,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import { db, type Investment, type Transaction } from '@/db/schema'
import { formatCurrency, cn } from '@/lib/utils'
import { getCategoryConfig } from '@/lib/category-icons'
import { localDateKey } from '@/lib/planned-payment-schedule'
import { COMPOUNDING_LABEL, type Compounding, defaultCompounding, isFixedIncome } from '@/lib/investment-math'
import { InvestmentTrackingService } from '@/services/InvestmentTrackingService'
import {
  InvestmentLedgerService,
  describeSale,
  entryKind,
  type DeleteSnapshot,
  type HoldingStats,
} from '@/services/InvestmentLedgerService'
import { useUndo } from '@/components/ui/undo-toast'
import { useToast } from '@/components/ui/toast-notification'
import { useConfirm } from '@/components/ui/use-confirm'
import { PageHeader } from '@/components/ui/page-header'
import { NetWorthCard } from '@/components/ui/net-worth-card'
import { AccountSelect } from '@/components/ui/account-select'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { BottomSheet } from '@/components/modules/ledger/ledger-ui'
import { Field, PrimaryButton, textInputClass } from '@/components/ui/people-kit'

type ActionKind = 'buy' | 'return' | 'sell' | 'value'
type Sheet =
  | { kind: 'add' }
  | { kind: 'create'; mode: 'market' | 'fixed' }
  | { kind: 'pick'; onlyUnlinked?: boolean }
  | { kind: 'target'; tx: Transaction }
  | { kind: 'holding'; id: string }
  | { kind: ActionKind; id: string; prefill?: number }
  | { kind: 'edit'; id: string }
  | { kind: 'delete'; id: string }
  | null

const MARKET_TYPES: { value: Investment['type']; label: string }[] = [
  { value: 'mutual_fund', label: 'Mutual fund' },
  { value: 'stock', label: 'Stock' },
  { value: 'etf', label: 'ETF' },
  { value: 'gold', label: 'Gold' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'real_estate', label: 'Property' },
  { value: 'other', label: 'Other' },
]
const FIXED_TYPES: { value: Investment['type']; label: string }[] = [
  { value: 'fd', label: 'Fixed deposit' },
  { value: 'rd', label: 'Recurring deposit' },
  { value: 'ppf', label: 'PPF' },
  { value: 'bond', label: 'Bond' },
]
const TYPE_LABEL = Object.fromEntries([...MARKET_TYPES, ...FIXED_TYPES].map(t => [t.value, t.label])) as Record<string, string>
const COMPOUNDINGS: Compounding[] = ['quarterly', 'monthly', 'half_yearly', 'yearly', 'simple', 'payout']

const formatDate = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })

const signed = (n: number) => `${n >= 0 ? '+' : '−'}${formatCurrency(Math.abs(n))}`
const pct = (f: number) => `${f >= 0 ? '+' : '−'}${Math.abs(f * 100).toFixed(1)}%`
const num = (v: string) => parseFloat(v) || 0
const cleanNum = (v: string) => v.replace(/[^0-9.]/g, '')

/** Industry convention: returns under a year are absolute, from a year annualised (XIRR). */
function returnText(s: { absoluteReturn: number; xirr: number | null; daysHeld: number }) {
  if (s.daysHeld >= 365 && s.xirr !== null) return `${pct(s.xirr)} a year (XIRR)`
  return `${pct(s.absoluteReturn)} total`
}

export function InvestmentTracker() {
  const { confirm, dialog: confirmDialog } = useConfirm()
  const [sheet, setSheet] = useState<Sheet>(null)
  const [busy, setBusy] = useState(false)
  const [showClosed, setShowClosed] = useState(false)
  const { showUndo } = useUndo()
  const { showToast } = useToast()

  const investments = useLiveQuery(() => db.investments.toArray(), [], [])
  const transactions = useLiveQuery(() => db.transactions.toArray(), [], [])
  const accounts = useLiveQuery(() => db.accounts.toArray(), [], [])

  // FD / RD / PPF values grow every day: refresh the stored value on open.
  useEffect(() => { void InvestmentLedgerService.refreshFixedIncome().catch(() => {}) }, [])

  const statsById = useMemo(() => {
    const map = new Map<string, HoldingStats>()
    for (const inv of investments) map.set(inv.id, InvestmentLedgerService.stats(inv, transactions))
    return map
  }, [investments, transactions])

  const open = useMemo(() => investments.filter(i => i.status !== 'closed'), [investments])
  const closed = useMemo(() => investments.filter(i => i.status === 'closed'), [investments])
  const analysis = useMemo(() => InvestmentTrackingService.analyzePortfolio(open), [open])
  const portfolio = useMemo(() => InvestmentLedgerService.portfolioXirr(investments, transactions), [investments, transactions])
  const sipsDue = useMemo(() => open.filter(i => InvestmentLedgerService.sipDue(i, transactions)), [open, transactions])

  const totals = useMemo(() => {
    let value = 0, cost = 0, earned = 0, putIn = 0, back = 0
    for (const s of statsById.values()) {
      value += s.currentValue
      cost += s.costBasis
      earned += s.returns + s.realisedGain
      putIn += s.invested
      back += s.returns + s.entries.filter(t => entryKind(t) === 'sale').reduce((x, t) => x + Math.abs(t.amount), 0)
    }
    const absolute = putIn > 0 ? (value + back - putIn) / putIn : 0
    return { value, cost, earned, unrealised: value - cost, absolute }
  }, [statsById])

  const unlinked = useMemo(() => InvestmentLedgerService.unlinkedInvestmentExpenses(transactions), [transactions])
  const accountName = (id: string) => accounts.find(a => a.id === id)?.name

  const act = async (fn: () => Promise<unknown>, success: string) => {
    if (busy) return false
    setBusy(true)
    try {
      await fn()
      showToast(success, 'success')
      return true
    } catch (error) {
      console.error('[investments]', error)
      showToast(error instanceof Error ? error.message : 'Something went wrong', 'error')
      return false
    } finally {
      setBusy(false)
    }
  }

  const undoable = (snapshot: DeleteSnapshot | null, message: string) => {
    if (snapshot) showUndo(message, () => InvestmentLedgerService.restore(snapshot))
  }

  const linkTo = async (tx: Transaction, target: { investmentId: string } | { newHolding: { name: string } }) => {
    const ok = await act(() => InvestmentLedgerService.linkExpense(tx.id, target), 'Linked. No money was deducted again.')
    if (ok) setSheet(null)
  }

  const chooseExpense = (tx: Transaction) => {
    if (open.length === 0) void linkTo(tx, { newHolding: { name: tx.description || 'Investment' } })
    else setSheet({ kind: 'target', tx })
  }

  const current = sheet && 'id' in sheet ? investments.find(i => i.id === sheet.id) : undefined
  const currentStats = current ? statsById.get(current.id) : undefined

  return (
    <div className="flex flex-col space-y-5 pb-6">
      {confirmDialog}
      <PageHeader
        title="Investment Portfolio"
        subtitle="Always in sync with Transactions"
        action={
          <button type="button" onClick={() => setSheet({ kind: 'add' })} aria-label="Add investment"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md active:scale-95">
            <Plus className="h-[18px] w-[18px]" strokeWidth={2.6} />
          </button>
        }
      />

      <NetWorthCard title="Net worth (all assets)" />

      {/* Portfolio summary */}
      <div className="grid grid-cols-2 gap-3">
        <SummaryTile label="Current value" value={formatCurrency(totals.value)} tone="primary" />
        <SummaryTile label="Invested (held)" value={formatCurrency(totals.cost)} />
        <SummaryTile label="Unrealised" value={signed(totals.unrealised)} tone={totals.unrealised >= 0 ? 'good' : 'bad'} />
        <SummaryTile label="Earned (payouts + sales)" value={signed(totals.earned)} tone={totals.earned >= 0 ? 'good' : 'bad'} />
      </div>
      {investments.length > 0 && (
        <div className="rounded-2xl border border-border/60 bg-card px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] font-semibold text-muted-foreground">Portfolio return</span>
            <span className={cn('text-[15px] font-bold tabular-nums', totals.absolute >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500')}>
              {returnText({ absoluteReturn: totals.absolute, xirr: portfolio.xirr, daysHeld: portfolio.daysHeld })}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
            {portfolio.daysHeld >= 365
              ? 'XIRR: yearly return that accounts for when each rupee went in and came out, like fund apps show.'
              : 'Shown as total return until your first investment is a year old, then as a yearly return (XIRR).'}
          </p>
        </div>
      )}

      {sipsDue.map(inv => (
        <button
          key={inv.id}
          type="button"
          onClick={() => setSheet({ kind: 'buy', id: inv.id, prefill: inv.sip?.amount })}
          className="flex w-full items-center gap-3 rounded-2xl border border-primary/25 bg-primary/10 p-3.5 text-left"
        >
          <Repeat className="h-5 w-5 flex-shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-bold text-foreground">{inv.type === 'rd' ? 'RD instalment' : 'SIP'} due: {inv.name}</span>
            <span className="block text-[11.5px] text-muted-foreground">{formatCurrency(inv.sip?.amount ?? 0)} on day {inv.sip?.day}. Tap to record it.</span>
          </span>
          <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
        </button>
      ))}

      {unlinked.length > 0 && (
        <button
          type="button"
          onClick={() => setSheet({ kind: 'pick', onlyUnlinked: true })}
          className="flex w-full items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-left"
        >
          <AlertCircle className="h-5 w-5 flex-shrink-0 text-amber-600" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-bold text-foreground">
              {unlinked.length} investment {unlinked.length === 1 ? 'expense is' : 'expenses are'} not linked
            </span>
            <span className="block text-[11.5px] text-muted-foreground">They count as Invested in Overview. Link them to a holding to track their value.</span>
          </span>
          <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
        </button>
      )}

      {investments.length === 0 ? (
        <div className="flex items-center gap-4 rounded-[20px] border border-dashed border-border bg-card p-4">
          <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"><TrendingUp className="h-6 w-6" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold text-foreground">No investments yet</span>
            <span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground">Add funds, stocks, gold, FDs or RDs.</span>
            <button type="button" onClick={() => setSheet({ kind: 'add' })} className="mt-3 inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-[13px] font-bold text-primary-foreground active:scale-95">
              <Plus className="h-4 w-4" />Add investment
            </button>
          </span>
        </div>
      ) : (
        <>
          {analysis.allocations.length > 1 && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold">Asset allocation</h3>
              {analysis.allocations.map(allocation => (
                <div key={allocation.type} className="rounded-2xl border border-border/50 bg-card p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-xs font-semibold">{TYPE_LABEL[allocation.type] ?? allocation.type}</p>
                    <p className="text-xs text-muted-foreground">{allocation.percentage.toFixed(1)}%</p>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                    <div className="h-full bg-primary" style={{ width: `${allocation.percentage}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            {open.map(inv => (
              <HoldingRow key={inv.id} investment={inv} stats={statsById.get(inv.id)!} onOpen={() => setSheet({ kind: 'holding', id: inv.id })} />
            ))}
          </div>

          {closed.length > 0 && (
            <div className="space-y-2">
              <button type="button" onClick={() => setShowClosed(v => !v)} className="text-[12px] font-semibold text-muted-foreground">
                {showClosed ? 'Hide' : 'Show'} sold holdings ({closed.length})
              </button>
              {showClosed && closed.map(inv => (
                <HoldingRow key={inv.id} investment={inv} stats={statsById.get(inv.id)!} onOpen={() => setSheet({ kind: 'holding', id: inv.id })} />
              ))}
            </div>
          )}
        </>
      )}

      <AnimatePresence>
        {sheet?.kind === 'add' && (
          <BottomSheet key="add" title="Add investment" subtitle="Money you invest is shown as Invested, not as spending" onClose={() => setSheet(null)}>
            <div className="space-y-3 pt-2">
              <ChoiceButton icon={LineChart} primary title="Mutual fund, stock, gold, crypto"
                text="Enter the amount, or units and price. Optional monthly SIP reminder."
                onClick={() => setSheet({ kind: 'create', mode: 'market' })} />
              <ChoiceButton icon={Landmark} title="FD, RD, PPF or bond"
                text="Enter the rate and maturity date. The value grows automatically."
                onClick={() => setSheet({ kind: 'create', mode: 'fixed' })} />
              <ChoiceButton icon={ReceiptText} title="Use an expense already in Transactions"
                text="Links it to a holding. Your balance is not changed again."
                onClick={() => setSheet({ kind: 'pick' })} />
            </div>
          </BottomSheet>
        )}

        {sheet?.kind === 'create' && (
          <CreateSheet key={`create-${sheet.mode}`} mode={sheet.mode} busy={busy} onClose={() => setSheet({ kind: 'add' })}
            onSave={async input => {
              const ok = await act(() => InvestmentLedgerService.buy(input), 'Investment added and recorded in Transactions')
              if (ok) setSheet(null)
            }} />
        )}

        {sheet?.kind === 'pick' && (
          <ExpensePicker key="pick" transactions={transactions} onlyUnlinked={sheet.onlyUnlinked} accountName={accountName}
            busy={busy} onPick={chooseExpense} onClose={() => setSheet(null)} />
        )}

        {sheet?.kind === 'target' && (
          <BottomSheet key="target" title="Which holding?" subtitle={`${sheet.tx.description || sheet.tx.category} · ${formatCurrency(sheet.tx.amount)}`} onClose={() => setSheet(null)}>
            <div className="space-y-2 pt-2">
              <ChoiceButton icon={Plus} primary title="Create a new holding"
                text={`Named "${sheet.tx.description || 'Investment'}". You can rename it later.`}
                onClick={() => void linkTo(sheet.tx, { newHolding: { name: sheet.tx.description || 'Investment' } })} />
              {open.filter(inv => !inv.tracksUnits).map(inv => (
                <ChoiceButton key={inv.id} icon={Link2} title={`Add to ${inv.name}`} text={`Invested ${formatCurrency(statsById.get(inv.id)?.costBasis ?? 0)}`}
                  onClick={() => void linkTo(sheet.tx, { investmentId: inv.id })} />
              ))}
            </div>
          </BottomSheet>
        )}

        {sheet?.kind === 'holding' && current && currentStats && (
          <HoldingSheet
            key="holding"
            investment={current}
            stats={currentStats}
            accountName={accountName}
            onClose={() => setSheet(null)}
            onAction={(kind, prefill) => setSheet(kind === 'edit' || kind === 'delete' ? { kind, id: current.id } : { kind, id: current.id, prefill })}
            onRemoveEntry={async tx => {
              const unlinking = tx.originalCategory !== undefined
              const ok0 = await confirm({
                title: unlinking ? 'Unlink this expense?' : 'Delete this entry?',
                message: unlinking
                  ? 'It goes back to normal spending in its old category. Your balance does not change.'
                  : 'The entry is removed from Transactions and your account balance is restored.',
                confirmLabel: unlinking ? 'Unlink' : 'Delete',
                variant: unlinking ? 'warning' : 'danger',
              })
              if (!ok0) return
              let snap: DeleteSnapshot | null = null
              const ok = await act(async () => { snap = await InvestmentLedgerService.removeEntry(tx.id) },
                tx.originalCategory !== undefined ? 'Unlinked. It counts as normal spending again.' : 'Entry deleted and balance restored')
              if (ok) undoable(snap, 'Entry removed')
            }}
          />
        )}

        {(sheet?.kind === 'buy' || sheet?.kind === 'return' || sheet?.kind === 'sell' || sheet?.kind === 'value') && current && currentStats && (
          <ActionSheet
            key={sheet.kind}
            mode={sheet.kind}
            investment={current}
            stats={currentStats}
            prefill={sheet.prefill}
            busy={busy}
            onClose={() => setSheet({ kind: 'holding', id: current.id })}
            onSubmit={async v => {
              const ok = await act(async () => {
                if (sheet.kind === 'buy') await InvestmentLedgerService.buy({ target: { investmentId: current.id }, amount: v.amount, units: v.units, unitPrice: v.unitPrice, accountId: v.accountId, date: v.date })
                if (sheet.kind === 'return') await InvestmentLedgerService.recordReturn({ investmentId: current.id, amount: v.amount, accountId: v.accountId, date: v.date })
                if (sheet.kind === 'sell') await InvestmentLedgerService.sell({ investmentId: current.id, amountReceived: v.amount, fraction: v.fraction, units: v.units, accountId: v.accountId, date: v.date })
                if (sheet.kind === 'value') await InvestmentLedgerService.updateValue(current.id, v.amount, { unitPrice: v.unitPrice })
              }, sheet.kind === 'value' ? 'Value updated' : 'Saved to Transactions')
              if (ok) setSheet({ kind: 'holding', id: current.id })
            }}
          />
        )}

        {sheet?.kind === 'edit' && current && (
          <EditSheet key="edit" investment={current} busy={busy} onClose={() => setSheet({ kind: 'holding', id: current.id })}
            onSave={async patch => {
              const ok = await act(() => InvestmentLedgerService.updateDetails(current.id, patch), 'Saved')
              if (ok) setSheet({ kind: 'holding', id: current.id })
            }} />
        )}

        {sheet?.kind === 'delete' && current && currentStats && (
          <BottomSheet key="delete" title={`Delete ${current.name}?`} subtitle={`${currentStats.entries.length} linked ${currentStats.entries.length === 1 ? 'entry' : 'entries'} in Transactions`} onClose={() => setSheet({ kind: 'holding', id: current.id })}>
            <div className="space-y-2 pt-2">
              <ChoiceButton icon={ReceiptText} title="Delete holding, keep entries"
                text="Linked expenses go back to their old category and count as spending. Other entries stay in Transactions."
                onClick={async () => {
                  let snap: DeleteSnapshot | null = null
                  const ok = await act(async () => { snap = await InvestmentLedgerService.deleteHolding(current.id, 'keep') }, 'Holding deleted')
                  if (ok) { setSheet(null); undoable(snap, `"${current.name}" deleted`) }
                }} />
              <ChoiceButton icon={Trash2} danger title="Delete holding and all its entries"
                text="Removes every buy, payout and sale from Transactions and restores your account balances."
                onClick={async () => {
                  let snap: DeleteSnapshot | null = null
                  const ok = await act(async () => { snap = await InvestmentLedgerService.deleteHolding(current.id, 'all') }, 'Holding and entries deleted')
                  if (ok) { setSheet(null); undoable(snap, `"${current.name}" deleted`) }
                }} />
            </div>
          </BottomSheet>
        )}
      </AnimatePresence>
    </div>
  )
}

/* ------------------------------------------------------------------ */

function SummaryTile({ label, value, tone }: { label: string; value: string; tone?: 'primary' | 'good' | 'bad' }) {
  return (
    <div className={cn(
      'rounded-[20px] border border-border/60 p-3.5',
      tone === 'primary' ? 'bg-primary/10' : tone === 'good' ? 'bg-emerald-500/10' : tone === 'bad' ? 'bg-red-500/10' : 'bg-card',
    )}>
      <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('mt-1.5 text-[17px] font-bold tabular-nums', tone === 'good' && 'text-emerald-600 dark:text-emerald-400', tone === 'bad' && 'text-red-500')}>{value}</p>
    </div>
  )
}

function HoldingRow({ investment, stats, onOpen }: { investment: Investment; stats: HoldingStats; onOpen: () => void }) {
  const sub = stats.isClosed
    ? `Sold · realised ${signed(stats.realisedGain)}`
    : stats.fixedIncome
      ? `${investment.interestRate}% a year${investment.maturityDate ? ` · ${stats.matured ? 'matured' : 'matures'} ${formatDate(investment.maturityDate)}` : ''}`
      : stats.units > 0
        ? `${stats.units} units · avg ${formatCurrency(stats.avgCost)}`
        : `Invested ${formatCurrency(stats.costBasis)}${stats.returns > 0 ? ` · earned ${formatCurrency(stats.returns)}` : ''}`
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-2xl border border-border/50 bg-card p-3.5 text-left active:scale-[0.99] transition-transform">
      <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        {stats.fixedIncome ? <Landmark className="h-5 w-5" /> : <LineChart className="h-5 w-5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[13.5px] font-bold text-foreground">{investment.name}</span>
          {stats.matured && <span className="flex-shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[9.5px] font-bold text-amber-600">Matured</span>}
          {investment.sip?.active && !stats.isClosed && <Repeat className="h-3 w-3 flex-shrink-0 text-primary" aria-label="SIP on" />}
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{sub}</span>
      </span>
      <span className="flex-shrink-0 text-right">
        <span className="block text-[13.5px] font-bold tabular-nums text-foreground">{formatCurrency(stats.currentValue)}</span>
        {!stats.isClosed && (
          <span className={cn('block text-[11px] font-semibold', stats.absoluteReturn >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500')}>
            {stats.daysHeld >= 365 && stats.xirr !== null ? `${pct(stats.xirr)}/yr` : pct(stats.absoluteReturn)}
          </span>
        )}
      </span>
    </button>
  )
}

function ChoiceButton({ icon: Icon, title, text, onClick, primary, danger }: {
  icon: React.ElementType
  title: string
  text: string
  onClick: () => void
  primary?: boolean
  danger?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex min-h-[76px] w-full items-center gap-3.5 rounded-[20px] border p-3.5 text-left',
        primary ? 'border-primary/25 bg-primary/10' : danger ? 'border-red-500/25 bg-red-500/5' : 'border-border bg-secondary/50',
      )}
    >
      <span className={cn(
        'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl',
        primary ? 'bg-primary text-primary-foreground' : danger ? 'bg-red-500/10 text-red-500' : 'bg-card text-primary',
      )}>
        <Icon className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-[14.5px] font-bold', danger ? 'text-red-500' : 'text-foreground')}>{title}</span>
        <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">{text}</span>
      </span>
      <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
    </button>
  )
}

function ExpensePicker({ transactions, onlyUnlinked, accountName, busy, onPick, onClose }: {
  transactions: Transaction[]
  onlyUnlinked?: boolean
  accountName: (id: string) => string | undefined
  busy: boolean
  onPick: (tx: Transaction) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const list = useMemo(() => {
    const base = onlyUnlinked
      ? InvestmentLedgerService.unlinkedInvestmentExpenses(transactions)
      : InvestmentLedgerService.linkableExpenses(transactions)
    const q = query.trim().toLowerCase()
    return (q ? base.filter(t => `${t.description} ${t.category} ${t.amount}`.toLowerCase().includes(q)) : base).slice(0, 80)
  }, [transactions, onlyUnlinked, query])

  return (
    <BottomSheet tall title={onlyUnlinked ? 'Link investment expenses' : 'Choose an expense'} subtitle="Regular expenses from the last 4 months, plus unlinked investment expenses" onClose={onClose}>
      <div className="sticky top-0 z-10 bg-card pb-3 pt-1">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search note, category or amount" className={cn(textInputClass, 'pl-10')} />
        </div>
      </div>
      {list.length === 0 ? (
        <div className="flex flex-col items-center py-10 text-center">
          <ReceiptText className="h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-[14px] font-bold">No matching expenses</p>
          <p className="mt-1 text-[12px] text-muted-foreground">Transfers, loans, savings and entries owned by other features can&apos;t be linked.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-[20px] border border-border">
          {list.map((tx, index) => {
            const category = getCategoryConfig(tx.category)
            const account = accountName(tx.accountId)
            return (
              <button key={tx.id} type="button" disabled={busy} onClick={() => onPick(tx)}
                className={cn('flex min-h-[64px] w-full items-center gap-3 px-3.5 py-3 text-left disabled:opacity-60', index > 0 && 'border-t border-border/60')}>
                <span className={cn('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl text-lg', category.bg)}>{category.emoji}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold">{tx.description || tx.category}</span>
                  <span className="mt-0.5 block truncate text-[10.5px] text-muted-foreground">{formatDate(tx.date)}{account ? ` · ${account}` : ''} · {tx.category}</span>
                </span>
                <span className="flex-shrink-0 text-[13px] font-bold tabular-nums">{formatCurrency(tx.amount)}</span>
              </button>
            )
          })}
        </div>
      )}
    </BottomSheet>
  )
}

const ENTRY_META = {
  buy: { label: 'Invested', icon: ArrowUpRight, cls: 'text-foreground', sign: '−' },
  return: { label: 'Payout', icon: Coins, cls: 'text-emerald-600 dark:text-emerald-400', sign: '+' },
  sale: { label: 'Sold', icon: ArrowDownLeft, cls: 'text-emerald-600 dark:text-emerald-400', sign: '+' },
} as const

function HoldingSheet({ investment, stats, accountName, onClose, onAction, onRemoveEntry }: {
  investment: Investment
  stats: HoldingStats
  accountName: (id: string) => string | undefined
  onClose: () => void
  onAction: (kind: ActionKind | 'edit' | 'delete', prefill?: number) => void
  onRemoveEntry: (tx: Transaction) => void
}) {
  const comp = investment.compounding ?? defaultCompounding(investment.type)
  return (
    <BottomSheet tall title={investment.name}
      subtitle={`${TYPE_LABEL[investment.type] ?? 'Investment'}${stats.isClosed ? ' · fully sold' : ` · since ${formatDate(investment.purchaseDate)}`}`}
      onClose={onClose}>
      {stats.matured && (
        <button type="button" onClick={() => onAction('sell', stats.currentValue)}
          className="mb-3 flex w-full items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-left">
          <CalendarClock className="h-5 w-5 flex-shrink-0 text-amber-600" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-bold">Matured on {formatDate(investment.maturityDate!)}</span>
            <span className="block text-[11.5px] text-muted-foreground">Record the {formatCurrency(stats.currentValue)} you received. Only the interest counts as income.</span>
          </span>
          <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
        </button>
      )}
      <div className="grid grid-cols-2 gap-2 pt-1">
        <Stat label="Current value" value={formatCurrency(stats.currentValue)} />
        <Stat label="Invested (held)" value={formatCurrency(stats.costBasis)} />
        {stats.units > 0 && <Stat label="Units" value={String(stats.units)} />}
        {stats.units > 0 && <Stat label="Avg cost / price now" value={`${formatCurrency(stats.avgCost)} / ${formatCurrency(stats.unitPrice)}`} />}
        <Stat label="Unrealised" value={signed(stats.unrealisedGain)} good={stats.unrealisedGain >= 0} />
        <Stat label="Payouts" value={formatCurrency(stats.returns)} good />
        {stats.realisedGain !== 0 && <Stat label="Realised on sales" value={signed(stats.realisedGain)} good={stats.realisedGain >= 0} />}
        <Stat label="Total return" value={pct(stats.absoluteReturn)} good={stats.absoluteReturn >= 0} />
        <Stat label="Yearly return (XIRR)" value={stats.daysHeld >= 365 && stats.xirr !== null ? `${pct(stats.xirr)} a year` : 'After 1 year'} good={stats.xirr !== null && stats.daysHeld >= 365 ? stats.xirr >= 0 : undefined} />
        {stats.fixedIncome && <Stat label={`Rate · ${COMPOUNDING_LABEL[comp].toLowerCase()}`} value={`${investment.interestRate}% a year`} />}
        {stats.maturityValue !== null && <Stat label={`At maturity (${formatDate(investment.maturityDate!)})`} value={formatCurrency(stats.maturityValue)} />}
      </div>

      {!stats.isClosed && (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <ActionButton onClick={() => onAction('buy', investment.sip?.amount)} icon={Plus}>{investment.type === 'rd' ? 'Add instalment' : 'Add more'}</ActionButton>
          <ActionButton onClick={() => onAction('return')} icon={Coins}>{stats.fixedIncome ? 'Interest payout' : 'Record payout'}</ActionButton>
          <ActionButton onClick={() => onAction('sell', stats.fixedIncome ? stats.currentValue : undefined)} icon={ArrowDownLeft}>{stats.fixedIncome ? 'Close / redeem' : 'Sell / redeem'}</ActionButton>
          {stats.fixedIncome
            ? <ActionButton onClick={() => onAction('edit')} icon={Pencil}>Edit terms</ActionButton>
            : <ActionButton onClick={() => onAction('value')} icon={TrendingUp}>{investment.tracksUnits ? 'Update price' : 'Update value'}</ActionButton>}
        </div>
      )}
      {!stats.fixedIncome && (
        <button type="button" onClick={() => onAction('edit')} className="mt-2 flex h-10 w-full items-center justify-center gap-2 rounded-2xl text-[12.5px] font-semibold text-primary">
          <Pencil className="h-4 w-4" /> Edit details{investment.sip?.active ? ' & SIP' : ' / set up SIP'}
        </button>
      )}

      <p className="mb-2 mt-5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">In Transactions</p>
      {stats.entries.length === 0 ? (
        <p className="rounded-2xl bg-secondary/60 p-3.5 text-[12px] text-muted-foreground">No linked entries. This holding was added before entries were linked.</p>
      ) : (
        <div className="overflow-hidden rounded-[20px] border border-border">
          {stats.entries.map((tx, index) => {
            const kind = entryKind(tx)
            const meta = ENTRY_META[kind]
            const Icon = meta.icon
            return (
              <div key={tx.id} className={cn('flex items-center gap-3 px-3.5 py-3', index > 0 && 'border-t border-border/60')}>
                <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-secondary"><Icon className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold">
                    {meta.label}{tx.units ? ` · ${tx.units} @ ${formatCurrency(tx.unitPrice ?? 0)}` : ''}{kind === 'sale' && tx.gainAmount !== undefined ? ` · ${signed(tx.gainAmount)}` : ''}
                  </span>
                  <span className="block truncate text-[10.5px] text-muted-foreground">{formatDate(tx.date)}{accountName(tx.accountId) ? ` · ${accountName(tx.accountId)}` : ''}</span>
                </span>
                <span className={cn('flex-shrink-0 text-[13px] font-bold tabular-nums', meta.cls)}>{meta.sign}{formatCurrency(tx.amount)}</span>
                <button type="button" onClick={() => onRemoveEntry(tx)}
                  className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-destructive"
                  aria-label={tx.originalCategory !== undefined ? 'Unlink this expense' : 'Delete this entry'}>
                  {tx.originalCategory !== undefined ? <Link2 className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
                </button>
              </div>
            )
          })}
        </div>
      )}

      <button type="button" onClick={() => onAction('delete')} className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-2xl text-[13px] font-semibold text-red-500">
        <Trash2 className="h-4 w-4" /> Delete holding
      </button>
    </BottomSheet>
  )
}

function Stat({ label, value, good }: { label: string; value: string; good?: boolean }) {
  return (
    <div className="min-w-0 rounded-2xl bg-secondary/60 p-3">
      <p className="truncate text-[10.5px] font-semibold text-muted-foreground">{label}</p>
      <p className={cn('mt-0.5 break-words text-[14px] font-bold leading-snug tabular-nums', good === true && 'text-emerald-600 dark:text-emerald-400', good === false && 'text-red-500')}>{value}</p>
    </div>
  )
}

function ActionButton({ children, onClick, icon: Icon }: { children: React.ReactNode; onClick: () => void; icon: React.ElementType }) {
  return (
    <button type="button" onClick={onClick} className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary/10 text-[13px] font-semibold text-primary">
      <Icon className="h-4 w-4" /> {children}
    </button>
  )
}

/* ------------------------------ Forms ------------------------------ */

function NumberInput({ value, onChange, placeholder, suffix, label }: { value: string; onChange: (v: string) => void; placeholder?: string; suffix?: string; label: string }) {
  return (
    <div className="relative">
      <input inputMode="decimal" value={value} onChange={e => onChange(cleanNum(e.target.value))} placeholder={placeholder ?? '0'} aria-label={label} className={cn(textInputClass, suffix && 'pr-10')} />
      {suffix && <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[14px] font-semibold text-muted-foreground">{suffix}</span>}
    </div>
  )
}

function DateInput({ value, onChange, min, max, label }: { value: string; onChange: (v: string) => void; min?: string; max?: string; label: string }) {
  return <input type="date" aria-label={label} value={value} min={min} max={max} onChange={e => onChange(e.target.value)} className={textInputClass} />
}

/** Amount, or units x price when the holding tracks units. */
function UnitsOrAmount({ tracksUnits, amount, setAmount, units, setUnits, price, setPrice, amountLabel }: {
  tracksUnits: boolean
  amount: string; setAmount: (v: string) => void
  units: string; setUnits: (v: string) => void
  price: string; setPrice: (v: string) => void
  amountLabel: string
}) {
  if (!tracksUnits) {
    return <Field label={amountLabel}><NumberInput value={amount} onChange={setAmount} label={amountLabel} suffix="₹" /></Field>
  }
  const total = num(units) * num(price)
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <Field label="Units"><NumberInput value={units} onChange={setUnits} label="Units" /></Field>
        <Field label="Price per unit"><NumberInput value={price} onChange={setPrice} label="Price per unit" suffix="₹" /></Field>
      </div>
      <p className="text-[12px] text-muted-foreground">Total: <span className="font-semibold text-foreground">{formatCurrency(total)}</span></p>
    </div>
  )
}

interface BuyInput {
  target: { newHolding: { name: string } & Partial<Investment> }
  amount: number
  units?: number
  unitPrice?: number
  accountId: string
  date: string
}

function CreateSheet({ mode, busy, onClose, onSave }: { mode: 'market' | 'fixed'; busy: boolean; onClose: () => void; onSave: (input: BuyInput) => void }) {
  const fixed = mode === 'fixed'
  const [type, setType] = useState<Investment['type']>(fixed ? 'fd' : 'mutual_fund')
  const [name, setName] = useState('')
  const [trackUnits, setTrackUnits] = useState(false)
  const [amount, setAmount] = useState('')
  const [units, setUnits] = useState('')
  const [price, setPrice] = useState('')
  const [accountId, setAccountId] = useState('')
  const [date, setDate] = useState(localDateKey())
  const [rate, setRate] = useState('')
  const [compounding, setCompounding] = useState<Compounding>(defaultCompounding('fd'))
  const [maturity, setMaturity] = useState('')
  const [sipOn, setSipOn] = useState(false)
  const [sipDay, setSipDay] = useState(String(new Date().getDate()))

  const pickType = (t: Investment['type']) => {
    setType(t)
    if (isFixedIncome(t)) setCompounding(defaultCompounding(t))
    if (t === 'rd') setSipOn(true)
  }
  const value = trackUnits && !fixed ? num(units) * num(price) : num(amount)
  const problem = !name.trim() ? 'Enter a name' : !(value > 0) ? 'Enter the amount' : !accountId ? 'Choose the account you paid from'
    : fixed && !(num(rate) > 0) ? 'Enter the interest rate' : fixed && maturity && maturity <= date ? 'Maturity must be after the start date' : null

  const save = () => {
    if (problem) return
    const day = Math.min(28, Math.max(1, Math.round(num(sipDay)) || 1))
    onSave({
      target: {
        newHolding: {
          name: name.trim(), type,
          ...(fixed ? { interestRate: num(rate), compounding, maturityDate: maturity || undefined } : {}),
          ...(sipOn ? { sip: { amount: value, day, accountId, active: true } } : {}),
        },
      },
      amount: trackUnits && !fixed ? 0 : value,
      ...(trackUnits && !fixed ? { units: num(units), unitPrice: num(price) } : {}),
      accountId, date,
    })
  }

  return (
    <BottomSheet tall title={fixed ? 'FD, RD, PPF or bond' : 'New investment'} subtitle="Paid from your account. Shown as Invested, not spending." onClose={onClose}
      footer={<PrimaryButton onClick={save} busy={busy} disabled={!!problem}>Save investment</PrimaryButton>}>
      <div className="space-y-4 pt-1">
        <Field label="Type">
          <div className="flex flex-wrap gap-1.5">
            {(fixed ? FIXED_TYPES : MARKET_TYPES).map(t => (
              <button key={t.value} type="button" onClick={() => pickType(t.value)}
                className={cn('h-9 rounded-full px-3.5 text-[12.5px] font-semibold', type === t.value ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground')}>
                {t.label}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Name">
          <input value={name} onChange={e => setName(e.target.value)} placeholder={fixed ? 'e.g. SBI FD 1 year' : 'e.g. Parag Parikh Flexi Cap'} maxLength={60} className={textInputClass} />
        </Field>
        {!fixed && (
          <Field label="Record by">
            <SegmentedControl ariaLabel="Record by amount or units" value={trackUnits ? 'units' : 'amount'} onChange={v => setTrackUnits(v === 'units')}
              options={[{ value: 'amount', label: 'Amount' }, { value: 'units', label: 'Units × price' }]} />
          </Field>
        )}
        <UnitsOrAmount tracksUnits={trackUnits && !fixed} amount={amount} setAmount={setAmount} units={units} setUnits={setUnits} price={price} setPrice={setPrice}
          amountLabel={type === 'rd' ? 'First instalment' : 'Amount invested'} />
        <Field label="Paid from"><AccountSelect value={accountId} onChange={setAccountId} placeholder="Choose account" /></Field>
        <Field label={fixed ? 'Start date' : 'Date'}><DateInput value={date} onChange={v => setDate(v || localDateKey())} max={localDateKey()} label="Date" /></Field>
        {fixed && (
          <>
            <Field label="Interest rate" hint="As printed on the receipt (per year).">
              <NumberInput value={rate} onChange={setRate} label="Interest rate per year" suffix="%" />
            </Field>
            <Field label="Interest is added" hint="Indian bank FDs and RDs usually add interest quarterly; PPF yearly.">
              <select value={compounding} onChange={e => setCompounding(e.target.value as Compounding)} className={textInputClass} aria-label="Compounding">
                {COMPOUNDINGS.map(c => <option key={c} value={c}>{COMPOUNDING_LABEL[c]}</option>)}
              </select>
            </Field>
            <Field label="Maturity date"><DateInput value={maturity} onChange={setMaturity} min={date} label="Maturity date" /></Field>
          </>
        )}
        {type !== 'fd' && type !== 'bond' && (
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl bg-secondary/50 px-3.5 py-2.5">
            <input type="checkbox" checked={sipOn} onChange={e => setSipOn(e.target.checked)} className="h-5 w-5 accent-primary" />
            <span className="min-w-0 flex-1 text-[13px]">
              <span className="block font-semibold">{type === 'rd' ? 'Monthly instalment reminder' : 'Monthly SIP reminder'}</span>
              <span className="block text-[11.5px] text-muted-foreground">Reminds you each month; money moves only when you confirm.</span>
            </span>
            {sipOn && <input inputMode="numeric" value={sipDay} onChange={e => setSipDay(e.target.value.replace(/\D/g, '').slice(0, 2))} aria-label="Day of month" className="h-10 w-14 rounded-xl border border-border bg-card text-center text-[14px]" />}
          </label>
        )}
      </div>
    </BottomSheet>
  )
}

function EditSheet({ investment, busy, onClose, onSave }: { investment: Investment; busy: boolean; onClose: () => void; onSave: (patch: { name: string } & Partial<Investment>) => void }) {
  const fixed = isFixedIncome(investment.type)
  const [name, setName] = useState(investment.name)
  const [type, setType] = useState<Investment['type']>(investment.type)
  const [symbol, setSymbol] = useState(investment.symbol ?? '')
  const [notes, setNotes] = useState(investment.notes ?? '')
  const [rate, setRate] = useState(investment.interestRate ? String(investment.interestRate) : '')
  const [compounding, setCompounding] = useState<Compounding>(investment.compounding ?? defaultCompounding(investment.type))
  const [maturity, setMaturity] = useState(investment.maturityDate ?? '')
  const [sipOn, setSipOn] = useState(!!investment.sip?.active)
  const [sipAmount, setSipAmount] = useState(investment.sip?.amount ? String(investment.sip.amount) : '')
  const [sipDay, setSipDay] = useState(String(investment.sip?.day ?? new Date().getDate()))
  const [sipAccount, setSipAccount] = useState(investment.sip?.accountId ?? investment.accountId ?? '')
  const problem = !name.trim() ? 'Enter a name' : fixed && !(num(rate) > 0) ? 'Enter the interest rate' : sipOn && (!(num(sipAmount) > 0) || !sipAccount) ? 'Enter the SIP amount and account' : null

  return (
    <BottomSheet tall title="Edit investment" subtitle="Details only. No money moves." onClose={onClose}
      footer={<PrimaryButton busy={busy} disabled={!!problem} onClick={() => onSave({
        name, type, symbol: symbol.trim() || undefined, notes: notes.trim() || undefined,
        ...(fixed ? { interestRate: num(rate), compounding, maturityDate: maturity || undefined } : {}),
        sip: sipOn ? { amount: num(sipAmount), day: Math.min(28, Math.max(1, Math.round(num(sipDay)) || 1)), accountId: sipAccount, active: true } : investment.sip ? { ...investment.sip, active: false } : undefined,
      })}>Save</PrimaryButton>}>
      <div className="space-y-4 pt-1">
        <Field label="Name"><input value={name} onChange={e => setName(e.target.value)} maxLength={60} className={textInputClass} /></Field>
        <Field label="Type">
          <select value={type} onChange={e => setType(e.target.value as Investment['type'])} className={textInputClass} aria-label="Type">
            {(fixed ? FIXED_TYPES : MARKET_TYPES).map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </Field>
        {!fixed && <Field label="Symbol / code" hint="Optional, e.g. NIFTYBEES or a fund code."><input value={symbol} onChange={e => setSymbol(e.target.value)} maxLength={20} className={textInputClass} /></Field>}
        {fixed && (
          <>
            <Field label="Interest rate (per year)"><NumberInput value={rate} onChange={setRate} label="Interest rate" suffix="%" /></Field>
            <Field label="Interest is added">
              <select value={compounding} onChange={e => setCompounding(e.target.value as Compounding)} className={textInputClass} aria-label="Compounding">
                {COMPOUNDINGS.map(c => <option key={c} value={c}>{COMPOUNDING_LABEL[c]}</option>)}
              </select>
            </Field>
            <Field label="Maturity date"><DateInput value={maturity} onChange={setMaturity} min={investment.purchaseDate} label="Maturity date" /></Field>
          </>
        )}
        {investment.type !== 'fd' && investment.type !== 'bond' && (
          <div className="space-y-3 rounded-2xl bg-secondary/50 p-3.5">
            <label className="flex cursor-pointer items-center gap-3">
              <input type="checkbox" checked={sipOn} onChange={e => setSipOn(e.target.checked)} className="h-5 w-5 accent-primary" />
              <span className="text-[13px] font-semibold">{investment.type === 'rd' ? 'Monthly instalment reminder' : 'Monthly SIP reminder'}</span>
            </label>
            {sipOn && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Amount"><NumberInput value={sipAmount} onChange={setSipAmount} label="SIP amount" suffix="₹" /></Field>
                  <Field label="Day of month"><NumberInput value={sipDay} onChange={v => setSipDay(v.replace(/\D/g, '').slice(0, 2))} label="Day of month" /></Field>
                </div>
                <Field label="Paid from"><AccountSelect value={sipAccount} onChange={setSipAccount} placeholder="Choose account" /></Field>
              </>
            )}
          </div>
        )}
        <Field label="Notes"><input value={notes} onChange={e => setNotes(e.target.value)} maxLength={120} className={textInputClass} placeholder="Optional" /></Field>
      </div>
    </BottomSheet>
  )
}

const SHARES = [
  { value: '25', label: '25%' },
  { value: '50', label: '50%' },
  { value: '75', label: '75%' },
  { value: '100', label: 'All' },
]

function ActionSheet({ mode, investment, stats, prefill, busy, onClose, onSubmit }: {
  mode: ActionKind
  investment: Investment
  stats: HoldingStats
  prefill?: number
  busy: boolean
  onClose: () => void
  onSubmit: (values: { amount: number; units?: number; unitPrice?: number; accountId: string; date: string; fraction: number }) => void
}) {
  const units = !!investment.tracksUnits
  const [amount, setAmount] = useState(prefill ? String(prefill) : mode === 'value' && !units ? String(stats.currentValue || '') : '')
  const [unitsIn, setUnitsIn] = useState('')
  const [price, setPrice] = useState(mode === 'value' && units && stats.unitPrice ? String(stats.unitPrice) : '')
  const [accountId, setAccountId] = useState((mode === 'buy' && investment.sip?.accountId) || investment.accountId || '')
  const [date, setDate] = useState(localDateKey())
  const [share, setShare] = useState('100')

  // SIP reminder for a unit-tracked fund: units = SIP amount / price until typed.
  const unitsNum = num(unitsIn) || (mode === 'buy' && units && prefill && num(price) > 0 ? Math.round((prefill / num(price)) * 10000) / 10000 : 0)
  const fraction = mode === 'sell' && units ? (stats.units > 0 ? Math.min(1, unitsNum / stats.units) : 0) : num(share) / 100
  // Selling units: amount received = units x price (or typed directly).
  const received = mode === 'sell' && units ? (num(amount) > 0 ? num(amount) : unitsNum * num(price)) : num(amount)
  const buyTotal = mode === 'buy' && units ? unitsNum * num(price) : num(amount)
  const sale = mode === 'sell' ? InvestmentLedgerService.previewSale(stats, received, fraction) : null

  const titles: Record<ActionKind, [string, string]> = {
    buy: [investment.type === 'rd' ? 'Add instalment' : 'Add more', 'Paid from your account. Shown as Invested, not spending.'],
    return: ['Record payout', 'Dividend, interest or bonus. Counts as income.'],
    sell: [stats.fixedIncome ? 'Close / redeem' : 'Sell / redeem', 'Only the profit counts as income.'],
    value: [units ? 'Update price' : 'Update value', units ? 'Latest NAV or share price. No transaction is created.' : 'Today\u2019s market value. No transaction is created.'],
  }

  const valid = mode === 'value'
    ? (units ? num(price) > 0 : num(amount) > 0)
    : mode === 'buy' ? buyTotal > 0 && !!accountId
    : mode === 'sell' ? received > 0 && fraction > 0 && !!accountId && (!units || unitsNum <= stats.units + 1e-6)
    : num(amount) > 0 && !!accountId

  const submit = () => onSubmit({
    amount: mode === 'buy' ? (units ? 0 : num(amount)) : mode === 'sell' ? received : num(amount),
    ...(units && (mode === 'buy' || mode === 'sell') ? { units: unitsNum, unitPrice: num(price) || undefined } : {}),
    ...(units && mode === 'value' ? { unitPrice: num(price) } : {}),
    accountId, date, fraction,
  })

  return (
    <BottomSheet title={titles[mode][0]} subtitle={`${investment.name} · ${titles[mode][1]}`} onClose={onClose}
      footer={<PrimaryButton onClick={submit} busy={busy} disabled={!valid}>Save</PrimaryButton>}>
      <div className="space-y-4 pt-1">
        {mode === 'buy' && (
          <UnitsOrAmount tracksUnits={units} amount={amount} setAmount={setAmount} units={unitsIn || (unitsNum ? String(unitsNum) : '')} setUnits={setUnitsIn} price={price} setPrice={setPrice} amountLabel="Amount" />
        )}
        {mode === 'buy' && units && prefill ? (
          <p className="-mt-2 text-[11.5px] text-muted-foreground">SIP of {formatCurrency(prefill)}: enter the NAV and the units fill in, or type the units from your statement.</p>
        ) : null}
        {mode === 'return' && <Field label="Amount received"><NumberInput value={amount} onChange={setAmount} label="Amount received" suffix="₹" /></Field>}
        {mode === 'value' && (units
          ? <Field label="Price per unit" hint={`${stats.units} units → ${formatCurrency(stats.units * num(price))}`}><NumberInput value={price} onChange={setPrice} label="Price per unit" suffix="₹" /></Field>
          : <Field label="Current value"><NumberInput value={amount} onChange={setAmount} label="Current value" suffix="₹" /></Field>)}
        {mode === 'sell' && (
          <>
            {units ? (
              <>
                <Field label={`Units sold (you hold ${stats.units})`}>
                  <div className="flex gap-2">
                    <div className="min-w-0 flex-1"><NumberInput value={unitsIn} onChange={setUnitsIn} label="Units sold" /></div>
                    <button type="button" onClick={() => setUnitsIn(String(stats.units))} className="h-12 rounded-2xl bg-primary/10 px-4 text-[13px] font-semibold text-primary">All</button>
                  </div>
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Sale price / unit"><NumberInput value={price} onChange={setPrice} label="Sale price per unit" suffix="₹" /></Field>
                  <Field label="Or amount received"><NumberInput value={amount} onChange={setAmount} label="Amount received" suffix="₹" /></Field>
                </div>
              </>
            ) : (
              <>
                <Field label="How much did you sell?">
                  <SegmentedControl options={SHARES} value={share} onChange={setShare} ariaLabel="Share of holding sold" />
                </Field>
                <Field label="Amount received"><NumberInput value={amount} onChange={setAmount} label="Amount received" suffix="₹" /></Field>
              </>
            )}
          </>
        )}
        {mode !== 'value' && (
          <>
            <Field label={mode === 'buy' ? 'Paid from' : 'Received into'}>
              <AccountSelect value={accountId} onChange={setAccountId} placeholder="Choose account" />
            </Field>
            <Field label="Date"><DateInput value={date} max={localDateKey()} onChange={v => setDate(v || localDateKey())} label="Date" /></Field>
          </>
        )}
        {sale && received > 0 && fraction > 0 && (
          <div className="space-y-1.5 rounded-2xl bg-primary/5 p-3.5 text-[12.5px] leading-relaxed">
            <Row label={units ? 'Cost of units sold (average cost)' : 'Cost of what you sold'} value={formatCurrency(sale.principal)} />
            <Row label="Received" value={formatCurrency(sale.received)} />
            <Row label={sale.gain >= 0 ? 'Profit (income)' : 'Loss'} value={signed(sale.gain)} strong />
            <p className="pt-1 text-muted-foreground">{describeSale(sale.gain)}</p>
          </div>
        )}
        {mode === 'buy' && (
          <p className="rounded-2xl bg-primary/5 p-3.5 text-[12.5px] leading-relaxed text-muted-foreground">
            Overview and Home show this as <span className="font-semibold text-foreground">Invested</span>. It lowers what is left this month without counting as spending.
          </p>
        )}
      </div>
    </BottomSheet>
  )
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn('tabular-nums', strong ? 'font-bold text-foreground' : 'font-semibold text-foreground')}>{value}</span>
    </div>
  )
}

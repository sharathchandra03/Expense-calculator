'use client'

import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence } from 'framer-motion'
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  Coins,
  LineChart,
  Link2,
  Plus,
  ReceiptText,
  Search,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import { db, type Investment, type Transaction } from '@/db/schema'
import { Button } from '@/components/ui/button'
import { formatCurrency, cn } from '@/lib/utils'
import { getCategoryConfig } from '@/lib/category-icons'
import { localDateKey } from '@/lib/planned-payment-schedule'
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
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { NetWorthCard } from '@/components/ui/net-worth-card'
import { AccountSelect } from '@/components/ui/account-select'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { BottomSheet } from '@/components/modules/ledger/ledger-ui'
import { Field, PrimaryButton, textInputClass } from '@/components/ui/people-kit'

interface InvestmentTrackerProps {
  /** Opens the shared Add Expense flow in investment-purchase mode. */
  onAddNewInvestment?: () => void
}

type Sheet =
  | { kind: 'add' }
  | { kind: 'pick'; onlyUnlinked?: boolean }
  | { kind: 'target'; tx: Transaction }
  | { kind: 'holding'; id: string }
  | { kind: 'buy' | 'return' | 'sell' | 'value'; id: string }
  | { kind: 'delete'; id: string }
  | null

const formatDate = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })

const signed = (n: number) => `${n >= 0 ? '+' : '−'}${formatCurrency(Math.abs(n))}`

export function InvestmentTracker({ onAddNewInvestment }: InvestmentTrackerProps) {
  const [sheet, setSheet] = useState<Sheet>(null)
  const [busy, setBusy] = useState(false)
  const [showClosed, setShowClosed] = useState(false)
  const { showUndo } = useUndo()
  const { showToast } = useToast()

  const investments = useLiveQuery(() => db.investments.toArray(), [], [])
  const transactions = useLiveQuery(() => db.transactions.toArray(), [], [])
  const accounts = useLiveQuery(() => db.accounts.toArray(), [], [])

  const statsById = useMemo(() => {
    const map = new Map<string, HoldingStats>()
    for (const inv of investments) map.set(inv.id, InvestmentLedgerService.stats(inv, transactions))
    return map
  }, [investments, transactions])

  const open = useMemo(() => investments.filter(i => i.status !== 'closed'), [investments])
  const closed = useMemo(() => investments.filter(i => i.status === 'closed'), [investments])
  const analysis = useMemo(() => InvestmentTrackingService.analyzePortfolio(open), [open])

  const totals = useMemo(() => {
    let value = 0, cost = 0, earned = 0
    for (const s of statsById.values()) {
      value += s.currentValue
      cost += s.costBasis
      earned += s.returns + s.realisedGain
    }
    return { value, cost, earned, unrealised: value - cost }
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
      <PageHeader title="Investment Portfolio" subtitle="Every buy, payout and sale stays in sync with Transactions." />

      <NetWorthCard title="Net worth (all assets)" />

      {/* Portfolio summary */}
      <div className="grid grid-cols-2 gap-3">
        <SummaryTile label="Current value" value={totals.value} tone="primary" />
        <SummaryTile label="Invested (held)" value={totals.cost} />
        <SummaryTile label="Unrealised" value={totals.unrealised} tone={totals.unrealised >= 0 ? 'good' : 'bad'} signedValue />
        <SummaryTile label="Earned (payouts + sales)" value={totals.earned} tone={totals.earned >= 0 ? 'good' : 'bad'} signedValue />
      </div>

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
        <EmptyState
          icon={TrendingUp}
          title="No investments yet"
          description="Record money you invested, or turn an expense you already paid into a holding."
          color="primary"
          action={{ label: 'Add Investment', onClick: () => setSheet({ kind: 'add' }) }}
        />
      ) : (
        <>
          {analysis.allocations.length > 1 && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold">Asset allocation</h3>
              {analysis.allocations.map(allocation => (
                <div key={allocation.type} className="rounded-2xl border border-border/50 bg-card p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-xs font-semibold capitalize">{allocation.type.replace('_', ' ')}</p>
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

          <Button onClick={() => setSheet({ kind: 'add' })} size="pill" className="w-full">
            <Plus className="h-4 w-4" /> Add Investment
          </Button>
        </>
      )}

      <AnimatePresence>
        {sheet?.kind === 'add' && (
          <BottomSheet key="add" title="Add investment" subtitle="Money you invest is shown as Invested, not as spending" onClose={() => setSheet(null)}>
            <div className="space-y-3 pt-2">
              <ChoiceButton
                icon={Plus}
                primary
                title="New investment"
                text="Opens Add Expense. Saving records the payment and creates the holding."
                onClick={() => { setSheet(null); onAddNewInvestment?.() }}
              />
              <ChoiceButton
                icon={ReceiptText}
                title="Use an expense already in Transactions"
                text="Links it to a holding. Your balance is not changed again."
                onClick={() => setSheet({ kind: 'pick' })}
              />
            </div>
          </BottomSheet>
        )}

        {sheet?.kind === 'pick' && (
          <ExpensePicker
            key="pick"
            transactions={transactions}
            onlyUnlinked={sheet.onlyUnlinked}
            accountName={accountName}
            busy={busy}
            onPick={chooseExpense}
            onClose={() => setSheet(null)}
          />
        )}

        {sheet?.kind === 'target' && (
          <BottomSheet key="target" title="Which holding?" subtitle={`${sheet.tx.description || sheet.tx.category} · ${formatCurrency(sheet.tx.amount)}`} onClose={() => setSheet(null)}>
            <div className="space-y-2 pt-2">
              <ChoiceButton
                icon={Plus}
                primary
                title="Create a new holding"
                text={`Named "${sheet.tx.description || 'Investment'}". You can rename it later.`}
                onClick={() => void linkTo(sheet.tx, { newHolding: { name: sheet.tx.description || 'Investment' } })}
              />
              {open.map(inv => (
                <ChoiceButton key={inv.id} icon={Link2} title={`Add to ${inv.name}`} text={`Invested ${formatCurrency(statsById.get(inv.id)?.costBasis ?? 0)}`} onClick={() => void linkTo(sheet.tx, { investmentId: inv.id })} />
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
            onAction={kind => setSheet({ kind, id: current.id })}
            onRemoveEntry={async tx => {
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
            busy={busy}
            onClose={() => setSheet({ kind: 'holding', id: current.id })}
            onSubmit={async values => {
              const ok = await act(async () => {
                if (sheet.kind === 'buy') await InvestmentLedgerService.buy({ target: { investmentId: current.id }, amount: values.amount, accountId: values.accountId, date: values.date })
                if (sheet.kind === 'return') await InvestmentLedgerService.recordReturn({ investmentId: current.id, amount: values.amount, accountId: values.accountId, date: values.date })
                if (sheet.kind === 'sell') await InvestmentLedgerService.sell({ investmentId: current.id, amountReceived: values.amount, fraction: values.fraction, accountId: values.accountId, date: values.date })
                if (sheet.kind === 'value') await InvestmentLedgerService.updateValue(current.id, values.amount)
              }, sheet.kind === 'value' ? 'Value updated' : 'Saved to Transactions')
              if (ok) setSheet({ kind: 'holding', id: current.id })
            }}
          />
        )}

        {sheet?.kind === 'delete' && current && currentStats && (
          <BottomSheet key="delete" title={`Delete ${current.name}?`} subtitle={`${currentStats.entries.length} linked ${currentStats.entries.length === 1 ? 'entry' : 'entries'} in Transactions`} onClose={() => setSheet({ kind: 'holding', id: current.id })}>
            <div className="space-y-2 pt-2">
              <ChoiceButton
                icon={ReceiptText}
                title="Delete holding, keep entries"
                text="Linked expenses go back to their old category and count as spending. Other entries stay in Transactions."
                onClick={async () => {
                  let snap: DeleteSnapshot | null = null
                  const ok = await act(async () => { snap = await InvestmentLedgerService.deleteHolding(current.id, 'keep') }, 'Holding deleted')
                  if (ok) { setSheet(null); undoable(snap, `"${current.name}" deleted`) }
                }}
              />
              <ChoiceButton
                icon={Trash2}
                danger
                title="Delete holding and all its entries"
                text="Removes every buy, payout and sale from Transactions and restores your account balances."
                onClick={async () => {
                  let snap: DeleteSnapshot | null = null
                  const ok = await act(async () => { snap = await InvestmentLedgerService.deleteHolding(current.id, 'all') }, 'Holding and entries deleted')
                  if (ok) { setSheet(null); undoable(snap, `"${current.name}" deleted`) }
                }}
              />
            </div>
          </BottomSheet>
        )}
      </AnimatePresence>
    </div>
  )
}

/* ------------------------------------------------------------------ */

function SummaryTile({ label, value, tone, signedValue }: { label: string; value: number; tone?: 'primary' | 'good' | 'bad'; signedValue?: boolean }) {
  return (
    <div className={cn(
      'rounded-[20px] border border-border/60 p-3.5',
      tone === 'primary' ? 'bg-primary/10' : tone === 'good' ? 'bg-emerald-500/10' : tone === 'bad' ? 'bg-red-500/10' : 'bg-card',
    )}>
      <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn('mt-1.5 text-[17px] font-bold tabular-nums', tone === 'good' && 'text-emerald-600 dark:text-emerald-400', tone === 'bad' && 'text-red-500')}>
        {signedValue ? signed(value) : formatCurrency(value)}
      </p>
    </div>
  )
}

function HoldingRow({ investment, stats, onOpen }: { investment: Investment; stats: HoldingStats; onOpen: () => void }) {
  const pct = stats.costBasis > 0 ? (stats.unrealisedGain / stats.costBasis) * 100 : 0
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-2xl border border-border/50 bg-card p-3.5 text-left active:scale-[0.99] transition-transform">
      <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <LineChart className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-bold text-foreground">{investment.name}</span>
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
          {stats.isClosed
            ? `Sold · realised ${signed(stats.realisedGain)}`
            : `Invested ${formatCurrency(stats.costBasis)}${stats.returns > 0 ? ` · earned ${formatCurrency(stats.returns)}` : ''}`}
        </span>
      </span>
      <span className="flex-shrink-0 text-right">
        <span className="block text-[13.5px] font-bold tabular-nums text-foreground">{formatCurrency(stats.currentValue)}</span>
        {!stats.isClosed && (
          <span className={cn('block text-[11px] font-semibold', stats.unrealisedGain >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500')}>
            {pct >= 0 ? '+' : ''}{pct.toFixed(1)}%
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
              <button
                key={tx.id}
                type="button"
                disabled={busy}
                onClick={() => onPick(tx)}
                className={cn('flex min-h-[64px] w-full items-center gap-3 px-3.5 py-3 text-left disabled:opacity-60', index > 0 && 'border-t border-border/60')}
              >
                <span className={cn('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl text-lg', category.bg)}>{category.emoji}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold">{tx.description || tx.category}</span>
                  <span className="mt-0.5 block truncate text-[10.5px] text-muted-foreground">
                    {formatDate(tx.date)}{account ? ` · ${account}` : ''} · {tx.category}
                  </span>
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
  onAction: (kind: 'buy' | 'return' | 'sell' | 'value' | 'delete') => void
  onRemoveEntry: (tx: Transaction) => void
}) {
  return (
    <BottomSheet tall title={investment.name} subtitle={stats.isClosed ? 'Fully sold' : `Since ${formatDate(investment.purchaseDate)}`} onClose={onClose}>
      <div className="grid grid-cols-2 gap-2 pt-1">
        <Stat label="Current value" value={formatCurrency(stats.currentValue)} />
        <Stat label="Invested (held)" value={formatCurrency(stats.costBasis)} />
        <Stat label="Unrealised" value={signed(stats.unrealisedGain)} good={stats.unrealisedGain >= 0} />
        <Stat label="Payouts" value={formatCurrency(stats.returns)} good />
        {stats.realisedGain !== 0 && <Stat label="Realised on sales" value={signed(stats.realisedGain)} good={stats.realisedGain >= 0} />}
        <Stat label="Total put in" value={formatCurrency(stats.invested)} />
      </div>

      {!stats.isClosed && (
        <div className="mt-4 grid grid-cols-2 gap-2">
          <ActionButton onClick={() => onAction('buy')} icon={Plus}>Add more</ActionButton>
          <ActionButton onClick={() => onAction('return')} icon={Coins}>Record payout</ActionButton>
          <ActionButton onClick={() => onAction('sell')} icon={ArrowDownLeft}>Sell / redeem</ActionButton>
          <ActionButton onClick={() => onAction('value')} icon={TrendingUp}>Update value</ActionButton>
        </div>
      )}

      <p className="mt-5 mb-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">In Transactions</p>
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
                  <span className="block truncate text-[13px] font-semibold">{meta.label}{kind === 'sale' && tx.gainAmount !== undefined ? ` · ${signed(tx.gainAmount)}` : ''}</span>
                  <span className="block truncate text-[10.5px] text-muted-foreground">{formatDate(tx.date)}{accountName(tx.accountId) ? ` · ${accountName(tx.accountId)}` : ''}</span>
                </span>
                <span className={cn('flex-shrink-0 text-[13px] font-bold tabular-nums', meta.cls)}>{meta.sign}{formatCurrency(tx.amount)}</span>
                <button
                  type="button"
                  onClick={() => onRemoveEntry(tx)}
                  className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-destructive"
                  aria-label={tx.originalCategory !== undefined ? 'Unlink this expense' : 'Delete this entry'}
                >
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
    <div className="rounded-2xl bg-secondary/60 p-3">
      <p className="text-[10.5px] font-semibold text-muted-foreground">{label}</p>
      <p className={cn('mt-0.5 text-[15px] font-bold tabular-nums', good === true && 'text-emerald-600 dark:text-emerald-400', good === false && 'text-red-500')}>{value}</p>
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

const SHARES = [
  { value: '25', label: '25%' },
  { value: '50', label: '50%' },
  { value: '75', label: '75%' },
  { value: '100', label: 'All' },
]

function ActionSheet({ mode, investment, stats, busy, onClose, onSubmit }: {
  mode: 'buy' | 'return' | 'sell' | 'value'
  investment: Investment
  stats: HoldingStats
  busy: boolean
  onClose: () => void
  onSubmit: (values: { amount: number; accountId: string; date: string; fraction: number }) => void
}) {
  const [amount, setAmount] = useState(mode === 'value' ? String(stats.currentValue || '') : '')
  const [accountId, setAccountId] = useState(investment.accountId || '')
  const [date, setDate] = useState(localDateKey())
  const [share, setShare] = useState('100')
  const value = Number(amount)
  const fraction = Number(share) / 100
  const sale = mode === 'sell' ? InvestmentLedgerService.previewSale(stats, value || 0, fraction) : null

  const titles = {
    buy: ['Add more', 'Paid from your account. Shown as Invested, not spending.'],
    return: ['Record payout', 'Dividend, interest or bonus. Counts as income.'],
    sell: ['Sell / redeem', 'Only the profit counts as income.'],
    value: ['Update value', 'Today\u2019s market value. No transaction is created.'],
  } as const

  const valid = value > 0 && (mode === 'value' || !!accountId)

  return (
    <BottomSheet
      title={titles[mode][0]}
      subtitle={`${investment.name} · ${titles[mode][1]}`}
      onClose={onClose}
      footer={<PrimaryButton onClick={() => onSubmit({ amount: value, accountId, date, fraction })} busy={busy} disabled={!valid}>Save</PrimaryButton>}
    >
      <div className="space-y-4 pt-1">
        {mode === 'sell' && (
          <Field label="How much did you sell?">
            <SegmentedControl options={SHARES} value={share} onChange={setShare} ariaLabel="Share of holding sold" />
          </Field>
        )}
        <Field label={mode === 'sell' ? 'Amount received' : mode === 'value' ? 'Current value' : 'Amount'}>
          <input inputMode="decimal" type="number" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0" className={textInputClass} autoFocus />
        </Field>
        {mode !== 'value' && (
          <>
            <Field label={mode === 'buy' ? 'Paid from' : 'Received into'}>
              <AccountSelect value={accountId} onChange={setAccountId} placeholder="Choose account" />
            </Field>
            <Field label="Date">
              <input type="date" value={date} max={localDateKey()} onChange={e => setDate(e.target.value || localDateKey())} className={textInputClass} />
            </Field>
          </>
        )}
        {sale && value > 0 && (
          <div className="space-y-1.5 rounded-2xl bg-primary/5 p-3.5 text-[12.5px] leading-relaxed">
            <Row label="Cost of what you sold" value={formatCurrency(sale.principal)} />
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

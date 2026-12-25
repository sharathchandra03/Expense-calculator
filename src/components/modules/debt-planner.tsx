'use client'

import { HeroStars } from '@/components/ui/hero-stars'
import React, { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence } from 'framer-motion'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  BellRing, Car, CheckCircle2, CreditCard, Download, GraduationCap, History, Home, Landmark, Pencil,
  Plus, ReceiptText, RotateCcw, Search, Sparkles, Tag, X, Trash2, TrendingDown, Wallet,
} from 'lucide-react'
import { db, type DebtKind, type Transaction } from '@/db/schema'
import { getCategoryConfig } from '@/lib/category-icons'
import { cn, formatCurrency } from '@/lib/utils'
import { localDateKey } from '@/lib/planned-payment-schedule'
import { Amount } from '@/components/ui/amount'
import { AmountInput } from '@/components/ui/amount-input'
import { AccountSelect } from '@/components/ui/account-select'
import { DatePicker } from '@/components/ui/date-picker'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useConfirm } from '@/components/ui/use-confirm'
import { useToast } from '@/components/ui/toast-notification'
import { BottomSheet } from '@/components/modules/ledger/ledger-ui'
import { compactAmount } from '@/components/modules/ledger/ledger-utils'
import {
  ActionPill, EmptyPanel, Field, HeroIconButton, HeroStat, PrimaryButton, ScreenHero, SectionLabel, SoftCard,
  StatusChip, textInputClass,
} from '@/components/ui/people-kit'
import { DebtService, type DebtStrategy } from '@/services/DebtService'
import { isCard } from '@/services/AccountBalanceService'
import { TransferService } from '@/services/TransferService'
import {
  DEFAULT_CARD_APR, DebtPlanError, DebtPlanService, comparePlan, daysToDue, isCardDebt, monthlySurplus, plannerDebts,
  type PlannerDebt,
} from '@/services/DebtPlanService'

type Tab = 'debts' | 'plan'

const KINDS: Array<{ value: DebtKind; label: string; icon: React.ElementType }> = [
  { value: 'credit_card', label: 'Card', icon: CreditCard },
  { value: 'personal_loan', label: 'Personal', icon: Wallet },
  { value: 'home_loan', label: 'Home', icon: Home },
  { value: 'auto_loan', label: 'Auto', icon: Car },
  { value: 'student_loan', label: 'Education', icon: GraduationCap },
  { value: 'other', label: 'Other', icon: Landmark },
]
/** Types offered in the picker. "Other" is replaced by "New type", where people name their own. */
const PICK_KINDS = KINDS.filter(k => k.value !== 'other')
const kindIcon = (kind?: DebtKind) => KINDS.find(k => k.value === kind)?.icon ?? Landmark

const fmtDate = (value: string) =>
  new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })

const errorText = (error: unknown, fallback: string) =>
  error instanceof DebtPlanError || error instanceof Error ? error.message : fallback

/* ─────────────────────────────── Screen ─────────────────────────────── */

export function DebtPlanner() {
  const debtRows = useLiveQuery(() => db.debts.toArray()) ?? []
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const lending = useLiveQuery(() => db.lending.toArray()) ?? []
  const transactions = useLiveQuery(() => db.transactions.toArray()) ?? []
  const autoPlanIds = new Set((useLiveQuery(() => db.plannedPayments.toArray()) ?? []).filter(p => p.debtId && p.status === 'planned').map(p => p.id))
  const { showToast } = useToast()

  const [tab, setTab] = useState<Tab>('debts')
  const [strategy, setStrategy] = useState<DebtStrategy>('avalanche')
  const [extra, setExtra] = useState('')
  const [sheet, setSheet] = useState<
    | { kind: 'repay'; id: string }
    | { kind: 'pick'; id: string }
    | { kind: 'form'; id?: string }
    | { kind: 'pay'; id: string }
    | { kind: 'history'; id: string }
    | null
  >(null)
  const [deleting, setDeleting] = useState<PlannerDebt | null>(null)

  const all = useMemo(() => plannerDebts(debtRows, accounts), [debtRows, accounts])
  const active = useMemo(() => all.filter(d => d.balance > 0), [all])
  const cleared = useMemo(() => all.filter(d => d.balance <= 0 && d.source === 'debt'), [all])
  const summary = useMemo(() => DebtService.summarize(all), [all])
  const extraNum = parseFloat(extra) || 0
  const comparison = useMemo(() => comparePlan(active, extraNum, strategy), [active, extraNum, strategy])
  const other = useMemo(() => DebtService.compare(active, extraNum, strategy), [active, extraNum, strategy])
  const surplus = useMemo(() => monthlySurplus(transactions), [transactions])
  const priorityId = useMemo(() => DebtService.orderDebts(active, strategy)[0]?.id, [active, strategy])

  const importable = lending.filter(l => l.type === 'borrowed' && l.status === 'active' && !debtRows.some(d => d.lendingId === l.id)).length
  const sheetDebt = sheet && 'id' in sheet && sheet.id ? all.find(d => d.id === sheet.id) : undefined
  const debtFree = comparison.plan.finished
    ? new Date(new Date().getFullYear(), new Date().getMonth() + comparison.plan.months, 1)
    : null

  const importFromLending = async () => {
    const n = await DebtService.importFromLending()
    showToast(n > 0 ? `Imported ${n} debt${n > 1 ? 's' : ''} from Lending` : 'Nothing new to import', n > 0 ? 'success' : 'info')
  }

  const confirmDelete = async () => {
    const target = deleting
    setDeleting(null)
    if (!target || isCardDebt(target)) return
    await DebtService.delete(target.id)
    showToast(`${target.name} deleted. Payments already made stay in Transactions.`, 'success')
  }

  return (
    <div className="flex flex-col pb-6">
      <ScreenHero
        title="Loans & Dues"
        subtitle="Track loans, card bills and repayments"
        action={<HeroIconButton label="Add debt" onClick={() => setSheet({ kind: 'form' })}><Plus className="h-5 w-5" /></HeroIconButton>}
      >
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-white/70">Total remaining</p>
            <Amount value={summary.totalBalance} size="hero" className="text-white" />
            <p className="mt-1 text-[12px] text-white/70">{summary.activeCount} active{cleared.length > 0 ? ` · ${cleared.length} cleared` : ''}</p>
          </div>
          <ProgressRing value={summary.overallProgress} />
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2.5">
          <HeroStat label="Avg rate"><span className="text-[16px] font-extrabold tabular-nums">{summary.avgInterestRate.toFixed(1)}%</span></HeroStat>
          <HeroStat label="Minimums"><Amount value={summary.totalMinPayment} size="sm" className="text-white" /></HeroStat>
          <HeroStat label="Debt-free" onClick={active.length ? () => setTab('plan') : undefined}>
            <span className="text-[16px] font-extrabold">{debtFree ? debtFree.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }) : '—'}</span>
          </HeroStat>
        </div>
      </ScreenHero>

      {all.length > 0 && (
        <div className="mt-5">
          <SegmentedControl<Tab>
            ariaLabel="Debt view"
            value={tab}
            onChange={setTab}
            options={[{ value: 'debts', label: `My debts · ${all.length}` }, { value: 'plan', label: 'Payoff plan' }]}
          />
        </div>
      )}

      {/* ───────── Debts ───────── */}
      {(all.length === 0 || tab === 'debts') && (
        <div className="mt-5 space-y-3">
          {importable > 0 && (
            <button onClick={() => void importFromLending()} className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-primary/20 bg-primary/5 px-4 text-left">
              <Download className="h-5 w-5 flex-shrink-0 text-primary" />
              <span className="text-[13px] font-semibold text-primary">Import {importable} borrowed record{importable > 1 ? 's' : ''} from Lending</span>
            </button>
          )}

          {all.length === 0 ? (
            <EmptyPanel
              icon={TrendingDown}
              title="No debts tracked"
              text="Add a loan or card. PennyFlow shows the fastest way out, logs real payments, and keeps your accounts in step."
              action={<button onClick={() => setSheet({ kind: 'form' })} className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-[14px] font-bold text-primary-foreground"><Plus className="h-4 w-4" />Add a debt</button>}
            />
          ) : (
            <>
              {[...active, ...cleared].map(debt => (
                <DebtCard
                  key={debt.id}
                  debt={debt}
                  priority={debt.id === priorityId && active.length > 1}
                  auto={!!debt.reminderPlanId && autoPlanIds.has(debt.reminderPlanId)}
                  onPay={() => setSheet({ kind: 'repay', id: debt.id })}
                  onHistory={() => setSheet({ kind: 'history', id: debt.id })}
                  onEdit={() => setSheet({ kind: 'form', id: debt.id })}
                  onDelete={() => setDeleting(debt)}
                />
              ))}
              {active.some(d => d.source === 'card') && (
                <p className="px-1 text-[12px] leading-relaxed text-muted-foreground">
                  Card balances come straight from your Accounts, so they are never counted twice in net worth.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {/* ───────── Plan ───────── */}
      {all.length > 0 && tab === 'plan' && (
        <div className="mt-5 space-y-5">
          {active.length === 0 ? (
            <EmptyPanel icon={CheckCircle2} title="You are debt-free" text="Nothing left to plan. Keep an eye on new card spending." />
          ) : (
            <>
              <SoftCard className="p-4">
                <SectionLabel>Strategy</SectionLabel>
                <SegmentedControl<DebtStrategy>
                  ariaLabel="Payoff strategy"
                  value={strategy}
                  onChange={setStrategy}
                  options={[{ value: 'avalanche', label: 'Avalanche' }, { value: 'snowball', label: 'Snowball' }]}
                />
                <p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">
                  {strategy === 'avalanche'
                    ? 'Pay the highest interest rate first. Costs the least overall.'
                    : 'Pay the smallest balance first. Quick wins keep you motivated.'}
                </p>
              </SoftCard>

              <SoftCard className="p-4">
                <SectionLabel>Extra each month</SectionLabel>
                <AmountInput value={extra} onChange={setExtra} placeholder="0" className="h-14 text-[24px] font-bold" />
                <div className="mt-3 flex flex-wrap gap-2">
                  {[500, 1000, 2000, 5000].map(v => (
                    <button key={v} type="button" onClick={() => setExtra(String(v))} className={cn('h-9 rounded-full px-3.5 text-[13px] font-semibold', extraNum === v ? 'bg-primary text-primary-foreground' : 'bg-primary/10 text-primary')}>+{compactAmount(v)}</button>
                  ))}
                  {extraNum > 0 && <button type="button" onClick={() => setExtra('')} className="h-9 rounded-full bg-secondary px-3.5 text-[13px] font-semibold text-muted-foreground">Clear</button>}
                </div>
                {surplus.amount > 0 ? (
                  <button type="button" onClick={() => setExtra(String(Math.round(surplus.amount / 2 / 100) * 100))} className="mt-3 flex w-full items-start gap-2.5 rounded-2xl bg-emerald-500/10 p-3 text-left">
                    <Sparkles className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-600" />
                    <span className="text-[12.5px] leading-snug text-foreground/85">
                      You usually have <strong>{formatCurrency(surplus.amount)}</strong> left each month (last {surplus.months} month{surplus.months > 1 ? 's' : ''}). Tap to put half of it, {formatCurrency(Math.round(surplus.amount / 2 / 100) * 100)}, toward debt.
                    </span>
                  </button>
                ) : (
                  <p className="mt-3 text-[12px] text-muted-foreground">Add income and expenses in Transactions and PennyFlow will suggest what you can afford.</p>
                )}
              </SoftCard>

              <PlanResult comparison={comparison} debtFree={debtFree} extra={extraNum} />
              <PlanChart comparison={comparison} />

              {other && other.interestSaved > 0 && (
                <p className="rounded-2xl bg-secondary/60 p-3.5 text-[12.5px] leading-relaxed text-muted-foreground">
                  {other.currentIsBetter
                    ? `${strategy === 'avalanche' ? 'Avalanche' : 'Snowball'} saves ${formatCurrency(other.interestSaved)} in interest compared with ${other.otherStrategy}.`
                    : `${other.otherStrategy === 'avalanche' ? 'Avalanche' : 'Snowball'} would save ${formatCurrency(other.interestSaved)} in interest${other.monthsSaved ? ` and ${other.monthsSaved} month${other.monthsSaved > 1 ? 's' : ''}` : ''}.`}
                </p>
              )}

              {comparison.plan.finished && (
                <div>
                  <SectionLabel>Payoff order</SectionLabel>
                  <div className="space-y-2">
                    {DebtService.orderDebts(active, strategy).map((d, i) => {
                      const month = comparison.plan.payoffMonth[d.id]
                      const date = new Date(new Date().getFullYear(), new Date().getMonth() + (month ?? 0), 1)
                      return (
                        <div key={d.id} className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3.5">
                          <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-primary/10 text-[13px] font-extrabold text-primary">{i + 1}</span>
                          <div className="min-w-0 flex-1"><p className="truncate text-[14px] font-bold">{d.name}</p><p className="text-[11.5px] text-muted-foreground">{formatCurrency(d.balance)} · {d.interestRate}%</p></div>
                          <div className="text-right"><p className="text-[13px] font-bold">{date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</p><p className="text-[11px] text-muted-foreground">month {month}</p></div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <AnimatePresence>
        {sheet?.kind === 'repay' && sheetDebt && (
          <BottomSheet key="repay" title="Repay" subtitle={`${sheetDebt.name} · ${formatCurrency(sheetDebt.balance)} left`} onClose={() => setSheet(null)}>
            <div className="space-y-3 pt-2">
              <AddChoice icon={Wallet} primary title="New repayment" text={isCardDebt(sheetDebt) ? 'Pay the bill from one of your accounts.' : 'Enter the amount and pick the account it is paid from.'} onClick={() => setSheet({ kind: 'pay', id: sheetDebt.id })} />
              <AddChoice icon={ReceiptText} title="Add from existing expense" text="Use an expense already in Transactions. No interest to enter and your balance is not changed again." onClick={() => setSheet({ kind: 'pick', id: sheetDebt.id })} />
            </div>
          </BottomSheet>
        )}
        {sheet?.kind === 'pick' && sheetDebt && (
          <ExpensePicker key="pick" accountName={id => accounts.find(a => a.id === id)?.name} maxAmount={isCardDebt(sheetDebt) ? sheetDebt.balance : undefined} transactions={transactions.filter(t => !accounts.some(a => a.id === t.accountId && isCard(a)))} onClose={() => setSheet({ kind: 'repay', id: sheetDebt.id })}
            onPick={async tx => {
              try {
                if (isCardDebt(sheetDebt)) await TransferService.linkExpenseAsCardPayment(tx.id, sheetDebt.id.slice(5))
                else await DebtService.linkExpense(tx.id, sheetDebt.id)
                showToast(`Added to ${sheetDebt.name}. No money was deducted again.`, 'success')
                setSheet(null)
              } catch (error) { showToast(errorText(error, 'Could not link this expense'), 'error') }
            }} />
        )}
        {sheet?.kind === 'form' && <DebtFormSheet key={sheet.id ?? 'new'} debt={sheetDebt} onClose={() => setSheet(null)} />}
        {sheet?.kind === 'pay' && sheetDebt && <PaySheet key={sheet.id} debt={sheetDebt} onClose={() => setSheet(null)} />}
        {sheet?.kind === 'history' && sheetDebt && <HistorySheet key={sheet.id} debt={sheetDebt} onClose={() => setSheet(null)} />}
      </AnimatePresence>

      <ConfirmDialog
        isOpen={!!deleting}
        title="Delete this debt?"
        message="The debt and its payment log are removed. Payments you already made stay in Transactions, because that money really left your account."
        confirmLabel="Delete debt"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}

/* ───────────────────────────── Pieces ───────────────────────────── */

function ProgressRing({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(100, value))
  const r = 30
  const c = 2 * Math.PI * r
  return (
    <div className="relative h-[76px] w-[76px] flex-shrink-0" role="img" aria-label={`${Math.round(pct)} percent paid off`}>
      <svg viewBox="0 0 76 76" className="h-full w-full -rotate-90">
        <circle cx="38" cy="38" r={r} fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="7" />
        <circle cx="38" cy="38" r={r} fill="none" stroke="white" strokeWidth="7" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} />
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center text-white"><span className="text-[16px] font-extrabold leading-none">{Math.round(pct)}%</span><span className="text-[9px] font-semibold text-white/70">paid</span></span>
    </div>
  )
}

function DebtCard({
  debt, priority, auto, onPay, onHistory, onEdit, onDelete,
}: {
  debt: PlannerDebt
  priority: boolean
  auto?: boolean
  onPay: () => void
  onHistory: () => void
  onEdit: () => void
  onDelete: () => void
}) {
    const paid = debt.balance <= 0
  const original = debt.originalBalance || debt.balance
  const pct = original > 0 ? Math.min(100, ((original - debt.balance) / original) * 100) : 0
  const due = paid ? null : daysToDue(debt.dueDay)
  const card = debt.source === 'card'
  const hasHistory = (debt.payments?.length ?? 0) > 0

  return (
    <SoftCard className={cn('p-4', paid && 'opacity-75')}>
      <div className="flex items-start gap-3">
        <span className={cn('flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl', paid ? 'bg-emerald-500/10 text-emerald-600' : 'bg-primary/10 text-primary')}>
          {paid ? <CheckCircle2 className="h-6 w-6" /> : React.createElement(kindIcon(debt.kind), { className: 'h-6 w-6' })}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] font-bold text-foreground">{debt.name}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {priority && <StatusChip tone="good">Pay first</StatusChip>}
            {paid ? <StatusChip tone="good">Paid off</StatusChip> : <StatusChip tone="neutral">{debt.interestRate}% APR{debt.estimated ? ' (est.)' : ''}</StatusChip>}
            {debt.kindLabel && <StatusChip tone="neutral">{debt.kindLabel}</StatusChip>}
            {card && <StatusChip tone="neutral">From Accounts</StatusChip>}
            {due !== null && <StatusChip tone={due <= 3 ? 'bad' : due <= 7 ? 'warn' : 'neutral'}>{due === 0 ? 'Due today' : `Due in ${due} ${due === 1 ? 'day' : 'days'}`}</StatusChip>}
            {auto
              ? <StatusChip tone="good">Auto-pay on</StatusChip>
              : debt.reminderPlanId && <BellRing className="h-3.5 w-3.5 text-primary" aria-label="Monthly reminder on" />}
          </div>
        </div>
        <div className="flex flex-shrink-0 items-center">
          <button onClick={onEdit} aria-label={`Edit ${debt.name}`} className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground active:bg-secondary"><Pencil className="h-4 w-4" /></button>
          {!card && <button onClick={onDelete} aria-label={`Delete ${debt.name}`} className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground active:bg-secondary"><Trash2 className="h-4 w-4" /></button>}
        </div>
      </div>

      <div className="mt-4 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{paid ? 'Cleared' : 'Remaining'}</p>
          <Amount value={paid ? original : debt.balance} size="hero" className="mt-0.5 block text-foreground" />
        </div>
        {!paid && <div className="pb-1 text-right"><p className="text-[11px] text-muted-foreground">Minimum</p><Amount value={debt.minimumPayment} size="md" /></div>}
      </div>

      {!card && original > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 flex justify-between text-[12px] text-muted-foreground"><span>{formatCurrency(Math.max(0, original - debt.balance))} paid</span><span className="font-bold text-emerald-600">{Math.round(pct)}%</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-secondary"><div className={cn('h-full rounded-full', paid ? 'bg-emerald-500' : 'bg-gradient-to-r from-[#6d5efc] to-[#a78bfa]')} style={{ width: `${pct}%` }} /></div>
        </div>
      )}

      <div className="mt-3 flex gap-2">
        {!paid && <ActionPill tone="primary" onClick={onPay}><Wallet className="h-3.5 w-3.5" />Repay</ActionPill>}
        {!card && hasHistory && <ActionPill onClick={onHistory}><History className="h-3.5 w-3.5" />History</ActionPill>}
      </div>
    </SoftCard>
  )
}

function PlanResult({ comparison, debtFree, extra }: { comparison: ReturnType<typeof comparePlan>; debtFree: Date | null; extra: number }) {
  const { plan, minimumOnly, interestSaved, monthsSaved } = comparison
  const years = (months: number) => (months >= 12 ? `${Math.floor(months / 12)}y ${months % 12}m` : `${months} months`)
  return (
    <div className="hero-gradient relative isolate overflow-hidden rounded-[24px] p-5 text-white">
      <HeroStars />
      {plan.finished ? (
        <>
          <p className="text-[11px] font-semibold text-white/70">You will be debt-free in</p>
          <p className="mt-0.5 text-[30px] font-extrabold leading-tight">{debtFree?.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</p>
          <p className="text-[13px] text-white/80">{years(plan.months)} · {formatCurrency(plan.totalInterest)} total interest</p>
          <div className="mt-4 rounded-2xl bg-white/15 p-3.5 text-[12.5px] leading-relaxed backdrop-blur">
            {!minimumOnly.finished
              ? 'Paying only the minimums would never clear these debts. Your plan does.'
              : extra > 0 && interestSaved !== null && monthsSaved !== null
                ? `Versus minimums only, you save ${formatCurrency(interestSaved)} in interest and finish ${monthsSaved} month${monthsSaved === 1 ? '' : 's'} sooner.`
                : `Minimums alone take ${years(minimumOnly.months)}. Add an extra amount above to see how much faster you can finish.`}
          </div>
        </>
      ) : (
        <>
          <p className="text-[15px] font-bold">This plan does not clear your debts</p>
          <p className="mt-1 text-[13px] text-white/80">Your payments are lower than the interest being added. Increase the extra amount or the minimum payments.</p>
        </>
      )}
    </div>
  )
}

function PlanChart({ comparison }: { comparison: ReturnType<typeof comparePlan> }) {
  const { plan, minimumOnly } = comparison
  const horizon = Math.min(plan.finished ? plan.months + 6 : 60, 120, Math.max(plan.series.length - 1, minimumOnly.series.length - 1))
  const step = Math.max(1, Math.ceil(horizon / 48))
  const data = []
  for (let m = 0; m <= horizon; m += step) {
    data.push({
      month: m,
      plan: plan.series[m] ?? 0,
      minimum: minimumOnly.series[m] ?? minimumOnly.series.at(-1) ?? 0,
    })
  }
  return (
    <SoftCard className="p-4">
      <div className="mb-2 flex items-center justify-between">
        <SectionLabel>Balance over time</SectionLabel>
        <div className="flex items-center gap-3 text-[11px] font-semibold text-muted-foreground">
          <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#6d5efc]" />Your plan</span>
          <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#f87171]" />Minimums</span>
        </div>
      </div>
      <div className="h-[190px]" role="img" aria-label="Chart of remaining debt over time for your plan and for minimum payments only">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="debtPlan" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#6d5efc" stopOpacity={0.35} /><stop offset="100%" stopColor="#6d5efc" stopOpacity={0.02} /></linearGradient>
            </defs>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="month" tickFormatter={m => `${m}m`} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} />
            <YAxis tickFormatter={v => compactAmount(v)} width={52} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} axisLine={false} tickLine={false} />
            <Tooltip formatter={(v: number, name) => [formatCurrency(v), name === 'plan' ? 'Your plan' : 'Minimums only']} labelFormatter={m => `Month ${m}`} contentStyle={{ borderRadius: 12, border: '1px solid var(--border)', background: 'var(--card)' }} />
            <Area type="monotone" dataKey="minimum" stroke="#f87171" strokeWidth={2} strokeDasharray="5 4" fill="none" isAnimationActive={false} />
            <Area type="monotone" dataKey="plan" stroke="#6d5efc" strokeWidth={2.5} fill="url(#debtPlan)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </SoftCard>
  )
}

const ordinalDay = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10 > 3 ? 0 : n % 10]}`
/** The next calendar date that falls on `day` (clamped to short months). */
function nextDueDate(day: number): string {
  const now = new Date()
  const at = (offset: number) => {
    const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0).getDate()
    return new Date(now.getFullYear(), now.getMonth() + offset, Math.min(day, last))
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return localDateKey(at(0) >= today ? at(0) : at(1))
}
function TypeTile({ icon: Icon, label, on, onClick, onRemove }: { icon: React.ElementType; label: string; on: boolean; onClick: () => void; onRemove?: () => void }) {
  return (
    <div className="relative">
      <button type="button" onClick={onClick} aria-pressed={on}
        className={cn('flex h-[78px] w-full flex-col items-center justify-center gap-1.5 rounded-2xl border px-1.5 text-[12.5px] font-semibold transition-colors active:scale-[0.97]',
          on ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-secondary/40 text-muted-foreground')}>
        <span className={cn('flex h-8 w-8 items-center justify-center rounded-full', on ? 'bg-primary text-primary-foreground' : 'bg-card')}><Icon className="h-4 w-4" /></span>
        <span className="w-full truncate text-center">{label}</span>
      </button>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${label}`} className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground active:scale-90"><X className="h-3 w-3" /></button>
      )}
    </div>
  )
}
function FormHeading({ title }: { title: string }) {
  return <h3 className="mb-2 text-[13px] font-extrabold tracking-tight text-foreground">{title}</h3>
}
/* ───────────────────────── Add / edit a debt ───────────────────────── */

function DebtFormSheet({ debt, onClose }: { debt?: PlannerDebt; onClose: () => void }) {
  const { showToast } = useToast()
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const card = debt?.source === 'card'
  const [name, setName] = useState(debt?.name ?? '')
  const [kind, setKind] = useState<DebtKind>(debt?.kind ?? 'personal_loan')
  // A user-made type is stored as kind 'other' plus its own name.
  const [kindLabel, setKindLabel] = useState(debt?.kindLabel ?? '')
  const { confirm, dialog: confirmDialog } = useConfirm()
  const [addingType, setAddingType] = useState(false)
  const [newType, setNewType] = useState('')
  const [draftTypes, setDraftTypes] = useState<string[]>([])
  const allDebts = useLiveQuery(() => db.debts.toArray()) ?? []
  // Newest first: types typed in this session, then the types of the most recent debts.
  const customTypes = useMemo(() => {
    const seen = new Set<string>(); const out: Array<{ name: string; used: boolean }> = []
    for (const n of [...draftTypes].reverse()) if (!seen.has(n.toLowerCase())) { seen.add(n.toLowerCase()); out.push({ name: n, used: false }) }
    const byNewest = [...allDebts].sort((x, y) => (y.createdAt || '').localeCompare(x.createdAt || ''))
    for (const d of byNewest) { const n = d.kindLabel?.trim(); if (n && !seen.has(n.toLowerCase())) { seen.add(n.toLowerCase()); out.push({ name: n, used: true }) } }
    return out
  }, [allDebts, draftTypes])
  const typeScroll = React.useRef<HTMLDivElement>(null)
  const addType = () => {
    const n = newType.trim().replace(/\s+/g, ' ').slice(0, 20)
    if (!n) return
    const builtIn = PICK_KINDS.find(k => k.label.toLowerCase() === n.toLowerCase())
    if (builtIn) { setKind(builtIn.value); setKindLabel('') }
    else {
      const existing = customTypes.find(c => c.name.toLowerCase() === n.toLowerCase())
      if (!existing) setDraftTypes(prev => [...prev, n])
      setKind('other'); setKindLabel(existing?.name ?? n)
    }
    setNewType(''); setAddingType(false)
    requestAnimationFrame(() => typeScroll.current?.scrollTo({ top: 0, behavior: 'smooth' }))
  }
  const [balance, setBalance] = useState(debt ? String(debt.balance) : '')
  const [rate, setRate] = useState(debt ? String(debt.interestRate) : '')
  const [minimum, setMinimum] = useState(debt ? String(debt.minimumPayment) : '')
  // The user picks a date; its day of the month becomes the monthly due day.
  const [payDate, setPayDate] = useState(() => (debt?.dueDay ? nextDueDate(debt.dueDay) : ''))
  const [accountId, setAccountId] = useState(debt?.accountId ?? '')
  type PayPlan = 'off' | 'remind' | 'auto'
  const existingPlan = useLiveQuery(
    async () => (debt?.reminderPlanId ? await db.plannedPayments.get(debt.reminderPlanId) : undefined),
    [debt?.reminderPlanId],
  )
  const existingMode: PayPlan = existingPlan && existingPlan.status === 'planned' ? (existingPlan.debtId ? 'auto' : 'remind') : 'off'
  const [payPlan, setPayPlan] = useState<PayPlan | null>(null)
  const mode: PayPlan = payPlan ?? existingMode
  const [busy, setBusy] = useState(false)

  const bal = parseFloat(balance) || 0
  const rateNum = parseFloat(rate)
  const min = parseFloat(minimum) || 0
  const due = payDate ? parseInt(payDate.slice(8, 10), 10) : NaN
  const problem = card ? (!(rateNum >= 0 && rateNum <= 100) ? 'Enter the card interest rate.' : null)
    : !name.trim() ? 'Name this debt.' : !(bal > 0) ? 'Enter the balance you owe.' : !(min > 0) ? 'Enter the minimum monthly payment.'
    : isNaN(rateNum) || rateNum < 0 || rateNum > 100 ? 'Enter the interest rate (0 if none).'
    : mode !== 'off' && !(due >= 1 && due <= 31) ? 'Pick the monthly payment date.'
    : mode === 'auto' && !accountId ? 'Choose the account auto-pay should deduct from.' : null

  const save = async () => {
    if (problem) { showToast(problem, 'error'); return }
    setBusy(true)
    try {
      if (card && debt?.cardAccountId) {
        await DebtPlanService.setCardApr(debt.cardAccountId, rateNum)
      } else if (debt) {
        await db.debts.update(debt.id, {
          name: name.trim(), kind, kindLabel: kind === 'other' && kindLabel ? kindLabel : undefined, balance: bal, interestRate: rateNum, minimumPayment: min,
          dueDay: isNaN(due) ? undefined : Math.min(31, Math.max(1, due)), accountId: accountId || undefined,
          status: bal > 0 ? 'active' : 'paid',
        })
        // Rebuild the monthly plan only when something that affects it changed,
        // so saving never re-creates (and re-runs) a payment that already happened today.
        const planChanged = mode !== existingMode || (mode !== 'off' && (min !== debt.minimumPayment || (isNaN(due) ? undefined : due) !== debt.dueDay || (accountId || undefined) !== debt.accountId))
        if (planChanged) {
          const fresh = (await db.debts.get(debt.id))!
          if (fresh.reminderPlanId) await DebtPlanService.disableReminder(fresh)
          if (mode !== 'off') await DebtPlanService.enableReminder((await db.debts.get(debt.id))!, accounts[0]?.id, mode, payDate || undefined)
        }
      } else {
        const id = await DebtService.create({
          name, kind, kindLabel: kind === 'other' ? kindLabel : undefined, balance: bal, interestRate: rateNum, minimumPayment: min,
          dueDay: isNaN(due) ? undefined : Math.min(31, Math.max(1, due)), accountId: accountId || undefined,
        })
        if (mode !== 'off') await DebtPlanService.enableReminder((await db.debts.get(id))!, accounts[0]?.id, mode, payDate || undefined)
      }
      showToast('Saved', 'success')
      onClose()
    } catch (error) {
      showToast(errorText(error, 'Could not save'), 'error')
      setBusy(false)
    }
  }

  return (
    <BottomSheet title={debt ? (card ? 'Card interest rate' : 'Edit debt') : 'Add a debt'} subtitle={debt?.name ?? 'Loans, cards and anything you owe'} onClose={onClose} tall
      footer={<PrimaryButton onClick={() => void save()} busy={busy} disabled={!!problem}>{debt ? 'Save changes' : 'Add debt'}</PrimaryButton>}>
      <div className="space-y-5 pt-1">
        {confirmDialog}
        {card ? (
          <>
            <div className="rounded-2xl bg-secondary/60 p-4"><p className="text-[12px] text-muted-foreground">Amount due, from your Accounts</p><Amount value={debt!.balance} size="lg" /></div>
            <Field label="Annual interest rate (%)" hint={`Used to estimate payoff. Not set yet, so ${DEFAULT_CARD_APR}% is assumed. Check your card statement.`}>
              <input value={rate} inputMode="decimal" onChange={e => setRate(e.target.value.replace(/[^0-9.]/g, ''))} placeholder={String(DEFAULT_CARD_APR)} className={textInputClass} />
            </Field>
          </>
        ) : (
          <>
            <section>
              <FormHeading title="Monthly payment" />
              <div className="space-y-4 rounded-2xl border border-border bg-secondary/30 p-3.5">
                <SegmentedControl<PayPlan>
                  ariaLabel="Monthly payment"
                  size="sm"
                  value={mode}
                  onChange={setPayPlan}
                  options={[
                    { value: 'off', label: 'Off' },
                    { value: 'remind', label: 'Remind me' },
                    { value: 'auto', label: 'Auto-pay' },
                  ]}
                />
                <p className="text-[12px] leading-snug text-muted-foreground">
                  {mode === 'auto'
                    ? `${min > 0 ? formatCurrency(min) : 'Your monthly amount'} is deducted from ${accounts.find(a => a.id === accountId)?.name ?? 'the account below'} on the ${due >= 1 ? ordinalDay(due) : 'payment date'} of every month, and the balance goes down automatically.`
                    : mode === 'remind'
                      ? 'You get a reminder on the payment date. You log the payment yourself.'
                      : 'Nothing is scheduled. Choose Auto-pay so you never add it by hand.'}
                </p>
                <Field label={mode === 'off' ? 'Payment date' : 'First payment'}>
                  <DatePicker size="lg" value={payDate} onChange={setPayDate} placeholder={mode === 'off' ? 'Optional' : 'Pick a date'} />
                </Field>
                <Field label="Paid from">
                  <AccountSelect size="lg" value={accountId} onChange={setAccountId} placeholder={mode === 'auto' ? 'Choose an account' : 'Optional'} />
                </Field>
              </div>
            </section>
            <section>
              <FormHeading title="Debt details" />
              <div className="space-y-4">
                <Field label="Name"><input value={name} onChange={e => setName(e.target.value)} placeholder="Car loan" maxLength={50} className={textInputClass} /></Field>
                <Field label="Type">
                  {/* Two rows tall always. More types scroll inside, newest first. */}
                  <div className="relative">
                    <div ref={typeScroll} className="no-scrollbar grid max-h-[164px] grid-cols-3 content-start gap-2 overflow-y-auto overscroll-contain">
                      <button type="button" onClick={() => setAddingType(true)}
                        className="flex h-[78px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-primary/50 text-[12.5px] font-semibold text-primary active:scale-[0.97]">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10"><Plus className="h-4 w-4" /></span>
                        New type
                      </button>
                      {customTypes.map(c => (
                        <TypeTile key={c.name} icon={Tag} label={c.name} on={kind === 'other' && kindLabel.toLowerCase() === c.name.toLowerCase()}
                          onClick={() => { setKind('other'); setKindLabel(c.name) }}
                          onRemove={c.used ? undefined : async () => {
                            if (!(await confirm({ title: 'Remove this type?', message: `"${c.name}" will be removed from the list.`, confirmLabel: 'Remove' }))) return
                            setDraftTypes(prev => prev.filter(x => x !== c.name))
                            if (kindLabel === c.name) { setKind('personal_loan'); setKindLabel('') }
                          }} />
                      ))}
                      {PICK_KINDS.map(k => (
                        <TypeTile key={k.value} icon={k.icon} label={k.label} on={kind === k.value} onClick={() => { setKind(k.value); setKindLabel('') }} />
                      ))}
                    </div>
                    {customTypes.length + PICK_KINDS.length + 1 > 6 && (
                      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-6 rounded-b-2xl bg-gradient-to-t from-card/90 to-transparent" />
                    )}
                  </div>
                  {addingType && (
                    <div className="mt-3 flex items-center gap-2">
                      <input autoFocus value={newType} onChange={e => setNewType(e.target.value)} maxLength={20} placeholder="e.g. Gold loan, Business"
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addType() } if (e.key === 'Escape') { setAddingType(false); setNewType('') } }}
                        className={cn(textInputClass, 'h-11 flex-1')} />
                      <button type="button" onClick={addType} disabled={!newType.trim()} className="h-11 rounded-2xl bg-primary px-4 text-[13px] font-bold text-primary-foreground disabled:opacity-40">Add</button>
                      <button type="button" onClick={() => { setAddingType(false); setNewType('') }} aria-label="Cancel" className="flex h-11 w-11 items-center justify-center rounded-2xl bg-secondary text-muted-foreground"><X className="h-4 w-4" /></button>
                    </div>
                  )}
                </Field>
                {kind === 'credit_card' && <p className="rounded-2xl bg-primary/5 p-3 text-[12.5px] leading-snug text-foreground/80">Tip: add your card under Accounts and its dues appear here automatically. Use this entry only for a card you do not track as an account.</p>}
                <Field label="Balance you owe"><AmountInput value={balance} onChange={setBalance} placeholder="0" className="h-14 bg-secondary/60 border-border text-[24px] font-bold" /></Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Monthly amount"><AmountInput value={minimum} onChange={setMinimum} placeholder="0" className="h-12 bg-secondary/60 border-border text-[15px]" /></Field>
                  <Field label="Interest (% a year)"><input value={rate} inputMode="decimal" onChange={e => setRate(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0" className={textInputClass} /></Field>
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </BottomSheet>
  )
}

/* ───────────────────────────── Log a payment ───────────────────────────── */

function PaySheet({ debt, onClose }: { debt: PlannerDebt; onClose: () => void }) {
  const { showToast } = useToast()
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const card = debt.source === 'card'
  const payFrom = accounts.filter(a => a.type !== 'card')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(localDateKey())
  const [note, setNote] = useState('')
  const [record, setRecord] = useState(true)
  const [accountId, setAccountId] = useState(debt.accountId && payFrom.some(a => a.id === debt.accountId) ? debt.accountId : '')
  const [busy, setBusy] = useState(false)

  const value = parseFloat(amount) || 0
  const acct = accountId || payFrom[0]?.id || ''
  const source = payFrom.find(a => a.id === acct)
  const willRecord = card || (record && payFrom.length > 0 && !!acct)
  const split = !card && value > 0 ? DebtService.paymentSplit(debt, value, date) : null
  const applied = split ? split.pay : Math.min(value, debt.balance)
  const remaining = split ? split.newBalance : Math.max(0, debt.balance - applied)

  const save = async () => {
    if (!(value > 0)) { showToast('Enter a payment amount', 'error'); return }
    if (card && value > debt.balance + 0.004) { showToast('Payment cannot be more than the amount due', 'error'); return }
    if (willRecord && !acct) { showToast('Choose the account you paid from', 'error'); return }
    setBusy(true)
    try {
      if (card) await DebtPlanService.payCard(debt.cardAccountId!, acct, value)
      else await DebtService.logPayment(debt.id, value, { accountId: willRecord ? acct : undefined, date, note: note.trim() || undefined })
      showToast(`Payment of ${formatCurrency(applied)} recorded`, 'success')
      onClose()
    } catch (error) {
      showToast(errorText(error, 'Could not record the payment'), 'error')
      setBusy(false)
    }
  }

  const short = willRecord && source && source.type !== 'card' && value > 0 && source.balance < applied - 0.004
  const quick = [
    { label: `Minimum ${formatCurrency(Math.min(debt.minimumPayment, debt.balance))}`, value: Math.min(debt.minimumPayment, debt.balance), tone: 'primary' as const },
    { label: 'Pay in full', value: debt.balance, tone: 'good' as const },
  ]
  return (
    <BottomSheet title={card ? 'Pay card bill' : 'New repayment'} subtitle={debt.name} onClose={onClose}
      footer={<PrimaryButton onClick={() => void save()} busy={busy} disabled={!(value > 0)}>{value > 0 ? `${card ? 'Pay' : 'Repay'} ${formatCurrency(applied)}` : card ? 'Pay bill' : 'Repay'}</PrimaryButton>}>
      <div className="space-y-4 pt-1">
        <div className="flex items-center justify-between rounded-2xl bg-secondary/60 px-4 py-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{card ? 'Amount due' : 'Remaining'}</p>
            <Amount value={debt.balance} size="lg" className="mt-0.5 block" />
          </div>
          {debt.minimumPayment > 0 && (
            <div className="text-right">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Minimum</p>
              <p className="mt-0.5 text-[15px] font-bold tabular-nums">{formatCurrency(Math.min(debt.minimumPayment, debt.balance))}</p>
            </div>
          )}
        </div>
        <Field label="Amount">
          <AmountInput value={amount} onChange={setAmount} placeholder="0" className="h-14 text-[24px] font-bold" />
          <div className="mt-2.5 flex gap-2">
            {quick.map(q => (
              <button key={q.label} type="button" onClick={() => setAmount(String(q.value))}
                className={cn('h-9 flex-1 rounded-full px-3 text-[12.5px] font-semibold', q.tone === 'good' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-primary/10 text-primary')}>{q.label}</button>
            ))}
          </div>
        </Field>
        {(card || (record && payFrom.length > 0)) && (
          <Field label="Paid from"><AccountSelect value={acct} onChange={setAccountId} placeholder="Choose account" /></Field>
        )}
        {!card && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date"><DatePicker value={date} onChange={setDate} /></Field>
            <Field label="Note"><input value={note} onChange={e => setNote(e.target.value)} placeholder="Optional" maxLength={80} className={textInputClass} /></Field>
          </div>
        )}
        {!card && payFrom.length > 0 && (
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[13.5px] font-medium"><input type="checkbox" checked={record} onChange={e => setRecord(e.target.checked)} className="h-5 w-5 accent-primary" />Deduct from my account</label>
        )}
        {value > 0 && (
          <div className="rounded-2xl border border-primary/15 bg-primary/5 p-3.5">
            <ul className="space-y-2 text-[12.5px]">
              {willRecord && source && <Line label={source.name} value={`${formatCurrency(source.balance)} → ${formatCurrency(source.balance - applied)}`} />}
              <Line label={debt.name} value={`${formatCurrency(debt.balance)} → ${formatCurrency(remaining)}${remaining === 0 ? ' (paid off)' : ''}`} />
              {split && split.interestPortion > 0 && <Line label="Interest part" value={formatCurrency(split.interestPortion)} />}
              {willRecord && <Line label="Money out" value={card ? 'Not new spending. The purchases were already counted.' : 'Shown as debt repayment, not spending'} />}
            </ul>
            {short && <p className="mt-2.5 text-[12px] font-semibold text-negative">{source!.name} has only {formatCurrency(source!.balance)}.</p>}
          </div>
        )}
      </div>
    </BottomSheet>
  )
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex items-start gap-2 leading-snug">
      <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-500" />
      <span><span className="font-semibold text-foreground">{label}</span><span className="text-muted-foreground"> · {value}</span></span>
    </li>
  )
}

function AddChoice({ icon: Icon, title, text, onClick, primary }: { icon: React.ElementType; title: string; text: string; onClick: () => void; primary?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={cn('flex min-h-[76px] w-full items-center gap-3.5 rounded-[20px] border p-3.5 text-left', primary ? 'border-primary/25 bg-primary/10' : 'border-border bg-secondary/50')}>
      <span className={cn('flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl', primary ? 'bg-primary text-primary-foreground' : 'bg-card text-primary')}><Icon className="h-5 w-5" /></span>
      <span className="min-w-0 flex-1"><span className="block text-[14px] font-bold">{title}</span><span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">{text}</span></span>
    </button>
  )
}
function ExpensePicker({ transactions, accountName, maxAmount, onPick, onClose }: {
  transactions: Transaction[]
  accountName: (id: string) => string | undefined
  /** Expenses above this can't be linked (e.g. more than a card's due). */
  maxAmount?: number
  onPick: (tx: Transaction) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = DebtService.linkableExpenses(transactions)
    const rows = (q ? base.filter(t => `${t.description} ${t.category} ${t.amount} ${accountName(t.accountId) ?? ''}`.toLowerCase().includes(q)) : base).slice(0, 80)
    const map = new Map<string, Transaction[]>()
    for (const t of rows) map.set(t.date, [...(map.get(t.date) ?? []), t])
    return [...map.entries()]
  }, [transactions, query, accountName])
  const today = localDateKey()
  const dayLabel = (d: string) => (d === today ? 'Today' : fmtDate(d))
  return (
    <BottomSheet tall title="Choose an expense" subtitle="Tap the expense that was this repayment" onClose={onClose}>
      <div className="sticky top-0 z-10 bg-card pb-3 pt-1">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search note, category or amount" className={cn(textInputClass, 'pl-10')} />
        </div>
      </div>
      {groups.length === 0 ? (
        <div className="flex flex-col items-center py-12 text-center">
          <ReceiptText className="h-8 w-8 text-muted-foreground" />
          <p className="mt-3 text-[14px] font-bold">No matching expenses</p>
          <p className="mt-1 text-[12px] text-muted-foreground">Only regular expenses from the last 4 months can be added.</p>
        </div>
      ) : (
        <div className="space-y-4 pb-4">
          {groups.map(([date, list]) => (
            <section key={date}>
              <p className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{dayLabel(date)}</p>
              <div className="space-y-2">
                {list.map(tx => {
                  const category = getCategoryConfig(tx.category)
                  const account = accountName(tx.accountId)
                  const title = tx.description?.trim() && tx.description.trim().toLowerCase() !== tx.category.toLowerCase() ? tx.description.trim() : tx.category
                  const tooBig = maxAmount !== undefined && tx.amount > maxAmount + 0.004
                  return (
                    <button key={tx.id} type="button" disabled={tooBig} onClick={() => onPick(tx)}
                      className={cn('flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-border bg-secondary/40 px-3.5 py-3 text-left active:scale-[0.99]', tooBig && 'opacity-45')}>
                      <span className={cn('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl text-lg', category.bg)}>{category.emoji}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-semibold">{title}</span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
                          {title === tx.category ? '' : `${tx.category} · `}{account ?? 'Account'}{tooBig ? ' · More than the amount due' : ''}
                        </span>
                      </span>
                      <span className="flex-shrink-0 text-[14px] font-bold tabular-nums">{formatCurrency(tx.amount)}</span>
                    </button>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </BottomSheet>
  )
}
/* ─────────────────────────────── History ─────────────────────────────── */

function HistorySheet({ debt, onClose }: { debt: PlannerDebt; onClose: () => void }) {
  const { showToast } = useToast()
  const [removing, setRemoving] = useState<string | null>(null)
  const payments = [...(debt.payments ?? [])].reverse()
  const totalInterest = payments.reduce((s, p) => s + p.interest, 0)

  const confirm = async () => {
    const id = removing
    setRemoving(null)
    if (!id) return
    try {
      await DebtService.removePayment(debt.id, id)
      showToast('Payment removed. Your balance and account were restored.', 'success')
    } catch (error) {
      showToast(errorText(error, 'Could not remove the payment'), 'error')
    }
  }

  return (
    <BottomSheet title="Payment history" subtitle={debt.name} onClose={onClose} tall>
      <div className="grid grid-cols-2 gap-3 pt-1">
        <div className="rounded-2xl bg-secondary/60 p-3.5"><p className="text-[11px] text-muted-foreground">Paid so far</p><Amount value={payments.reduce((s, p) => s + p.amount, 0)} size="lg" /></div>
        <div className="rounded-2xl bg-secondary/60 p-3.5"><p className="text-[11px] text-muted-foreground">Of which interest</p><Amount value={totalInterest} size="lg" className="text-negative" /></div>
      </div>
      <div className="mt-4 space-y-2">
        {payments.length === 0 && <p className="py-8 text-center text-[13px] text-muted-foreground">No payments logged yet.</p>}
        {payments.map(p => (
          <div key={p.id} className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3.5">
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-bold">{formatCurrency(p.amount)}</p>
              <p className="text-[11.5px] text-muted-foreground">{fmtDate(p.date)} · {formatCurrency(p.principal)} principal · {formatCurrency(p.interest)} interest{p.note ? ` · ${p.note}` : ''}</p>
              {p.transactionId && <p className="text-[11px] text-muted-foreground">{p.linkedExpense ? 'Linked expense in Transactions' : 'In Transactions'}</p>}
            </div>
            <button onClick={() => setRemoving(p.id)} aria-label="Remove this payment" className="flex h-9 items-center gap-1 rounded-full bg-secondary px-3 text-[11.5px] font-bold text-muted-foreground"><RotateCcw className="h-3 w-3" />Undo</button>
          </div>
        ))}
      </div>
      <ConfirmDialog
        isOpen={!!removing}
        title="Undo this payment?"
        message="The balance goes back up and the account balance and transaction are reversed. If this debt came from Lending, that record is restored too."
        confirmLabel="Undo payment"
        onConfirm={() => void confirm()}
        onCancel={() => setRemoving(null)}
      />
    </BottomSheet>
  )
}

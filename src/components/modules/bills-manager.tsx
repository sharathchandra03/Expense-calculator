'use client'

/* ------------------------------------------------------------------ *
 * Bills: due dates, payments and history.
 * All money logic lives in BillService (real ledger transactions,
 * balances, undo); due/overdue rules live in lib/bill-schedule so Home,
 * More, Health and alerts agree with this screen.
 * ------------------------------------------------------------------ */

import React, { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'framer-motion'
import {
  CalendarClock, Check, ChevronRight, History, Pencil, Plus, Repeat, Search, Trash2, Undo2, X,
} from 'lucide-react'
import { db, type Bill } from '@/db/schema'
import { BackButton } from '@/components/ui/back-button'
import { AmountInput } from '@/components/ui/amount-input'
import { CategorySelect } from '@/components/ui/category-select'
import { CategoryIcon } from '@/components/ui/category-icon'
import { DatePicker } from '@/components/ui/date-picker'
import { AccountSelect } from '@/components/ui/account-select'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Amount } from '@/components/ui/amount'
import { useToast } from '@/components/ui/toast-notification'
import { useUndo } from '@/components/ui/undo-toast'
import { useConfirm } from '@/components/ui/use-confirm'
import { cn, formatCurrency } from '@/lib/utils'
import { haptic } from '@/lib/haptics'
import { localDateKey } from '@/lib/planned-payment-schedule'
import {
  billPayments, billRepeat, billState, billStateLabel, billTotals, nextDueDate,
  type BillRepeat, type BillState,
} from '@/lib/bill-schedule'
import { BillService, validateBillDraft, type BillDraft } from '@/services/BillService'

type View = 'upcoming' | 'paid' | 'all'

const REPEAT_LABEL: Record<BillRepeat, string> = { none: 'One-time', monthly: 'Monthly', yearly: 'Yearly' }
const EASE = [0.32, 0.72, 0, 1] as const

const dayLabel = (key: string, withYear = false) =>
  new Date(`${key}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) })

const STATE_TONE: Record<BillState['kind'], string> = {
  overdue: 'bg-red-500/10 text-red-600 dark:text-red-400',
  today: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  soon: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  later: 'bg-[color-mix(in_srgb,var(--primary)_9%,transparent)] text-primary',
  paid: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400',
}

export function BillsManager() {
  const { showToast } = useToast()
  const { showUndo } = useUndo()
  const { confirm, dialog } = useConfirm()
  const [view, setView] = useState<View>('upcoming')
  const [search, setSearch] = useState('')
  const [formBill, setFormBill] = useState<Bill | 'new' | null>(null)
  const [payBill, setPayBill] = useState<Bill | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)

  const bills = useLiveQuery(() => db.bills.toArray(), [])
  const accounts = useLiveQuery(() => db.accounts.toArray(), [])
  const safeBills = useMemo(() => bills ?? [], [bills])
  const accountName = (id: string) => (accounts ?? []).find(a => a.id === id)?.name ?? 'Deleted account'
  const today = localDateKey()
  const totals = useMemo(() => billTotals(safeBills, today), [safeBills, today])
  const detail = detailId ? safeBills.find(b => b.id === detailId) ?? null : null

  const q = search.trim().toLowerCase()
  const matches = (b: Bill) => !q || b.title.toLowerCase().includes(q) || b.category.toLowerCase().includes(q)

  const upcoming = useMemo(() => safeBills.filter(b => !b.isPaid && matches(b)).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [safeBills, q])
  const groups = useMemo(() => {
    const out: { key: string; title: string; bills: Bill[] }[] = [
      { key: 'overdue', title: 'Overdue', bills: [] },
      { key: 'week', title: 'Due this week', bills: [] },
      { key: 'later', title: 'Later', bills: [] },
    ]
    for (const b of upcoming) {
      const k = billState(b, today).kind
      out[k === 'overdue' ? 0 : k === 'later' ? 2 : 1].bills.push(b)
    }
    return out.filter(g => g.bills.length)
  }, [upcoming, today])
  const payments = useMemo(() => safeBills
    .filter(matches)
    .flatMap(b => billPayments(b).map(p => ({ bill: b, payment: p })))
    .sort((a, b) => (b.payment.paidAt || b.payment.paidOn).localeCompare(a.payment.paidAt || a.payment.paidOn)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [safeBills, q])
  const allSorted = useMemo(() => safeBills.filter(matches).sort((a, b) => Number(a.isPaid) - Number(b.isPaid) || a.dueDate.localeCompare(b.dueDate)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [safeBills, q])

  const startPay = (bill: Bill) => { haptic(8); setPayBill(bill) }

  const undoPayment = async (bill: Bill, transactionId: string) => {
    const latest = billPayments(bill).at(-1)?.transactionId === transactionId
    const ok = await confirm({
      title: 'Undo this payment?',
      message: latest
        ? `The expense is removed from Transactions, the money goes back to the account and ${bill.title} is due again.`
        : 'The expense is removed from Transactions and the money goes back to the account. The bill\'s due date stays as it is.',
      confirmLabel: 'Undo payment',
      variant: 'warning',
    })
    if (!ok) return
    try {
      await BillService.undoPayment(bill.id, transactionId)
      showToast('Payment undone. Balance restored.', 'success')
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not undo the payment', 'error')
    }
  }

  const removeBill = async (bill: Bill) => {
    const count = billPayments(bill).length
    const ok = await confirm({
      title: `Delete ${bill.title}?`,
      message: count
        ? `Its ${count} past payment${count === 1 ? '' : 's'} stay in Transactions as normal expenses. You can undo this.`
        : 'You can undo this.',
      confirmLabel: 'Delete bill',
    })
    if (!ok) return
    try {
      const snapshot = await BillService.remove(bill.id)
      setDetailId(null)
      if (snapshot) showUndo(`"${bill.title}" deleted`, () => BillService.restore(snapshot))
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not delete the bill', 'error')
    }
  }

  const loading = bills === undefined

  return (
    <div className="flex flex-col space-y-5 pb-2">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <BackButton />
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-foreground">Bills</h1>
            <p className="mt-0.5 text-[13px] text-muted-foreground">Due dates and payments</p>
          </div>
        </div>
        <button
          onClick={() => setFormBill('new')}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_10px_22px_-10px_rgba(109,94,252,0.9)] active:scale-95 transition-transform"
          aria-label="Add bill"
        >
          <Plus className="h-5 w-5" strokeWidth={2.4} />
        </button>
      </div>

      {/* Summary */}
      <section aria-label="Bills summary" className="pf-ink relative overflow-hidden rounded-[26px] p-5">
        <span className="pf-ink-glow pointer-events-none absolute -right-12 -top-14 h-44 w-44 rounded-full" aria-hidden="true" />
        <div className="relative flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-white/60">Due this month</p>
            <Amount value={totals.dueThisMonthAmount} size="hero" className="mt-1 block !text-[32px] font-extrabold tracking-[-0.03em] text-[#f6d889]" />
            <p className="mt-1 text-[12px] text-white/65">
              {totals.dueThisMonthCount ? `${totals.dueThisMonthCount} bill${totals.dueThisMonthCount === 1 ? '' : 's'} to pay` : 'Nothing left to pay this month'}
            </p>
          </div>
          <span className="pf-gold-tile flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[14px]">
            <CalendarClock className="h-5 w-5" strokeWidth={1.8} />
          </span>
        </div>
        {totals.overdueCount > 0 && (
          <p className="relative mt-3 inline-flex items-center gap-1.5 rounded-full bg-red-500/20 px-3 py-1 text-[11.5px] font-semibold text-red-200">
            <span className="h-1.5 w-1.5 rounded-full bg-red-300" aria-hidden="true" />
            {totals.overdueCount} overdue · {formatCurrency(totals.overdueAmount)}
          </p>
        )}
        <div className="relative mt-4 grid grid-cols-3 gap-2">
          <SummaryTile label="Unpaid" value={formatCurrency(totals.unpaidAmount)} sub={`${totals.unpaidCount} bill${totals.unpaidCount === 1 ? '' : 's'}`} />
          <SummaryTile label="Paid" value={formatCurrency(totals.paidThisMonth)} sub="This month" tone="good" />
          <SummaryTile
            label="Next due"
            value={totals.nextDue ? dayLabel(totals.nextDue.bill.dueDate) : '—'}
            sub={totals.nextDue?.bill.title}
          />
        </div>
      </section>

      {/* Controls */}
      <div className="space-y-3">
        <SegmentedControl
          value={view}
          onChange={setView}
          ariaLabel="Show bills"
          options={[
            { value: 'upcoming', label: `To pay${totals.unpaidCount ? ` · ${totals.unpaidCount}` : ''}` },
            { value: 'paid', label: 'Payments' },
            { value: 'all', label: 'All bills' },
          ]}
        />
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search bills"
            aria-label="Search bills"
            className="h-11 w-full rounded-2xl border border-border/70 bg-card pl-10 pr-4 text-[14px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </label>
      </div>

      {/* Lists */}
      {loading ? (
        <div className="space-y-2.5">{[0, 1, 2].map(i => <div key={i} className="skeleton-shimmer h-[72px] rounded-[20px]" />)}</div>
      ) : view === 'upcoming' ? (
        groups.length ? groups.map(g => (
          <section key={g.key} className="space-y-2" aria-label={g.title}>
            <h2 className="flex items-center justify-between px-1 text-[13px] font-bold text-foreground">
              {g.title}
              <span className="text-[11px] font-semibold text-muted-foreground">{formatCurrency(g.bills.reduce((s, b) => s + b.amount, 0))}</span>
            </h2>
            <div className="space-y-2">
              {g.bills.map(b => (
                <BillRow key={b.id} bill={b} state={billState(b, today)} onOpen={() => setDetailId(b.id)} onPay={() => startPay(b)} />
              ))}
            </div>
          </section>
        )) : (
          <EmptyState
            title={q ? 'No bills match your search' : safeBills.length ? 'All bills are paid' : 'No bills yet'}
            text={q ? 'Try another name or category.' : safeBills.length ? 'New due dates appear here automatically.' : 'Add rent, power, phone or insurance to get reminders before they are due.'}
            action={!q && !safeBills.length ? () => setFormBill('new') : undefined}
          />
        )
      ) : view === 'paid' ? (
        payments.length ? (
          <div className="pf-tray rounded-[24px] p-1.5">
            <ul className="pf-tray-core divide-y divide-border/60 overflow-hidden rounded-[19px]">
              {payments.map(({ bill, payment }) => (
                <li key={payment.transactionId} className="flex items-center gap-3 px-3.5 py-3">
                  <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[12px] bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                    <Check className="h-4 w-4" strokeWidth={2.4} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-semibold text-foreground">{bill.title}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      Paid {dayLabel(payment.paidOn, true)} · {accountName(payment.accountId)}
                      {payment.paidOn > payment.dueDate ? ' · late' : ''}
                    </p>
                  </div>
                  <div className="flex flex-shrink-0 items-center gap-1">
                    <Amount value={payment.amount} size="sm" className="text-foreground" />
                    <button
                      onClick={() => void undoPayment(bill, payment.transactionId)}
                      aria-label={`Undo payment for ${bill.title}`}
                      className="flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground active:bg-accent"
                    >
                      <Undo2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <EmptyState title="No payments yet" text="When you pay a bill it is saved here and added to Transactions." />
        )
      ) : (
        allSorted.length ? (
          <div className="space-y-2">
            {allSorted.map(b => (
              <BillRow key={b.id} bill={b} state={billState(b, today)} onOpen={() => setDetailId(b.id)} onPay={() => startPay(b)} />
            ))}
          </div>
        ) : (
          <EmptyState title={q ? 'No bills match your search' : 'No bills yet'} text="Add a bill with the + button." action={!q ? () => setFormBill('new') : undefined} />
        )
      )}

      <AnimatePresence>
        {formBill && (
          <BillFormSheet
            key="form"
            bill={formBill === 'new' ? null : formBill}
            onClose={() => setFormBill(null)}
            onSaved={(msg) => { setFormBill(null); showToast(msg, 'success') }}
          />
        )}
        {payBill && (
          <PaySheet
            key="pay"
            bill={payBill}
            onClose={() => setPayBill(null)}
            onPaid={(msg) => { setPayBill(null); showToast(msg, 'success') }}
          />
        )}
        {detail && !formBill && !payBill && (
          <DetailSheet
            key="detail"
            bill={detail}
            today={today}
            accountName={accountName}
            onClose={() => setDetailId(null)}
            onPay={() => startPay(detail)}
            onEdit={() => setFormBill(detail)}
            onDelete={() => void removeBill(detail)}
            onUndo={(txId) => void undoPayment(detail, txId)}
          />
        )}
      </AnimatePresence>
      {dialog}
    </div>
  )
}

/* ─────────────────────────── Pieces ─────────────────────────── */

function SummaryTile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' }) {
  return (
    <div className="min-w-0 rounded-2xl bg-white/[0.07] px-3 py-2.5 ring-1 ring-inset ring-white/10">
      <p className="truncate text-[9.5px] font-semibold uppercase tracking-[0.12em] text-white/55">{label}</p>
      <p className={cn('mt-1 truncate text-[13.5px] font-bold tabular-nums', tone === 'good' ? 'text-emerald-300' : 'text-white')}>{value}</p>
      {sub && <p className="truncate text-[10px] text-white/50">{sub}</p>}
    </div>
  )
}

function BillRow({ bill, state, onOpen, onPay }: { bill: Bill; state: BillState; onOpen: () => void; onPay: () => void }) {
  const repeat = billRepeat(bill)
  return (
    <div
      className={cn(
        'pf-soft-tile flex items-center gap-3 rounded-[20px] p-3 transition-transform duration-300',
        state.kind === 'overdue' && 'ring-1 ring-inset ring-red-500/25',
      )}
    >
      <button onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`${bill.title}, ${billStateLabel(state)}`}>
        <CategoryIcon name={bill.category} type="expense" size={42} iconSize={19} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[14px] font-semibold text-foreground">{bill.title}</span>
            {repeat !== 'none' && <Repeat className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" aria-label={REPEAT_LABEL[repeat]} />}
          </span>
          <span className="mt-1 flex items-center gap-1.5">
            <span className={cn('rounded-full px-2 py-0.5 text-[10.5px] font-semibold', STATE_TONE[state.kind])}>{billStateLabel(state)}</span>
            <span className="truncate text-[11px] text-muted-foreground">{dayLabel(bill.dueDate)}</span>
          </span>
        </span>
      </button>
      <div className="flex flex-shrink-0 flex-col items-end gap-1.5">
        <Amount value={bill.amount} size="sm" className="font-bold text-foreground" />
        {bill.isPaid ? (
          <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400"><Check className="h-3.5 w-3.5" /> Paid</span>
        ) : (
          <button
            onClick={onPay}
            className="min-h-8 rounded-full bg-primary px-3.5 text-[12px] font-bold text-primary-foreground shadow-[0_6px_14px_-8px_rgba(109,94,252,0.9)] active:scale-95 transition-transform"
          >
            Pay
          </button>
        )}
      </div>
    </div>
  )
}

function EmptyState({ title, text, action }: { title: string; text: string; action?: () => void }) {
  return (
    <div className="pf-tray rounded-[24px] p-1.5">
      <div className="pf-tray-core flex flex-col items-center rounded-[19px] px-6 py-9 text-center">
        <span className="pf-line-tile flex h-12 w-12 items-center justify-center rounded-2xl"><CalendarClock className="h-5 w-5" strokeWidth={1.7} /></span>
        <p className="mt-3 text-[14px] font-bold text-foreground">{title}</p>
        <p className="mt-1 max-w-[260px] text-[12px] leading-relaxed text-muted-foreground">{text}</p>
        {action && (
          <button onClick={action} className="mt-4 flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 text-[13px] font-bold text-primary-foreground">
            <Plus className="h-4 w-4" /> Add a bill
          </button>
        )}
      </div>
    </div>
  )
}

/** Shared bottom sheet chrome. */
function Sheet({ title, subtitle, onClose, children, footer }: {
  title: string; subtitle?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode
}) {
  return (
    <>
      <motion.button
        type="button"
        aria-label="Close"
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-[9000] bg-black/55"
        onClick={onClose}
      />
      <motion.section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
        transition={{ duration: 0.42, ease: EASE }}
        className="fixed inset-x-0 bottom-0 z-[9001] flex max-h-[88vh] flex-col rounded-t-[28px] bg-card shadow-2xl sm:left-1/2 sm:max-w-md sm:-translate-x-1/2"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border" />
        <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-3">
          <div className="min-w-0">
            <h2 className="truncate text-[18px] font-bold text-foreground">{title}</h2>
            {subtitle && <p className="mt-0.5 text-[12px] text-muted-foreground">{subtitle}</p>}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-secondary"><X className="h-4 w-4" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
        {footer && <div className="shrink-0 border-t border-border/70 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </motion.section>
    </>
  )
}

const fieldLabel = 'mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground'

function BillFormSheet({ bill, onClose, onSaved }: { bill: Bill | null; onClose: () => void; onSaved: (message: string) => void }) {
  const [title, setTitle] = useState(bill?.title ?? '')
  const [amount, setAmount] = useState(bill ? String(bill.amount) : '')
  const [dueDate, setDueDate] = useState(bill?.dueDate ?? localDateKey())
  const [category, setCategory] = useState(bill?.category ?? 'Utilities')
  const [repeat, setRepeat] = useState<BillRepeat>(bill ? billRepeat(bill) : 'monthly')
  const [accountId, setAccountId] = useState(bill?.accountId ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    const draft: BillDraft = { title, amount: Number(amount), dueDate, category, repeat, accountId: accountId || undefined }
    const problem = validateBillDraft(draft)
    if (problem) { setError(problem); return }
    setBusy(true)
    try {
      if (bill) await BillService.update(bill.id, draft)
      else await BillService.create(draft)
      onSaved(bill ? 'Bill updated' : 'Bill added. You will get a reminder before it is due.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the bill')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      title={bill ? 'Edit bill' : 'New bill'}
      subtitle={bill && billPayments(bill).length ? 'Past payments keep the amount they were paid at.' : undefined}
      onClose={onClose}
      footer={
        <button onClick={() => void save()} disabled={busy} className="flex h-12 w-full items-center justify-center rounded-2xl bg-primary text-[15px] font-bold text-primary-foreground disabled:opacity-60">
          {busy ? 'Saving…' : bill ? 'Save changes' : 'Add bill'}
        </button>
      }
    >
      <div className="space-y-4 pt-2">
        <div>
          <label className={fieldLabel} htmlFor="bill-title">Name</label>
          <input
            id="bill-title"
            value={title}
            maxLength={80}
            onChange={e => setTitle(e.target.value)}
            placeholder="e.g. Electricity, Rent, Phone"
            className="h-12 w-full rounded-2xl border border-border/70 bg-background px-4 text-[15px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className={fieldLabel}>Amount</span>
            <AmountInput value={amount} onChange={setAmount} placeholder="0" />
          </div>
          <div>
            <span className={fieldLabel}>{repeat === 'none' ? 'Due date' : 'Next due'}</span>
            <DatePicker value={dueDate} onChange={setDueDate} />
          </div>
        </div>
        <div>
          <span className={fieldLabel}>Repeats</span>
          <SegmentedControl
            value={repeat}
            onChange={setRepeat}
            ariaLabel="How often"
            options={[{ value: 'none', label: 'One-time' }, { value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' }]}
          />
        </div>
        <div>
          <span className={fieldLabel}>Category</span>
          <CategorySelect type="bill" value={category} onChange={setCategory} placeholder="Choose a category" />
        </div>
        <div>
          <span className={fieldLabel}>Usually paid from (optional)</span>
          <AccountSelect value={accountId} onChange={setAccountId} placeholder="Choose when paying" />
        </div>
        {error && <p role="alert" className="text-[12.5px] font-medium text-destructive">{error}</p>}
      </div>
    </Sheet>
  )
}

function PaySheet({ bill, onClose, onPaid }: { bill: Bill; onClose: () => void; onPaid: (message: string) => void }) {
  const accounts = useLiveQuery(() => db.accounts.toArray(), [])
  const fallback = (accounts ?? []).find(a => a.id === bill.accountId)
    ?? (accounts ?? []).find(a => a.type === 'bank')
    ?? (accounts ?? []).find(a => a.type === 'cash')
    ?? (accounts ?? [])[0]
  const [picked, setPicked] = useState('')
  const accountId = picked || fallback?.id || ''
  const [paidOn, setPaidOn] = useState(localDateKey())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const next = nextDueDate(bill)
  const account = (accounts ?? []).find(a => a.id === accountId)

  const pay = async () => {
    if (!accountId) { setError('Choose the account that paid this bill.'); return }
    setBusy(true)
    try {
      const res = await BillService.pay(bill.id, accountId, paidOn)
      haptic(14)
      onPaid(res.nextDue
        ? `Paid. Added to Transactions. Next due ${dayLabel(res.nextDue, true)}.`
        : 'Paid. Added to Transactions.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record the payment')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      title={`Pay ${bill.title}`}
      subtitle={billStateLabel(billState(bill, localDateKey()))}
      onClose={() => !busy && onClose()}
      footer={
        <button onClick={() => void pay()} disabled={busy || !accountId} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-[15px] font-bold text-primary-foreground disabled:opacity-60">
          {busy ? 'Recording…' : <>Pay {formatCurrency(bill.amount)}</>}
        </button>
      }
    >
      <div className="space-y-4 pt-2">
        <div className="pf-tray rounded-[22px] p-1.5">
          <div className="pf-tray-core rounded-[17px] px-4 py-3.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Amount</p>
            <Amount value={bill.amount} size="lg" className="mt-0.5 block font-extrabold text-foreground" />
          </div>
        </div>
        <div>
          <span className={fieldLabel}>Paid from</span>
          <AccountSelect value={accountId} onChange={setPicked} placeholder="Choose account" />
        </div>
        <div>
          <span className={fieldLabel}>Paid on</span>
          <DatePicker value={paidOn} onChange={setPaidOn} />
        </div>
        <ul className="space-y-1.5 rounded-2xl bg-secondary/60 px-4 py-3 text-[12px] text-muted-foreground">
          <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-emerald-600" />An expense of {formatCurrency(bill.amount)} is added to Transactions.</li>
          <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-emerald-600" />{account ? `${account.name} goes down by ${formatCurrency(bill.amount)}.` : 'The chosen account goes down by this amount.'}</li>
          <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-emerald-600" />{next ? `Next due date moves to ${dayLabel(next, true)}.` : 'The bill is marked as paid.'}</li>
        </ul>
        {error && <p role="alert" className="text-[12.5px] font-medium text-destructive">{error}</p>}
      </div>
    </Sheet>
  )
}

function DetailSheet({ bill, today, accountName, onClose, onPay, onEdit, onDelete, onUndo }: {
  bill: Bill; today: string; accountName: (id: string) => string
  onClose: () => void; onPay: () => void; onEdit: () => void; onDelete: () => void; onUndo: (transactionId: string) => void
}) {
  const state = billState(bill, today)
  const history = [...billPayments(bill)].reverse()
  const repeat = billRepeat(bill)
  return (
    <Sheet
      title={bill.title}
      subtitle={`${REPEAT_LABEL[repeat]} · ${bill.category}`}
      onClose={onClose}
      footer={!bill.isPaid ? (
        <button onClick={onPay} className="flex h-12 w-full items-center justify-center rounded-2xl bg-primary text-[15px] font-bold text-primary-foreground">
          Pay {formatCurrency(bill.amount)}
        </button>
      ) : undefined}
    >
      <div className="space-y-4 pt-2">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-2xl bg-secondary/60 px-3.5 py-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">Amount</p>
            <Amount value={bill.amount} size="md" className="mt-0.5 block font-bold text-foreground" />
          </div>
          <div className="rounded-2xl bg-secondary/60 px-3.5 py-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">{bill.isPaid ? 'Status' : 'Due'}</p>
            <p className="mt-0.5 text-[14px] font-bold text-foreground">{bill.isPaid ? 'Paid' : dayLabel(bill.dueDate, true)}</p>
            <span className={cn('mt-1 inline-block rounded-full px-2 py-0.5 text-[10.5px] font-semibold', STATE_TONE[state.kind])}>{billStateLabel(state)}</span>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={onEdit} className="flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-border/70 text-[13px] font-semibold text-foreground active:bg-accent">
            <Pencil className="h-4 w-4" /> Edit
          </button>
          <button onClick={onDelete} className="flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-red-500/25 text-[13px] font-semibold text-red-600 active:bg-red-500/5">
            <Trash2 className="h-4 w-4" /> Delete
          </button>
        </div>
        <section aria-label="Payment history">
          <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-foreground"><History className="h-4 w-4 text-primary" /> Payment history</h3>
          {history.length ? (
            <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60">
              {history.map((p, i) => (
                <li key={p.transactionId} className="flex items-center gap-3 px-3.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-foreground">
                      {dayLabel(p.paidOn, true)}
                      {p.paidOn > p.dueDate && <span className="ml-1.5 rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">late</span>}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">For {dayLabel(p.dueDate, true)} · {accountName(p.accountId)}</p>
                  </div>
                  <Amount value={p.amount} size="sm" className="text-foreground" />
                  <button
                    onClick={() => onUndo(p.transactionId)}
                    aria-label={i === 0 ? 'Undo latest payment' : 'Undo this payment'}
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground active:bg-accent"
                  >
                    <Undo2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-2xl bg-secondary/50 px-4 py-3 text-[12px] text-muted-foreground">No payments yet. Paying adds an expense to Transactions.</p>
          )}
        </section>
        {repeat !== 'none' && (
          <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <ChevronRight className="h-3.5 w-3.5" /> After paying, the next due date is {dayLabel(nextDueDate(bill) ?? bill.dueDate, true)}.
          </p>
        )}
      </div>
    </Sheet>
  )
}

'use client'

import React, { useMemo, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { useLiveQuery } from 'dexie-react-hooks'
import { CheckCircle2, History, Pencil, Plus, Trash2, Handshake, AlertTriangle, Search } from 'lucide-react'
import { db, generateUUID, type Lending } from '@/db/schema'
import { cn, formatCurrency } from '@/lib/utils'
import { localDateKey } from '@/lib/planned-payment-schedule'
import { AmountInput } from '@/components/ui/amount-input'
import { Amount } from '@/components/ui/amount'
import { AccountSelect } from '@/components/ui/account-select'
import { DatePicker } from '@/components/ui/date-picker'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast-notification'
import { useUndo } from '@/components/ui/undo-toast'
import { BottomSheet } from '@/components/modules/ledger/ledger-ui'
import { LendingHistorySheet } from '@/components/modules/lending-history-sheet'
import {
  ActionPill, EmptyPanel, Field, HeroIconButton, HeroStat, PersonAvatar, PrimaryButton, ScreenHero,
  SoftCard, StatusChip, textInputClass,
} from '@/components/ui/people-kit'
import { LendingService } from '@/services/LendingService'
import { SmartDefaultsService } from '@/services/SmartDefaultsService'

type Filter = 'all' | 'lent' | 'borrowed'
type InterestType = Lending['interestType']

/** Pick a sensible default account: last used, else bank, else cash, else the first one. */
function useDefaultAccount() {
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const defaultId = useMemo(() => {
    const last = SmartDefaultsService.getLastUsedAccount()
    return (last && accounts.find(a => a.id === last)?.id)
      || accounts.find(a => a.type === 'bank')?.id
      || accounts.find(a => a.type === 'cash')?.id
      || accounts[0]?.id
      || ''
  }, [accounts])
  return { accounts, defaultId }
}

const daysUntil = (due: string) => {
  const today = new Date(`${localDateKey()}T00:00:00`).getTime()
  const target = new Date(`${due.slice(0, 10)}T00:00:00`).getTime()
  return Math.round((target - today) / 86_400_000)
}

const fmtDate = (value: string) =>
  new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })

/** Explains where a recorded payment will show up, before the user commits. */
function Impact({ lines }: { lines: { label: string; value: string }[] }) {
  return (
    <div className="rounded-2xl border border-primary/15 bg-primary/5 p-3.5">
      <p className="mb-2 text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">When you save, this updates</p>
      <ul className="space-y-2">
        {lines.map(line => (
          <li key={line.label} className="flex items-start gap-2 text-[12.5px] leading-snug">
            <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0 text-emerald-500" />
            <span><span className="font-semibold text-foreground">{line.label}</span><span className="text-muted-foreground"> · {line.value}</span></span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function LendingDashboard() {
  const lending = useLiveQuery(() => db.lending.toArray()) ?? []
  const { showToast } = useToast()
  const { showUndo } = useUndo()

  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [sheet, setSheet] = useState<
    | { kind: 'record'; id?: string }
    | { kind: 'payment'; id: string }
    | { kind: 'settle'; id: string }
    | null
  >(null)
  const [historyId, setHistoryId] = useState<string | null>(null)
  const [historyJustRecorded, setHistoryJustRecorded] = useState(false)
  const [deleting, setDeleting] = useState<Lending | null>(null)

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return lending
      .filter(l => filter === 'all' || l.type === filter)
      .filter(l => !q || `${l.contactName} ${l.description ?? ''}`.toLowerCase().includes(q))
      .map(l => {
        const active = l.status === 'active'
        const accrued = LendingService.accruedInterest(l)
        const days = active && l.expectedRepaymentDate ? daysUntil(l.expectedRepaymentDate) : null
        return { record: l, active, accrued, days, overdue: days !== null && days < 0 }
      })
      .sort((a, b) =>
        Number(b.active) - Number(a.active)
        || Number(b.overdue) - Number(a.overdue)
        || (a.days ?? 9e9) - (b.days ?? 9e9)
        || b.record.createdAt.localeCompare(a.record.createdAt))
  }, [lending, filter, search])

  // Totals count only money still outstanding (settled records no longer count).
  const totals = useMemo(() => {
    const active = lending.filter(l => l.status === 'active')
    const lent = active.filter(l => l.type === 'lent')
    const borrowed = active.filter(l => l.type === 'borrowed')
    const sum = (list: Lending[]) => list.reduce((s, l) => s + (Number(l.amount) || 0), 0)
    const interest = (list: Lending[]) => list.reduce((s, l) => s + LendingService.accruedInterest(l), 0)
    return {
      owedToYou: sum(lent),
      youOwe: sum(borrowed),
      interestEarned: interest(lent),
      interestOwed: interest(borrowed),
      overdue: active.filter(l => l.expectedRepaymentDate && daysUntil(l.expectedRepaymentDate) < 0).length,
    }
  }, [lending])

  const sheetRecord = sheet && 'id' in sheet && sheet.id ? lending.find(l => l.id === sheet.id) : undefined

  const confirmDelete = async () => {
    const target = deleting
    setDeleting(null)
    if (!target) return
    try {
      const reversed = await LendingService.removeRecord(target.id)
      showToast(reversed > 0 ? `${target.contactName} deleted and ${reversed} transaction${reversed === 1 ? '' : 's'} reversed` : `${target.contactName} deleted`, 'success')
    } catch {
      showToast('Could not delete this record', 'error')
    }
  }

  return (
    <div className="flex flex-col pb-6">
      <ScreenHero
        title="Lending"
        subtitle="Money you lent and money you borrowed"
        action={<HeroIconButton label="Add record" onClick={() => setSheet({ kind: 'record' })}><Plus className="h-5 w-5" /></HeroIconButton>}
      >
        <div className="grid grid-cols-2 gap-3">
          <HeroStat label="Owed to you">
            <Amount value={totals.owedToYou} size="lg" className="text-white" />
            {totals.interestEarned > 0 && <p className="mt-0.5 text-[11px] font-medium text-white/70">+ {formatCurrency(totals.interestEarned)} interest</p>}
          </HeroStat>
          <HeroStat label="You owe">
            <Amount value={totals.youOwe} size="lg" className="text-white" />
            {totals.interestOwed > 0 && <p className="mt-0.5 text-[11px] font-medium text-white/70">+ {formatCurrency(totals.interestOwed)} interest</p>}
          </HeroStat>
        </div>
        {totals.overdue > 0 && (
          <p className="mt-3 flex items-center gap-1.5 text-[12.5px] font-semibold text-white">
            <AlertTriangle className="h-4 w-4" /> {totals.overdue} {totals.overdue === 1 ? 'payment is' : 'payments are'} overdue
          </p>
        )}
      </ScreenHero>

      <div className="mt-5 space-y-3">
        <SegmentedControl<Filter>
          ariaLabel="Filter lending"
          value={filter}
          onChange={setFilter}
          options={[{ value: 'all', label: 'All' }, { value: 'lent', label: 'Lent' }, { value: 'borrowed', label: 'Borrowed' }]}
        />
        {lending.length > 3 && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name or note" aria-label="Search lending"
              className="h-12 w-full rounded-2xl border border-border bg-card pl-11 pr-4 text-[14.5px] placeholder:text-muted-foreground/60 focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20" />
          </div>
        )}
      </div>

      <div className="mt-4 space-y-3">
        {rows.length === 0 ? (
          <EmptyPanel
            icon={Handshake}
            title={lending.length === 0 ? 'No lending records yet' : 'Nothing matches'}
            text={lending.length === 0 ? 'Track money you lent or borrowed, with interest, repayments and a full history for each person.' : 'Try another filter or search.'}
            action={lending.length === 0 ? (
              <button onClick={() => setSheet({ kind: 'record' })} className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-[14px] font-bold text-primary-foreground"><Plus className="h-4 w-4" />Add a record</button>
            ) : undefined}
          />
        ) : rows.map(({ record, active, accrued, days, overdue }) => {
          const summary = LendingService.summarize(record)
          const lent = record.type === 'lent'
          const hasInterest = record.interestType !== 'none' && record.interestRate > 0
          return (
            <SoftCard key={record.id} className={cn('p-4', !active && 'opacity-75')}>
              <div className="flex items-start gap-3">
                <PersonAvatar name={record.contactName} size={44} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[16px] font-bold text-foreground">{record.contactName}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <StatusChip tone={lent ? 'good' : 'warn'}>{lent ? 'Lent' : 'Borrowed'}</StatusChip>
                    {!active && <StatusChip tone="good">Settled</StatusChip>}
                    {overdue && <StatusChip tone="bad">{Math.abs(days!)} {Math.abs(days!) === 1 ? 'day' : 'days'} overdue</StatusChip>}
                    {active && days !== null && !overdue && <StatusChip tone={days <= 7 ? 'warn' : 'neutral'}>{days === 0 ? 'Due today' : `Due in ${days} ${days === 1 ? 'day' : 'days'}`}</StatusChip>}
                  </div>
                </div>
                <div className="flex flex-shrink-0 items-center">
                  <button onClick={() => setSheet({ kind: 'record', id: record.id })} aria-label={`Edit ${record.contactName}`} className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground active:bg-secondary"><Pencil className="h-4 w-4" /></button>
                  <button onClick={() => setDeleting(record)} aria-label={`Delete ${record.contactName}`} className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground active:bg-secondary"><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>

              <div className="mt-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  {active ? (lent ? 'Still owes you' : 'You still owe') : 'Original amount'}
                </p>
                <Amount value={active ? record.amount : summary.total} size="hero" className="mt-0.5 block text-foreground" />
                <p className="mt-1 text-[12.5px] text-muted-foreground">
                  {hasInterest
                    ? <>{record.interestRate}% {record.interestType} · accrued <span className="font-semibold text-emerald-600 dark:text-emerald-400">{formatCurrency(accrued)}</span>
                        {active && accrued > 0 && <> · total <span className="font-semibold text-foreground">{formatCurrency(record.amount + accrued)}</span></>}</>
                    : 'No interest'}
                </p>
              </div>

              {summary.repaid > 0 && (
                <div className="mt-3">
                  <div className="mb-1.5 flex items-center justify-between text-[12px]">
                    <span className="text-muted-foreground">{lent ? 'Received' : 'Paid'} <span className="font-semibold text-foreground">{formatCurrency(summary.repaid)}</span> of {formatCurrency(summary.total)}</span>
                    <span className="font-bold text-emerald-600">{Math.round(summary.progress)}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${summary.progress}%` }} /></div>
                </div>
              )}

              <p className="mt-3 text-[12px] text-muted-foreground">
                {record.expectedRepaymentDate ? `Due ${fmtDate(record.expectedRepaymentDate)}` : 'No due date'}
                {summary.lastRepayment && ` · last payment ${fmtDate(summary.lastRepayment.date)}`}
              </p>

              <div className="mt-3 flex gap-2">
                {active && <ActionPill tone="primary" onClick={() => setSheet({ kind: 'payment', id: record.id })}><Plus className="h-3.5 w-3.5" strokeWidth={2.4} />Payment</ActionPill>}
                <ActionPill onClick={() => { setHistoryJustRecorded(false); setHistoryId(record.id) }}><History className="h-3.5 w-3.5" />History</ActionPill>
                {active && <ActionPill tone="success" onClick={() => setSheet({ kind: 'settle', id: record.id })}><CheckCircle2 className="h-3.5 w-3.5" />Settle</ActionPill>}
              </div>
            </SoftCard>
          )
        })}
      </div>

      <AnimatePresence>
        {sheet?.kind === 'record' && (
          <RecordSheet key={sheet.id ?? 'new'} record={sheetRecord} contacts={[...new Set(lending.map(l => l.contactName))]} onClose={() => setSheet(null)} />
        )}
        {sheet?.kind === 'payment' && sheetRecord && (
          <PaymentSheet key={sheet.id} record={sheetRecord} onClose={() => setSheet(null)}
            onRecorded={() => { setSheet(null); setHistoryJustRecorded(true); setHistoryId(sheetRecord.id) }} />
        )}
        {sheet?.kind === 'settle' && sheetRecord && (
          <SettleSheet key={sheet.id} record={sheetRecord} accrued={LendingService.accruedInterest(sheetRecord)} onClose={() => setSheet(null)}
            onSettled={undo => { setSheet(null); showUndo(`${sheetRecord.contactName} marked as settled`, undo) }} />
        )}
        {historyId && (
          <LendingHistorySheet key={historyId} recordId={historyId} justRecorded={historyJustRecorded}
            onClose={() => { setHistoryId(null); setHistoryJustRecorded(false) }}
            onRecordPayment={id => { setHistoryId(null); setHistoryJustRecorded(false); setSheet({ kind: 'payment', id }) }} />
        )}
      </AnimatePresence>

      <ConfirmDialog
        isOpen={!!deleting}
        title="Delete this record?"
        message={deleting ? `${deleting.contactName}'s record and its history are removed. Every payment it created in Transactions is reversed and your account balances are restored.` : ''}
        confirmLabel="Delete and reverse"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}

/* ───────────────────── Add / edit a record ───────────────────── */

function RecordSheet({ record, contacts, onClose }: { record?: Lending; contacts: string[]; onClose: () => void }) {
  const { showToast } = useToast()
  const { accounts, defaultId } = useDefaultAccount()
  const editing = !!record
  const [type, setType] = useState<'lent' | 'borrowed'>(record?.type ?? 'lent')
  const [name, setName] = useState(record?.contactName ?? '')
  const [amount, setAmount] = useState(record ? String(record.amount) : '')
  const [interestType, setInterestType] = useState<InterestType>(record?.interestType ?? 'none')
  const [rate, setRate] = useState(record?.interestRate ? String(record.interestRate) : '')
  const [due, setDue] = useState(record?.expectedRepaymentDate ?? '')
  const [note, setNote] = useState(record?.description ?? '')
  const [accountId, setAccountId] = useState('')
  const [busy, setBusy] = useState(false)

  const acct = accountId || defaultId
  const hasAccounts = accounts.length > 0
  const value = parseFloat(amount) || 0
  const delta = editing ? Math.round((value - (Number(record!.amount) || 0)) * 100) / 100 : value
  const movesMoney = hasAccounts && !!acct && delta !== 0
  const rateNum = parseFloat(rate) || 0
  const monthly = interestType === 'none' || rateNum <= 0 ? 0 : value * (rateNum / 100) / 12

  const problem = !name.trim() ? 'Enter who this is with.' : !(value > 0) ? 'Enter an amount greater than zero.'
    : interestType !== 'none' && !(rateNum > 0) ? 'Enter the interest rate.' : null

  const save = async () => {
    if (problem) { showToast(problem, 'error'); return }
    setBusy(true)
    try {
      const patch = {
        contactName: name.trim(),
        interestType,
        interestRate: interestType === 'none' ? 0 : rateNum,
        expectedRepaymentDate: due || undefined,
        description: note.trim() || undefined,
      }
      await db.transaction('rw', LendingService.TABLES, async () => {
        if (!record) {
          const id = generateUUID()
          await db.lending.add({ id, ...patch, type, amount: value, status: 'active', createdAt: new Date().toISOString(), history: [] })
          await LendingService.record({ recordId: id, kind: type, contact: patch.contactName, event: 'initial', amount: value, accountId: movesMoney ? acct : undefined })
        } else if (delta !== 0) {
          await LendingService.record({ recordId: record.id, kind: record.type, contact: patch.contactName, event: delta > 0 ? 'increase' : 'decrease', amount: Math.abs(delta), accountId: movesMoney ? acct : undefined, patch })
        } else {
          await db.lending.update(record.id, patch)
        }
      })
      showToast(movesMoney ? 'Saved and recorded in Transactions' : 'Saved', 'success')
      onClose()
    } catch {
      showToast('Could not save the record', 'error')
      setBusy(false)
    }
  }

  const direction = editing ? (delta > 0 ? 'principal' : 'repayment') : 'principal'
  const flowKind = editing ? record!.type : type

  return (
    <BottomSheet title={editing ? 'Edit record' : 'New record'} subtitle={editing ? record!.contactName : 'Lend or borrow money'} onClose={onClose} tall
      footer={<PrimaryButton onClick={() => void save()} busy={busy} disabled={!!problem}>{editing ? 'Save changes' : 'Save record'}</PrimaryButton>}>
      <div className="space-y-5 pt-1">
        {!editing && (
          <SegmentedControl<'lent' | 'borrowed'> ariaLabel="Lent or borrowed" size="lg" value={type} onChange={setType}
            options={[{ value: 'lent', label: 'I lent', color: '#10b981' }, { value: 'borrowed', label: 'I borrowed', color: '#f59e0b' }]} />
        )}
        <Field label="Person">
          <input value={name} onChange={e => setName(e.target.value)} placeholder="Name" maxLength={60} className={textInputClass} />
          {!editing && contacts.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {contacts.slice(0, 6).map(c => <button key={c} type="button" onClick={() => setName(c)} className="h-8 rounded-full bg-secondary px-3 text-[12.5px] font-semibold text-muted-foreground">{c}</button>)}
            </div>
          )}
        </Field>
        <Field label={editing ? 'Amount outstanding' : 'Amount'} hint={editing && delta !== 0 ? `${delta > 0 ? 'Increased' : 'Reduced'} by ${formatCurrency(Math.abs(delta))}.` : undefined}>
          <AmountInput value={amount} onChange={setAmount} placeholder="0" className="h-14 text-[24px] font-bold" />
        </Field>

        {hasAccounts && delta !== 0 && value > 0 && (
          <Field label={LendingService.txnType(flowKind, direction) === 'expense' ? 'Paid from' : 'Received in'}>
            <AccountSelect value={acct} onChange={setAccountId} placeholder="Choose account" />
            <p className="mt-2 text-[12px] leading-snug text-muted-foreground">{LendingService.describeImpact(flowKind, direction, delta)} Your account balance updates too.</p>
          </Field>
        )}

        <Field label="Interest">
          <SegmentedControl<InterestType> ariaLabel="Interest type" value={interestType} onChange={setInterestType}
            options={[{ value: 'none', label: 'None' }, { value: 'simple', label: 'Simple' }, { value: 'compound', label: 'Compound' }]} />
          {interestType !== 'none' && (
            <div className="mt-3">
              <input value={rate} inputMode="decimal" onChange={e => setRate(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="Annual rate %" aria-label="Annual interest rate" className={textInputClass} />
              <p className="mt-1.5 text-[12px] text-muted-foreground">
                {interestType === 'simple' ? 'Simple: rate on the outstanding amount, by day.' : 'Compound: interest compounds monthly.'}
                {monthly > 0 && ` About ${formatCurrency(monthly)} a month at the start.`}
              </p>
            </div>
          )}
        </Field>
        <Field label="Due date"><DatePicker value={due} onChange={setDue} placeholder="Optional" /></Field>
        <Field label="Note"><input value={note} onChange={e => setNote(e.target.value)} placeholder="Optional" maxLength={120} className={textInputClass} /></Field>
      </div>
    </BottomSheet>
  )
}

/* ───────────────────────── Record a payment ───────────────────────── */

function PaymentSheet({ record, onClose, onRecorded }: { record: Lending; onClose: () => void; onRecorded: () => void }) {
  const { showToast } = useToast()
  const { accounts, defaultId } = useDefaultAccount()
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [accountId, setAccountId] = useState('')
  const [busy, setBusy] = useState(false)

  const kind = record.type
  const outstanding = Number(record.amount) || 0
  const value = parseFloat(amount) || 0
  const acct = accountId || defaultId
  const willRecord = accounts.length > 0 && !!acct
  const incoming = LendingService.txnType(kind, 'repayment') === 'income'
  const quick = [0.25, 0.5].map(f => Math.round(outstanding * f * 100) / 100).filter(v => v > 0 && v < outstanding)

  const save = async () => {
    if (!(value > 0)) { showToast('Enter a payment amount', 'error'); return }
    if (value > outstanding + 0.004) { showToast('A payment cannot be more than what is outstanding', 'error'); return }
    setBusy(true)
    try {
      await db.transaction('rw', LendingService.TABLES, async () => {
        await LendingService.record({ recordId: record.id, kind, contact: record.contactName, event: value >= outstanding - 0.004 ? 'settlement' : 'repayment', amount: value, accountId: willRecord ? acct : undefined, note: note.trim() || undefined })
      })
      showToast(`Payment of ${formatCurrency(value)} recorded`, 'success')
      onRecorded()
    } catch {
      showToast('Could not record the payment', 'error')
      setBusy(false)
    }
  }

  return (
    <BottomSheet title={kind === 'lent' ? 'Payment received' : 'Payment made'} subtitle={record.contactName} onClose={onClose} tall
      footer={<PrimaryButton onClick={() => void save()} busy={busy} disabled={!(value > 0)}>Record payment</PrimaryButton>}>
      <div className="space-y-5 pt-1">
        <div className="rounded-2xl bg-secondary/60 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Outstanding</p>
          <Amount value={outstanding} size="hero" className="mt-0.5 block" />
        </div>
        <Field label={kind === 'lent' ? 'Amount received' : 'Amount paid'}>
          <AmountInput value={amount} onChange={setAmount} placeholder="0" className="h-14 text-[24px] font-bold" />
          <div className="mt-3 flex flex-wrap gap-2">
            {quick.map(v => <button key={v} type="button" onClick={() => setAmount(String(v))} className="h-9 rounded-full bg-primary/10 px-3.5 text-[13px] font-semibold text-primary">{formatCurrency(v)}</button>)}
            <button type="button" onClick={() => setAmount(String(outstanding))} className="h-9 rounded-full bg-emerald-500/10 px-3.5 text-[13px] font-semibold text-emerald-600">Full {formatCurrency(outstanding)}</button>
          </div>
        </Field>
        {willRecord && (
          <Field label={kind === 'lent' ? 'Received in' : 'Paid from'}>
            <AccountSelect value={acct} onChange={setAccountId} placeholder="Choose account" />
          </Field>
        )}
        <Field label="Note"><input value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Paid via UPI" maxLength={80} className={textInputClass} /></Field>
        {value > 0 && (
          <Impact lines={[
            ...(willRecord ? [
              { label: 'Transactions', value: `${incoming ? 'Income' : 'Expense'} · ${kind === 'lent' ? 'Lending' : 'Borrowing'} · ${formatCurrency(value)}` },
              { label: accounts.find(a => a.id === acct)?.name ?? 'Account', value: `Balance ${incoming ? '+' : '-'}${formatCurrency(value)}` },
            ] : []),
            { label: `${record.contactName}'s history`, value: `${kind === 'lent' ? 'Still owes' : 'You still owe'} ${formatCurrency(Math.max(0, outstanding - value))}` },
          ]} />
        )}
      </div>
    </BottomSheet>
  )
}

/* ──────────────────────────── Settle ──────────────────────────── */

function SettleSheet({ record, accrued, onClose, onSettled }: { record: Lending; accrued: number; onClose: () => void; onSettled: (undo: () => Promise<void>) => void }) {
  const { showToast } = useToast()
  const { accounts, defaultId } = useDefaultAccount()
  const kind = record.type
  const principal = Number(record.amount) || 0
  const interest = Math.round(accrued * 100) / 100
  const suggested = Math.round((principal + interest) * 100) / 100
  const [amount, setAmount] = useState(String(suggested))
  const [recordMoney, setRecordMoney] = useState(true)
  const [accountId, setAccountId] = useState('')
  const [busy, setBusy] = useState(false)

  const acct = accountId || defaultId
  const value = parseFloat(amount) || 0
  const willRecord = recordMoney && accounts.length > 0 && !!acct && value > 0

  const confirm = async () => {
    setBusy(true)
    try {
      let entryId = ''
      await db.transaction('rw', LendingService.TABLES, async () => {
        const entry = await LendingService.record({ recordId: record.id, kind, contact: record.contactName, event: 'settlement', amount: value, accountId: willRecord ? acct : undefined, note: interest > 0 ? 'Settled, including interest' : 'Settled' })
        entryId = entry.id
      })
      onSettled(async () => {
        await db.transaction('rw', LendingService.TABLES, async () => { await LendingService.removeEntry(record.id, entryId) })
      })
    } catch {
      showToast('Could not settle this record', 'error')
      setBusy(false)
    }
  }

  return (
    <BottomSheet title="Settle up" subtitle={record.contactName} onClose={onClose}
      footer={<PrimaryButton onClick={() => void confirm()} busy={busy} disabled={!(value >= 0)}>Mark as settled</PrimaryButton>}>
      <div className="space-y-5 pt-1">
        <div className="space-y-2 rounded-2xl bg-secondary/60 p-4 text-[13.5px]">
          <div className="flex justify-between"><span className="text-muted-foreground">Principal</span><span className="font-semibold">{formatCurrency(principal)}</span></div>
          {interest > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Accrued interest</span><span className="font-semibold text-emerald-600">{formatCurrency(interest)}</span></div>}
          <div className="flex justify-between border-t border-border pt-2"><span className="font-bold">Total due</span><span className="font-extrabold">{formatCurrency(suggested)}</span></div>
        </div>
        <Field label={kind === 'lent' ? 'Amount received' : 'Amount paid'} hint="Change this if you settled for a different amount.">
          <AmountInput value={amount} onChange={setAmount} className="h-14 text-[24px] font-bold" />
        </Field>
        {accounts.length > 0 && (
          <div className="space-y-3">
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[14px] font-medium">
              <input type="checkbox" checked={recordMoney} onChange={e => setRecordMoney(e.target.checked)} className="h-5 w-5 accent-primary" />
              Record this in my transactions
            </label>
            {recordMoney && (
              <Field label={kind === 'lent' ? 'Received in' : 'Paid from'} hint={value > 0 ? `${LendingService.describeImpact(kind, 'repayment', value)} Your account balance updates too.` : undefined}>
                <AccountSelect value={acct} onChange={setAccountId} placeholder="Choose account" />
              </Field>
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  )
}

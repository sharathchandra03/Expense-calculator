'use client'

import { InfoTip } from '@/components/ui/info-tip'
import React, { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowDownLeft, ArrowUpRight, Check, ChevronDown, Plus, ReceiptText, RotateCcw, Trash2, Users, X,
} from 'lucide-react'
import { db, type SplitExpense } from '@/db/schema'
import { cn, formatCurrency } from '@/lib/utils'
import { localDateKey } from '@/lib/planned-payment-schedule'
import { Amount } from '@/components/ui/amount'
import { AmountInput } from '@/components/ui/amount-input'
import { AccountSelect } from '@/components/ui/account-select'
import { CategorySelect } from '@/components/ui/category-select'
import { DatePicker } from '@/components/ui/date-picker'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast-notification'
import { BottomSheet } from '@/components/modules/ledger/ledger-ui'
import { EmptyPanel, Field, HeroIconButton, HeroStat, PersonAvatar, PrimaryButton, ScreenHero, SoftCard, StatusChip, textInputClass } from '@/components/ui/people-kit'
import {
  SELF_NAME, SplitError, SplitService, computeBalances, computeShares, historyFor, isSelf, knownPeople, personKey,
  type PersonBalance, type SplitMode,
} from '@/services/SplitService'

type Tab = 'people' | 'bills'

const fmtDate = (date: string) =>
  new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })

export function SplitExpenses() {
  const splits = useLiveQuery(() => db.splits.toArray()) ?? []
  const [tab, setTab] = useState<Tab>('people')
  const [creating, setCreating] = useState(false)
  const [person, setPerson] = useState<string | null>(null)
  const [settle, setSettle] = useState<{ splitId: string; name: string } | null>(null)
  const [deleting, setDeleting] = useState<SplitExpense | null>(null)
  const { showToast } = useToast()

  const sorted = useMemo(
    () => [...splits].sort((a, b) => (b.date || b.createdAt).localeCompare(a.date || a.createdAt)),
    [splits],
  )
  const totals = useMemo(() => computeBalances(splits), [splits])

  const reopen = async (splitId: string, name: string) => {
    try {
      await SplitService.unsettle(splitId, name)
      showToast('Reopened. Any money it moved was reversed.', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not reopen', 'error')
    }
  }

  const confirmDelete = async () => {
    const target = deleting
    setDeleting(null)
    if (!target) return
    try {
      await SplitService.remove(target.id)
      showToast('Split deleted and its transactions reversed', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not delete', 'error')
    }
  }

  const openPerson = totals.people.find(p => personKey(p.name) === personKey(person ?? ''))

  return (
    <div className="flex flex-col pb-6">
      <ScreenHero
        title="Split Expenses"
        subtitle="Share a bill, track who owes what"
        action={<HeroIconButton label="New split" onClick={() => setCreating(true)}><Plus className="h-5 w-5" /></HeroIconButton>}
      >
        <div className="grid grid-cols-2 gap-3">
          <HeroStat label="Owed to you"><Amount value={totals.owedToYou} size="lg" className="text-white" /></HeroStat>
          <HeroStat label="You owe"><Amount value={totals.youOwe} size="lg" className="text-white" /></HeroStat>
        </div>
        <p className="mt-3 text-[12.5px] font-medium text-white/80">
          {totals.net === 0
            ? (splits.length ? 'You are all square.' : 'Nothing to settle yet.')
            : totals.net > 0
              ? `Overall, people owe you ${formatCurrency(totals.net)}.`
              : `Overall, you owe ${formatCurrency(-totals.net)}.`}
        </p>
      </ScreenHero>

      <div className="mt-5">
        <SegmentedControl<Tab>
          ariaLabel="Split view"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'people', label: `People${totals.people.length ? ` · ${totals.people.length}` : ''}` },
            { value: 'bills', label: `Bills${splits.length ? ` · ${splits.length}` : ''}` },
          ]}
        />
      </div>

      <div className="mt-5 space-y-3">
        {splits.length === 0 ? (
          <EmptyPanel
            icon={Users}
            title="No shared bills yet"
            text="Add a dinner, trip or rent. PennyFlow works out each share and tracks who has paid you back."
            action={<PrimaryButtonInline onClick={() => setCreating(true)}>Split a bill</PrimaryButtonInline>}
          />
        ) : tab === 'people' ? (
          totals.people.length === 0 ? (
            <EmptyPanel icon={Check} title="Everyone is settled" text="No open balances. Past bills are under the Bills tab." />
          ) : (
            totals.people.map(p => <PersonRow key={personKey(p.name)} person={p} onOpen={() => setPerson(p.name)} />)
          )
        ) : (
          sorted.map(split => (
            <BillCard
              key={split.id}
              split={split}
              onSettle={name => setSettle({ splitId: split.id, name })}
              onReopen={name => void reopen(split.id, name)}
              onDelete={() => setDeleting(split)}
            />
          ))
        )}
      </div>

      <AnimatePresence>
        {creating && <NewSplitSheet splits={splits} onClose={() => setCreating(false)} />}
        {openPerson && !settle && (
          <PersonSheet
            person={openPerson}
            splits={splits}
            onClose={() => setPerson(null)}
            onSettle={(splitId, name) => setSettle({ splitId, name })}
            onReopen={(splitId, name) => void reopen(splitId, name)}
          />
        )}
        {settle && <SettleSheet splits={splits} target={settle} onClose={() => setSettle(null)} />}
      </AnimatePresence>

      <ConfirmDialog
        isOpen={!!deleting}
        title="Delete this split?"
        message={deleting
          ? `${deleting.description || 'This bill'} will be removed. Any expense and repayments it created in Transactions are reversed and your balances are restored.`
          : ''}
        confirmLabel="Delete and reverse"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}

function PrimaryButtonInline({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-[14px] font-bold text-primary-foreground">
      <Plus className="h-4 w-4" /> {children}
    </button>
  )
}

/* ─────────────────────────────── People ─────────────────────────────── */

function PersonRow({ person, onOpen }: { person: PersonBalance; onOpen: () => void }) {
  const owesYou = person.net > 0
  return (
    <SoftCard onClick={onOpen} className="p-4">
      <div className="flex items-center gap-3">
        <PersonAvatar name={person.name} size={44} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-foreground">{person.name}</p>
          <p className="text-[12px] text-muted-foreground">{person.openSplits} open {person.openSplits === 1 ? 'bill' : 'bills'}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Amount value={Math.abs(person.net)} size="lg" className={owesYou ? 'text-positive' : 'text-negative'} />
          <StatusChip tone={owesYou ? 'good' : 'bad'}>{owesYou ? 'owes you' : 'you owe'}</StatusChip>
        </div>
      </div>
    </SoftCard>
  )
}

function PersonSheet({
  person, splits, onClose, onSettle, onReopen,
}: {
  person: PersonBalance
  splits: SplitExpense[]
  onClose: () => void
  onSettle: (splitId: string, name: string) => void
  onReopen: (splitId: string, name: string) => void
}) {
  const items = useMemo(() => historyFor(person.name, splits), [person.name, splits])
  const open = items.filter(i => !i.settled)
  return (
    <BottomSheet
      title={person.name}
      subtitle={person.net === 0 ? 'All settled' : person.net > 0 ? `Owes you ${formatCurrency(person.net)}` : `You owe ${formatCurrency(-person.net)}`}
      onClose={onClose}
      tall
    >
      <div className="space-y-2 pt-1">
        {items.map(item => (
          <div key={`${item.splitId}-${item.participantName}`} className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3">
            <span className={cn('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl', item.direction === 'owes-you' ? 'bg-emerald-500/10 text-emerald-600' : 'bg-red-500/10 text-red-500')}>
              {item.direction === 'owes-you' ? <ArrowDownLeft className="h-5 w-5" /> : <ArrowUpRight className="h-5 w-5" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn('truncate text-[14px] font-semibold', item.settled && 'text-muted-foreground line-through')}>{item.description}</p>
              <p className="text-[11.5px] text-muted-foreground">
                {fmtDate(item.date)}{item.settled && item.settledAt ? ` · settled ${fmtDate(item.settledAt)}` : ''}
              </p>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <Amount value={item.amount} size="md" />
              {item.settled
                ? <button onClick={() => onReopen(item.splitId, item.participantName)} className="inline-flex h-7 items-center gap-1 rounded-full bg-secondary px-2.5 text-[11px] font-bold text-muted-foreground"><RotateCcw className="h-3 w-3" />Reopen</button>
                : <button onClick={() => onSettle(item.splitId, item.participantName)} className="inline-flex h-7 items-center rounded-full bg-emerald-500/10 px-3 text-[11px] font-bold text-emerald-600">Settle</button>}
            </div>
          </div>
        ))}
      </div>
      {open.length === 0 && <p className="mt-4 text-center text-[12.5px] text-muted-foreground">Nothing open with {person.name}.</p>}
    </BottomSheet>
  )
}

/* ──────────────────────────────── Bills ──────────────────────────────── */

function BillCard({
  split, onSettle, onReopen, onDelete,
}: {
  split: SplitExpense
  onSettle: (name: string) => void
  onReopen: (name: string) => void
  onDelete: () => void
}) {
  const [open, setOpen] = useState(false)
  const youPaid = isSelf(split.paidBy)
  const others = split.participants.filter(p => personKey(p.name) !== personKey(split.paidBy))
  const settledCount = others.filter(p => p.settled).length
  const done = others.length > 0 && settledCount === others.length

  return (
    <SoftCard className={cn('overflow-hidden', done && 'opacity-80')}>
      <button type="button" onClick={() => setOpen(v => !v)} className="flex w-full items-center gap-3 p-4 text-left" aria-expanded={open}>
        <span className={cn('flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl', done ? 'bg-emerald-500/10 text-emerald-600' : 'bg-primary/10 text-primary')}>
          {done ? <Check className="h-5 w-5" /> : <ReceiptText className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-foreground">{split.description || 'Shared bill'}</p>
          <p className="truncate text-[12px] text-muted-foreground">{fmtDate(split.date || split.createdAt)} · {youPaid ? 'You paid' : `${split.paidBy} paid`}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Amount value={split.totalAmount} size="lg" />
          <StatusChip tone={done ? 'good' : 'warn'}>{done ? 'Settled' : `${settledCount}/${others.length} paid`}</StatusChip>
        </div>
        <ChevronDown className={cn('h-4 w-4 flex-shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="space-y-2 border-t border-border px-4 pb-4 pt-3">
              {split.participants.map(p => {
                const isPayer = personKey(p.name) === personKey(split.paidBy)
                const involvesYou = youPaid ? !isSelf(p.name) : isSelf(p.name)
                return (
                  <div key={p.name} className="flex items-center gap-3">
                    <PersonAvatar name={p.name} size={32} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-semibold text-foreground">{p.name}</p>
                      <p className="text-[11px] text-muted-foreground">{isPayer ? 'Paid the bill' : p.settled ? 'Paid back' : 'Share due'}</p>
                    </div>
                    <Amount value={p.amount} size="md" />
                    {!isPayer && (
                      p.settled
                        ? <button onClick={() => onReopen(p.name)} aria-label={`Reopen ${p.name}`} className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-muted-foreground"><RotateCcw className="h-3.5 w-3.5" /></button>
                        : <button onClick={() => onSettle(p.name)} className="h-8 rounded-full bg-emerald-500/10 px-3 text-[11.5px] font-bold text-emerald-600">{involvesYou ? (youPaid ? 'Received' : 'Pay') : 'Settle'}</button>
                    )}
                  </div>
                )
              })}
              {split.transactionId && <p className="pt-1 text-[11.5px] text-muted-foreground">Your payment of {formatCurrency(split.totalAmount)} is in Transactions.</p>}
              <button onClick={onDelete} className="mt-1 inline-flex h-9 items-center gap-1.5 rounded-full bg-red-500/10 px-3 text-[12px] font-bold text-red-500">
                <Trash2 className="h-3.5 w-3.5" /> Delete split
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </SoftCard>
  )
}

/* ─────────────────────────────── Settle ─────────────────────────────── */

function SettleSheet({ splits, target, onClose }: { splits: SplitExpense[]; target: { splitId: string; name: string }; onClose: () => void }) {
  const split = splits.find(s => s.id === target.splitId)
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const [accountId, setAccountId] = useState('')
  const [busy, setBusy] = useState(false)
  const { showToast } = useToast()

  if (!split) return null
  const person = split.participants.find(p => personKey(p.name) === personKey(target.name))
  if (!person) return null
  const youPaid = isSelf(split.paidBy)
  const receiving = youPaid && !isSelf(person.name)
  const paying = !youPaid && isSelf(person.name)
  const movesMoney = receiving || paying
  const hasAccounts = accounts.length > 0

  const run = async (withAccount: boolean) => {
    setBusy(true)
    try {
      await SplitService.settle(split.id, person.name, withAccount ? accountId || accounts[0]?.id : undefined)
      showToast(withAccount && movesMoney ? 'Settled and added to Transactions' : 'Marked as settled', 'success')
      onClose()
    } catch (error) {
      showToast(error instanceof SplitError || error instanceof Error ? error.message : 'Could not settle', 'error')
      setBusy(false)
    }
  }

  return (
    <BottomSheet
      title={receiving ? 'Record repayment' : paying ? 'Pay your share' : 'Mark as settled'}
      subtitle={split.description || 'Shared bill'}
      onClose={onClose}
      footer={
        <div className="space-y-2">
          <PrimaryButton onClick={() => void run(movesMoney && hasAccounts)} busy={busy}>
            {movesMoney && hasAccounts ? (receiving ? 'Add to my account' : 'Pay from my account') : 'Mark settled'}
          </PrimaryButton>
          {movesMoney && hasAccounts && (
            <button onClick={() => void run(false)} disabled={busy} className="h-10 w-full text-[13px] font-semibold text-muted-foreground">
              Just mark settled, don&apos;t record money
            </button>
          )}
        </div>
      }
    >
      <div className="flex items-center gap-3 rounded-2xl bg-secondary/60 p-4">
        <PersonAvatar name={person.name} size={44} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold">{person.name}</p>
          <p className="text-[12px] text-muted-foreground">{receiving ? 'is paying you back' : paying ? `Your share, paid to ${split.paidBy}` : `settling with ${split.paidBy}`}</p>
        </div>
        <Amount value={person.amount} size="lg" />
      </div>

      {movesMoney && hasAccounts && (
        <div className="mt-5 space-y-4">
          <Field label={receiving ? 'Received into' : 'Paid from'}>
            <AccountSelect value={accountId} onChange={setAccountId} placeholder="Choose account" />
          </Field>
          <p className="flex items-center gap-1.5 rounded-2xl bg-primary/5 p-3.5 text-[12.5px] leading-relaxed text-foreground/80">
            {receiving
              ? `${formatCurrency(person.amount)} is added to that account`
              : `${formatCurrency(person.amount)} leaves that account`}
            <InfoTip title="How this is recorded">
              {receiving
                ? 'It is shown in Transactions as a reimbursement. It reduces what this bill cost you instead of counting as new income.'
                : 'It is recorded as your spending on this bill.'}
            </InfoTip>
          </p>
        </div>
      )}
    </BottomSheet>
  )
}

/* ─────────────────────────────── New split ─────────────────────────────── */

interface PersonDraft { name: string; input: string }

const MODE_HELP: Record<SplitMode, string> = {
  equal: 'Everyone pays the same amount.',
  custom: 'Type the exact amount for each person.',
  percentage: 'Give each person a percentage. Total must be 100%.',
  shares: 'Use weights, e.g. 2 shares for a couple, 1 for a single.',
}

function NewSplitSheet({ splits, onClose }: { splits: SplitExpense[]; onClose: () => void }) {
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const { showToast } = useToast()
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [date, setDate] = useState(localDateKey())
  const [category, setCategory] = useState('')
  const [youPaid, setYouPaid] = useState(true)
  const [payer, setPayer] = useState('')
  const [accountId, setAccountId] = useState('')
  const [mode, setMode] = useState<SplitMode>('equal')
  const [includeSelf, setIncludeSelf] = useState(true)
  const [people, setPeople] = useState<PersonDraft[]>([])
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const known = useMemo(() => knownPeople(splits), [splits])
  const total = parseFloat(amount) || 0

  const [selfInput, setSelfInput] = useState('')

  const rows = useMemo(
    () => (includeSelf ? [{ name: SELF_NAME, input: selfInput }] : []).concat(people),
    [includeSelf, selfInput, people],
  )

  const preview = useMemo(
    () => computeShares(mode, total, rows.map(r => ({ name: r.name, input: mode === 'equal' ? undefined : parseFloat(r.input) || 0 }))),
    [mode, total, rows],
  )

  const toggleKnown = (name: string) =>
    setPeople(prev => prev.some(p => personKey(p.name) === personKey(name)) ? prev.filter(p => personKey(p.name) !== personKey(name)) : [...prev, { name, input: '' }])
  const addNew = () => {
    const name = newName.trim()
    if (!name || isSelf(name) || people.some(p => personKey(p.name) === personKey(name))) { setNewName(''); return }
    setPeople(prev => [...prev, { name, input: '' }])
    setNewName('')
  }
  const setInput = (name: string, value: string) => {
    if (name === SELF_NAME) setSelfInput(value)
    else setPeople(prev => prev.map(p => p.name === name ? { ...p, input: value } : p))
  }

  const effectivePayer = youPaid ? SELF_NAME : (payer || people[0]?.name || '')
  const needsAccount = youPaid && accounts.length > 0

  const validation = (() => {
    if (!(total > 0)) return 'Enter the bill amount.'
    if (!description.trim()) return 'Say what the bill was for.'
    if (people.length === 0) return 'Add the people you are sharing with.'
    if (!youPaid && !effectivePayer) return 'Choose who paid.'
    if (!youPaid && !includeSelf) return 'Include yourself, or mark that you paid.'
    if (needsAccount && !accountId) return 'Choose the account you paid from.'
    return preview.error ?? null
  })()

  const save = async () => {
    if (validation) { setError(validation); return }
    setBusy(true)
    setError(null)
    try {
      await SplitService.create({
        description,
        total,
        date,
        category: category || undefined,
        paidBy: effectivePayer,
        accountId: youPaid ? accountId || undefined : undefined,
        mode,
        people: rows.map(r => ({ name: r.name, input: mode === 'equal' ? undefined : parseFloat(r.input) || 0 })),
      })
      showToast(youPaid && accountId ? 'Split saved. Your payment is in Transactions.' : 'Split saved', 'success')
      onClose()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save the split')
      setBusy(false)
    }
  }

  const modeOptions: { value: SplitMode; label: string }[] = [
    { value: 'equal', label: 'Equal' }, { value: 'custom', label: 'Exact' }, { value: 'percentage', label: '%' }, { value: 'shares', label: 'Shares' },
  ]

  return (
    <BottomSheet
      title="New split"
      subtitle="Share a bill with friends"
      onClose={onClose}
      tall
      footer={
        <div className="space-y-2">
          {(error || (validation && total > 0 && description.trim() && people.length > 0)) && (
            <p role="alert" className="text-center text-[12.5px] font-medium text-red-500">{error ?? validation}</p>
          )}
          <PrimaryButton onClick={() => void save()} busy={busy} disabled={!!validation}>Save split</PrimaryButton>
        </div>
      }
    >
      <div className="space-y-5 pt-1">
        <Field label="Bill amount">
          <AmountInput value={amount} onChange={setAmount} placeholder="0" className="h-14 text-[24px] font-bold" />
        </Field>
        <Field label="What was it for?">
          <input value={description} onChange={e => setDescription(e.target.value)} placeholder="Dinner at Toit" className={textInputClass} maxLength={120} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><DatePicker value={date} onChange={setDate} /></Field>
          <Field label="Category"><CategorySelect type="expense" value={category} onChange={setCategory} placeholder="Optional" /></Field>
        </div>

        <Field label="Who paid?">
          <SegmentedControl<'you' | 'other'>
            ariaLabel="Who paid"
            size="md"
            value={youPaid ? 'you' : 'other'}
            onChange={v => setYouPaid(v === 'you')}
            options={[{ value: 'you', label: 'I paid' }, { value: 'other', label: 'Someone else paid' }]}
          />
          {!youPaid && people.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {people.map(p => (
                <button key={p.name} type="button" onClick={() => setPayer(p.name)}
                  className={cn('h-9 rounded-full border px-3.5 text-[13px] font-semibold', effectivePayer === p.name ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground')}>
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </Field>

        {youPaid && accounts.length > 0 && (
          <Field label="Paid from" hint={total > 0 ? `${formatCurrency(total)} is added to Transactions as your expense. Friends' repayments later reduce it.` : undefined}>
            <AccountSelect value={accountId} onChange={setAccountId} placeholder="Choose account" />
          </Field>
        )}

        <Field label="Split between">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setIncludeSelf(v => !v)}
              className={cn('inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold', includeSelf ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground')}>
              {includeSelf && <Check className="h-3.5 w-3.5" />} You
            </button>
            {[...new Set([...known, ...people.map(p => p.name)])].map(name => {
              const on = people.some(p => personKey(p.name) === personKey(name))
              return (
                <button key={name} type="button" onClick={() => toggleKnown(name)}
                  className={cn('inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold', on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground')}>
                  {on && <Check className="h-3.5 w-3.5" />} {name}
                </button>
              )
            })}
          </div>
          <div className="mt-3 flex gap-2">
            <input value={newName} onChange={e => setNewName(e.target.value)} onKeyDown={e => e.key === 'Enter' && addNew()}
              placeholder="Add a new person" className={cn(textInputClass, 'flex-1')} maxLength={40} />
            <button type="button" onClick={addNew} disabled={!newName.trim()} aria-label="Add person"
              className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground disabled:opacity-40"><Plus className="h-5 w-5" /></button>
          </div>
        </Field>

        <Field label="How to split" hint={MODE_HELP[mode]}>
          <SegmentedControl<SplitMode> ariaLabel="Split mode" size="md" value={mode} onChange={setMode} options={modeOptions} />
        </Field>

        {rows.length > 0 && (
          <div className="space-y-2">
            {rows.map((r, i) => (
              <div key={r.name} className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3">
                <PersonAvatar name={r.name} size={34} />
                <p className="min-w-0 flex-1 truncate text-[14px] font-semibold">{r.name}</p>
                {mode !== 'equal' && (
                  <div className="relative">
                    <input value={r.input} inputMode="decimal" onChange={e => setInput(r.name, e.target.value.replace(/[^0-9.]/g, ''))}
                      placeholder={mode === 'percentage' ? '0' : mode === 'shares' ? '1' : '0.00'}
                      aria-label={`${r.name} ${mode}`}
                      className="h-10 w-24 rounded-xl border border-border bg-secondary/60 px-3 text-right text-[14px] font-bold focus:border-primary/60 focus:outline-none" />
                  </div>
                )}
                <span className="w-[84px] text-right text-[14px] font-extrabold tabular-nums text-foreground">{formatCurrency(preview.amounts[i] ?? 0)}</span>
                {r.name !== SELF_NAME && (
                  <button type="button" onClick={() => toggleKnown(r.name)} aria-label={`Remove ${r.name}`} className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground"><X className="h-4 w-4" /></button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </BottomSheet>
  )
}

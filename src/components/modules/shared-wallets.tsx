'use client'

import React, { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence } from 'framer-motion'
import {
  ArrowLeft, ArrowRight, Archive, Check, Handshake, Info, Plus, ReceiptText, Trash2, UserPlus, Users, Wallet, X,
} from 'lucide-react'
import { db, type SharedWallet, type SharedWalletExpense, type SharedWalletMember } from '@/db/schema'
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
import {
  AvatarStack, EmptyPanel, Field, HeroIconButton, HeroStat, PersonAvatar, PrimaryButton, ScreenHero,
  SectionLabel, SoftCard, StatusChip, textInputClass,
} from '@/components/ui/people-kit'
import {
  SharedWalletService, WalletError, computeMemberStats, computeSettlements, equalShares, isSettlement, ownerOf, walletTotals,
} from '@/services/SharedWalletService'

// Re-exported so existing imports keep working.
export { computeMemberStats, computeSettlements, equalShares }

const fmtDate = (date: string) =>
  new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short' })

const message = (error: unknown, fallback: string) =>
  error instanceof WalletError || error instanceof Error ? error.message : fallback

/* ───────────────────────────── List ───────────────────────────── */

export function SharedWallets() {
  const wallets = useLiveQuery(() => db.sharedWallets.toArray()) ?? []
  const [activeId, setActiveId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [showArchived, setShowArchived] = useState(false)

  const active = wallets.find(w => w.id === activeId)
  const visible = wallets.filter(w => showArchived ? w.archived : !w.archived)
  const archivedCount = wallets.filter(w => w.archived).length

  const totals = useMemo(() => {
    let owed = 0
    let owe = 0
    for (const w of wallets.filter(x => !x.archived)) {
      const { yourNet } = walletTotals(w)
      if (yourNet > 0) owed += yourNet
      else owe -= yourNet
    }
    return { owed, owe }
  }, [wallets])

  if (active) return <WalletDetail wallet={active} onBack={() => setActiveId(null)} />

  return (
    <div className="flex flex-col pb-6">
      <ScreenHero
        title="Shared Wallets"
        subtitle="Group spending for trips, flatmates and events"
        action={<HeroIconButton label="New wallet" onClick={() => setCreating(true)}><Plus className="h-5 w-5" /></HeroIconButton>}
      >
        <div className="grid grid-cols-2 gap-3">
          <HeroStat label="Owed to you"><Amount value={totals.owed} size="lg" className="text-white" /></HeroStat>
          <HeroStat label="You owe"><Amount value={totals.owe} size="lg" className="text-white" /></HeroStat>
        </div>
      </ScreenHero>

      <div className="mt-5 flex items-start gap-3 rounded-2xl bg-primary/5 p-3.5 text-[12.5px] leading-relaxed text-foreground/80">
        <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
        <p>Wallets are kept on this device. Add each person by name to split costs and settle up. Nobody receives an invite.</p>
      </div>

      <div className="mt-5 space-y-3">
        {visible.length === 0 ? (
          <EmptyPanel
            icon={Users}
            title={showArchived ? 'No archived wallets' : 'No shared wallets yet'}
            text="Create one for a trip, a flat or an event. Log who paid and PennyFlow works out who should pay whom."
            action={!showArchived ? (
              <button onClick={() => setCreating(true)} className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-[14px] font-bold text-primary-foreground"><Plus className="h-4 w-4" />New wallet</button>
            ) : undefined}
          />
        ) : visible.map(w => {
          const t = walletTotals(w)
          return (
            <SoftCard key={w.id} onClick={() => setActiveId(w.id)} className="p-4">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Wallet className="h-6 w-6" /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[16px] font-bold text-foreground">{w.name}</p>
                  <div className="mt-1 flex items-center gap-2">
                    <AvatarStack names={w.members.map(m => m.name)} size={28} />
                    <span className="text-[12px] text-muted-foreground">{formatCurrency(t.spent)} spent</span>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {Math.abs(t.yourNet) < 0.01
                    ? <StatusChip tone="good">{t.openTransfers === 0 ? 'Settled' : 'Square'}</StatusChip>
                    : <>
                        <Amount value={Math.abs(t.yourNet)} size="md" className={t.yourNet > 0 ? 'text-positive' : 'text-negative'} />
                        <StatusChip tone={t.yourNet > 0 ? 'good' : 'bad'}>{t.yourNet > 0 ? 'you get' : 'you owe'}</StatusChip>
                      </>}
                </div>
              </div>
            </SoftCard>
          )
        })}
        {(archivedCount > 0 || showArchived) && (
          <button onClick={() => setShowArchived(v => !v)} className="mx-auto flex h-9 items-center gap-1.5 text-[12.5px] font-semibold text-muted-foreground">
            <Archive className="h-3.5 w-3.5" /> {showArchived ? 'Back to active wallets' : `Archived (${archivedCount})`}
          </button>
        )}
      </div>

      <AnimatePresence>
        {creating && <NewWalletSheet onClose={() => setCreating(false)} onCreated={id => { setCreating(false); setActiveId(id) }} />}
      </AnimatePresence>
    </div>
  )
}

/* ─────────────────────────── New wallet ─────────────────────────── */

function NewWalletSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { showToast } = useToast()
  const [name, setName] = useState('')
  const [ownerName, setOwnerName] = useState('You')
  const [members, setMembers] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)

  const add = () => {
    const n = draft.trim()
    if (n && !members.some(m => m.toLowerCase() === n.toLowerCase())) setMembers(prev => [...prev, n])
    setDraft('')
  }
  const save = async () => {
    setBusy(true)
    try { onCreated(await SharedWalletService.create({ name, ownerName, members })) }
    catch (error) { showToast(message(error, 'Could not create the wallet'), 'error'); setBusy(false) }
  }

  return (
    <BottomSheet title="New shared wallet" subtitle="Who is in this group?" onClose={onClose} tall
      footer={<PrimaryButton onClick={() => void save()} busy={busy} disabled={!name.trim()}>Create wallet</PrimaryButton>}>
      <div className="space-y-5 pt-1">
        <Field label="Wallet name"><input value={name} onChange={e => setName(e.target.value)} placeholder="Goa trip" maxLength={50} className={textInputClass} /></Field>
        <Field label="Your name in this group"><input value={ownerName} onChange={e => setOwnerName(e.target.value)} maxLength={40} className={textInputClass} /></Field>
        <Field label="Add people" hint="You can add or change members later.">
          <div className="flex gap-2">
            <input value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} placeholder="Name" maxLength={40} className={cn(textInputClass, 'flex-1')} />
            <button type="button" onClick={add} disabled={!draft.trim()} aria-label="Add person" className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground disabled:opacity-40"><Plus className="h-5 w-5" /></button>
          </div>
          {members.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {members.map(m => (
                <span key={m} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary/10 pl-3 pr-1.5 text-[13px] font-semibold text-primary">
                  {m}<button type="button" aria-label={`Remove ${m}`} onClick={() => setMembers(prev => prev.filter(x => x !== m))} className="flex h-6 w-6 items-center justify-center rounded-full"><X className="h-3.5 w-3.5" /></button>
                </span>
              ))}
            </div>
          )}
        </Field>
      </div>
    </BottomSheet>
  )
}

/* ──────────────────────────── Wallet detail ──────────────────────────── */

type DetailTab = 'expenses' | 'balances' | 'settle'

function WalletDetail({ wallet, onBack }: { wallet: SharedWallet; onBack: () => void }) {
  const { showToast } = useToast()
  const [tab, setTab] = useState<DetailTab>('expenses')
  const [addingExpense, setAddingExpense] = useState(false)
  const [addingMember, setAddingMember] = useState(false)
  const [settling, setSettling] = useState<{ from: string; to: string; amount: number } | null>(null)
  const [deleteEntry, setDeleteEntry] = useState<SharedWalletExpense | null>(null)
  const [confirmWallet, setConfirmWallet] = useState<'delete' | null>(null)

  const stats = useMemo(() => computeMemberStats(wallet), [wallet])
  const transfers = useMemo(() => computeSettlements(wallet), [wallet])
  const totals = walletTotals(wallet)
  const owner = ownerOf(wallet)
  const name = (id: string) => wallet.members.find(m => m.id === id)?.name ?? 'Unknown'

  const run = async (action: () => Promise<void>, ok: string) => {
    try { await action(); showToast(ok, 'success') }
    catch (error) { showToast(message(error, 'Something went wrong'), 'error') }
  }

  return (
    <div className="flex flex-col pb-6">
      <ScreenHero
        title={wallet.name}
        subtitle={`${wallet.members.length} people${wallet.description ? ` · ${wallet.description}` : ''}`}
        action={
          <div className="flex gap-2">
            <HeroIconButton label="Back to wallets" onClick={onBack}><ArrowLeft className="h-5 w-5" /></HeroIconButton>
            <HeroIconButton label="Add expense" onClick={() => setAddingExpense(true)}><Plus className="h-5 w-5" /></HeroIconButton>
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <HeroStat label="Total spent"><Amount value={totals.spent} size="lg" className="text-white" /></HeroStat>
          <HeroStat label={totals.yourNet > 0.01 ? 'You get back' : totals.yourNet < -0.01 ? 'You owe' : 'Your balance'}>
            {Math.abs(totals.yourNet) < 0.01 ? <span className="text-[20px] font-extrabold">Settled</span> : <Amount value={Math.abs(totals.yourNet)} size="lg" className="text-white" />}
          </HeroStat>
        </div>
      </ScreenHero>

      <div className="mt-5">
        <SegmentedControl<DetailTab>
          ariaLabel="Wallet view"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'expenses', label: 'Expenses' },
            { value: 'balances', label: 'People' },
            { value: 'settle', label: transfers.length ? `Settle · ${transfers.length}` : 'Settle' },
          ]}
        />
      </div>

      <div className="mt-5 space-y-3">
        {tab === 'expenses' && (
          wallet.transactions.length === 0 ? (
            <EmptyPanel icon={ReceiptText} title="No expenses yet" text="Add the first shared expense and say who paid."
              action={<button onClick={() => setAddingExpense(true)} className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-[14px] font-bold text-primary-foreground"><Plus className="h-4 w-4" />Add expense</button>} />
          ) : wallet.transactions.map(entry => (
            <SoftCard key={entry.id} className="p-3.5">
              <div className="flex items-center gap-3">
                <span className={cn('flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-2xl', isSettlement(entry) ? 'bg-emerald-500/10 text-emerald-600' : 'bg-primary/10 text-primary')}>
                  {isSettlement(entry) ? <Handshake className="h-5 w-5" /> : <ReceiptText className="h-5 w-5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14.5px] font-bold text-foreground">{entry.description}</p>
                  <p className="truncate text-[12px] text-muted-foreground">
                    {isSettlement(entry) ? 'Settlement' : `Paid by ${name(entry.paidBy)}`} · {fmtDate(entry.date)}
                  </p>
                </div>
                <Amount value={entry.amount} size="lg" className={isSettlement(entry) ? 'text-positive' : undefined} />
                <button onClick={() => setDeleteEntry(entry)} aria-label={`Delete ${entry.description}`} className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground active:bg-secondary"><Trash2 className="h-4 w-4" /></button>
              </div>
              {!isSettlement(entry) && entry.shares && entry.shares.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5 pl-14">
                  {entry.shares.map(s => (
                    <span key={s.memberId} className="rounded-full bg-secondary px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">{name(s.memberId)} {formatCurrency(s.amount)}</span>
                  ))}
                </div>
              )}
              {entry.transactionId && <p className="mt-2 pl-14 text-[11.5px] text-muted-foreground">Recorded in your Transactions.</p>}
            </SoftCard>
          ))
        )}

        {tab === 'balances' && (
          <>
            {wallet.members.map(m => {
              const s = stats[m.id]
              const net = s?.net ?? 0
              return (
                <SoftCard key={m.id} className="p-3.5">
                  <div className="flex items-center gap-3">
                    <PersonAvatar name={m.name} size={42} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14.5px] font-bold">{m.name}{m.role === 'owner' && <span className="ml-1.5 text-[11px] font-semibold text-primary">You</span>}</p>
                      <p className="text-[11.5px] text-muted-foreground">Paid {formatCurrency(s?.paid ?? 0)} · Share {formatCurrency(s?.owed ?? 0)}</p>
                    </div>
                    {Math.abs(net) < 0.01
                      ? <StatusChip tone="neutral">Settled</StatusChip>
                      : <div className="flex flex-col items-end gap-1"><Amount value={Math.abs(net)} size="md" className={net > 0 ? 'text-positive' : 'text-negative'} /><StatusChip tone={net > 0 ? 'good' : 'bad'}>{net > 0 ? 'gets' : 'owes'}</StatusChip></div>}
                    {m.role !== 'owner' && (
                      <button aria-label={`Remove ${m.name}`} onClick={() => void run(() => SharedWalletService.removeMember(wallet.id, m.id), `${m.name} removed`)} className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground"><X className="h-4 w-4" /></button>
                    )}
                  </div>
                </SoftCard>
              )
            })}
            <button onClick={() => setAddingMember(true)} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border text-[13.5px] font-semibold text-muted-foreground">
              <UserPlus className="h-4 w-4" /> Add person
            </button>
            <div className="flex gap-2 pt-2">
              <button onClick={() => void run(() => SharedWalletService.setArchived(wallet.id, !wallet.archived), wallet.archived ? 'Wallet restored' : 'Wallet archived')}
                className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-secondary text-[12.5px] font-bold"><Archive className="h-3.5 w-3.5" />{wallet.archived ? 'Restore' : 'Archive'}</button>
              <button onClick={() => setConfirmWallet('delete')} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-full bg-red-500/10 text-[12.5px] font-bold text-red-500"><Trash2 className="h-3.5 w-3.5" />Delete wallet</button>
            </div>
          </>
        )}

        {tab === 'settle' && (
          transfers.length === 0 ? (
            <EmptyPanel icon={Check} title="Everyone is square" text={wallet.transactions.length ? 'Nobody owes anybody in this wallet.' : 'Once expenses are added, the payments needed to settle up appear here.'} />
          ) : (
            <>
              <p className="px-1 text-[12.5px] text-muted-foreground">The fewest payments that square everyone up:</p>
              {transfers.map(t => (
                <SoftCard key={`${t.from}-${t.to}`} className="p-3.5">
                  <div className="flex items-center gap-3">
                    <PersonAvatar name={name(t.from)} size={38} />
                    <ArrowRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                    <PersonAvatar name={name(t.to)} size={38} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-bold">{name(t.from)} pays {name(t.to)}</p>
                      <Amount value={t.amount} size="md" className="text-foreground" />
                    </div>
                    <button onClick={() => setSettling(t)} className="h-9 rounded-full bg-emerald-500/10 px-4 text-[12.5px] font-bold text-emerald-600">Record</button>
                  </div>
                </SoftCard>
              ))}
            </>
          )
        )}
      </div>

      <AnimatePresence>
        {addingExpense && <ExpenseSheet wallet={wallet} onClose={() => setAddingExpense(false)} />}
        {addingMember && <AddMemberSheet walletId={wallet.id} onClose={() => setAddingMember(false)} />}
        {settling && <SettleSheet wallet={wallet} transfer={settling} ownerId={owner?.id} onClose={() => setSettling(null)} />}
      </AnimatePresence>

      <ConfirmDialog
        isOpen={!!deleteEntry}
        title={deleteEntry && isSettlement(deleteEntry) ? 'Delete this settlement?' : 'Delete this expense?'}
        message={deleteEntry?.transactionId ? 'The matching transaction in your accounts is reversed and your balance is restored.' : 'Balances in this wallet are recalculated.'}
        confirmLabel="Delete"
        onConfirm={() => { const e = deleteEntry; setDeleteEntry(null); if (e) void run(() => SharedWalletService.removeEntry(wallet.id, e.id), 'Entry deleted') }}
        onCancel={() => setDeleteEntry(null)}
      />
      <ConfirmDialog
        isOpen={confirmWallet === 'delete'}
        title="Delete this wallet?"
        message="All its expenses and settlements are removed, and any transactions they created in your accounts are reversed."
        confirmLabel="Delete wallet"
        onConfirm={() => { setConfirmWallet(null); void SharedWalletService.remove(wallet.id).then(onBack).catch(e => showToast(message(e, 'Could not delete'), 'error')) }}
        onCancel={() => setConfirmWallet(null)}
      />
    </div>
  )
}

/* ───────────────────────────── Sheets ───────────────────────────── */

function AddMemberSheet({ walletId, onClose }: { walletId: string; onClose: () => void }) {
  const { showToast } = useToast()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await SharedWalletService.addMember(walletId, name); showToast(`${name.trim()} added`, 'success'); onClose() }
    catch (error) { showToast(message(error, 'Could not add'), 'error'); setBusy(false) }
  }
  return (
    <BottomSheet title="Add person" onClose={onClose} footer={<PrimaryButton onClick={() => void save()} busy={busy} disabled={!name.trim()}>Add</PrimaryButton>}>
      <Field label="Name"><input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Name" maxLength={40} className={textInputClass} /></Field>
    </BottomSheet>
  )
}

function ExpenseSheet({ wallet, onClose }: { wallet: SharedWallet; onClose: () => void }) {
  const { showToast } = useToast()
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const owner = ownerOf(wallet)
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(localDateKey())
  const [category, setCategory] = useState('')
  const [paidBy, setPaidBy] = useState(owner?.id ?? wallet.members[0]?.id ?? '')
  const [included, setIncluded] = useState<Record<string, boolean>>(() => Object.fromEntries(wallet.members.map(m => [m.id, true])))
  const [mode, setMode] = useState<'equal' | 'custom'>('equal')
  const [custom, setCustom] = useState<Record<string, string>>({})
  const [accountId, setAccountId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const total = parseFloat(amount) || 0
  const memberIds = wallet.members.filter(m => included[m.id]).map(m => m.id)
  const customSum = memberIds.reduce((s, id) => s + (parseFloat(custom[id]) || 0), 0)
  const ownerPays = !!owner && paidBy === owner.id
  const needsAccount = ownerPays && accounts.length > 0

  const problem = !(total > 0) ? 'Enter the amount.' : !description.trim() ? 'Say what it was for.' : memberIds.length === 0 ? 'Choose who shares it.'
    : mode === 'custom' && Math.abs(customSum - total) > 0.01 ? `Shares total ${formatCurrency(customSum)} of ${formatCurrency(total)}.`
    : needsAccount && !accountId ? 'Choose the account you paid from.' : null

  const save = async () => {
    if (problem) { setError(problem); return }
    setBusy(true)
    try {
      await SharedWalletService.addExpense(wallet.id, {
        description, amount: total, date, category: category || undefined, paidBy, memberIds,
        custom: mode === 'custom' ? Object.fromEntries(memberIds.map(id => [id, parseFloat(custom[id]) || 0])) : undefined,
        accountId: ownerPays ? accountId || undefined : undefined,
      })
      showToast(ownerPays && accountId ? 'Expense added. Your payment is in Transactions.' : 'Expense added', 'success')
      onClose()
    } catch (e) { setError(message(e, 'Could not save')); setBusy(false) }
  }

  return (
    <BottomSheet title="Add expense" subtitle={wallet.name} onClose={onClose} tall
      footer={<div className="space-y-2">{(error || problem) && total > 0 && <p role="alert" className="text-center text-[12.5px] font-medium text-red-500">{error ?? problem}</p>}<PrimaryButton onClick={() => void save()} busy={busy} disabled={!!problem}>Save expense</PrimaryButton></div>}>
      <div className="space-y-5 pt-1">
        <Field label="Amount"><AmountInput value={amount} onChange={setAmount} placeholder="0" className="h-14 text-[24px] font-bold" /></Field>
        <Field label="What was it for?"><input value={description} onChange={e => setDescription(e.target.value)} placeholder="Hotel, cab, groceries" maxLength={100} className={textInputClass} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date"><DatePicker value={date} onChange={setDate} /></Field>
          <Field label="Category"><CategorySelect type="expense" value={category} onChange={setCategory} placeholder="Optional" /></Field>
        </div>
        <Field label="Paid by">
          <div className="flex flex-wrap gap-2">
            {wallet.members.map(m => (
              <button key={m.id} type="button" onClick={() => setPaidBy(m.id)} className={cn('h-9 rounded-full border px-3.5 text-[13px] font-semibold', paidBy === m.id ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground')}>{m.name}</button>
            ))}
          </div>
        </Field>
        {needsAccount && (
          <Field label="Paid from" hint={total > 0 ? `${formatCurrency(total)} is added to Transactions as your expense.` : undefined}>
            <AccountSelect value={accountId} onChange={setAccountId} placeholder="Choose account" />
          </Field>
        )}
        <Field label="Shared between">
          <div className="flex flex-wrap gap-2">
            {wallet.members.map(m => (
              <button key={m.id} type="button" onClick={() => setIncluded(prev => ({ ...prev, [m.id]: !prev[m.id] }))}
                className={cn('inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold', included[m.id] ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground')}>
                {included[m.id] && <Check className="h-3.5 w-3.5" />}{m.name}
              </button>
            ))}
          </div>
        </Field>
        <Field label="How to split">
          <SegmentedControl<'equal' | 'custom'> ariaLabel="Split type" value={mode} onChange={setMode} options={[{ value: 'equal', label: 'Equally' }, { value: 'custom', label: 'Exact amounts' }]} />
        </Field>
        {mode === 'equal' && memberIds.length > 0 && total > 0 && (
          <p className="text-[12.5px] text-muted-foreground">About {formatCurrency(Math.round((total / memberIds.length) * 100) / 100)} each.</p>
        )}
        {mode === 'custom' && (
          <div className="space-y-2">
            {wallet.members.filter(m => included[m.id]).map(m => (
              <div key={m.id} className="flex items-center gap-3 rounded-2xl border border-border p-3">
                <PersonAvatar name={m.name} size={32} />
                <p className="min-w-0 flex-1 truncate text-[14px] font-semibold">{m.name}</p>
                <input inputMode="decimal" value={custom[m.id] ?? ''} aria-label={`${m.name} amount`} placeholder="0.00"
                  onChange={e => setCustom(prev => ({ ...prev, [m.id]: e.target.value.replace(/[^0-9.]/g, '') }))}
                  className="h-10 w-28 rounded-xl border border-border bg-secondary/60 px-3 text-right text-[14px] font-bold focus:border-primary/60 focus:outline-none" />
              </div>
            ))}
          </div>
        )}
      </div>
    </BottomSheet>
  )
}

function SettleSheet({ wallet, transfer, ownerId, onClose }: { wallet: SharedWallet; transfer: { from: string; to: string; amount: number }; ownerId?: string; onClose: () => void }) {
  const { showToast } = useToast()
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const [amount, setAmount] = useState(String(transfer.amount))
  const [accountId, setAccountId] = useState('')
  const [busy, setBusy] = useState(false)
  const from = wallet.members.find(m => m.id === transfer.from) as SharedWalletMember
  const to = wallet.members.find(m => m.id === transfer.to) as SharedWalletMember
  const involvesYou = !!ownerId && (transfer.from === ownerId || transfer.to === ownerId)
  const receiving = !!ownerId && transfer.to === ownerId
  const value = parseFloat(amount) || 0

  const save = async (withAccount: boolean) => {
    setBusy(true)
    try {
      await SharedWalletService.recordSettlement(wallet.id, { from: transfer.from, to: transfer.to, amount: value, accountId: withAccount ? accountId || accounts[0]?.id : undefined })
      showToast(withAccount && involvesYou ? 'Recorded and added to Transactions' : 'Settlement recorded', 'success')
      onClose()
    } catch (error) { showToast(message(error, 'Could not record'), 'error'); setBusy(false) }
  }
  const bookMoney = involvesYou && accounts.length > 0

  return (
    <BottomSheet title="Record payment" subtitle={`${from?.name} pays ${to?.name}`} onClose={onClose}
      footer={<div className="space-y-2">
        <PrimaryButton onClick={() => void save(bookMoney)} busy={busy} disabled={!(value > 0) || (bookMoney && !accountId)}>{bookMoney ? (receiving ? 'Add to my account' : 'Pay from my account') : 'Record settlement'}</PrimaryButton>
        {bookMoney && <button onClick={() => void save(false)} disabled={busy || !(value > 0)} className="h-10 w-full text-[13px] font-semibold text-muted-foreground">Just record it, don&apos;t touch my accounts</button>}
      </div>}>
      <div className="space-y-5 pt-1">
        <div className="flex items-center justify-center gap-3 rounded-2xl bg-secondary/60 p-4">
          <PersonAvatar name={from?.name ?? '?'} size={44} /><ArrowRight className="h-5 w-5 text-muted-foreground" /><PersonAvatar name={to?.name ?? '?'} size={44} />
        </div>
        <Field label="Amount" hint={`Suggested ${formatCurrency(transfer.amount)}. A smaller amount settles part of it.`}>
          <AmountInput value={amount} onChange={setAmount} className="h-14 text-[24px] font-bold" />
        </Field>
        {bookMoney && (
          <Field label={receiving ? 'Received into' : 'Paid from'} hint={receiving ? 'Shown in Transactions as a reimbursement that reduces what the group cost you.' : 'Recorded as your spending in this group.'}>
            <AccountSelect value={accountId} onChange={setAccountId} placeholder="Choose account" />
          </Field>
        )}
      </div>
    </BottomSheet>
  )
}

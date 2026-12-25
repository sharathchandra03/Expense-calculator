'use client'

import { InfoTip } from '@/components/ui/info-tip'
import { HeroStars } from '@/components/ui/hero-stars'
import React, { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, Account, PaymentMode, PaymentModeKind, generateUUID, syncAccountToAsset } from '@/db/schema'
import { formatCurrency, cn, getCurrencySymbol } from '@/lib/utils'
import { BackButton } from '@/components/ui/back-button'
import {
  Plus, X, Info, ChevronRight, Banknote, Landmark, Wallet, CreditCard,
  Link2, Trash2, ArrowLeftRight, Fingerprint, Type as TypeIcon,
  Calendar, Eye, EyeOff,
} from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast-notification'
import { Select } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { useBalanceVisibility } from '@/lib/balance-visibility'
import { AccountBalanceService, cardOutstanding, ownMoney, totalCardDues } from '@/services/AccountBalanceService'
import { TransferService } from '@/services/TransferService'
import { SegmentedControl } from '@/components/ui/segmented-control'

/* ------------------------------------------------------------------ */
/*  Account type metadata                                             */
/* ------------------------------------------------------------------ */

type AddKind = 'bank' | 'wallet' | 'card'

const TYPE_META: Record<string, { icon: React.ElementType; label: string; color: string }> = {
  cash: { icon: Banknote, label: 'Cash', color: '#10b981' },
  bank: { icon: Landmark, label: 'Bank Account', color: '#3b82f6' },
  wallet: { icon: Wallet, label: 'Wallet', color: '#8b5cf6' },
  card: { icon: CreditCard, label: 'Credit Card', color: '#f59e0b' },
  investment: { icon: Wallet, label: 'Investment', color: '#8b5cf6' },
  crypto: { icon: Wallet, label: 'Crypto', color: '#f97316' },
}

// Order in which groups are rendered
const GROUP_ORDER = ['cash', 'bank', 'wallet', 'card', 'investment', 'crypto']

const PAYMENT_MODE_OPTIONS: { kind: PaymentModeKind; label: string }[] = [
  { kind: 'debit_card', label: 'Debit Card' },
  { kind: 'upi', label: 'UPI' },
  { kind: 'cheque', label: 'Cheque' },
  { kind: 'internet_banking', label: 'Internet Banking' },
]

const todayStr = () => new Date().toISOString().split('T')[0]

/* ------------------------------------------------------------------ */
/*  Main component                                                    */
/* ------------------------------------------------------------------ */

export function AccountManager() {
  const { showToast } = useToast()
  const accounts = useLiveQuery(() => db.accounts.toArray())
  const safeAccounts = React.useMemo(() => (Array.isArray(accounts) ? accounts : []), [accounts])

  // ---- Show balance (biometric gated, shared across screens) ----
  const { showBalance, verifying, toggleBalance: handleToggleBalance } = useBalanceVisibility()

  // ---- Add / edit sheet ----
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)

  const openAdd = () => {
    setEditingId(null)
    setSheetOpen(true)
  }

  const openEdit = (acc: Account) => {
    setEditingId(acc.id)
    setSheetOpen(true)
  }

  // ---- Delete ----
  const [accountConfirm, setAccountConfirm] = useState<{ open: boolean; id?: string; name?: string }>({ open: false })
  const confirmDelete = async () => {
    const id = accountConfirm.id
    if (!id) return
    try {
      const [transactionCount, goals, debts, investments, plans, lending] = await Promise.all([
        db.transactions.where('accountId').equals(id).count(),
        db.goals.toArray(),
        db.debts.toArray(),
        db.investments.where('accountId').equals(id).toArray(),
        db.plannedPayments.toArray(),
        db.lending.toArray(),
      ])
      const linked = transactionCount > 0
        || goals.some(goal => goal.fundingAccountId === id)
        || debts.some(debt => debt.accountId === id)
        || investments.length > 0
        || plans.some(plan => plan.accountId === id)
        || lending.some(record => record.history?.some(entry => entry.accountId === id))
      if (linked) {
        showToast('This account has linked history. Move or delete those records before deleting the account.', 'error')
        setAccountConfirm({ open: false })
        return
      }
      await db.accounts.delete(id)
      showToast('Empty account deleted', 'success')
    } catch (error) {
      console.error('Account deletion failed:', error)
      showToast('Account could not be deleted', 'error')
    }
    setAccountConfirm({ open: false })
  }

  // ---- Transfer sheet ----
  const [transferOpen, setTransferOpen] = useState(false)

  // ---- Summary ----
  // Available Balance: everything that is cash-like (not credit cards).
  // Available Credit: remaining credit on cards (creditLimit - usage).
  const availableBalance = ownMoney(safeAccounts)
  const cardDues = totalCardDues(safeAccounts)
  const availableCredit = safeAccounts
    .filter((a) => a.type === 'card')
    .reduce((sum, a) => sum + Math.max(0, a.balance || 0), 0)
  const hasCards = safeAccounts.some(a => a.type === 'card')
  // Pay-bill shortcut: opens the transfer sheet with the card as destination.
  const [payCard, setPayCard] = useState<Account | null>(null)

  // ---- Group accounts by type ----
  const groups = React.useMemo(() => {
    const map = new Map<string, Account[]>()
    for (const a of safeAccounts) {
      const key = TYPE_META[a.type] ? a.type : 'bank'
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(a)
    }
    const ordered: { key: string; items: Account[] }[] = []
    for (const key of GROUP_ORDER) {
      if (map.has(key)) {
        ordered.push({ key, items: map.get(key)! })
        map.delete(key)
      }
    }
    // Any leftover unknown types
    for (const [key, items] of map) ordered.push({ key, items })
    return ordered
  }, [safeAccounts])

  const maskedValue = (value: number) => (showBalance ? formatCurrency(value) : `${getCurrencySymbol()}••••••`)
  // Amounts never wrap or truncate: step the size down as the figure gets longer.
  const amountSize = (text: string, big = false) => {
    const n = text.length
    if (big) return n > 14 ? 'text-[22px]' : n > 11 ? 'text-[26px]' : 'text-[32px]'
    return n > 13 ? 'text-[13px]' : n > 10 ? 'text-[14px]' : 'text-[15px]'
  }
  const heroAmount = maskedValue(availableBalance)
  const totalAvailableCredit = availableCredit
  const groupTotal = (key: string, items: Account[]) =>
    key === 'card'
      ? items.reduce((sum, a) => sum + cardOutstanding(a), 0)
      : items.reduce((sum, a) => sum + (a.balance || 0), 0)

  return (
    <div className="-mx-5 -mt-6 min-h-full bg-background">
      {/* ── Hero ───────────────────────────────────────────────────── */}
      <header className="hero-gradient isolate relative overflow-hidden rounded-b-[28px] px-5 pb-6 pt-6 text-white shadow-[0_18px_40px_-18px_rgba(79,63,214,0.55)]">
        <HeroStars />
        <div className="pointer-events-none absolute -right-12 -top-16 h-52 w-52 rounded-full bg-white/12 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-20 -left-10 h-48 w-48 rounded-full bg-[#b9a8ff]/25 blur-3xl" />
        <div className="relative flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <BackButton variant="hero" />
            <div className="min-w-0">
              <h1 className="text-[22px] font-bold leading-tight tracking-tight">All Accounts</h1>
              <p className="text-[12px] text-white/70">
                {safeAccounts.length} {safeAccounts.length === 1 ? 'account' : 'accounts'}
              </p>
            </div>
          </div>
          <div className="flex flex-shrink-0 items-center gap-2">
            <button
              role="switch"
              aria-checked={showBalance}
              aria-label={showBalance ? 'Hide balance' : 'Show balance'}
              disabled={verifying}
              onClick={handleToggleBalance}
              className={cn(
                'flex h-10 w-10 items-center justify-center rounded-full bg-white/15 backdrop-blur transition-colors hover:bg-white/25 active:scale-95',
                showBalance && 'bg-white text-[#4c3fd6] hover:bg-white',
                verifying && 'opacity-70'
              )}
            >
              {verifying
                ? <Fingerprint className="h-[18px] w-[18px] animate-pulse" />
                : showBalance ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
            </button>
            <button
              onClick={openAdd}
              className="flex h-10 items-center gap-1.5 rounded-full bg-white px-4 text-[13px] font-bold text-[#4c3fd6] shadow-lg shadow-black/10 transition-transform active:scale-95"
            >
              <Plus className="h-4 w-4" /> Add
            </button>
          </div>
        </div>

        <p className="relative mt-6 text-[11.5px] font-semibold uppercase tracking-[0.14em] text-white/70">Your money</p>
        <p className={cn('relative mt-1 whitespace-nowrap font-bold leading-tight tracking-tight tabular-nums', amountSize(heroAmount, true))}>
          {heroAmount}
        </p>
        <p className="relative mt-0.5 text-[11.5px] text-white/65">Cash, bank and wallets</p>
        {!showBalance && (
          <button
            type="button"
            onClick={handleToggleBalance}
            disabled={verifying}
            className="relative mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-[11.5px] font-semibold text-white"
          >
            <Fingerprint className="h-3.5 w-3.5" />
            {verifying ? 'Verifying…' : 'Tap to reveal balances'}
          </button>
        )}

        {hasCards && (
          <div className="relative mt-5 grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl border border-white/15 bg-white/12 px-3.5 py-3 backdrop-blur">
              <p className="text-[11px] font-medium text-white/70">Card dues</p>
              <p className={cn('mt-0.5 whitespace-nowrap font-bold tabular-nums', amountSize(maskedValue(cardDues)), cardDues > 0 && showBalance && 'text-[#ffb4b4]')}>
                {maskedValue(cardDues)}
              </p>
            </div>
            <div className="rounded-2xl border border-white/15 bg-white/12 px-3.5 py-3 backdrop-blur">
              <p className="text-[11px] font-medium text-white/70">Credit left</p>
              <p className={cn('mt-0.5 whitespace-nowrap font-bold tabular-nums', amountSize(maskedValue(totalAvailableCredit)))}>
                {maskedValue(totalAvailableCredit)}
              </p>
            </div>
          </div>
        )}

        {safeAccounts.length >= 2 && (
          <button
            onClick={() => setTransferOpen(true)}
            className="relative mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/10 text-[12.5px] font-semibold tracking-wide text-white backdrop-blur transition-colors hover:bg-white/20 active:scale-[0.99]"
          >
            <ArrowLeftRight className="h-4 w-4" /> Transfer money
          </button>
        )}
      </header>

      <div className="px-4 pb-6 pt-4">
        {hasCards && cardDues > 0 && (
          <div className="flex gap-2.5 rounded-2xl border border-amber-500/25 bg-gradient-to-br from-amber-500/10 to-amber-500/[0.03] px-3.5 py-3">
            <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600 dark:text-amber-300" />
            <p className="flex-1 text-[11.5px] leading-snug text-amber-800 dark:text-amber-200">
              Card spending is already counted. Paying the bill is not a new expense.
              <InfoTip title="Card bills" className="ml-1 align-middle text-amber-700 dark:text-amber-300">
                Card spending already counts as an expense in the month you swiped. Paying the bill is a transfer from your bank to the card, so it isn&apos;t counted again.
              </InfoTip>
              {showBalance ? ` After paying, you'd have ${formatCurrency(availableBalance - cardDues)} left.` : ''}
            </p>
          </div>
        )}

        {/* Grouped account list */}
        <div className="mt-4 space-y-4">
          {groups.map(({ key, items }) => {
            const meta = TYPE_META[key] ?? TYPE_META.bank
            const Icon = meta.icon
            const total = maskedValue(groupTotal(key, items))
            return (
              <section key={key} className="overflow-hidden rounded-[22px] border border-border/60 bg-card shadow-[0_8px_24px_-16px_rgba(79,63,214,0.35)]">
                <div className="flex items-center gap-3 px-4 pb-2 pt-3.5">
                  <span
                    className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-white shadow-md"
                    style={{ background: `linear-gradient(135deg, ${meta.color}, ${meta.color}b3)` }}
                  >
                    <Icon className="h-[18px] w-[18px]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[14.5px] font-bold">{meta.label}</h2>
                    <p className="text-[11px] text-muted-foreground">{items.length} {items.length === 1 ? 'account' : 'accounts'}</p>
                  </div>
                  <div className="flex-shrink-0 text-right">
                    <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{key === 'card' ? 'Owed' : 'Total'}</p>
                    <p className={cn('whitespace-nowrap font-bold tabular-nums', amountSize(total))}>{total}</p>
                  </div>
                </div>
                <div className="px-2 pb-2">
                  {items.map((account, idx) => {
                    const isCard = account.type === 'card'
                    const owedNow = isCard ? cardOutstanding(account) : 0
                    const used = isCard && account.creditLimit ? Math.min(100, Math.max(0, (owedNow / account.creditLimit) * 100)) : 0
                    const amount = maskedValue(account.balance)
                    return (
                      <div key={account.id} className={cn(idx > 0 && 'border-t border-border/50')}>
                        <button
                          onClick={() => openEdit(account)}
                          className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-2xl px-2.5 py-3 text-left transition-colors active:bg-secondary/70"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span
                              className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full text-[14px] font-bold"
                              style={{ background: `${meta.color}1f`, color: meta.color }}
                            >
                              {(account.name || '?').trim().charAt(0).toUpperCase()}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-[14px] font-semibold">{account.name}</p>
                              {isCard && account.creditLimit ? (
                                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                  Owed {maskedValue(owedNow)} · Limit {maskedValue(account.creditLimit)}
                                </p>
                              ) : account.paymentModes && account.paymentModes.length > 0 ? (
                                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                  {account.paymentModes.map((p) => p.name).join(' · ')}
                                </p>
                              ) : null}
                            </div>
                          </div>
                          <div className="flex flex-shrink-0 items-center gap-1.5">
                            <span className="flex flex-col items-end">
                              <span className={cn('whitespace-nowrap font-bold tabular-nums', amountSize(amount), account.balance < 0 ? 'text-red-500' : 'text-foreground')}>
                                {amount}
                              </span>
                              {isCard && <span className="text-[10px] text-muted-foreground">available</span>}
                            </span>
                            <ChevronRight className="h-4 w-4 text-muted-foreground/70" />
                          </div>
                        </button>
                        {isCard && account.creditLimit ? (
                          <div className="px-2.5 pb-2.5">
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                              <div
                                className={cn('h-full rounded-full bg-gradient-to-r', used > 80 ? 'from-red-400 to-red-500' : 'from-primary to-[#9b7cff]')}
                                style={{ width: `${showBalance ? used : 0}%`, transition: 'width 500ms ease' }}
                              />
                            </div>
                            <p className="mt-1 text-[10px] text-muted-foreground">{showBalance ? `${Math.round(used)}% of limit used` : 'Reveal balances to see usage'}</p>
                          </div>
                        ) : null}
                        {isCard && owedNow > 0 && (
                          <div className="px-2.5 pb-3">
                            <button
                              onClick={() => setPayCard(account)}
                              className="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-primary/10 text-[12.5px] font-bold text-primary transition-colors active:bg-primary/20"
                            >
                              <CreditCard className="h-3.5 w-3.5" /> Pay bill {showBalance ? `(${formatCurrency(owedNow)})` : ''}
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>
            )
          })}
          {safeAccounts.length === 0 && (
            <div className="rounded-[22px] border border-dashed border-border/70 bg-card py-12 text-center">
              <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Wallet className="h-6 w-6" />
              </span>
              <p className="text-[13px] font-semibold">No accounts yet</p>
              <p className="mt-1 text-[11px] text-muted-foreground">Tap “Add” to create your first account.</p>
            </div>
          )}
        </div>
      </div>

      {/* Add / Edit sheet */}
      <AnimatePresence>
        {sheetOpen && (
          <AddAccountSheet
            key="add-sheet"
            editingId={editingId}
            accounts={safeAccounts}
            onClose={() => setSheetOpen(false)}
            onRequestDelete={(id, name) => {
              setSheetOpen(false)
              setAccountConfirm({ open: true, id, name })
            }}
          />
        )}
      </AnimatePresence>

      {/* Transfer sheet */}
      <AnimatePresence>
        {(transferOpen || payCard) && (
          <TransferSheet
            key="transfer-sheet"
            accounts={safeAccounts}
            payCard={payCard}
            onClose={() => { setTransferOpen(false); setPayCard(null) }}
          />
        )}
      </AnimatePresence>

      <ConfirmDialog
        isOpen={accountConfirm.open}
        title="Delete account?"
        message={`"${accountConfirm.name}" will be deleted. Related transactions are not affected.`}
        confirmLabel="Delete"
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => setAccountConfirm({ open: false })}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Bottom sheet shell                                                */
/* ------------------------------------------------------------------ */

function BottomSheet({
  title,
  onClose,
  children,
  zIndex = 60,
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
  zIndex?: number
}) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      style={{ zIndex }}
      className="fixed inset-0 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ type: 'spring', damping: 30, stiffness: 320 }}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full sm:max-w-md bg-card border-t sm:border border-border/70 rounded-t-3xl sm:rounded-3xl p-6 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-xl font-bold">{title}</h3>
          <button
            onClick={onClose}
            className="p-2 rounded-full bg-secondary text-foreground hover:bg-secondary/70 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </motion.div>
    </motion.div>
  )
}

/* ------------------------------------------------------------------ */
/*  Add / Edit account sheet                                          */
/* ------------------------------------------------------------------ */

export function AddAccountSheet({
  editingId,
  accounts,
  onClose,
  onRequestDelete,
  onCreated,
}: {
  editingId: string | null
  accounts: Account[]
  onClose: () => void
  onRequestDelete?: (id: string, name: string) => void
  /** Called with the new account id right after a successful create. */
  onCreated?: (id: string) => void
}) {
  const { showToast } = useToast()
  const existing = editingId ? accounts.find((a) => a.id === editingId) : undefined

  // Map account type -> add-kind tab
  const initialKind: AddKind = existing
    ? existing.type === 'card'
      ? 'card'
      : existing.type === 'wallet'
      ? 'wallet'
      : 'bank'
    : 'bank'

  const [kind, setKind] = useState<AddKind>(initialKind)
  const [name, setName] = useState(existing?.name ?? '')
  const [balance, setBalance] = useState<string>(existing?.balance ? String(existing.balance) : '')
  const [creditLimit, setCreditLimit] = useState<string>(existing?.creditLimit ? String(existing.creditLimit) : '')
  // What's owed on the card right now (limit − available credit).
  const [owed, setOwed] = useState<string>(() => {
    if (existing?.type !== 'card') return ''
    const o = Math.max(0, (existing.creditLimit ?? 0) - (existing.balance || 0))
    return o ? String(Math.round(o * 100) / 100) : ''
  })
  const [billingDay, setBillingDay] = useState<number>(existing?.billingCycleDay ?? 1)
  const [dueDay, setDueDay] = useState<number>(existing?.paymentDueDay ?? 15)
  const [paymentModes, setPaymentModes] = useState<PaymentMode[]>(existing?.paymentModes ?? [])

  const [modeSheetOpen, setModeSheetOpen] = useState(false)

  const canDeleteType = !existing || existing.type !== 'cash'

  const appendHistory = (acc: Account | undefined, bal: number) => {
    const history = Array.isArray(acc?.balanceHistory) ? [...acc!.balanceHistory] : []
    const t = todayStr()
    const idx = history.findIndex((h) => h.date === t)
    if (idx >= 0) history[idx] = { date: t, balance: bal }
    else history.push({ date: t, balance: bal })
    return history
  }

  const handleSave = async () => {
    const trimmed = name.trim()
    if (!trimmed) {
      showToast('Enter an account name', 'error')
      return
    }

    const type: Account['type'] = kind === 'card' ? 'card' : kind === 'wallet' ? 'wallet' : 'bank'
    // Cards store AVAILABLE credit in `balance`: limit − what you owe now.
    const limitNum = parseFloat(creditLimit || '0')
    const owedNum = parseFloat(owed || '0')
    if (kind === 'card' && (isNaN(limitNum) || limitNum <= 0)) {
      showToast('Enter the card\'s credit limit', 'error')
      return
    }
    const bal = kind === 'card'
      ? limitNum - (isNaN(owedNum) ? 0 : owedNum)
      : parseFloat(balance || '0')
    const safeBal = isNaN(bal) ? 0 : bal
    const payload: Partial<Account> = {
      name: trimmed,
      type,
    }

    if (kind === 'card') {
      const limit = parseFloat(creditLimit || '0')
      payload.creditLimit = isNaN(limit) ? 0 : limit
      payload.billingCycleDay = billingDay
      payload.paymentDueDay = dueDay
      payload.paymentModes = []
    } else if (kind === 'bank') {
      payload.paymentModes = paymentModes
      payload.creditLimit = undefined
      payload.billingCycleDay = undefined
      payload.paymentDueDay = undefined
    } else {
      payload.paymentModes = []
      payload.creditLimit = undefined
      payload.billingCycleDay = undefined
      payload.paymentDueDay = undefined
    }

    try {
      if (editingId) {
        await db.accounts.update(editingId, payload)
        // Only touch the balance if the user changed it; this moves the opening
        // balance so all past and future transactions keep adding up.
        if (!existing || Math.abs((existing.balance || 0) - safeBal) > 0.004) {
          await AccountBalanceService.setBalance(editingId, safeBal)
        } else {
          await syncAccountToAsset(trimmed, safeBal)
        }
      } else {
        const newId = generateUUID()
        await db.accounts.add({
          ...(payload as Omit<Account, 'id'>),
          id: newId,
          balance: safeBal,
          openingBalance: safeBal,
          balanceHistory: appendHistory(undefined, safeBal),
        })
        onCreated?.(newId)
      }
      onClose()
    } catch (err) {
      console.error('Error saving account:', err)
      showToast('Could not save account', 'error')
    }
  }

  const tabs: { id: AddKind; label: string }[] = [
    { id: 'bank', label: 'Bank Account' },
    { id: 'wallet', label: 'Wallet' },
    { id: 'card', label: 'Credit Card' },
  ]

  return (
    <BottomSheet title={editingId ? 'Edit account' : 'Add account'} onClose={onClose}>
      {/* Type tabs — locked once an account exists (type stays) */}
      <SegmentedControl
        ariaLabel="Account type"
        value={kind}
        onChange={setKind}
        options={tabs.map(t => ({ value: t.id, label: t.label, disabled: !!editingId && t.id !== kind }))}
      />

      {/* Name */}
      <div className="mt-5 flex items-center gap-3 border-b border-border/60 pb-2">
        <TypeIcon className="w-4 h-4 text-muted-foreground flex-shrink-0" />
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name"
          className="flex-1 bg-transparent text-xl font-medium placeholder:text-muted-foreground/50 focus:outline-none"
        />
      </div>

      {/* Balance / limits */}
      {kind === 'card' ? (
        <div className="mt-5 space-y-5">
          <LabeledAmount
            label="Total Credit Limit"
            value={creditLimit}
            onChange={setCreditLimit}
          />
          <LabeledAmount
            label="Amount owed right now"
            value={owed}
            onChange={setOwed}
          />
          <p className="-mt-2 text-[11.5px] leading-snug text-muted-foreground">
            Available credit:{' '}
            <span className="font-semibold text-foreground">
              {formatCurrency(Math.max(0, (parseFloat(creditLimit || '0') || 0) - (parseFloat(owed || '0') || 0)))}
            </span>
            . Purchases on this card count as expenses when you make them; your bank balance only changes when you pay the bill.
          </p>
          <div className="grid grid-cols-2 gap-4">
            <DayField
              label="Billing Cycle Start Date"
              value={billingDay}
              onChange={setBillingDay}
            />
            <DayField
              label="Payment Due Date"
              value={dueDay}
              onChange={setDueDay}
            />
          </div>
        </div>
      ) : (
        <div className="mt-5">
          <LabeledAmount label="Current Balance" value={balance} onChange={setBalance} />
        </div>
      )}

      {/* Linked payment modes (bank only) */}
      {kind === 'bank' && (
        <div className="mt-7">
          <div className="flex items-center justify-between">
            <h4 className="text-base font-bold">Linked payment modes</h4>
            <button
              onClick={() => setModeSheetOpen(true)}
              className="flex items-center gap-1 h-8 px-3 rounded-full bg-secondary border border-border/60 text-xs font-semibold hover:bg-secondary/70 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </div>

          {paymentModes.length === 0 ? (
            <div className="mt-5 flex flex-col items-center text-center py-6">
              <Link2 className="w-7 h-7 text-muted-foreground/60" />
              <p className="mt-3 text-sm font-semibold text-muted-foreground">Link your payment modes</p>
              <p className="mt-1 text-xs text-muted-foreground/80 max-w-xs">
                You can add a Debit Card, UPI or other payment modes to use with this bank account.
              </p>
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              {paymentModes.map((m) => {
                const label = PAYMENT_MODE_OPTIONS.find((o) => o.kind === m.kind)?.label ?? m.kind
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between rounded-2xl bg-secondary/50 border border-border/50 px-4 py-3"
                  >
                    <div>
                      <p className="text-sm font-semibold">{m.name}</p>
                      <p className="text-[11px] text-muted-foreground">{label}</p>
                    </div>
                    <button
                      onClick={() => setPaymentModes((prev) => prev.filter((p) => p.id !== m.id))}
                      className="p-1.5 rounded-lg hover:bg-destructive/10 transition-colors"
                    >
                      <Trash2 className="w-4 h-4 text-muted-foreground" />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Footer actions */}
      <div className="mt-8 flex items-center justify-between gap-3">
        {editingId && canDeleteType && onRequestDelete ? (
          <button
            onClick={() => onRequestDelete(editingId, name || 'this account')}
            className="flex items-center gap-1.5 h-11 px-4 rounded-full border border-border/60 text-sm font-semibold text-red-500 hover:bg-destructive/10 transition-colors"
          >
            <Trash2 className="w-4 h-4" /> Delete
          </button>
        ) : (
          <span />
        )}
        <Button onClick={handleSave} size="pill" className="px-8">Save</Button>
      </div>

      {/* Add payment mode sub-sheet */}
      <AnimatePresence>
        {modeSheetOpen && (
          <AddPaymentModeSheet
            onClose={() => setModeSheetOpen(false)}
            onSave={(mode) => {
              setPaymentModes((prev) => [...prev, mode])
              setModeSheetOpen(false)
            }}
          />
        )}
      </AnimatePresence>
    </BottomSheet>
  )
}

/* ------------------------------------------------------------------ */
/*  Add payment mode sub-sheet                                        */
/* ------------------------------------------------------------------ */

function AddPaymentModeSheet({
  onClose,
  onSave,
}: {
  onClose: () => void
  onSave: (mode: PaymentMode) => void
}) {
  const { showToast } = useToast()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<PaymentModeKind>('debit_card')

  const handleSave = () => {
    const trimmed = name.trim()
    if (!trimmed) {
      showToast('Enter a payment mode name', 'error')
      return
    }
    onSave({ id: generateUUID(), name: trimmed, kind })
  }

  return (
    <BottomSheet title="Add payment mode" onClose={onClose} zIndex={70}>
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Payment mode name"
        className="w-full h-14 rounded-2xl border border-border/60 bg-secondary/40 px-4 text-base placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-ring"
      />

      <div className="mt-6 flex flex-wrap gap-2">
        {PAYMENT_MODE_OPTIONS.map((opt) => (
          <button
            key={opt.kind}
            onClick={() => setKind(opt.kind)}
            className={cn(
              'h-10 px-4 rounded-full border text-sm font-semibold transition-colors',
              kind === opt.kind
                ? 'border-foreground text-foreground'
                : 'border-border/60 text-muted-foreground hover:text-foreground'
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <div className="mt-8 flex justify-end">
        <Button onClick={handleSave} size="pill" className="px-8">Save</Button>
      </div>
    </BottomSheet>
  )
}

/* ------------------------------------------------------------------ */
/*  Transfer sheet                                                    */
/* ------------------------------------------------------------------ */

function TransferSheet({
  accounts,
  onClose,
  payCard,
}: {
  accounts: Account[]
  onClose: () => void
  /** When set, the sheet is a "Pay card bill" flow into this card. */
  payCard?: Account | null
}) {
  const { showToast } = useToast()
  const fundingDefault = accounts.find(a => a.type === 'bank')?.id ?? accounts.find(a => a.type !== 'card')?.id ?? ''
  const [from, setFrom] = useState(payCard ? fundingDefault : '')
  const [to, setTo] = useState(payCard?.id ?? '')
  const [amount, setAmount] = useState(payCard ? String(Math.round(cardOutstanding(payCard) * 100) / 100) : '')
  const [saving, setSaving] = useState(false)

  const toAcc = accounts.find((a) => a.id === to)
  const fromAcc = accounts.find((a) => a.id === from)
  const isBill = toAcc?.type === 'card'

  const handleTransfer = async () => {
    const amt = parseFloat(amount || '0')
    if (!fromAcc || !toAcc || from === to || isNaN(amt) || amt <= 0) {
      showToast('Pick two different accounts and a valid amount', 'error')
      return
    }
    if (fromAcc.type !== 'card' && fromAcc.balance < amt) {
      showToast(`${fromAcc.name} only has ${formatCurrency(fromAcc.balance)}`, 'error')
      return
    }
    setSaving(true)
    try {
      const date = todayStr()
      const time = new Date().toTimeString().slice(0, 5)
      const note = isBill ? `${toAcc.name} bill payment` : `Transfer ${fromAcc.name} → ${toAcc.name}`
      await TransferService.create({
        fromAccountId: fromAcc.id,
        toAccountId: toAcc.id,
        amount: amt,
        date,
        time,
        description: note,
      })
      showToast(isBill ? 'Card bill paid' : 'Transfer saved', 'success')
      onClose()
    } catch (err) {
      console.error('Transfer failed:', err)
      showToast('Transfer failed', 'error')
      setSaving(false)
    }
  }

  const label = (a: Account) =>
    a.type === 'card' ? `${a.name} (owed ${formatCurrency(cardOutstanding(a))})` : `${a.name} (${formatCurrency(a.balance)})`

  return (
    <BottomSheet title={isBill ? 'Pay card bill' : 'Transfer money'} onClose={onClose}>
      <div className="space-y-4">
        <div>
          <label className="text-xs font-semibold text-muted-foreground uppercase">{isBill ? 'Pay from' : 'From'}</label>
          <Select value={from} onChange={(e) => setFrom(e.target.value)} className="mt-2">
            <option value="">Select account</option>
            {accounts.filter(a => !isBill || a.type !== 'card').map((a) => (
              <option key={a.id} value={a.id}>{label(a)}</option>
            ))}
          </Select>
        </div>
        <div>
          <label className="text-xs font-semibold text-muted-foreground uppercase">{isBill ? 'Card' : 'To'}</label>
          <Select value={to} onChange={(e) => setTo(e.target.value)} className="mt-2">
            <option value="">Select account</option>
            {accounts.filter((a) => a.id !== from).map((a) => (
              <option key={a.id} value={a.id}>{label(a)}</option>
            ))}
          </Select>
        </div>
        <LabeledAmount label="Amount" value={amount} onChange={setAmount} />
        {isBill && toAcc && (
          <div className="flex flex-wrap gap-2">
            {[{ l: 'Full due', v: cardOutstanding(toAcc) }, { l: 'Half', v: cardOutstanding(toAcc) / 2 }].map(o => (
              <button key={o.l} type="button" onClick={() => setAmount(String(Math.round(o.v * 100) / 100))}
                className="h-8 rounded-full border border-border px-3 text-[12px] font-semibold text-foreground hover:bg-secondary">
                {o.l} · {formatCurrency(o.v)}
              </button>
            ))}
          </div>
        )}
        <p className="flex items-center gap-1.5 rounded-2xl bg-secondary/60 px-3 py-2.5 text-[11.5px] leading-snug text-muted-foreground">
          {isBill ? 'Recorded as a transfer, not an expense' : 'Recorded as a transfer between your accounts'}
          <InfoTip title="Transfer">
            {isBill
              ? 'Recorded as a transfer: your bank balance goes down and the card due goes down by the same amount. It is not counted as a new expense, because the purchases were already counted when you made them.'
              : 'Recorded as a transfer between your own accounts. It appears in Transactions but is not counted as income or spending.'}
          </InfoTip>
        </p>
      </div>
      <div className="mt-6 flex justify-end">
        <Button onClick={handleTransfer} size="pill" className="px-8" disabled={saving}>
          {isBill ? <CreditCard className="w-4 h-4" /> : <ArrowLeftRight className="w-4 h-4" />} {isBill ? 'Pay bill' : 'Transfer'}
        </Button>
      </div>
    </BottomSheet>
  )
}

/* ------------------------------------------------------------------ */
/*  Small field helpers                                               */
/* ------------------------------------------------------------------ */

function LabeledAmount({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="text-muted-foreground font-medium text-base mt-6 select-none">{getCurrencySymbol()}</span>
      <div className="flex-1">
        <label className="text-xs text-muted-foreground">{label}</label>
        <input
          type="text"
          inputMode="decimal"
          value={value}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^0-9.]/g, '')
            if ((raw.match(/\./g) || []).length > 1) return
            onChange(raw)
          }}
          placeholder="0"
          className="w-full bg-transparent border-b border-border/60 pb-1 text-2xl font-bold placeholder:text-muted-foreground/40 focus:outline-none focus:border-ring"
        />
      </div>
    </div>
  )
}

function DayField({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (v: number) => void
}) {
  return (
    <div className="flex items-start gap-2">
      <Calendar className="w-4 h-4 text-muted-foreground mt-7 flex-shrink-0" />
      <div className="flex-1">
        <label className="text-xs text-muted-foreground">{label}</label>
        <div className="flex items-baseline gap-1 border-b border-border/60 pb-1">
          <Select
            value={String(value)}
            onChange={(e) => onChange(parseInt(e.target.value, 10))}
            className="h-auto w-auto min-w-[72px] border-0 bg-transparent px-0 py-0 rounded-none active:scale-100"
            triggerClassName="text-2xl font-bold"
          >
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={String(d)}>{String(d).padStart(2, '0')}</option>
            ))}
          </Select>
          <span className="text-xs text-muted-foreground">of every month</span>
        </div>
      </div>
    </div>
  )
}

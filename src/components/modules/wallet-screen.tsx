'use client'

import { SegmentedControl } from '@/components/ui/segmented-control'
import React, { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { ArrowDownToLine, ArrowLeftRight, HandCoins, Plus, Search, Settings, Wallet, Banknote, Check, Eye, EyeOff, Fingerprint, Landmark, CreditCard, Bitcoin, TrendingUp, LayoutGrid, ChevronRight } from 'lucide-react'
import { isBiometricAvailable, verifyWithBiometric } from '@/lib/biometric'
import { useToast } from '@/components/ui/toast-notification'
import { db } from '@/db/schema'
import { formatCurrency, getCurrencySymbol, cn } from '@/lib/utils'
import { getCategoryConfig } from '@/lib/category-icons'
import { BudgetManagementService } from '@/services/BudgetManagementService'
import {
  HeaderIconButton,
  ListCard,
  ProfileAvatar,
  SectionHeader,
  TransactionRow,
  formatTxStamp,
  useProfileIdentity,
} from '@/components/ui/fintech'

type QuickMode = 'expense' | 'income' | 'transfer'
type TxFilter = 'all' | 'income' | 'expense'

interface WalletScreenProps {
  onNavigateToTab: (tab: string) => void
  onQuickAdd: (mode?: QuickMode) => void
  onSearch?: () => void
}

// Colour + icon per account type (same palette as the Accounts screen).
const TYPE_STYLE: Record<string, { icon: React.ElementType; color: string }> = {
  cash: { icon: Banknote, color: '#10b981' },
  bank: { icon: Landmark, color: '#3b82f6' },
  wallet: { icon: Wallet, color: '#8b5cf6' },
  card: { icon: CreditCard, color: '#f59e0b' },
  investment: { icon: TrendingUp, color: '#06b6d4' },
  crypto: { icon: Bitcoin, color: '#f97316' },
}

const GROUP_LABEL: Record<string, string> = {
  bank: 'Banks',
  card: 'Cards',
  cash: 'Cash',
  wallet: 'Wallets',
  investment: 'Investments',
  crypto: 'Crypto',
}
const GROUP_ORDER = ['bank', 'card', 'cash', 'wallet', 'investment', 'crypto']

const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  cash: 'Cash',
  bank: 'Bank Account',
  card: 'Credit Card',
  investment: 'Investment',
  crypto: 'Crypto',
  wallet: 'Wallet',
}

export function WalletScreen({ onNavigateToTab, onQuickAdd, onSearch }: WalletScreenProps) {
  const { displayName, avatar } = useProfileIdentity()
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const transactions = useLiveQuery(() => db.transactions.orderBy('date').reverse().toArray()) ?? []
  const budgets = useLiveQuery(() => db.budgets.toArray()) ?? []

  const [selectedType, setSelectedType] = useState<string>('all')
  const [selectedId, setSelectedId] = useState<string>('all')
  const [filter, setFilter] = useState<TxFilter>('all')
  const [filterOpen, setFilterOpen] = useState(false)
  const [typesOpen, setTypesOpen] = useState(false)
  const reduceMotion = useReducedMotion()
  // Gentle breathing + a little shake every few seconds while the type list is closed.
  const nudge = !typesOpen && !reduceMotion

  // Balances start hidden every visit; revealing needs the device fingerprint /
  // screen lock when available (same flow as the Accounts screen).
  const { showToast } = useToast()
  const [showBalance, setShowBalance] = useState(false)
  const [bioAvailable, setBioAvailable] = useState(false)
  const [verifying, setVerifying] = useState(false)
  useEffect(() => { isBiometricAvailable().then(setBioAvailable) }, [])
  const toggleBalance = async () => {
    if (showBalance) { setShowBalance(false); return }
    if (bioAvailable) {
      setVerifying(true)
      const ok = await verifyWithBiometric()
      setVerifying(false)
      if (!ok) { showToast('Authentication failed', 'error'); return }
    }
    setShowBalance(true)
  }
  const masked = `${getCurrencySymbol()}••••••`
  const money = (v: number) => (showBalance ? formatCurrency(v) : masked)

  // Accounts grouped by type (Banks, Cards, Cash…), in a fixed order.
  const groups = useMemo(() => {
    const map = new Map<string, typeof accounts>()
    accounts.forEach(a => {
      const key = TYPE_STYLE[a.type] ? a.type : 'bank'
      map.set(key, [...(map.get(key) || []), a])
    })
    return GROUP_ORDER.filter(k => map.has(k)).map(k => ({ type: k, items: map.get(k)! }))
  }, [accounts])

  const activeType = groups.some(g => g.type === selectedType) ? selectedType : 'all'
  const groupItems = activeType === 'all' ? accounts : groups.find(g => g.type === activeType)!.items
  // A group with one account selects that account directly.
  const selected =
    accounts.find(a => a.id === selectedId && (activeType === 'all' || groupItems.includes(a))) ??
    (activeType !== 'all' && groupItems.length === 1 ? groupItems[0] : undefined)
  const activeId = selected ? selected.id : 'all'
  const scope = selected ? [selected] : groupItems
  const scopeIds = useMemo(() => new Set(scope.map(a => a.id)), [scope])
  const scoped = activeType !== 'all' || !!selected

  const balance = useMemo(() => scope.reduce((s, a) => s + (a.balance || 0), 0), [scope])

  const pickType = (type: string) => {
    setSelectedType(type)
    setSelectedId('all')
  }

  // Monthly limit = the active monthly budgets' combined limit (same source as Home).
  const monthlyLimit = useMemo(
    () =>
      budgets
        .filter(b => b.isActive && b.period === 'monthly' && BudgetManagementService.getTiming(b) === 'active')
        .reduce((s, b) => s + b.limit, 0),
    [budgets]
  )

  const monthSpent = useMemo(() => {
    const now = new Date()
    return transactions
      .filter(tx => {
        if (tx.type !== 'expense' || tx.category === 'Transfer') return false
        if (scoped && !scopeIds.has(tx.accountId)) return false
        const d = new Date(tx.date + 'T00:00:00')
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
      })
      .reduce((s, tx) => s + tx.amount, 0)
  }, [transactions, scoped, scopeIds])

  const visibleTx = useMemo(
    () =>
      transactions
        .filter(tx => (!scoped || scopeIds.has(tx.accountId)) && (filter === 'all' || tx.type === filter))
        .slice(0, 12),
    [transactions, scoped, scopeIds, filter]
  )

  const balanceText = formatCurrency(balance)
  const balanceSize =
    balanceText.length <= 11 ? 'text-[34px]' : balanceText.length <= 14 ? 'text-[29px]' : balanceText.length <= 17 ? 'text-[24px]' : 'text-[20px]'

  const accountName = (id: string) => accounts.find(a => a.id === id)?.name
  const cardTitle = selected ? selected.name : activeType === 'all' ? 'Main Wallet' : `All ${GROUP_LABEL[activeType]}`
  const cardSubtitle = selected
    ? ACCOUNT_TYPE_LABEL[selected.type] || 'Account'
    : activeType === 'all'
      ? `All accounts · ${accounts.length}`
      : `${groupItems.length} accounts`

  const actions = [
    { label: 'Add', icon: Plus, onClick: () => onQuickAdd('income') },
    { label: 'Withdraw', icon: ArrowDownToLine, onClick: () => onQuickAdd('expense') },
    { label: 'Transfer', icon: ArrowLeftRight, onClick: () => onQuickAdd('transfer') },
    { label: 'Request', icon: HandCoins, onClick: () => onNavigateToTab('lending') },
  ]

  return (
    <div className="flex flex-col bg-background pb-6">
      <div className="space-y-6 px-5 pt-4">
        {/* Header */}
        <header className="flex items-center justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <ProfileAvatar name={displayName} avatar={avatar} size={40} onClick={() => onNavigateToTab('more')} />
            <div className="min-w-0">
              <p className="text-[11.5px] leading-tight text-muted-foreground">My Wallet</p>
              <p className="truncate text-[15px] font-semibold leading-tight text-foreground">{displayName}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onSearch && (
              <HeaderIconButton label="Search" onClick={onSearch}>
                <Search className="h-[18px] w-[18px]" strokeWidth={2} />
              </HeaderIconButton>
            )}
            <HeaderIconButton label="Settings" onClick={() => onNavigateToTab('settings')}>
              <Settings className="h-[18px] w-[18px]" strokeWidth={2} />
            </HeaderIconButton>
          </div>
        </header>

        {/* Account switcher: account types first, then the accounts inside the chosen type */}
        {accounts.length > 1 && (
          <div className="-mt-2 mb-2 space-y-1">
            <div className="relative -mx-5">
              <div className="no-scrollbar flex gap-2 overflow-x-auto px-5 pb-3 pt-2" role="tablist" aria-label="Account types">
                {[{ type: 'all', count: accounts.length }, ...groups.map(g => ({ type: g.type, count: g.items.length }))].map((g, idx) => {
                  const active = g.type === activeType
                  if (!active && !typesOpen) return null
                  const st = g.type === 'all' ? { icon: LayoutGrid, color: '#6d5efc' } : TYPE_STYLE[g.type]
                  const Icon = st.icon
                  const label = g.type === 'all' ? 'All' : GROUP_LABEL[g.type]
                  return (
                    <motion.button
                      key={g.type}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-expanded={active ? typesOpen : undefined}
                      layout
                      initial={active ? false : { opacity: 0, x: -24, scale: 0.6 }}
                      animate={
                        active && nudge
                          ? { opacity: 1, x: 0, scale: [1, 1.045, 1, 1, 1, 1, 1], rotate: [0, 0, 0, -3, 3, -2, 0] }
                          : { opacity: 1, x: 0, scale: 1, rotate: 0 }
                      }
                      transition={
                        active && nudge
                          ? {
                              scale: { duration: 3, repeat: Infinity, ease: 'easeInOut', times: [0, 0.25, 0.5, 0.62, 0.7, 0.78, 1] },
                              rotate: { duration: 3, repeat: Infinity, ease: 'easeInOut', times: [0, 0.25, 0.5, 0.62, 0.7, 0.78, 1] },
                              default: { type: 'spring', stiffness: 420, damping: 28 },
                            }
                          : { type: 'spring', stiffness: 420, damping: 28, delay: active ? 0 : idx * 0.06 }
                      }
                      whileTap={{ scale: 0.94 }}
                      onClick={() => {
                        if (active) setTypesOpen(o => !o)
                        else { pickType(g.type); setTypesOpen(false) }
                      }}
                      className="relative flex h-10 flex-shrink-0 items-center gap-2 whitespace-nowrap rounded-full pl-1.5 pr-1.5 text-[12.5px] font-semibold transition-shadow"
                      style={
                        active
                          ? { background: `linear-gradient(135deg, ${st.color}, ${st.color}cc)`, color: '#fff', boxShadow: `0 4px 10px ${st.color}45` }
                          : { backgroundColor: `${st.color}14`, color: st.color, boxShadow: `inset 0 0 0 1px ${st.color}2e` }
                      }
                    >
                      <motion.span
                        className="flex h-7 w-7 items-center justify-center rounded-full"
                        style={{ backgroundColor: active ? 'rgba(255,255,255,0.22)' : `${st.color}22` }}
                        animate={active ? { rotate: [0, -12, 10, 0], scale: [1, 1.15, 1] } : { rotate: 0, scale: 1 }}
                        transition={{ duration: 0.5, ease: 'easeOut' }}
                      >
                        <Icon className="h-3.5 w-3.5" strokeWidth={2.3} />
                      </motion.span>
                      {label}
                      <span
                        className="flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10.5px] font-bold"
                        style={{ backgroundColor: active ? 'rgba(255,255,255,0.25)' : `${st.color}1f` }}
                      >
                        {g.count}
                      </span>
                      {active && (
                        <motion.span
                          animate={typesOpen ? { rotate: 180, x: 0 } : nudge ? { rotate: 0, x: [0, 3, 0] } : { rotate: 0, x: 0 }}
                          transition={typesOpen || !nudge ? { duration: 0.25 } : { duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
                          className="flex h-5 w-5 items-center justify-center rounded-full bg-white/20"
                        >
                          <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.8} />
                        </motion.span>
                      )}
                    </motion.button>
                  )
                })}
                <AnimatePresence initial={false}>
                  {!typesOpen && (
                    <motion.button
                      key="types-hint"
                      type="button"
                      onClick={() => setTypesOpen(true)}
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -10, transition: { duration: 0.12 } }}
                      transition={{ duration: 0.25, delay: 0.1 }}
                      className="flex h-10 flex-shrink-0 items-center whitespace-nowrap pl-1 pr-2 text-left"
                    >
                      <span className="leading-tight">
                        <span className="block text-[12px] font-semibold text-foreground">View by account type</span>
                        <span className="block text-[10.5px] text-muted-foreground">Tap to see {groups.map(g => GROUP_LABEL[g.type]).slice(0, 3).join(', ')}</span>
                      </span>
                    </motion.button>
                  )}
                </AnimatePresence>
              </div>
              {/* fade on the right edge hints that the row scrolls */}
              <div className="pointer-events-none absolute bottom-3 right-0 top-2 w-8 bg-gradient-to-l from-background to-transparent" />
            </div>

            <AnimatePresence initial={false}>
              {activeType !== 'all' && groupItems.length > 1 && (
                <motion.div
                  key={activeType}
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
                  className="relative -mx-5 overflow-hidden"
                >
                  <div className="no-scrollbar flex gap-2 overflow-x-auto px-5 pb-3" role="tablist" aria-label={`${GROUP_LABEL[activeType]} accounts`}>
                    {[{ id: 'all', name: `All ${GROUP_LABEL[activeType]}` }, ...groupItems.map(a => ({ id: a.id, name: a.name }))].map(a => {
                      const active = a.id === activeId
                      const color = TYPE_STYLE[activeType].color
                      return (
                        <button
                          key={a.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setSelectedId(a.id)}
                          className={cn(
                            'flex h-8 flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[12px] font-medium transition-colors',
                            active ? 'border-transparent bg-card text-foreground shadow-card' : 'border-border bg-transparent text-muted-foreground'
                          )}
                          style={active ? { boxShadow: `inset 0 0 0 1.5px ${color}` } : undefined}
                        >
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color, opacity: active ? 1 : 0.5 }} />
                          {a.name}
                        </button>
                      )
                    })}
                  </div>
                  <div className="pointer-events-none absolute bottom-3 right-0 top-0 w-8 bg-gradient-to-l from-background to-transparent" />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* Main wallet card */}
        <section className="rounded-[24px] border border-border bg-card p-5 shadow-card" aria-label="Main wallet">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-[12px] font-medium text-muted-foreground">{cardTitle}</p>
              <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground">{cardSubtitle}</p>
            </div>
            <div className="flex flex-shrink-0 items-center gap-2">
              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                onClick={toggleBalance}
                disabled={verifying}
                aria-label={showBalance ? 'Hide balance' : 'Show balance'}
                aria-pressed={showBalance}
                className={cn(
                  'flex h-10 w-10 items-center justify-center rounded-xl transition-colors disabled:opacity-60',
                  showBalance ? 'bg-primary text-primary-foreground' : 'bg-accent text-primary'
                )}
              >
                {verifying
                  ? <Fingerprint className="h-[18px] w-[18px] animate-pulse" strokeWidth={2.1} />
                  : showBalance
                    ? <EyeOff className="h-[18px] w-[18px]" strokeWidth={2.1} />
                    : <Eye className="h-[18px] w-[18px]" strokeWidth={2.1} />}
              </motion.button>
              <button
                type="button"
                onClick={() => onNavigateToTab('accounts')}
                aria-label="Manage accounts"
                className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-primary"
              >
                <Wallet className="h-[18px] w-[18px]" strokeWidth={2.1} />
              </button>
            </div>
          </div>
          <p
            className={cn(
              'mt-4 whitespace-nowrap font-bold leading-tight tracking-tight tabular-nums',
              showBalance && balance < 0 ? 'text-negative' : 'text-foreground',
              balanceSize
            )}
          >
            {showBalance ? balanceText : masked}
          </p>
          {!showBalance && (
            <button type="button" onClick={toggleBalance} disabled={verifying} className="mt-1 flex items-center gap-1 text-[11.5px] font-medium text-primary">
              <Fingerprint className="h-3.5 w-3.5" />
              {verifying ? 'Verifying…' : bioAvailable ? 'Tap the eye and verify to view' : 'Tap the eye to view'}
            </button>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-[12px] text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-positive" />
              <span className="font-medium text-foreground">Active</span>
            </span>
            <span className="flex items-center gap-1.5">
              <Banknote className="h-3.5 w-3.5" />
              {monthlyLimit > 0 ? (
                <>Monthly Limit: <span className="font-medium text-foreground">{money(monthlyLimit)}</span></>
              ) : (
                <>Spent this month: <span className="font-medium text-foreground">{money(monthSpent)}</span></>
              )}
            </span>
          </div>
        </section>

        {/* Wallet actions */}
        <section className="grid grid-cols-4 gap-3" aria-label="Wallet actions">
          {actions.map(a => (
            <motion.button
              key={a.label}
              type="button"
              whileTap={{ scale: 0.94 }}
              onClick={a.onClick}
              className="flex min-h-[44px] flex-col items-center gap-2"
            >
              <span className="flex h-[52px] w-[52px] items-center justify-center rounded-2xl border border-border bg-card shadow-card">
                <a.icon className="h-5 w-5 text-primary" strokeWidth={2.1} />
              </span>
              <span className="text-[11.5px] font-medium text-muted-foreground">{a.label}</span>
            </motion.button>
          ))}
        </section>

        {/* Transactions */}
        <section aria-label="Transactions">
          <SectionHeader
            title="Transactions"
            action={filter === 'all' ? 'Filter' : `Filter · ${filter === 'income' ? 'Income' : 'Expense'}`}
            onAction={() => setFilterOpen(v => !v)}
          />
          {filterOpen && (
            <SegmentedControl
              ariaLabel="Filter transactions"
              size="sm"
              className="mb-3"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all' as TxFilter, label: 'All' },
                { value: 'income' as TxFilter, label: 'Income', color: '#10b981' },
                { value: 'expense' as TxFilter, label: 'Expense', color: '#f43f5e' },
              ]}
            />
          )}
          {visibleTx.length > 0 ? (
            <>
              <ListCard>
                {visibleTx.map(tx => {
                  const acct = accountName(tx.accountId)
                  const parts = [getCategoryConfig(tx.category).label, formatTxStamp(tx)]
                  if (!selected && acct) parts.push(acct)
                  return (
                    <TransactionRow key={tx.id} tx={tx} subtitle={parts.join(' · ')} onClick={() => onNavigateToTab('ledger')} />
                  )
                })}
              </ListCard>
              <button
                type="button"
                onClick={() => onNavigateToTab('ledger')}
                className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-[14px] border border-border bg-card text-[13px] font-medium text-primary shadow-card"
              >
                View all transactions
              </button>
            </>
          ) : (
            <div className="rounded-[20px] border border-border bg-card px-4 py-8 text-center shadow-card">
              <p className="text-[13px] font-medium text-foreground">No transactions to show</p>
              <p className="mt-1 text-[12px] text-muted-foreground">Use the + button below to add one.</p>
            </div>
          )}
        </section>
      </div>

    </div>
  )
}

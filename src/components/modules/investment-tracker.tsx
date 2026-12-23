'use client'

import React, { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Plus,
  ReceiptText,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react'
import { db, type Transaction } from '@/db/schema'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { formatCurrency, cn } from '@/lib/utils'
import { getCategoryConfig } from '@/lib/category-icons'
import { InvestmentTrackingService } from '@/services/InvestmentTrackingService'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useUndo } from '@/components/ui/undo-toast'
import { useToast } from '@/components/ui/toast-notification'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { NetWorthCard } from '@/components/ui/net-worth-card'

interface InvestmentTrackerProps {
  /** Opens the shared Add Expense flow in investment-purchase mode. */
  onAddNewInvestment?: () => void
}

type AddFlow = 'choice' | 'existing' | null

const formatDate = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })

export function InvestmentTracker({ onAddNewInvestment }: InvestmentTrackerProps) {
  const [addFlow, setAddFlow] = useState<AddFlow>(null)
  const [linkingId, setLinkingId] = useState<string | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id?: string; name?: string; linked?: boolean }>({ open: false })
  const { showUndo } = useUndo()
  const { showToast } = useToast()

  const investments = useLiveQuery(() => db.investments.toArray(), [], [])
  const transactions = useLiveQuery(() => db.transactions.toArray(), [], [])
  const accounts = useLiveQuery(() => db.accounts.toArray(), [], [])

  const analysis = useMemo(() => InvestmentTrackingService.analyzePortfolio(investments), [investments])
  const linkedTransactionIds = useMemo(
    () => new Set(investments.map(investment => investment.transactionId).filter((id): id is string => Boolean(id))),
    [investments]
  )
  const eligibleExpenses = useMemo(
    () => transactions
      .filter(transaction =>
        transaction.type === 'expense' &&
        transaction.category !== 'Transfer' &&
        !linkedTransactionIds.has(transaction.id)
      )
      .sort((a, b) => `${b.date} ${b.time || '00:00'}`.localeCompare(`${a.date} ${a.time || '00:00'}`))
      .slice(0, 40),
    [transactions, linkedTransactionIds]
  )
  const accountName = (id: string) => accounts.find(account => account.id === id)?.name

  const openAddChoices = () => setAddFlow('choice')
  const startNewInvestment = () => {
    setAddFlow(null)
    onAddNewInvestment?.()
  }

  const linkExistingExpense = async (transaction: Transaction) => {
    if (linkingId) return
    setLinkingId(transaction.id)
    try {
      await db.transaction('rw', [db.transactions, db.investments], async () => {
        const alreadyLinked = await db.investments.filter(investment => investment.transactionId === transaction.id).first()
        if (alreadyLinked) throw new Error('This expense is already linked to an investment')

        const current = await db.transactions.get(transaction.id)
        if (!current || current.type !== 'expense') throw new Error('The expense no longer exists')

        const investmentExpense: Transaction = { ...current, category: 'Investments' }
        await db.transactions.update(current.id, { category: 'Investments' })
        await db.investments.add(InvestmentTrackingService.fromExpense(investmentExpense))
      })
      setAddFlow(null)
      showToast('Added to Investments. The original expense remains in Transactions.', 'success')
    } catch (error) {
      console.error('Failed to link expense as investment:', error)
      showToast(error instanceof Error ? error.message : 'Could not add this investment', 'error')
    } finally {
      setLinkingId(null)
    }
  }

  const requestDelete = (id: string) => {
    const investment = investments.find(item => item.id === id)
    setDeleteConfirm({
      open: true,
      id,
      name: investment?.name || 'this investment',
      linked: Boolean(investment?.transactionId),
    })
  }

  const handleConfirmDelete = async () => {
    const id = deleteConfirm.id
    if (!id) return
    const investment = investments.find(item => item.id === id)
    await db.investments.delete(id)
    if (investment) {
      showUndo(`"${investment.name}" deleted`, async () => {
        await db.investments.add(investment)
      })
    }
    setDeleteConfirm({ open: false })
  }

  return (
    <div className="flex flex-col space-y-5 pb-6">
      <PageHeader title="Investment Portfolio" subtitle="Create holdings from new or existing expenses." />

      {/* Super total: investments are part of total assets, shown alongside accounts and lending. */}
      <NetWorthCard title="Net worth (all assets)" />

      {/* Portfolio Summary */}
      <div className="grid grid-cols-2 gap-3">
        <Card className="bg-purple-500/10">
          <CardContent className="pt-4">
            <p className="text-[10px] font-semibold uppercase text-muted-foreground">Total Value</p>
            <p className="mt-2 text-lg font-bold">{formatCurrency(analysis.totalCurrentValue)}</p>
          </CardContent>
        </Card>
        <Card className={analysis.totalGainLoss >= 0 ? 'bg-emerald-500/10' : 'bg-red-500/10'}>
          <CardContent className="pt-4">
            <p className="text-[10px] font-semibold uppercase text-muted-foreground">Gain/Loss</p>
            <p className={cn('mt-2 text-lg font-bold', analysis.totalGainLoss >= 0 ? 'text-emerald-500' : 'text-red-500')}>
              {analysis.totalGainLoss >= 0 ? '+' : ''}{formatCurrency(analysis.totalGainLoss)}
            </p>
          </CardContent>
        </Card>
      </div>

      {investments.length === 0 ? (
        <EmptyState
          icon={TrendingUp}
          title="No investments yet"
          description="Create a new investment expense or turn an expense you already paid into a portfolio holding."
          color="primary"
          action={{ label: 'Add Investment', onClick: openAddChoices }}
        />
      ) : (
        <>
          {/* Allocations */}
          {analysis.allocations.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-bold">Asset Allocation</h3>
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

          {/* Investments List */}
          <div className="space-y-2">
            {investments.map(investment => {
              const gainLoss = InvestmentTrackingService.calculateGainLoss(investment)
              return (
                <motion.div key={investment.id} className="rounded-2xl border border-border/50 bg-card p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-xs font-bold">{investment.name}</p>
                        {investment.transactionId && (
                          <span className="flex-shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[9px] font-bold text-primary">Expense linked</span>
                        )}
                      </div>
                      <p className="truncate text-[10px] text-muted-foreground">
                        {investment.symbol ? `${investment.symbol} · ` : ''}{investment.quantity} unit{investment.quantity === 1 ? '' : 's'} · {formatDate(investment.purchaseDate)}
                      </p>
                      <p className="mt-1 text-xs">{formatCurrency(investment.currentValue)}</p>
                    </div>
                    <div className="ml-2 flex-shrink-0 text-right">
                      <p className={cn('text-xs font-bold', gainLoss.isProfit ? 'text-emerald-500' : 'text-red-500')}>
                        {gainLoss.gainLossPercentage >= 0 ? '+' : ''}{gainLoss.gainLossPercentage}%
                      </p>
                      <button
                        type="button"
                        onClick={() => requestDelete(investment.id)}
                        className="mt-1 min-h-8 min-w-8 text-muted-foreground transition-colors hover:text-destructive"
                        aria-label={`Delete ${investment.name}`}
                      >
                        <Trash2 className="mx-auto h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </motion.div>
              )
            })}
          </div>

          <Button onClick={openAddChoices} size="pill" className="w-full">
            <Plus className="h-4 w-4" /> Add Investment
          </Button>
        </>
      )}

      <AnimatePresence>
        {addFlow && (
          <div className="fixed inset-0 z-[9000] flex items-end justify-center md:absolute">
            <motion.button
              type="button"
              aria-label="Close add investment"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setAddFlow(null)}
              className="absolute inset-0 bg-black/55 backdrop-blur-sm"
            />
            <motion.section
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 390, damping: 38 }}
              className="relative flex max-h-[82dvh] w-full max-w-[400px] flex-col overflow-hidden rounded-t-[28px] border-t border-border bg-card shadow-elevated"
              aria-label={addFlow === 'choice' ? 'Add investment options' : 'Select an existing expense'}
            >
              <div className="flex items-center gap-3 border-b border-border/60 px-5 pb-4 pt-5">
                {addFlow === 'existing' ? (
                  <button
                    type="button"
                    onClick={() => setAddFlow('choice')}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary text-foreground"
                    aria-label="Back to investment options"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                ) : <div className="h-9 w-9" />}
                <div className="min-w-0 flex-1 text-center">
                  <h2 className="text-[18px] font-bold text-foreground">
                    {addFlow === 'choice' ? 'Add investment' : 'Choose an expense'}
                  </h2>
                  <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                    {addFlow === 'choice' ? 'Use one real expense for every holding' : `${eligibleExpenses.length} eligible expenses`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAddFlow(null)}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary text-muted-foreground"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {addFlow === 'choice' ? (
                <div className="space-y-3 overflow-y-auto px-5 pb-8 pt-5">
                  <button
                    type="button"
                    onClick={startNewInvestment}
                    className="flex min-h-[92px] w-full items-center gap-4 rounded-[22px] border border-primary/25 bg-primary/10 p-4 text-left"
                  >
                    <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-fab">
                      <Plus className="h-5 w-5" strokeWidth={2.4} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-bold text-foreground">Create new investment</span>
                      <span className="mt-1 block text-[11.5px] leading-snug text-muted-foreground">Open Add Expense. Saving once records the expense and creates the holding.</span>
                    </span>
                    <ChevronRight className="h-5 w-5 flex-shrink-0 text-primary" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setAddFlow('existing')}
                    className="flex min-h-[92px] w-full items-center gap-4 rounded-[22px] border border-border bg-secondary/50 p-4 text-left"
                  >
                    <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-card text-primary shadow-card">
                      <ReceiptText className="h-5 w-5" strokeWidth={2.2} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-bold text-foreground">Select existing expense</span>
                      <span className="mt-1 block text-[11.5px] leading-snug text-muted-foreground">Link an expense already in Transactions without changing the account balance again.</span>
                    </span>
                    <ChevronRight className="h-5 w-5 flex-shrink-0 text-muted-foreground" />
                  </button>
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="mx-5 mt-4 rounded-2xl bg-primary/10 px-4 py-3 text-[11.5px] leading-snug text-muted-foreground">
                    The selected expense stays in Transactions and is recategorized as <span className="font-bold text-foreground">Investments</span>. No money is deducted again.
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-8 pt-3">
                    {eligibleExpenses.length > 0 ? (
                      <div className="overflow-hidden rounded-[20px] border border-border bg-card">
                        {eligibleExpenses.map((transaction, index) => {
                          const category = getCategoryConfig(transaction.category)
                          const account = accountName(transaction.accountId)
                          const linking = linkingId === transaction.id
                          return (
                            <button
                              key={transaction.id}
                              type="button"
                              disabled={Boolean(linkingId)}
                              onClick={() => linkExistingExpense(transaction)}
                              className={cn(
                                'flex min-h-[68px] w-full items-center gap-3 px-3.5 py-3 text-left transition-colors disabled:opacity-60',
                                index > 0 && 'border-t border-border/60'
                              )}
                            >
                              <span className={cn('flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl text-lg', category.bg)}>
                                {linking ? <CheckCircle2 className="h-5 w-5 animate-pulse text-primary" /> : category.emoji}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[13.5px] font-semibold text-foreground">{transaction.description || category.label}</span>
                                <span className="mt-0.5 block truncate text-[10.5px] text-muted-foreground">
                                  {formatDate(transaction.date)}{account ? ` · ${account}` : ''} · {category.label}
                                </span>
                              </span>
                              <span className="flex-shrink-0 whitespace-nowrap text-[13px] font-bold tabular-nums text-foreground">{formatCurrency(transaction.amount)}</span>
                            </button>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="flex flex-col items-center px-4 py-10 text-center">
                        <ReceiptText className="h-8 w-8 text-muted-foreground" />
                        <p className="mt-3 text-[14px] font-bold text-foreground">No unlinked expenses</p>
                        <p className="mt-1 text-[12px] text-muted-foreground">Create a new investment expense instead.</p>
                        <Button onClick={startNewInvestment} size="pill" className="mt-5">
                          <Plus className="h-4 w-4" /> Create new investment
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </motion.section>
          </div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        isOpen={deleteConfirm.open}
        title="Delete Investment?"
        message={`Delete "${deleteConfirm.name}" from Investments?${deleteConfirm.linked ? ' The linked expense will remain in Transactions.' : ''}`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteConfirm({ open: false })}
      />
    </div>
  )
}

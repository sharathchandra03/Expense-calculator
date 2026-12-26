'use client'
import React from 'react'
import type { Account, Transaction } from '@/db/schema'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Amount } from '@/components/ui/amount'
import { incomeAmount } from '@/services/LedgerAccountingService'
import { categoryEntries } from '@/lib/statistics-engine'

/** Entries behind one category row, for the period on screen. */
export function CategoryDrillSheet({ category, side, transactions, accounts, periodLabel, onClose }: {
  category: string | null
  side: 'income' | 'expense'
  transactions: Transaction[]
  accounts: Account[]
  periodLabel: string
  onClose: () => void
}) {
  const entries = React.useMemo(
    () => (category ? categoryEntries(transactions, side, category) : []),
    [category, side, transactions],
  )
  const accountName = (id: string) => accounts.find(a => a.id === id)?.name ?? ''
  const valueOf = (t: Transaction) => (side === 'income' ? incomeAmount(t) : Math.abs(t.amount))
  const total = entries.reduce((sum, t) => sum + valueOf(t), 0)

  return (
    <Dialog open={category !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[80vh] overflow-hidden">
        <div className="min-w-0 pr-8">
          <DialogTitle className="truncate text-[17px] font-bold text-foreground">{category}</DialogTitle>
          <DialogDescription className="text-[12px] text-muted-foreground">
            {entries.length} {entries.length === 1 ? 'entry' : 'entries'} · {periodLabel}
          </DialogDescription>
          <Amount value={total} size="lg" className="mt-1 block text-foreground" />
        </div>
        <ul className="-mx-1 max-h-[50vh] divide-y divide-border/40 overflow-y-auto overscroll-contain px-1">
          {entries.map(t => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-semibold text-foreground">{t.description || t.category}</p>
                <p className="truncate text-[11.5px] text-muted-foreground">
                  {new Date(`${t.date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                  {accountName(t.accountId) ? ` · ${accountName(t.accountId)}` : ''}
                </p>
              </div>
              <Amount value={valueOf(t)} size="md" className="shrink-0 text-foreground" />
            </li>
          ))}
          {entries.length === 0 && <li className="py-6 text-center text-[13px] text-muted-foreground">No entries.</li>}
        </ul>
      </DialogContent>
    </Dialog>
  )
}

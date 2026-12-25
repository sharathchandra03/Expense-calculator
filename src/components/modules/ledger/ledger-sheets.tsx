'use client'

import React, { useState } from 'react'
import { ChevronLeft, ChevronRight, Copy, Pencil, Trash2 } from 'lucide-react'
import type { Account } from '@/db/schema'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Amount } from '@/components/ui/amount'
import { cn } from '@/lib/utils'
import { BottomSheet, Chip } from './ledger-ui'
import {
  EMPTY_FILTERS, activeFilterCount, longDate, shortMonth, todayISO, periodContaining, tap,
  type Filters, type LedgerRow, type Period, type TypeFilter,
} from './ledger-utils'

/* ------------------------------ Filters ------------------------------ */

export function FilterSheet({ filters, categories, labels, accounts, onApply, onClose }: {
  filters: Filters
  categories: string[]
  labels: Array<{ name: string; count: number }>
  accounts: Account[]
  onApply: (f: Filters) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<Filters>(filters)
  const count = activeFilterCount(draft)
  return (
    <BottomSheet
      title="Filter"
      subtitle="Applies to every tab, totals included"
      onClose={onClose}
      tall
      footer={
        <div className="flex gap-3">
          <button
            onClick={() => setDraft(EMPTY_FILTERS)}
            disabled={count === 0}
            className="h-12 flex-1 rounded-2xl bg-secondary text-[14px] font-bold text-foreground transition-opacity active:scale-[0.98] disabled:opacity-40"
          >
            Reset
          </button>
          <button
            onClick={() => { onApply(draft); onClose() }}
            className="h-12 flex-[2] rounded-2xl bg-primary text-[14px] font-bold text-primary-foreground shadow-md active:scale-[0.98]"
          >
            Show results{count > 0 ? ` (${count})` : ''}
          </button>
        </div>
      }
    >
      <div className="space-y-6 pt-2">
        <div>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground">Type</p>
          <SegmentedControl<TypeFilter>
            size="sm"
            ariaLabel="Transaction type"
            value={draft.type}
            onChange={type => setDraft(d => ({ ...d, type }))}
            options={[
              { value: 'all', label: 'All' },
              { value: 'expense', label: 'Expense', color: '#ef4444' },
              { value: 'income', label: 'Income', color: '#10b981' },
              { value: 'transfer', label: 'Transfer', color: '#0ea5e9' },
            ]}
          />
        </div>

        <div>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground">Account</p>
          <div className="flex flex-wrap gap-2">
            <Chip active={!draft.accountId} onClick={() => setDraft(d => ({ ...d, accountId: '' }))}>All accounts</Chip>
            {accounts.map(a => (
              <Chip key={a.id} active={draft.accountId === a.id} onClick={() => setDraft(d => ({ ...d, accountId: d.accountId === a.id ? '' : a.id }))}>{a.name}</Chip>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground">Category</p>
          <div className="flex flex-wrap gap-2">
            <Chip active={!draft.category} onClick={() => setDraft(d => ({ ...d, category: '' }))}>All categories</Chip>
            {categories.map(c => (
              <Chip key={c} active={draft.category === c} onClick={() => setDraft(d => ({ ...d, category: d.category === c ? '' : c }))}>{c}</Chip>
            ))}
          </div>
        </div>
        {labels.length > 0 && (
          <div>
            <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground">Label</p>
            <div className="flex flex-wrap gap-2">
              <Chip active={!draft.label} onClick={() => setDraft(d => ({ ...d, label: '' }))}>All labels</Chip>
              {labels.map(l => (
                <Chip key={l.name} active={draft.label.toLowerCase() === l.name.toLowerCase()} onClick={() => setDraft(d => ({ ...d, label: d.label.toLowerCase() === l.name.toLowerCase() ? '' : l.name }))}>
                  #{l.name} · {l.count}
                </Chip>
              ))}
            </div>
          </div>
        )}
      </div>
    </BottomSheet>
  )
}

/* ---------------------------- Month picker ---------------------------- */

export function MonthPickerSheet({ period, startDay, activeKeys, onPick, onClose }: {
  period: Period
  startDay: number
  /** `${year}-${month}` of every period that has transactions */
  activeKeys: Set<string>
  onPick: (year: number, month: number) => void
  onClose: () => void
}) {
  const [year, setYear] = useState(period.year)
  const now = periodContaining(todayISO(), startDay)
  return (
    <BottomSheet
      title="Jump to month"
      onClose={onClose}
      footer={
        <button
          onClick={() => { onPick(now.year, now.month); onClose() }}
          className="h-12 w-full rounded-2xl bg-primary/10 text-[14px] font-bold text-primary active:scale-[0.98]"
        >
          Go to current month
        </button>
      }
    >
      <div className="flex items-center justify-between py-3">
        <button onClick={() => setYear(y => y - 1)} aria-label="Previous year" className="flex h-10 w-10 items-center justify-center rounded-full bg-secondary active:scale-95"><ChevronLeft className="h-4 w-4" /></button>
        <span className="text-[17px] font-extrabold tabular-nums text-foreground">{year}</span>
        <button onClick={() => setYear(y => y + 1)} aria-label="Next year" className="flex h-10 w-10 items-center justify-center rounded-full bg-secondary active:scale-95"><ChevronRight className="h-4 w-4" /></button>
      </div>
      <div className="grid grid-cols-3 gap-2.5 pb-2">
        {Array.from({ length: 12 }, (_, m) => {
          const selected = year === period.year && m === period.month
          const isNow = year === now.year && m === now.month
          const has = activeKeys.has(`${year}-${m}`)
          return (
            <button
              key={m}
              onClick={() => { tap(8); onPick(year, m); onClose() }}
              className={cn(
                'relative flex h-14 items-center justify-center rounded-2xl border text-[14px] font-bold transition-all active:scale-95',
                selected ? 'border-primary bg-primary text-primary-foreground shadow-md' : isNow ? 'border-primary/50 bg-primary/10 text-primary' : 'border-border bg-card text-foreground'
              )}
            >
              {shortMonth(m)}
              {has && <span className={cn('absolute bottom-2 h-1 w-1 rounded-full', selected ? 'bg-white' : 'bg-primary')} />}
            </button>
          )
        })}
      </div>
    </BottomSheet>
  )
}

/* ---------------------------- Row actions ---------------------------- */

export function RowActionSheet({ row, onEdit, onDuplicate, onDelete, onClose }: {
  row: LedgerRow
  onEdit: () => void
  onDuplicate: () => void
  onDelete: () => void
  onClose: () => void
}) {
  const isIncome = row.kind === 'tx' && row.tx.type === 'income'
  return (
    <BottomSheet title={row.tx.description || row.tx.category} subtitle={longDate(row.date)} onClose={onClose}>
      <div className="mb-3 mt-1 flex items-center justify-between rounded-2xl bg-secondary/60 px-4 py-3">
        <span className="text-[12px] font-semibold text-muted-foreground">{row.kind === 'transfer' ? 'Transfer' : isIncome ? 'Income' : 'Expense'}</span>
        <span className={cn(row.kind === 'transfer' ? 'text-sky-500' : isIncome ? 'text-positive' : 'text-negative')}>
          <Amount value={row.amount} size="md" />
        </span>
      </div>
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
        <ActionRow icon={Pencil} label="Edit" onClick={() => { onClose(); onEdit() }} />
        <ActionRow icon={Copy} label="Duplicate to today" onClick={() => { onClose(); onDuplicate() }} />
        <ActionRow icon={Trash2} label="Delete" danger onClick={() => { onClose(); onDelete() }} />
      </div>
    </BottomSheet>
  )
}

function ActionRow({ icon: Icon, label, onClick, danger }: { icon: React.ElementType; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cn('flex min-h-[52px] w-full items-center gap-3 px-4 text-left text-[14.5px] font-semibold transition-colors active:bg-secondary', danger ? 'text-red-500' : 'text-foreground')}
    >
      <Icon className="h-[18px] w-[18px]" />
      {label}
    </button>
  )
}

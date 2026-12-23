'use client'

import React, { useRef } from 'react'
import { animate, motion, useMotionValue, useTransform, type MotionValue, type PanInfo } from 'framer-motion'
import { ArrowLeftRight, Copy, MoreHorizontal, Paperclip, Repeat, StickyNote, Trash2 } from 'lucide-react'
import type { Account, CustomCategory } from '@/db/schema'
import { CategoryIcon } from '@/components/ui/category-icon'
import { Amount } from '@/components/ui/amount'
import { cn } from '@/lib/utils'
import type { AppConfig } from '@/lib/app-config'
import {
  formatClock, isTransferRow, relativeDay, parseISO, shortMonth, weekdayShort, tap,
  type DayGroup, type FlowColors, type LedgerRow,
} from './ledger-utils'

export interface RowContext {
  cfg: AppConfig
  colors: FlowColors
  accountsById: Map<string, Account>
  customByName: Map<string, CustomCategory>
  onOpen: (row: LedgerRow) => void
  onActions: (row: LedgerRow) => void
  onSwipeDelete: (row: LedgerRow) => void
  onSwipeDuplicate: (row: LedgerRow) => void
}

const SWIPE_TRIGGER = 90

/** One transaction line: icon, title/subtitle, signed amount and account. Swipe or long-press for actions. */
export function LedgerTxRow({ row, ctx, showDate }: { row: LedgerRow; ctx: RowContext; showDate?: boolean }) {
  const { cfg, colors, accountsById, customByName } = ctx
  const x = useMotionValue(0)
  const dragged = useRef(false)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const tx = row.tx
  const isTransfer = isTransferRow(row)
  const isIncome = !isTransfer && tx.type === 'income'
  const account = accountsById.get(tx.accountId)
  const toAccount = row.to ? accountsById.get(row.to.accountId) : undefined
  const custom = customByName.get(`${tx.type}:${tx.category.toLowerCase()}`)

  const rawTitle = tx.description || tx.category
  const title = isTransfer
    ? (row.kind === 'transfer' ? 'Transfer' : tx.type === 'expense' ? 'Transfer out' : 'Transfer in')
    : cfg.descriptionVisible ? rawTitle : tx.category
  const subParts: string[] = []
  if (isTransfer) {
    if (row.kind !== 'transfer') subParts.push(tx.category)
  } else if (title.toLowerCase() !== tx.category.toLowerCase()) subParts.push(tx.category)
  const clock = formatClock(tx.time, cfg.timeFormat)
  if (clock) subParts.push(clock)
  if (showDate) {
    const d = parseISO(tx.date)
    subParts.unshift(`${d.getDate()} ${shortMonth(d.getMonth())} ${d.getFullYear()}`)
  }

  const amountColor = isTransfer ? '#0ea5e9' : isIncome ? colors.income : colors.expense
  const sign = isTransfer ? '' : isIncome ? '+' : '-'

  const startPress = () => {
    cancelPress()
    pressTimer.current = setTimeout(() => {
      if (!dragged.current) { tap(14); ctx.onActions(row) }
    }, 480)
  }
  const cancelPress = () => {
    if (pressTimer.current) { clearTimeout(pressTimer.current); pressTimer.current = null }
  }

  const body = (
    <div
      role="button"
      tabIndex={0}
      onClick={() => { if (!dragged.current) ctx.onOpen(row) }}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ctx.onOpen(row) } }}
      onPointerDown={startPress}
      onPointerUp={cancelPress}
      onPointerLeave={cancelPress}
      onPointerCancel={cancelPress}
      onContextMenu={e => { e.preventDefault(); ctx.onActions(row) }}
      className="flex min-h-[68px] w-full cursor-pointer select-none items-center gap-3 px-4 py-3 text-left transition-colors active:bg-secondary/70"
    >
      {isTransfer ? (
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-sky-500/15">
          <ArrowLeftRight className="h-[21px] w-[21px] text-sky-500" />
        </span>
      ) : (
        <CategoryIcon name={tx.category} type={tx.type} isCustom={!!custom} icon={custom?.icon} color={custom?.color} size={44} />
      )}

      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold leading-tight text-foreground">{title}</p>
        <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span className="min-w-0 truncate">{subParts.join(' · ')}</span>
          {tx.source === 'imported' && (
            <span className="flex-shrink-0 rounded bg-sky-500/15 px-1 text-[9px] font-bold uppercase tracking-wide text-sky-500">
              {tx.paymentMode && tx.paymentMode !== 'OTHER' ? tx.paymentMode.replace('_', ' ') : 'Auto'}
            </span>
          )}
          {tx.isSimulated && (
            <span className="flex-shrink-0 rounded bg-violet-500/15 px-1 text-[9px] font-bold uppercase tracking-wide text-violet-500">Sandbox</span>
          )}
          {tx.receiptImage && <Paperclip className="h-3 w-3 flex-shrink-0" aria-label="Has receipt" />}
          {tx.notes && <StickyNote className="h-3 w-3 flex-shrink-0" aria-label="Has note" />}
          {tx.isRecurring && <Repeat className="h-3 w-3 flex-shrink-0" aria-label="Recurring" />}
        </div>
      </div>

      <div className="flex max-w-[48%] flex-shrink-0 flex-col items-end gap-1">
        <span className="inline-flex items-baseline whitespace-nowrap" style={{ color: amountColor }}>
          {sign && <span className="mr-px text-[13px] font-bold">{sign}</span>}
          <Amount value={row.amount} size="md" className="font-bold" />
        </span>
        {account && (
          <span className="max-w-full truncate rounded-md bg-secondary px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
            {row.kind === 'transfer' ? `${account.name} → ${toAccount?.name ?? ''}` : account.name}
          </span>
        )}
      </div>

      {!cfg.swipeActionsEnabled && (
        <button
          type="button"
          aria-label="More actions"
          onClick={e => { e.stopPropagation(); ctx.onActions(row) }}
          onPointerDown={e => e.stopPropagation()}
          className="-mr-2 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      )}
    </div>
  )

  if (!cfg.swipeActionsEnabled) return <div className="bg-card">{body}</div>

  return (
    <div className="relative overflow-hidden bg-card">
      <SwipeBackdrop x={x} />
      <motion.div
        style={{ x }}
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: -130, right: 130 }}
        dragElastic={0.05}
        onDragStart={() => { dragged.current = true; cancelPress() }}
        onDragEnd={(_, info: PanInfo) => {
          animate(x, 0, { type: 'spring', stiffness: 500, damping: 40 })
          if (info.offset.x < -SWIPE_TRIGGER) { tap(12); ctx.onSwipeDelete(row) }
          else if (info.offset.x > SWIPE_TRIGGER) { tap(12); ctx.onSwipeDuplicate(row) }
          setTimeout(() => { dragged.current = false }, 60)
        }}
        className="relative bg-card"
      >
        {body}
      </motion.div>
    </div>
  )
}

function SwipeBackdrop({ x }: { x: MotionValue<number> }) {
  const copyOpacity = useTransform(x, [0, 40, SWIPE_TRIGGER], [0, 0.5, 1])
  const delOpacity = useTransform(x, [-SWIPE_TRIGGER, -40, 0], [1, 0.5, 0])
  return (
    <div className="absolute inset-0" aria-hidden>
      <motion.div style={{ opacity: copyOpacity }} className="absolute inset-0 flex items-center bg-emerald-500 pl-5 text-white">
        <Copy className="mr-2 h-4 w-4" /><span className="text-[12px] font-bold">Duplicate</span>
      </motion.div>
      <motion.div style={{ opacity: delOpacity }} className="absolute inset-0 flex items-center justify-end bg-red-500 pr-5 text-white">
        <span className="mr-2 text-[12px] font-bold">Delete</span><Trash2 className="h-4 w-4" />
      </motion.div>
    </div>
  )
}

/** A day's heading (big date tile, weekday, totals) with its transactions below, as one card. */
export function DayCard({ group, ctx, index = 0, showYear }: { group: DayGroup; ctx: RowContext; index?: number; showYear?: boolean }) {
  const d = parseISO(group.date)
  const rel = relativeDay(group.date)
  const dow = d.getDay()
  const isToday = rel === 'Today'
  const { colors } = ctx
  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, delay: Math.min(index, 6) * 0.03 }}
      className="overflow-hidden rounded-[20px] border border-border bg-card shadow-card"
    >
      <header className="flex items-center gap-3 border-b border-border bg-secondary/40 px-4 py-2.5">
        <span
          className={cn(
            'flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-[15px] font-extrabold tabular-nums',
            isToday ? 'bg-primary text-primary-foreground shadow-md' : 'bg-primary/10 text-primary'
          )}
        >
          {String(d.getDate()).padStart(2, '0')}
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
            <span className={cn(dow === 0 && 'text-red-500', dow === 6 && 'text-blue-500')}>{weekdayShort(dow)}</span>
            {rel && <span className="rounded-full bg-primary/10 px-1.5 py-px text-[10px] font-bold text-primary">{rel}</span>}
          </p>
          <p className="text-[11px] text-muted-foreground">{shortMonth(d.getMonth())} {showYear ? d.getFullYear() : `· ${d.getFullYear()}`}</p>
        </div>
        <div className="flex flex-shrink-0 flex-col items-end gap-0.5 text-[12px] font-bold tabular-nums">
          {group.expense > 0 && <DayAmount sign="-" value={group.expense} color={colors.expense} />}
          {group.income > 0 && <DayAmount sign="+" value={group.income} color={colors.income} />}
        </div>
      </header>
      <div className="divide-y divide-border">
        {group.rows.map(r => <LedgerTxRow key={r.id} row={r} ctx={ctx} />)}
      </div>
    </motion.section>
  )
}

function DayAmount({ sign, value, color }: { sign: string; value: number; color: string }) {
  return (
    <span className="inline-flex items-baseline whitespace-nowrap" style={{ color }}>
      <span className="mr-px text-[11px]">{sign}</span>
      <Amount value={value} size="sm" className="!text-[12px] font-bold" />
    </span>
  )
}

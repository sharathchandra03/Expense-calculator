'use client'

import React, { useEffect, useState } from 'react'
import { getProfile, type Transaction } from '@/db/schema'
import { useAuth } from '@/providers/AuthProvider'
import { CategoryIcon } from '@/components/ui/category-icon'
import { cn, formatCurrency } from '@/lib/utils'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'

/* ------------------------------------------------------------------ *
 * Shared building blocks for the Home / Analytics / Wallet screens.
 * Presentation only: all data comes from the callers.
 * ------------------------------------------------------------------ */

/** Name + photo from the local profile, falling back to the signed-in user. */
export function useProfileIdentity() {
  const { user } = useAuth()
  const [name, setName] = useState('')
  const [avatar, setAvatar] = useState<string | undefined>(undefined)

  useEffect(() => {
    let active = true
    getProfile()
      .then(p => {
        if (!active) return
        setName(p?.name || (user?.user_metadata?.full_name as string) || '')
        setAvatar(p?.avatar || (user?.user_metadata?.avatar_url as string | undefined))
      })
      .catch(() => {
        if (!active) return
        setName((user?.user_metadata?.full_name as string) || '')
        setAvatar(user?.user_metadata?.avatar_url as string | undefined)
      })
    return () => { active = false }
  }, [user])

  return { name, avatar, displayName: name || 'Guest' }
}

export function ProfileAvatar({
  name,
  avatar,
  size = 40,
  onClick,
}: {
  name: string
  avatar?: string
  size?: number
  onClick?: () => void
}) {
  const initial = (name || 'G').trim().charAt(0).toUpperCase()
  const inner = avatar ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={avatar} alt={name} className="h-full w-full object-cover" />
  ) : (
    <span className="text-[15px] font-semibold text-primary">{initial}</span>
  )
  const cls = 'flex flex-shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent ring-1 ring-black/5'
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label="Open profile" className={cls} style={{ width: size, height: size }}>
        {inner}
      </button>
    )
  }
  return <div className={cls} style={{ width: size, height: size }}>{inner}</div>
}

/** Round, white, hairline-bordered icon button used in screen headers. */
export function HeaderIconButton({
  label,
  onClick,
  children,
  dot,
}: {
  label: string
  onClick?: () => void
  children: React.ReactNode
  dot?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="relative flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-card"
    >
      {children}
      {dot && <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-primary ring-2 ring-card" />}
    </button>
  )
}

export function SectionHeader({
  title,
  action,
  onAction,
  className,
}: {
  title: string
  action?: string
  onAction?: () => void
  className?: string
}) {
  return (
    <div className={cn('mb-3 flex items-center justify-between', className)}>
      <h2 className="text-[17px] font-semibold tracking-tight text-foreground">{title}</h2>
      {action && (
        <button
          type="button"
          onClick={onAction}
          className="flex min-h-[44px] items-center text-[13px] font-medium text-primary"
        >
          {action}
        </button>
      )}
    </div>
  )
}

/** White list container: hairline border, 20px radius, rows separated by hairlines. */
export function ListCard({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('divide-y divide-border overflow-hidden rounded-[20px] border border-border bg-card shadow-card', className)}>
      {children}
    </div>
  )
}

function formatTime(time?: string) {
  if (!time) return ''
  const [h, m] = time.split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return ''
  const suffix = h >= 12 ? 'PM' : 'AM'
  return `${String(h % 12 || 12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`
}

/** "Today, 10:23 AM" / "Yesterday" / "12 Mar" style stamp. */
export function formatTxStamp(tx: Pick<Transaction, 'date' | 'time'>) {
  const d = new Date(tx.date + 'T00:00:00')
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const diff = Math.round((today.getTime() - d.getTime()) / 86_400_000)
  const day = diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })
  const t = formatTime(tx.time)
  return t ? `${day}, ${t}` : day
}

/** "10:23 AM" from "HH:mm", or '' when no time was recorded. */
export function formatTxTime(time?: string) {
  return formatTime(time)
}

/** "Today" / "Yesterday" / "Mon, 29 Sep" heading for grouping rows by day. */
export function formatTxDay(date: string) {
  const d = new Date(date + 'T00:00:00')
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const diff = Math.round((today.getTime() - d.getTime()) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return d.toLocaleDateString('en-US', {
    weekday: 'short', day: 'numeric', month: 'short',
    ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  })
}

/** icon → title/subtitle → right-aligned amount (income green, expense neutral). */
export function TransactionRow({
  tx,
  subtitle,
  meta,
  onClick,
  spacious,
}: {
  tx: Transaction
  subtitle: string
  /** small secondary line under the amount (e.g. account name) */
  meta?: string
  onClick?: () => void
  /** roomier padding for short lists (Home) */
  spacious?: boolean
}) {
  const isIncome = tx.type === 'income'
  const Tag: React.ElementType = onClick ? 'button' : 'div'
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={cn(
        'group flex w-full items-center text-left',
        spacious ? 'min-h-[76px] gap-3.5 px-4 py-4' : 'min-h-[64px] gap-3 px-4 py-3',
        onClick && 'transition-colors hover:bg-secondary/50 active:bg-secondary'
      )}
    >
      <span className="relative flex-shrink-0">
        <CategoryIcon name={tx.category} type={isIncome ? 'income' : 'expense'} size={44} className="rounded-[14px]" />
        <span
          className={cn(
            'absolute -bottom-1 -right-1 flex h-[18px] w-[18px] items-center justify-center rounded-full ring-2 ring-card',
            isIncome ? 'bg-positive' : 'bg-rose-500'
          )}
          aria-hidden
        >
          {isIncome
            ? <ArrowDownLeft className="h-2.5 w-2.5 text-white" strokeWidth={3} />
            : <ArrowUpRight className="h-2.5 w-2.5 text-white" strokeWidth={3} />}
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold text-foreground">{tx.description || tx.category}</p>
        <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">{subtitle}</p>
      </div>
      <div className="flex flex-shrink-0 flex-col items-end">
        <span
          className={cn(
            'whitespace-nowrap text-[14.5px] font-bold tabular-nums tracking-tight',
            isIncome ? 'text-positive' : 'text-foreground'
          )}
        >
          {isIncome ? '+' : '-'}{formatCurrency(tx.amount)}
        </span>
        {meta && <span className="mt-0.5 max-w-[120px] truncate text-[11px] text-muted-foreground">{meta}</span>}
      </div>
    </Tag>
  )
}

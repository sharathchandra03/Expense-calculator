'use client'

import { HeroStars } from '@/components/ui/hero-stars'
import React from 'react'
import { cn } from '@/lib/utils'
import { BackButton } from '@/components/ui/back-button'

/* ------------------------------------------------------------------ *
 * Shared building blocks for the money-with-people screens (Lending,
 * Split Expenses, Shared Wallets) and the Receipts vault.
 *
 * One hero, one avatar, one tile, one empty state: so the four screens read
 * as the same product. Money is always the visual hero; use <Amount/> for it.
 * ------------------------------------------------------------------ */

/** Full-bleed purple header. The page container adds px-5 pt-6, so we pull out of it. */
export function ScreenHero({
  title,
  subtitle,
  action,
  children,
  className,
  showBack = true,
  onBack,
}: {
  title: string
  subtitle?: string
  action?: React.ReactNode
  children?: React.ReactNode
  className?: string
  /** Top-left back button. On by default; `onBack` overrides "return to where I came from". */
  showBack?: boolean
  onBack?: () => void
}) {
  return (
    <header className={cn('hero-gradient isolate relative -mx-5 -mt-6 overflow-hidden rounded-b-[28px] px-5 pb-5 pt-6 text-white', className)}>
      <HeroStars />
      <div className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
      <div className="relative flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {showBack && <BackButton variant="hero" onClick={onBack} />}
          <div className="min-w-0">
            <h1 className="text-[22px] font-bold leading-tight">{title}</h1>
            {subtitle && <p className="mt-0.5 text-[12px] text-white/70">{subtitle}</p>}
          </div>
        </div>
        {action && <div className="flex-shrink-0">{action}</div>}
      </div>
      {children && <div className="relative mt-4">{children}</div>}
    </header>
  )
}

/** Frosted tile that sits on the hero. */
export function HeroStat({
  label,
  children,
  className,
  onClick,
}: {
  label: string
  children: React.ReactNode
  className?: string
  onClick?: () => void
}) {
  const body = (
    <>
      <p className="text-[11px] font-semibold text-white/70">{label}</p>
      <div className="mt-1 min-w-0 text-white">{children}</div>
    </>
  )
  const cls = cn('min-w-0 rounded-2xl bg-white/15 px-3.5 py-3 text-left backdrop-blur', className)
  return onClick
    ? <button type="button" onClick={onClick} className={cn(cls, 'active:scale-[0.98] transition-transform')}>{body}</button>
    : <div className={cls}>{body}</div>
}

const AVATAR_TONES = [
  ['#ede9fe', '#6d5efc'], ['#fce7f3', '#db2777'], ['#dcfce7', '#15803d'], ['#fef3c7', '#b45309'],
  ['#e0f2fe', '#0369a1'], ['#ffe4e6', '#be123c'], ['#f3e8ff', '#7e22ce'], ['#ccfbf1', '#0f766e'],
]

export function PersonAvatar({ name, size = 40, className }: { name: string; size?: number; className?: string }) {
  let hash = 0
  for (const ch of name.trim().toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  const [bg, fg] = AVATAR_TONES[hash % AVATAR_TONES.length]
  const initial = name.trim().charAt(0).toUpperCase() || '?'
  return (
    <span
      aria-hidden
      className={cn('flex flex-shrink-0 items-center justify-center rounded-full font-bold', className)}
      style={{ width: size, height: size, background: bg, color: fg, fontSize: Math.round(size * 0.4) }}
    >
      {initial}
    </span>
  )
}

/** Overlapping avatars for a group. */
export function AvatarStack({ names, max = 4, size = 30 }: { names: string[]; max?: number; size?: number }) {
  const shown = names.slice(0, max)
  const extra = names.length - shown.length
  return (
    <div className="flex items-center">
      {shown.map((name, i) => (
        <PersonAvatar key={`${name}-${i}`} name={name} size={size} className={cn('ring-2 ring-card', i > 0 && '-ml-1.5')} />
      ))}
      {extra > 0 && (
        <span
          className="-ml-2 flex items-center justify-center rounded-full bg-secondary text-[10px] font-bold text-muted-foreground ring-2 ring-card"
          style={{ width: size, height: size }}
        >
          +{extra}
        </span>
      )}
    </div>
  )
}

export function SectionLabel({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between px-1">
      <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{children}</h2>
      {action}
    </div>
  )
}

/** White card with a hairline border and the app's soft shadow. */
export function SoftCard({ children, className, onClick }: { children: React.ReactNode; className?: string; onClick?: () => void }) {
  const cls = cn('rounded-[20px] border border-border bg-card shadow-card', className)
  return onClick
    ? <button type="button" onClick={onClick} className={cn(cls, 'block w-full text-left active:scale-[0.99] transition-transform')}>{children}</button>
    : <div className={cls}>{children}</div>
}

/** Small equal-width action pill. Never wraps. */
export function ActionPill({
  children,
  onClick,
  tone = 'default',
  disabled,
  ariaLabel,
}: {
  children: React.ReactNode
  onClick: () => void
  tone?: 'default' | 'primary' | 'success' | 'danger'
  disabled?: boolean
  ariaLabel?: string
}) {
  const tones = {
    default: 'bg-secondary text-foreground',
    primary: 'bg-primary/10 text-primary',
    success: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    danger: 'bg-red-500/10 text-red-600 dark:text-red-400',
  }
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn(
        'inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12px] font-bold transition-transform active:scale-95 disabled:opacity-50',
        tones[tone],
      )}
    >
      {children}
    </button>
  )
}

export function StatusChip({ tone, children }: { tone: 'good' | 'warn' | 'bad' | 'neutral'; children: React.ReactNode }) {
  const tones = {
    good: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    warn: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    bad: 'bg-red-500/10 text-red-600 dark:text-red-400',
    neutral: 'bg-secondary text-muted-foreground',
  }
  return <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-bold', tones[tone])}>{children}</span>
}

export function EmptyPanel({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: React.ElementType
  title: string
  text: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center rounded-[24px] border border-dashed border-border bg-card/60 px-6 py-10 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <Icon className="h-7 w-7" strokeWidth={1.8} />
      </span>
      <p className="mt-4 text-[15px] font-bold text-foreground">{title}</p>
      <p className="mt-1 max-w-[260px] text-[12.5px] leading-relaxed text-muted-foreground">{text}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

/** Labelled form field used inside sheets. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{label}</label>
      {children}
      {hint && <p className="mt-1.5 text-[11.5px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  )
}

export const textInputClass =
  'h-12 w-full rounded-2xl border border-border bg-secondary/60 px-4 text-[15px] text-foreground placeholder:text-muted-foreground/60 focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20'

/** Primary full-width button for sheet footers. */
export function PrimaryButton({
  children,
  onClick,
  disabled,
  busy,
}: {
  children: React.ReactNode
  onClick: () => void
  disabled?: boolean
  busy?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-[15px] font-bold text-primary-foreground shadow-[0_8px_20px_-8px_rgba(109,94,252,0.7)] transition-transform active:scale-[0.99] disabled:opacity-50 disabled:shadow-none"
    >
      {busy ? 'Saving…' : children}
    </button>
  )
}

/** Circular header action on the hero. */
export function HeroIconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition-colors hover:bg-white/25 active:scale-95"
    >
      {children}
    </button>
  )
}

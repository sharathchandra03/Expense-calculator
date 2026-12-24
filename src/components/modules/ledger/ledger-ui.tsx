'use client'

import React from 'react'
import { motion } from 'framer-motion'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Bottom sheet that sits above the app shell but below the date/time pickers (z-10000). */
export function BottomSheet({
  title,
  subtitle,
  onClose,
  children,
  footer,
  tall,
}: {
  title: string
  subtitle?: string
  onClose: () => void
  children: React.ReactNode
  footer?: React.ReactNode
  tall?: boolean
}) {
  // Escape closes the sheet (keyboard / accessibility).
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-[9000] bg-black/55 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div className="pointer-events-none fixed inset-0 z-[9001] flex items-end justify-center sm:items-center sm:p-4">
        <motion.div
          initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
          transition={{ type: 'spring', damping: 32, stiffness: 320 }}
          className={cn(
            'pointer-events-auto flex w-full flex-col rounded-t-[28px] bg-card shadow-elevated sm:max-w-md sm:rounded-[28px]',
            tall ? 'h-[82vh]' : 'max-h-[82vh]'
          )}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border" />
          <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-3">
            <div className="min-w-0">
              <h3 className="text-[18px] font-bold leading-tight text-foreground">{title}</h3>
              {subtitle && <p className="mt-0.5 truncate text-[12px] text-muted-foreground">{subtitle}</p>}
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground active:scale-95"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
          {footer && <div className="border-t border-border px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">{footer}</div>}
          {!footer && <div className="h-[env(safe-area-inset-bottom)]" />}
        </motion.div>
      </div>
    </>
  )
}

/** Small chip used for filter choices. */
export function Chip({ active, onClick, children }: { active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[12.5px] font-semibold transition-colors active:scale-95',
        active ? 'border-primary bg-primary text-primary-foreground shadow-sm' : 'border-border bg-card text-foreground hover:bg-secondary'
      )}
    >
      {children}
    </button>
  )
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between px-1">
      <h3 className="text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground">{children}</h3>
      {right}
    </div>
  )
}

export function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('rounded-[20px] border border-border bg-card p-4 shadow-card', className)}>{children}</div>
}

export function EmptyBlock({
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
    <div className="flex flex-col items-center px-8 py-12 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-[22px] bg-primary/10">
        <Icon className="h-7 w-7 text-primary" />
      </span>
      <p className="mt-4 text-[16px] font-bold text-foreground">{title}</p>
      <p className="mt-1 max-w-[260px] text-[13px] leading-relaxed text-muted-foreground">{text}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

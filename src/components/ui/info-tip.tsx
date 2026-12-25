'use client'

import React from 'react'
import { createPortal } from 'react-dom'
import { Info } from 'lucide-react'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'

/**
 * Compact "(i)" button. Keeps screens short: show a one-line summary and
 * put the longer explanation behind this icon. Opens a small sheet; tap
 * anywhere to close. Safe to place inside clickable cards.
 */
export function InfoTip({
  title,
  children,
  className,
}: {
  title?: string
  children: React.ReactNode
  className?: string
}) {
  const [open, setOpen] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const stop = (e: React.SyntheticEvent) => {
    e.stopPropagation()
  }

  return (
    <>
      <button
        type="button"
        aria-label={title ? `About ${title}` : 'More info'}
        onClick={e => {
          e.stopPropagation()
          setOpen(true)
        }}
        className={cn(
          'inline-flex h-[18px] w-[18px] flex-shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary ring-1 ring-inset ring-primary/25 transition-transform active:scale-90',
          className,
        )}
      >
        <Info className="h-[12px] w-[12px]" strokeWidth={2.5} />
      </button>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <motion.div
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="fixed inset-0 z-[200] flex items-end justify-center bg-black/60 p-4 pb-8 backdrop-blur-[3px] sm:items-center"
            onClick={e => {
              stop(e)
              setOpen(false)
            }}
          >
            <motion.div
              initial={{ y: 40, opacity: 0, scale: 0.97 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              transition={{ type: 'spring', stiffness: 380, damping: 32 }}
              className="relative w-full max-w-sm overflow-hidden rounded-[24px] border border-primary/20 bg-card p-5 text-left shadow-2xl"
              onClick={stop}
            >
              <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-primary/20 blur-3xl" />
              <div className="relative flex items-start gap-3">
                <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#8b7bff] to-[#5b3df5] text-white shadow-lg shadow-primary/30">
                  <Info className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  {title && <p className="text-[16px] font-bold leading-tight text-foreground">{title}</p>}
                  <div className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{children}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="relative mt-4 h-11 w-full rounded-2xl bg-gradient-to-br from-[#7c6ffd] to-[#5b3df5] text-[14px] font-bold text-white shadow-md shadow-primary/30 active:scale-[0.98]"
              >
                Got it
              </button>
            </motion.div>
          </motion.div>,
          document.body,
        )}
    </>
  )
}

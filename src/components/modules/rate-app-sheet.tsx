'use client'

import React, { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ExternalLink, MessageSquare, Star, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { haptic } from '@/lib/haptics'
import { APP_NAME, PLAY_STORE_URL } from '@/lib/app-info'

const RATED_KEY = 'pennyflow-rated-stars'

const LABELS = ['', 'Poor', 'Could be better', 'Okay', 'Good', 'Love it']

/**
 * Rate sheet. Everyone, whatever the stars, gets the Google Play link: sending
 * only happy users to the store breaks Play's ratings policy. Lower scores also
 * get a private feedback option that opens a pre-filled support form.
 */
export function RateAppSheet({
  isOpen,
  onClose,
  onSendFeedback,
}: {
  isOpen: boolean
  onClose: () => void
  /** Opens the support feedback form with the chosen stars. */
  onSendFeedback: (stars: number) => void
}) {
  const [stars, setStars] = useState(0)
  const [previous, setPrevious] = useState(0)

  useEffect(() => {
    if (!isOpen) return
    try { setPrevious(Number(localStorage.getItem(RATED_KEY)) || 0) } catch {}
    setStars(0)
  }, [isOpen])

  const pick = (n: number) => {
    haptic(8)
    setStars(n)
    try { localStorage.setItem(RATED_KEY, String(n)) } catch {}
  }

  const openStore = () => {
    window.open(PLAY_STORE_URL, '_blank', 'noopener,noreferrer')
    onClose()
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div className="absolute inset-0 z-50 flex items-end justify-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={onClose} />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
            className="relative w-full rounded-t-[1.8rem] border-t border-border/60 bg-card p-5 pb-8 shadow-elevated"
            role="dialog"
            aria-modal="true"
            aria-label={`Rate ${APP_NAME}`}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-border" />
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-[18px] font-bold text-foreground">Enjoying {APP_NAME}?</h3>
                <p className="mt-1 text-[13px] text-muted-foreground">
                  {previous ? `You rated us ${previous} out of 5 before. Tap to change it.` : 'Tap a star to rate your experience.'}
                </p>
              </div>
              <button onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 flex justify-center gap-2" role="radiogroup" aria-label="Rating">
              {[1, 2, 3, 4, 5].map(n => (
                <button
                  key={n}
                  role="radio"
                  aria-checked={stars === n}
                  aria-label={`${n} star${n === 1 ? '' : 's'}`}
                  onClick={() => pick(n)}
                  className="flex h-12 w-12 items-center justify-center rounded-xl active:scale-90 transition-transform"
                >
                  <Star className={cn('h-8 w-8 transition-colors', n <= stars ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/40')} strokeWidth={1.8} />
                </button>
              ))}
            </div>
            <p className="mt-1 h-5 text-center text-[13px] font-semibold text-foreground">{LABELS[stars]}</p>

            <AnimatePresence initial={false}>
              {stars > 0 && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                  <div className="space-y-2.5 pt-4">
                    <button onClick={openStore} className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-[14px] font-bold text-primary-foreground active:scale-[0.99]">
                      <ExternalLink className="h-4 w-4" /> Rate on Google Play
                    </button>
                    {stars <= 3 && (
                      <button
                        onClick={() => { onClose(); onSendFeedback(stars) }}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border text-[14px] font-semibold text-foreground active:scale-[0.99]"
                      >
                        <MessageSquare className="h-4 w-4" /> Tell us what to improve
                      </button>
                    )}
                    <p className="text-center text-[11px] text-muted-foreground">
                      {stars <= 3 ? 'Private feedback goes straight to our team and helps us fix things faster.' : 'Thank you. Reviews help other people find PennyFlow.'}
                    </p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** Shared handler: stash the chosen stars and open the support feedback form. */
export function openFeedbackForm(stars: number, navigate: (tab: string) => void) {
  try { sessionStorage.setItem('pennyflow:support-preset', JSON.stringify({ category: 'feedback', rating: stars })) } catch {}
  navigate('support')
}

'use client'

import React from 'react'
import { ArrowLeft } from 'lucide-react'
import { cn } from '@/lib/utils'
import { goBack } from '@/lib/navigation'

interface BackButtonProps {
  /** `hero` sits on the purple gradient header; `plain` sits on the page background. */
  variant?: 'hero' | 'plain'
  label?: string
  className?: string
  /** Override the default "go back to where I came from" behaviour. */
  onClick?: () => void
}

/** Circular back button for the top-left of a screen. Matches the Settings header button. */
export function BackButton({ variant = 'plain', label = 'Back', className, onClick }: BackButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick ?? goBack}
      aria-label={label}
      className={cn(
        'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full transition-colors active:scale-95',
        variant === 'hero' ? 'bg-white/15 text-white hover:bg-white/25' : 'bg-secondary text-foreground hover:bg-accent',
        className,
      )}
    >
      <ArrowLeft className="h-5 w-5" />
    </button>
  )
}

'use client'

import React from 'react'
import { BackButton } from '@/components/ui/back-button'

interface PageHeaderProps {
  title: string
  subtitle?: string
  action?: React.ReactNode
}

export function PageHeader({ title, subtitle, action }: PageHeaderProps) {
  return (
    <div className="flex items-start justify-between mb-6 animate-fade-in-up">
      <div className="flex items-start gap-3">
        <BackButton className="self-center" />
        <div>
          <h1 className="text-[22px] font-bold text-foreground tracking-tight leading-tight">{title}</h1>
          {subtitle && <p className="text-[13px] text-muted-foreground mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="flex-shrink-0">{action}</div>}
    </div>
  )
}

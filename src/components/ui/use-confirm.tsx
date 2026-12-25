'use client'

import React, { useCallback, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'

interface ConfirmOptions {
  title: string
  message: string
  confirmLabel?: string
  variant?: 'danger' | 'warning'
}

/**
 * Promise-style confirmation so any delete/duplicate handler can simply
 * `if (!(await confirm({...}))) return`. Render `dialog` once in the component.
 */
export function useConfirm() {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null)
  const resolver = useRef<((ok: boolean) => void) | null>(null)

  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>(resolve => {
    resolver.current?.(false)
    resolver.current = resolve
    setOpts(options)
  }), [])

  const settle = (ok: boolean) => {
    resolver.current?.(ok)
    resolver.current = null
    setOpts(null)
  }

  const dialog = (
    <ConfirmDialog
      isOpen={!!opts}
      title={opts?.title ?? ''}
      message={opts?.message ?? ''}
      confirmLabel={opts?.confirmLabel ?? 'Delete'}
      variant={opts?.variant ?? 'danger'}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  )
  return { confirm, dialog }
}

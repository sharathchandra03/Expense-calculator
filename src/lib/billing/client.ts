'use client'

import { supabase } from '@/lib/supabase'

export class BillingApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly detail?: unknown,
  ) {
    super(message)
    this.name = 'BillingApiError'
  }
}

export async function billingRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('Content-Type', 'application/json')
  const { data } = await supabase.auth.getSession()
  if (data.session?.access_token) headers.set('Authorization', `Bearer ${data.session.access_token}`)

  let response: Response
  try {
    response = await fetch(`/api/billing${path}`, { ...init, headers, cache: 'no-store' })
  } catch {
    throw new BillingApiError('network_error', 'Could not reach PennyFlow billing. Check your connection.', 0)
  }
  const body = await response.json().catch(() => ({})) as {
    error?: { code?: string; message?: string; detail?: unknown }
  }
  if (!response.ok) {
    throw new BillingApiError(
      body.error?.code ?? 'request_failed',
      body.error?.message ?? 'Billing request failed.',
      response.status,
      body.error?.detail,
    )
  }
  return body as T
}

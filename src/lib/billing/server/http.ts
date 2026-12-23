import 'server-only'
import { NextResponse } from 'next/server'
import type { FeatureEntitlement } from '../types'
import { EntitlementError } from './entitlements'

export const billingNoStore = { 'Cache-Control': 'no-store, private' }

const billingHits = new Map<string, { count: number; resetAt: number }>()
export function billingRateLimited(key: string, limit: number, windowMs = 60_000): boolean {
  const now = Date.now()
  const current = billingHits.get(key)
  if (!current || current.resetAt <= now) {
    billingHits.set(key, { count: 1, resetAt: now + windowMs })
    if (billingHits.size > 5000) {
      for (const [entryKey, entry] of billingHits) {
        if (entry.resetAt <= now) billingHits.delete(entryKey)
      }
    }
    return false
  }
  current.count += 1
  return current.count > limit
}

export function billingJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: billingNoStore })
}

export function billingFail(status: number, code: string, message: string, detail?: unknown) {
  return billingJson({ error: { code, message, detail } }, status)
}

export function unauthenticated() {
  return billingFail(401, 'unauthenticated', 'Please sign in to manage your PennyFlow plan.')
}

export function entitlementFailure(error: unknown) {
  if (error instanceof EntitlementError) {
    const detail: FeatureEntitlement | undefined = error.entitlement
    return billingFail(error.status, error.code, error.message, detail)
  }
  return null
}

export function billingServerError(scope: string, error: unknown) {
  console.error(`[billing:${scope}]`, error instanceof Error ? error.message : 'unknown error')
  return billingFail(500, 'internal_error', 'Something went wrong. Please try again.')
}

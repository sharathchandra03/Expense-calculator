'use client'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { isBiometricAvailable, verifyWithBiometric } from '@/lib/biometric'
import { useToast } from '@/components/ui/toast-notification'
import { getAppConfig } from '@/lib/app-config'

/**
 * Shared "reveal balances" state for every screen that hides money behind the
 * device lock (Accounts wealth hero, All Accounts, ...).
 *
 * The flag lives in module memory only: a user who unlocks once stays unlocked
 * on every screen until they tap the eye/toggle again or the app process is
 * closed (a fresh launch starts hidden). It is never written to storage.
 */
let revealed = false
const listeners = new Set<() => void>()

function setRevealed(next: boolean) {
  if (revealed === next) return
  revealed = next
  listeners.forEach(l => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useBalanceVisibility() {
  const { showToast } = useToast()
  const showBalance = useSyncExternalStore(subscribe, () => revealed, () => false)
  const [bioAvailable, setBioAvailable] = useState(false)
  const [verifying, setVerifying] = useState(false)

  useEffect(() => { isBiometricAvailable().then(setBioAvailable) }, [])

  const toggleBalance = useCallback(async () => {
    if (revealed) { setRevealed(false); return }
    // Settings > Account Balance Lock: only ask for the device lock when it is on.
    if (bioAvailable && getAppConfig().accountBalanceLock) {
      setVerifying(true)
      const ok = await verifyWithBiometric()
      setVerifying(false)
      if (!ok) { showToast('Authentication failed', 'error'); return }
    }
    setRevealed(true)
  }, [bioAvailable, showToast])

  return { showBalance, verifying, bioAvailable, toggleBalance }
}

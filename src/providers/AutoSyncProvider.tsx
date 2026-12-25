'use client'

import React, { useEffect, useRef, useState } from 'react'
import { useAuth } from '@/providers/AuthProvider'
import { useSubscription } from '@/providers/SubscriptionProvider'
import { SyncService, SYNCED_PREFERENCE_LS_KEYS } from '@/services/SyncService'
import { isSupabaseConfigured } from '@/lib/supabase'
import { db } from '@/db/schema'
import { getAppConfig } from '@/lib/app-config'
import { CLOUD_SYNC_TABLES, USER_CONTENT_TABLES } from '@/db/user-data-registry'

const AUTO_BACKUP_INTERVAL_MS = 10 * 60_000  // scheduled backup every 10 minutes
const DEBOUNCE_MS = 30_000  // 30 seconds after last REAL data change before pushing

/**
 * Tables that change on nearly every user interaction (every transaction write,
 * every screen open) but contain data that is already captured by other tables
 * or regenerated on demand. Excluding them from triggering a debounced push
 * prevents the sync from firing constantly during normal use.
 */
const HIGH_CHURN_TABLES = new Set(['notifications', 'systemLogs', 'financialBriefs'])

/**
 * Patch localStorage ONCE so same-tab writes to a synced preference key emit a
 * `pennyflow:prefs-changed` event. The native `storage` event only fires in
 * OTHER tabs, so without this a user changing (say) their dashboard layout in
 * the active tab would not trigger a cloud backup until some unrelated DB write
 * or a tab-focus push happened. Idempotent and SSR-safe.
 */
let prefsPatched = false
function patchLocalStorageForPrefSync() {
  if (prefsPatched || typeof window === 'undefined') return
  prefsPatched = true
  const syncedKeys = new Set(SYNCED_PREFERENCE_LS_KEYS)
  const emit = (key: string) => {
    if (syncedKeys.has(key)) {
      window.dispatchEvent(new Event('pennyflow:prefs-changed'))
    }
  }
  const origSet = localStorage.setItem.bind(localStorage)
  const origRemove = localStorage.removeItem.bind(localStorage)
  localStorage.setItem = (key: string, value: string) => {
    origSet(key, value)
    emit(key)
  }
  localStorage.removeItem = (key: string) => {
    origRemove(key)
    emit(key)
  }
}

/**
 * AutoSyncProvider — Cloud sync orchestrator
 *
 * BEHAVIOR:
 * - Guest users (not logged in): No sync. Data stays in local IndexedDB only.
 * - First login (guest had local data): MERGE local into cloud account (local wins).
 * - Login after logout (local is empty): RESTORE from cloud.
 * - Already linked (returning user with data): PUSH to cloud as backup.
 * - On every DB change while logged in: debounced push to cloud.
 * - On tab focus while logged in: push to cloud (never pull/overwrite).
 * - On logout: data is pushed to cloud first, then local is cleared.
 *
 * GUARANTEES:
 * - App updates/deploys NEVER touch user data (local or cloud).
 * - Local data is NEVER overwritten by cloud unless local is confirmed empty.
 * - Guest data is NEVER lost — it migrates to cloud on first login.
 */
export function AutoSyncProvider({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const [restoring, setRestoring] = useState(false)
  const { can, loading: subscriptionLoading } = useSubscription()
  const cloudSyncEnabled = can('cloud_sync')
  const pushTimer = useRef<NodeJS.Timeout | null>(null)
  const hasInitialized = useRef(false)
  const isSyncing = useRef(false)
  const lastPushTime = useRef(0)
  const MIN_PUSH_INTERVAL = 60_000  // never push more than once per minute

  const lastUserId = useRef<string | null>(null)

  // A provider instance survives auth changes. Reset first-run sync state when
  // the authenticated identity changes so one user's initialization can never
  // suppress another user's ownership/restore checks.
  useEffect(() => {
    const next = user?.id ?? null
    if (lastUserId.current !== next) {
      hasInitialized.current = false
      isSyncing.current = false
      lastUserId.current = next
    }
  }, [user?.id])

  // Patch localStorage once so same-tab preference writes can be detected.
  useEffect(() => {
    patchLocalStorageForPrefSync()
  }, [])

  // On login: sync data based on state
  // Case 1: Guest had local data → push it to their cloud account (migrate guest→cloud)
  // Case 2: Local is empty (fresh login after logout) → restore from cloud
  // Case 3: Already linked, local has data → push as backup
  useEffect(() => {
    if (!isSupabaseConfigured || !cloudSyncEnabled || subscriptionLoading) return
    if (!user || loading) return
    if (hasInitialized.current) return

    const initSync = async () => {
      if (isSyncing.current) return
      isSyncing.current = true
      hasInitialized.current = true

      try {
        const localCounts = await Promise.all(USER_CONTENT_TABLES.map((tableName) => db.table(tableName).count()))
        const localHasData = localCounts.some((count) => count > 0)

        const isLinked = SyncService.isAccountLinked(user.id)

        if (localHasData && !isLinked) {
          // CASE 1: Guest data is merged by record key with any existing cloud
          // backup. Ownership is marked linked only after the atomic save wins.
          const result = await SyncService.mergeLocalIntoCloud(user.id)
          if (!result.success) hasInitialized.current = false
        } else if (localHasData && isLinked) {
          // CASE 3: Optimistic generation checks prevent a stale device from
          // overwriting a newer backup.
          const result = await SyncService.pushToCloud(user.id)
          if (!result.success && result.code !== 'conflict') hasInitialized.current = false
        } else if (!localHasData) {
          // CASE 2: Local is empty → restore from cloud.
          setRestoring(true)
          const result = await SyncService.pullFromCloud(user.id)
          if (result.success) {
            SyncService.markAccountLinked(user.id)
            // Every screen read its settings before the restore finished, so
            // reload once to show the restored data instead of an empty app.
            if (!result.isEmpty) {
              window.location.reload()
              return
            }
            setRestoring(false)
            return
          }
          setRestoring(false)
          hasInitialized.current = false
        }
      } catch {
        // Sync failed silently — local data is safe regardless
      } finally {
        isSyncing.current = false
      }
    }

    initSync()
  }, [user, loading, cloudSyncEnabled, subscriptionLoading])

  // Auto-push after any local DB change (debounced)
  useEffect(() => {
    if (!isSupabaseConfigured || !user || !cloudSyncEnabled) return

    const debouncedPush = () => {
      if (pushTimer.current) clearTimeout(pushTimer.current)
      pushTimer.current = setTimeout(async () => {
        if (isSyncing.current || !user || !getAppConfig().autoBackupEnabled) return
        const now = Date.now()
        if (now - lastPushTime.current < MIN_PUSH_INTERVAL) return
        isSyncing.current = true
        lastPushTime.current = now
        try {
          await SyncService.pushToCloud(user.id)
        } catch {
          // Push failed silently — will retry on next change
        } finally {
          isSyncing.current = false
        }
      }, DEBOUNCE_MS)
    }

    // Listen to all table changes via Dexie hooks.
    // HIGH_CHURN_TABLES (notifications, systemLogs, financialBriefs) are still
    // SYNC_TABLES (they're backed up) but they DON'T trigger the debounced push
    // because they change on every screen open and every transaction. User data
    // tables (transactions, accounts, goals, budgets …) trigger the push only.
    const tables = CLOUD_SYNC_TABLES
      .filter((name) => !HIGH_CHURN_TABLES.has(name))
      .map((name) => ({ table: db.table(name), name }))

    const hooks: (() => void)[] = []

    tables.forEach(({ table }) => {
      const createHook = () => debouncedPush()
      const updateHook = () => debouncedPush()
      const deleteHook = () => debouncedPush()

      table.hook('creating', createHook)
      table.hook('updating', updateHook)
      table.hook('deleting', deleteHook)

      hooks.push(
        () => table.hook('creating').unsubscribe(createHook),
        () => table.hook('updating').unsubscribe(updateHook),
        () => table.hook('deleting').unsubscribe(deleteHook),
      )
    })

    // Preference/UI data lives in localStorage (dashboard layout, notes,
    // theme, recent searches, ...) and never touches Dexie, so it wouldn't
    // otherwise trigger a push. Listen for cross-tab `storage` events and the
    // same-tab `pennyflow:prefs-changed` event (see patchLocalStorage below)
    // so those changes are backed up too.
    const onStorage = () => debouncedPush()
    window.addEventListener('storage', onStorage)
    window.addEventListener('pennyflow:prefs-changed', onStorage)

    return () => {
      hooks.forEach(unsub => unsub())
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pennyflow:prefs-changed', onStorage)
      if (pushTimer.current) clearTimeout(pushTimer.current)
    }
  }, [user, cloudSyncEnabled])

  // Scheduled backup: every 10 minutes while signed in. SyncService skips the
  // upload when nothing changed since the last backup.
  useEffect(() => {
    if (!isSupabaseConfigured || !user || !cloudSyncEnabled) return
    const timer = window.setInterval(async () => {
      if (!getAppConfig().autoBackupEnabled) return
      if (isSyncing.current || !hasInitialized.current) return
      isSyncing.current = true
      lastPushTime.current = Date.now()
      try {
        await SyncService.pushToCloud(user.id)
      } catch {
        // Retries at the next interval.
      } finally {
        isSyncing.current = false
      }
    }, AUTO_BACKUP_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [user, cloudSyncEnabled])
  // On app focus: push local changes to cloud (NEVER pull/overwrite)
  // This ensures cloud always has the latest without risking local data
  useEffect(() => {
    if (!isSupabaseConfigured || !user || !cloudSyncEnabled) return

    const handleVisibility = async () => {
      if (document.visibilityState === 'visible' && !isSyncing.current && user && getAppConfig().autoBackupEnabled) {
        const now = Date.now()
        // Share the same rate-limit ref as the debounced push so they don't both
        // fire when the user comes back to the tab right after changing data.
        if (now - lastPushTime.current < MIN_PUSH_INTERVAL) return
        lastPushTime.current = now
        isSyncing.current = true
        try {
          await SyncService.pushToCloud(user.id)
        } catch {
          // Push failed silently
        } finally {
          isSyncing.current = false
        }
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [user, cloudSyncEnabled])

  return (
    <>
      {children}
      {restoring && (
        <div
          role="status"
          aria-label="Restoring your data"
          className="fixed inset-0 z-[300] flex flex-col items-center justify-center gap-3 bg-background text-foreground"
        >
          <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-primary/25 border-t-primary" />
          <p className="text-sm font-medium text-muted-foreground">Restoring your data…</p>
        </div>
      )}
    </>
  )
}

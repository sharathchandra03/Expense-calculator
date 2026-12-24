import { db } from '@/db/schema'
import {
  USER_CONTENT_TABLES,
  USER_LOCAL_STORAGE_KEYS,
} from '@/db/user-data-registry'

export const LOCAL_OWNER_KEY = 'pennyflow-local-owner-v1'
const LEGACY_LINKED_KEY = 'pennyflow-account-linked'
const AUTH_STORAGE_KEY = 'pennyflow-auth'

type LocalOwner = 'guest' | `user:${string}`

export interface LocalAccessResult {
  allowed: boolean
  owner: LocalOwner
  reason?: 'signed_out_account_data' | 'different_account'
  ownerUserId?: string
}

function userOwner(userId: string): LocalOwner {
  return `user:${userId}`
}

function parseOwner(value: string | null): LocalOwner | null {
  if (value === 'guest') return value
  if (value?.startsWith('user:') && value.length > 5) return value as LocalOwner
  return null
}

function ownerUserId(owner: LocalOwner): string | undefined {
  return owner.startsWith('user:') ? owner.slice(5) : undefined
}

export class LocalDataService {
  static async hasUserContent(): Promise<boolean> {
    const counts = await Promise.all(USER_CONTENT_TABLES.map(name => db.table(name).count()))
    return counts.some(count => count > 0)
  }

  static currentOwner(): LocalOwner | null {
    if (typeof window === 'undefined') return null
    return parseOwner(localStorage.getItem(LOCAL_OWNER_KEY))
  }

  static setGuestOwner(): void {
    localStorage.setItem(LOCAL_OWNER_KEY, 'guest')
  }

  static claimForUser(userId: string): void {
    localStorage.setItem(LOCAL_OWNER_KEY, userOwner(userId))
  }

  /**
   * Resolve the browser database owner before any financial UI is rendered.
   * Legacy installs use the old linked-account marker when available. Content
   * with no marker is treated as guest data and can be claimed once on sign-in.
   */
  static async resolveAccess(userId: string | null): Promise<LocalAccessResult> {
    const hasContent = await this.hasUserContent()
    let owner = this.currentOwner()

    if (!owner) {
      const legacyLinked = localStorage.getItem(LEGACY_LINKED_KEY)
      if (legacyLinked) owner = userOwner(legacyLinked)
      else if (hasContent) owner = 'guest'
      else owner = userId ? userOwner(userId) : 'guest'
      localStorage.setItem(LOCAL_OWNER_KEY, owner)
    }

    const linkedUser = ownerUserId(owner)
    if (!linkedUser) {
      if (userId) {
        this.claimForUser(userId)
        const claimed = userOwner(userId)
        return { allowed: true, owner: claimed, ownerUserId: userId }
      }
      return { allowed: true, owner }
    }
    if (userId === linkedUser) return { allowed: true, owner, ownerUserId: linkedUser }
    if (!userId) {
      return { allowed: false, owner, ownerUserId: linkedUser, reason: 'signed_out_account_data' }
    }
    return { allowed: false, owner, ownerUserId: linkedUser, reason: 'different_account' }
  }

  /** Clear every Dexie table in one transaction. */
  static async clearDatabase(): Promise<void> {
    await db.transaction('rw', db.tables, async () => {
      for (const table of db.tables) await table.clear()
    })
  }

  /**
   * Clear all user-owned browser state while preserving the Supabase auth token
   * until its owner explicitly signs out.
   */
  static async clearDevice(options: { nextOwnerUserId?: string; preserveTheme?: boolean } = {}): Promise<void> {
    await this.clearDatabase()

    const theme = options.preserveTheme ? localStorage.getItem('finance-os-theme') : null
    for (const key of USER_LOCAL_STORAGE_KEYS) localStorage.removeItem(key)

    // Defense in depth for future user preferences not yet added to the registry.
    const extra: string[] = []
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (!key || key === AUTH_STORAGE_KEY) continue
      if (key.startsWith('finance-os-') || key.startsWith('pennyflow-')) extra.push(key)
    }
    extra.forEach(key => localStorage.removeItem(key))
    localStorage.removeItem('hiddenSuggestedTags')

    if (theme !== null) localStorage.setItem('finance-os-theme', theme)
    if (options.nextOwnerUserId) this.claimForUser(options.nextOwnerUserId)
    else this.setGuestOwner()

    try {
      navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_USER_CACHES' })
      if ('caches' in window) {
        const names = await caches.keys()
        await Promise.all(names.map(name => caches.delete(name)))
      }
    } catch {
      // API responses are independently excluded from service-worker caching.
    }
  }
}

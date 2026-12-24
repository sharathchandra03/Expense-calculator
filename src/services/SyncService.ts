import { supabase, isSupabaseConfigured } from '@/lib/supabase'
import { db } from '@/db/schema'
import { BACKUP_PREFERENCE_KEYS, USER_CONTENT_TABLES, USER_DATA_TABLES, type UserDataTableName } from '@/db/user-data-registry'
import { DataExportService, recordBackup, type FullBackupFile } from '@/services/DataExportService'
import { LocalDataService } from '@/services/LocalDataService'

export const SYNCED_PREFERENCE_LS_KEYS: readonly string[] = BACKUP_PREFERENCE_KEYS

const LINKED_KEY = 'pennyflow-account-linked'
const generationKey = (userId: string) => `pennyflow-cloud-generation:${userId}`
const checksumKey = (userId: string) => `pennyflow-cloud-checksum:${userId}`

interface CloudSnapshot {
  generation: string
  checksum: string
  backup_version: number
  updated_at: string
  table_counts: Record<string, number>
  preferences: Record<string, unknown>
  tables: Record<string, unknown>
}

interface SyncResult {
  success: boolean
  error?: string
  code?: 'conflict' | 'not_configured' | 'owner_mismatch'
  isEmpty?: boolean
}

const LEGACY_PREFERENCE_KEYS: Record<string, string> = {
  currency: 'finance-os-currency',
  theme: 'finance-os-theme',
  notifications: 'finance-os-notifications',
  profile: 'finance-os-profile',
  onboardingDone: 'finance-os-onboarding-done',
  recentSearches: 'finance-os-recent-searches',
  onboardingLastShown: 'finance-os-onboarding-last-shown',
  appConfig: 'pennyflow-app-config',
  hiddenCategories: 'pennyflow-hidden-categories',
  categoryOrder: 'pennyflow-category-order',
  customAccountTypes: 'pennyflow-custom-account-types',
  hiddenAccountTypes: 'pennyflow-hidden-account-types',
  dashOrder: 'pennyflow-dash-order',
  dashHidden: 'pennyflow-dash-hidden',
  dashCompact: 'pennyflow-dash-compact',
  quickActions: 'pennyflow-quick-actions',
  overviewOrder: 'pennyflow-overview-order',
  analyticsOrder: 'pennyflow-analytics-order',
  pennyflowTheme: 'pennyflow-theme',
  notes: 'pennyflow-notes',
}

function randomGeneration(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function primaryKeyFor(tableName: UserDataTableName, row: unknown, index: number): string {
  const keyPath = db.table(tableName).schema.primKey.keyPath
  if (row && typeof row === 'object' && !Array.isArray(row) && typeof keyPath === 'string') {
    const value = (row as Record<string, unknown>)[keyPath]
    if (value !== undefined && value !== null) return JSON.stringify(value)
  }
  return `__row_${index}_${JSON.stringify(row)}`
}

/** Local rows win an ID conflict; cloud-only rows are retained. */
function mergeBackups(local: FullBackupFile, cloud: FullBackupFile): FullBackupFile {
  const tables = {} as Record<UserDataTableName, unknown[]>
  for (const name of USER_DATA_TABLES) {
    const merged = new Map<string, unknown>()
    cloud.tables[name].forEach((row, index) => merged.set(primaryKeyFor(name, row, index), row))
    local.tables[name].forEach((row, index) => merged.set(primaryKeyFor(name, row, index), row))
    tables[name] = [...merged.values()]
  }
  return {
    app: 'pennyflow',
    type: 'full-backup',
    version: 2,
    exportDate: new Date().toISOString(),
    tables,
    preferences: { ...cloud.preferences, ...local.preferences },
  }
}

function legacyPreferences(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const localKey = LEGACY_PREFERENCE_KEYS[key]
      ?? ((BACKUP_PREFERENCE_KEYS as readonly string[]).includes(key) ? key : undefined)
    if (localKey && typeof raw === 'string') out[localKey] = raw
  }
  return out
}

export class SyncService {
  private static expectedGeneration(userId: string): string | null {
    return localStorage.getItem(generationKey(userId))
  }

  private static rememberGeneration(userId: string, generation: string): void {
    localStorage.setItem(generationKey(userId), generation)
  }

  /** One consistent read of everything this user owns, from the structured tables. */
  private static async fetchAtomicBackup(userId: string): Promise<{ backup: FullBackupFile; row: CloudSnapshot } | null> {
    const { data, error } = await supabase.rpc('load_user_snapshot', { p_user_id: userId })
    if (error) {
      // 42883 / PGRST202: the structured-storage migration is not applied yet.
      if (error.code === '42883' || error.code === 'PGRST202') return null
      throw new Error(`Cloud backup read failed: ${error.message}`)
    }
    if (!data) return null
    const row = data as CloudSnapshot
    const tables = row.tables ?? {}
    for (const name of USER_DATA_TABLES) {
      const rows = tables[name]
      const expected = Number(row.table_counts?.[name] ?? 0)
      if (!Array.isArray(rows) || rows.length !== expected) {
        throw new Error(`Cloud data is incomplete: ${name} row count does not match.`)
      }
    }
    // Rows come back in database order, so integrity is checked by row counts.
    const backup = await DataExportService.validateFullBackup({
      app: 'pennyflow',
      type: 'full-backup',
      version: 2,
      exportDate: row.updated_at,
      tables,
      preferences: row.preferences,
    })
    return { backup, row }
  }

  private static async fetchLegacyBackup(userId: string): Promise<FullBackupFile | null> {
    const { data: rows, error } = await supabase
      .from('user_data')
      .select('table_name, data')
      .eq('user_id', userId)
    if (error) throw new Error(`Legacy cloud backup read failed: ${error.message}`)
    if (!rows?.length) return null

    const tables = Object.fromEntries(
      USER_DATA_TABLES.map(name => [name, [] as unknown[]]),
    ) as unknown as Record<UserDataTableName, unknown[]>
    let preferences: Record<string, string> = {}
    for (const row of rows) {
      if (row.table_name === '_preferences') {
        preferences = legacyPreferences(row.data)
      } else if ((USER_DATA_TABLES as readonly string[]).includes(row.table_name) && Array.isArray(row.data)) {
        tables[row.table_name as UserDataTableName] = row.data
      }
    }
    return DataExportService.validateFullBackup({
      app: 'pennyflow',
      type: 'full-backup',
      version: 2,
      exportDate: new Date().toISOString(),
      tables,
      preferences,
    })
  }

  static async pushToCloud(userId: string): Promise<SyncResult> {
    if (!isSupabaseConfigured) return { success: false, code: 'not_configured', error: 'Cloud backup is not configured.' }
    const owner = LocalDataService.currentOwner()
    if (owner !== `user:${userId}`) {
      return { success: false, code: 'owner_mismatch', error: 'This device data is not owned by the signed-in account.' }
    }

    try {
      const backup = await DataExportService.buildFullBackup()
      if (!backup.integrity) throw new Error('Backup integrity manifest was not created.')
      const expected = this.expectedGeneration(userId)
      // Nothing changed since the last successful upload: skip the write.
      if (expected && localStorage.getItem(checksumKey(userId)) === backup.integrity.checksum) {
        localStorage.setItem('pennyflow-last-sync', new Date().toISOString())
        return { success: true }
      }

      // A linked/stale device with no known generation must never overwrite an
      // existing backup. Initial guest migration uses mergeLocalIntoCloud().
      if (!expected) {
        const existing = await this.fetchAtomicBackup(userId)
        if (existing) {
          return {
            success: false,
            code: 'conflict',
            error: 'A newer cloud backup already exists. Restore or merge it before backing up this device.',
          }
        }
      }

      const generation = randomGeneration()
      const { error } = await supabase.rpc('save_user_snapshot', {
        p_user_id: userId,
        p_expected_generation: expected,
        p_new_generation: generation,
        p_tables: backup.tables,
        p_preferences: backup.preferences,
        p_checksum: backup.integrity.checksum,
        p_backup_version: backup.version,
      })
      if (error) {
        if (error.message.includes('backup_conflict')) {
          return { success: false, code: 'conflict', error: 'Cloud backup changed on another device. Nothing was overwritten.' }
        }
        return { success: false, error: error.message }
      }

      this.rememberGeneration(userId, generation)
      localStorage.setItem(checksumKey(userId), backup.integrity.checksum)
      localStorage.setItem('pennyflow-last-sync', new Date().toISOString())
      recordBackup('cloud')
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Cloud backup failed.' }
    }
  }

  /** Kept for callers that only know a preference changed; backups are atomic. */
  static async pushPreferences(userId: string): Promise<void> {
    const result = await this.pushToCloud(userId)
    if (!result.success) throw new Error(result.error || 'Cloud backup failed.')
  }

  static async pullFromCloud(userId: string): Promise<SyncResult> {
    if (!isSupabaseConfigured) return { success: false, code: 'not_configured', error: 'Cloud backup is not configured.' }
    try {
      const counts = await Promise.all(USER_CONTENT_TABLES.map(name => db.table(name).count()))
      if (counts.some(count => count > 0)) {
        return { success: false, error: 'Local data is not empty. Use the explicit merge or restore action.' }
      }

      const atomic = await this.fetchAtomicBackup(userId)
      const backup = atomic?.backup ?? await this.fetchLegacyBackup(userId)
      if (!backup) return { success: true, isEmpty: true }

      await DataExportService.restoreFullBackup(backup)
      if (atomic) this.rememberGeneration(userId, atomic.row.generation)
      this.markAccountLinked(userId)
      localStorage.setItem('pennyflow-last-sync', new Date().toISOString())
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Cloud restore failed.' }
    }
  }

  static async mergeLocalIntoCloud(userId: string): Promise<SyncResult> {
    if (!isSupabaseConfigured) return { success: false, code: 'not_configured', error: 'Cloud backup is not configured.' }
    try {
      const local = await DataExportService.buildFullBackup()
      const atomic = await this.fetchAtomicBackup(userId)
      const cloud = atomic?.backup ?? await this.fetchLegacyBackup(userId)

      if (cloud) {
        const merged = mergeBackups(local, cloud)
        await DataExportService.restoreFullBackup(merged)
      }
      if (atomic) this.rememberGeneration(userId, atomic.row.generation)

      const result = await this.pushToCloud(userId)
      if (result.success) this.markAccountLinked(userId)
      return result
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Cloud merge failed.' }
    }
  }

  static async forceRestoreFromCloud(userId: string): Promise<SyncResult> {
    if (!isSupabaseConfigured) return { success: false, code: 'not_configured', error: 'Cloud backup is not configured.' }
    try {
      const atomic = await this.fetchAtomicBackup(userId)
      const backup = atomic?.backup ?? await this.fetchLegacyBackup(userId)
      if (!backup) return { success: true, isEmpty: true }

      await DataExportService.restoreFullBackup(backup)
      if (atomic) this.rememberGeneration(userId, atomic.row.generation)
      this.markAccountLinked(userId)
      localStorage.setItem('pennyflow-last-sync', new Date().toISOString())
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Cloud restore failed.' }
    }
  }

  /** Existing cloud data remains readable and deletable after downgrade. */
  static async deleteCloudBackup(userId: string): Promise<SyncResult> {
    if (!isSupabaseConfigured) return { success: false, code: 'not_configured', error: 'Cloud backup is not configured.' }
    try {
      const [{ error: snapshotError }, { error: legacyError }] = await Promise.all([
        supabase.rpc('delete_user_snapshot', { p_user_id: userId }),
        supabase.from('user_data').delete().eq('user_id', userId),
      ])
      if (snapshotError) throw snapshotError
      if (legacyError) throw legacyError
      // Pre-structured-storage rollback copy, if the old table still exists.
      await supabase.from('user_backups').delete().eq('user_id', userId)
      localStorage.removeItem(generationKey(userId))
      localStorage.removeItem(checksumKey(userId))
      localStorage.removeItem('pennyflow-last-sync')
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : 'Cloud backup deletion failed.' }
    }
  }

  static getLastSync(): string | null {
    return localStorage.getItem('pennyflow-last-sync')
  }

  static hasEverSynced(): boolean {
    return Boolean(localStorage.getItem('pennyflow-last-sync'))
  }

  static markAccountLinked(userId: string): void {
    localStorage.setItem(LINKED_KEY, userId)
    LocalDataService.claimForUser(userId)
  }

  static isAccountLinked(userId: string): boolean {
    return localStorage.getItem(LINKED_KEY) === userId
  }
}


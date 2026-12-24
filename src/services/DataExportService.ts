/**
 * DataExportService
 *
 * Creates and restores complete, versioned PennyFlow backups. Required table
 * reads fail closed, current backups carry row counts and a SHA-256 checksum,
 * and restore replaces every table in one Dexie transaction.
 */

import { Transaction, Bill, Goal, Asset, Lending, Budget, db } from '@/db/schema'
import {
  BACKUP_PREFERENCE_KEYS,
  USER_DATA_TABLES,
  isBackupPreferenceKey,
  type UserDataTableName,
} from '@/db/user-data-registry'

const BACKUP_VERSION = 3
const BACKUP_ALGORITHM = 'SHA-256' as const

export interface BackupIntegrity {
  algorithm: typeof BACKUP_ALGORITHM
  checksum: string
  tableCounts: Record<UserDataTableName, number>
}

/** Shape of the local backup file this app produces. */
export interface FullBackupFile {
  app: 'pennyflow'
  type: 'full-backup'
  version: number
  exportDate: string
  tables: Record<UserDataTableName, unknown[]>
  preferences: Record<string, string>
  integrity?: BackupIntegrity
}

/** localStorage key that records the most recent backup (any destination). */
export const LAST_BACKUP_KEY = 'pennyflow-last-backup'

export interface LastBackupInfo {
  at: string
  destination: 'local' | 'cloud'
}

interface SaveFilePickerHandle {
  createWritable(): Promise<{
    write(data: Blob): Promise<void>
    close(): Promise<void>
  }>
}

type SaveFilePickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName: string
    types: Array<{ description: string; accept: Record<string, string[]> }>
  }) => Promise<SaveFilePickerHandle>
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('')
}

function canonicalPayload(
  tables: Record<UserDataTableName, unknown[]>,
  preferences: Record<string, string>,
): string {
  const orderedTables = Object.fromEntries(USER_DATA_TABLES.map(name => [name, tables[name] ?? []]))
  const orderedPreferences = Object.fromEntries(
    BACKUP_PREFERENCE_KEYS
      .filter(key => Object.prototype.hasOwnProperty.call(preferences, key))
      .map(key => [key, preferences[key]]),
  )
  return JSON.stringify({ tables: orderedTables, preferences: orderedPreferences })
}

async function checksumFor(
  tables: Record<UserDataTableName, unknown[]>,
  preferences: Record<string, string>,
): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Secure backup checksums are unavailable in this browser.')
  const bytes = new TextEncoder().encode(canonicalPayload(tables, preferences))
  return toHex(await globalThis.crypto.subtle.digest(BACKUP_ALGORITHM, bytes))
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function tablePrimaryKey(name: UserDataTableName): string | null {
  const keyPath = db.table(name).schema.primKey.keyPath
  return typeof keyPath === 'string' ? keyPath : null
}

function validateRows(name: UserDataTableName, rows: unknown[]): void {
  const key = tablePrimaryKey(name)
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    if (!isPlainRecord(row)) throw new Error(`${name} row ${index + 1} is not a valid record.`)
    if (key && (row[key] === undefined || row[key] === null || row[key] === '')) {
      throw new Error(`${name} row ${index + 1} is missing its ${key}.`)
    }
  }
}

/** Record that a backup just completed, for the profile card. */
export function recordBackup(destination: 'local' | 'cloud'): LastBackupInfo {
  const info: LastBackupInfo = { at: new Date().toISOString(), destination }
  try {
    localStorage.setItem(LAST_BACKUP_KEY, JSON.stringify(info))
  } catch {
    // A cosmetic timestamp must never make an otherwise valid backup fail.
  }
  return info
}

export function getLastBackup(): LastBackupInfo | null {
  try {
    const raw = localStorage.getItem(LAST_BACKUP_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<LastBackupInfo>
    if (typeof parsed.at !== 'string') return null
    if (parsed.destination !== 'local' && parsed.destination !== 'cloud') return null
    return parsed as LastBackupInfo
  } catch {
    return null
  }
}

export class DataExportService {
  static exportAsJSON(
    transactions: Transaction[],
    bills: Bill[],
    goals: Goal[],
    assets: Asset[],
    lending: Lending[],
    budgets: Budget[],
  ): string {
    return JSON.stringify({
      exportDate: new Date().toISOString(),
      version: '1.0',
      data: { transactions, bills, goals, assets, lending, budgets },
    }, null, 2)
  }

  static exportTransactionsAsCSV(transactions: Transaction[]): string {
    const headers = ['Date', 'Type', 'Category', 'Amount', 'Description', 'Account']
    const rows = transactions.map(tx => [
      tx.date, tx.type, tx.category, tx.amount, tx.description, tx.accountId,
    ])
    return [headers, ...rows].map(row => row.join(',')).join('\n')
  }

  /** Read every required table from one consistent IndexedDB snapshot. */
  static async buildFullBackup(): Promise<FullBackupFile> {
    const tables = {} as Record<UserDataTableName, unknown[]>
    await db.transaction('r', db.tables, async () => {
      for (const name of USER_DATA_TABLES) {
        tables[name] = await db.table(name).toArray()
      }
    })

    const preferences: Record<string, string> = {}
    if (typeof window !== 'undefined') {
      for (const key of BACKUP_PREFERENCE_KEYS) {
        const value = localStorage.getItem(key)
        if (value !== null) preferences[key] = value
      }
    }

    const tableCounts = Object.fromEntries(
      USER_DATA_TABLES.map(name => [name, tables[name].length]),
    ) as Record<UserDataTableName, number>

    return {
      app: 'pennyflow',
      type: 'full-backup',
      version: BACKUP_VERSION,
      exportDate: new Date().toISOString(),
      tables,
      preferences,
      integrity: {
        algorithm: BACKUP_ALGORITHM,
        checksum: await checksumFor(tables, preferences),
        tableCounts,
      },
    }
  }

  /** Parse and fully validate a backup before any user data is changed. */
  static async validateFullBackup(value: unknown): Promise<FullBackupFile> {
    if (!isPlainRecord(value)) throw new Error('This is not a PennyFlow backup file.')
    if (value.app !== 'pennyflow' || value.type !== 'full-backup') {
      throw new Error('This file was not created by PennyFlow full backup.')
    }
    const version = Number(value.version)
    if (!Number.isInteger(version) || version < 2 || version > BACKUP_VERSION) {
      throw new Error(`Backup version ${String(value.version)} is not supported by this app.`)
    }
    if (!isPlainRecord(value.tables)) throw new Error('The backup does not contain a valid table set.')

    const tables = {} as Record<UserDataTableName, unknown[]>
    for (const name of USER_DATA_TABLES) {
      const rows = value.tables[name]
      if (!Array.isArray(rows)) throw new Error(`The backup is incomplete: ${name} is missing.`)
      validateRows(name, rows)
      tables[name] = rows
    }

    const preferences: Record<string, string> = {}
    if (value.preferences !== undefined && !isPlainRecord(value.preferences)) {
      throw new Error('The backup preferences section is invalid.')
    }
    if (isPlainRecord(value.preferences)) {
      for (const [key, raw] of Object.entries(value.preferences)) {
        if (isBackupPreferenceKey(key) && typeof raw === 'string') preferences[key] = raw
      }
    }

    let integrity: BackupIntegrity | undefined
    if (version >= 3) {
      if (!isPlainRecord(value.integrity) || value.integrity.algorithm !== BACKUP_ALGORITHM) {
        throw new Error('The backup integrity manifest is missing or unsupported.')
      }
      const expectedCounts = value.integrity.tableCounts
      if (!isPlainRecord(expectedCounts)) throw new Error('The backup row-count manifest is invalid.')
      for (const name of USER_DATA_TABLES) {
        if (Number(expectedCounts[name]) !== tables[name].length) {
          throw new Error(`The backup is incomplete: ${name} row count does not match.`)
        }
      }
      const checksum = String(value.integrity.checksum ?? '')
      const actual = await checksumFor(tables, preferences)
      if (!checksum || checksum !== actual) {
        throw new Error('The backup checksum does not match. The file may be damaged or incomplete.')
      }
      integrity = {
        algorithm: BACKUP_ALGORITHM,
        checksum,
        tableCounts: Object.fromEntries(
          USER_DATA_TABLES.map(name => [name, tables[name].length]),
        ) as Record<UserDataTableName, number>,
      }
    }

    const exportDate = typeof value.exportDate === 'string' && !Number.isNaN(Date.parse(value.exportDate))
      ? value.exportDate
      : new Date(0).toISOString()

    return { app: 'pennyflow', type: 'full-backup', version, exportDate, tables, preferences, integrity }
  }

  /** Replace all local user data atomically after complete validation. */
  static async restoreFullBackup(value: unknown): Promise<FullBackupFile> {
    const backup = await this.validateFullBackup(value)

    await db.transaction('rw', db.tables, async () => {
      for (const name of USER_DATA_TABLES) await db.table(name).clear()
      for (const name of USER_DATA_TABLES) {
        if (backup.tables[name].length > 0) await db.table(name).bulkAdd(backup.tables[name])
      }
    })

    // IndexedDB has committed successfully. Apply only allowlisted preferences.
    for (const key of BACKUP_PREFERENCE_KEYS) localStorage.removeItem(key)
    for (const [key, value] of Object.entries(backup.preferences)) {
      if (isBackupPreferenceKey(key)) localStorage.setItem(key, value)
    }
    return backup
  }

  static async downloadFullBackup(): Promise<{ success: boolean; filename?: string; error?: string }> {
    try {
      const backup = await this.buildFullBackup()
      const date = new Date().toISOString().split('T')[0]
      const filename = `pennyflow-backup-${date}.json`
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const picker = (window as SaveFilePickerWindow).showSaveFilePicker

      if (picker) {
        const handle = await picker({
          suggestedName: filename,
          types: [{ description: 'PennyFlow backup', accept: { 'application/json': ['.json'] } }],
        })
        const writable = await handle.createWritable()
        await writable.write(blob)
        await writable.close()
      } else {
        const url = window.URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = filename
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        window.setTimeout(() => window.URL.revokeObjectURL(url), 1_000)
      }

      recordBackup('local')
      return { success: true, filename }
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === 'AbortError'
      return {
        success: false,
        error: cancelled ? 'Backup cancelled.' : error instanceof Error ? error.message : 'Backup failed',
      }
    }
  }

  static generateBackupFilename(type: 'json' | 'csv'): string {
    const now = new Date()
    const date = now.toISOString().split('T')[0]
    const time = now.toISOString().split('T')[1].split('.')[0].replace(/:/g, '-')
    return `pennyflow-backup-${date}-${time}.${type}`
  }

  static triggerDownload(content: string, filename: string): void {
    const blob = new Blob([content], { type: 'text/plain' })
    const url = window.URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1_000)
  }

  static parseJSONImport(jsonString: string): unknown {
    try {
      const data = JSON.parse(jsonString) as { data?: unknown }
      return data.data ?? data
    } catch {
      throw new Error('Invalid JSON format')
    }
  }

  static generateBackupSummary(
    transactionCount: number,
    billCount: number,
    goalCount: number,
    assetCount: number,
    budgetCount: number,
  ): string {
    return [
      'Backup Summary',
      `Transactions: ${transactionCount}`,
      `Bills: ${billCount}`,
      `Goals: ${goalCount}`,
      `Assets: ${assetCount}`,
      `Budgets: ${budgetCount}`,
      `Backed up: ${new Date().toLocaleString()}`,
    ].join('\n')
  }
}

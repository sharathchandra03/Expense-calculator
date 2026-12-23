import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/utils', () => ({
  formatCurrency: (value: number) => `₹${value.toFixed(2)}`,
}))

vi.mock('@/lib/planned-payment-schedule', () => import('../lib/planned-payment-schedule'))

vi.mock('@/db/schema', () => {
  class MemoryTable<T extends { id: string }> {
    private rows = new Map<string, T>()

    async add(value: T) {
      if (this.rows.has(value.id)) throw new Error(`Duplicate id ${value.id}`)
      this.rows.set(value.id, structuredClone(value))
      return value.id
    }

    async get(id: string) {
      const value = this.rows.get(id)
      return value ? structuredClone(value) : undefined
    }

    async update(id: string, changes: Partial<T>) {
      const value = this.rows.get(id)
      if (!value) return 0
      this.rows.set(id, { ...value, ...structuredClone(changes) })
      return 1
    }

    async delete(id: string) {
      this.rows.delete(id)
    }

    async toArray() {
      return Array.from(this.rows.values(), value => structuredClone(value))
    }

    async clear() {
      this.rows.clear()
    }
  }

  const db = {
    plannedPayments: new MemoryTable(),
    transactions: new MemoryTable(),
    accounts: new MemoryTable(),
    assets: new MemoryTable(),
    systemLogs: new MemoryTable(),
    notifications: new MemoryTable(),
    transaction: async (_mode: string, _tables: unknown[], run: () => unknown) => run(),
  }

  let id = 0
  return {
    db,
    generateUUID: () => `generated-${++id}`,
    syncAccountToAsset: vi.fn(async () => undefined),
  }
})

import { db } from '@/db/schema'
import { PlannedPaymentError, PlannedPaymentService, type PlannedPaymentDraft } from './PlannedPaymentService'

const tables = [
  db.plannedPayments,
  db.transactions,
  db.accounts,
  db.assets,
  db.systemLogs,
  db.notifications,
]

const draft = (overrides: Partial<PlannedPaymentDraft> = {}): PlannedPaymentDraft => ({
  type: 'expense',
  amount: 250,
  category: 'Utilities',
  accountId: 'bank',
  date: '2026-01-31',
  time: '10:00',
  description: 'Electricity',
  frequency: 'one-time',
  autoExecute: false,
  ...overrides,
})

beforeEach(async () => {
  await Promise.all(tables.map(table => table.clear()))
  await db.accounts.add({ id: 'bank', name: 'Main bank', type: 'bank', balance: 1_000 })
})

describe('PlannedPaymentService', () => {
  it('creates only a projection and requires a real linked account', async () => {
    await expect(PlannedPaymentService.create(draft({ accountId: 'deleted' })))
      .rejects.toBeInstanceOf(PlannedPaymentError)

    const id = await PlannedPaymentService.create(draft())
    expect(await db.plannedPayments.get(id)).toMatchObject({ status: 'planned', accountId: 'bank' })
    expect(await db.transactions.toArray()).toHaveLength(0)
    expect((await db.accounts.get('bank'))?.balance).toBe(1_000)
  })

  it('logs a one-time payment once and links it to Transactions', async () => {
    const id = await PlannedPaymentService.create(draft())
    const now = new Date(2026, 1, 2, 14, 5)

    await expect(PlannedPaymentService.markDone(id, '2026-01-31', now)).resolves.toBe(true)
    await expect(PlannedPaymentService.markDone(id, '2026-01-31', now)).resolves.toBe(false)

    const transactions = await db.transactions.toArray()
    expect(transactions).toHaveLength(1)
    expect(transactions[0]).toMatchObject({
      date: '2026-02-02',
      time: '14:05',
      plannedPaymentId: id,
      plannedOccurrenceDate: '2026-01-31',
    })
    expect((await db.accounts.get('bank'))?.balance).toBe(750)
    expect(await db.plannedPayments.get(id)).toMatchObject({ status: 'completed' })
  })

  it('prevents a stale double tap from logging two recurring occurrences', async () => {
    const id = await PlannedPaymentService.create(draft({
      frequency: 'recurring',
      recurrenceRule: 'monthly',
    }))
    const now = new Date(2026, 1, 15, 12, 0)

    expect(await PlannedPaymentService.markDone(id, '2026-01-31', now)).toBe(true)
    expect(await PlannedPaymentService.markDone(id, '2026-01-31', now)).toBe(false)

    expect(await db.transactions.toArray()).toHaveLength(1)
    expect(await db.plannedPayments.get(id)).toMatchObject({
      status: 'planned',
      date: '2026-02-28',
      recurrenceAnchorDate: '2026-01-31',
    })
  })

  it('honours today’s selected time before auto-logging', async () => {
    const id = await PlannedPaymentService.create(draft({
      date: '2026-04-10',
      time: '15:00',
      autoExecute: true,
    }))

    expect(await PlannedPaymentService.processDue(new Date(2026, 3, 10, 14, 59))).toBe(0)
    expect(await db.transactions.toArray()).toHaveLength(0)

    expect(await PlannedPaymentService.processDue(new Date(2026, 3, 10, 15, 0))).toBe(1)
    expect(await db.transactions.toArray()).toHaveLength(1)
    expect(await db.plannedPayments.get(id)).toMatchObject({ status: 'completed' })
  })

  it('sends one due reminder without moving money when auto-log is off', async () => {
    const id = await PlannedPaymentService.create(draft({
      date: '2026-04-10',
      time: '15:00',
      autoExecute: false,
    }))
    const dueTime = new Date(2026, 3, 10, 15, 0)

    expect(await PlannedPaymentService.processDue(dueTime)).toBe(0)
    expect(await PlannedPaymentService.processDue(dueTime)).toBe(0)

    expect(await db.transactions.toArray()).toHaveLength(0)
    expect((await db.accounts.get('bank'))?.balance).toBe(1_000)
    expect(await db.notifications.toArray()).toHaveLength(1)
    expect(await db.plannedPayments.get(id)).toMatchObject({
      status: 'planned',
      lastReminderOccurrence: '2026-04-10',
    })
  })

  it('keeps a broken plan pending and continues with other due plans', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const brokenId = await PlannedPaymentService.create(draft({
      date: '2026-05-01',
      autoExecute: true,
      description: 'Broken account plan',
    }))
    const validId = await PlannedPaymentService.create(draft({
      date: '2026-05-01',
      autoExecute: true,
      description: 'Valid plan',
    }))
    await db.plannedPayments.update(brokenId, { accountId: 'deleted' })

    expect(await PlannedPaymentService.processDue(new Date(2026, 4, 1, 12, 0))).toBe(1)
    expect(await db.plannedPayments.get(brokenId)).toMatchObject({
      status: 'planned',
      lastExecutionErrorOccurrence: '2026-05-01',
    })
    expect(await db.plannedPayments.get(validId)).toMatchObject({ status: 'completed' })
    expect(await db.notifications.toArray()).toHaveLength(2) // one attention notice + one success notice
    consoleError.mockRestore()
  })
})

import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v) },
  removeItem: (k: string) => { store.delete(k) },
})
vi.stubGlobal('window', { localStorage, location: { origin: 'http://test' } })
vi.stubGlobal('navigator', { serviceWorker: undefined })
const { db } = await import('@/db/schema')
const { NotificationGenerator } = await import('./NotificationGenerator')
const { localDateKey } = await import('@/lib/planned-payment-schedule')
const { addDays } = await import('@/lib/cash-flow-forecast')

const today = () => localDateKey()

async function reset() {
  store.clear()
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
  await db.accounts.add({ id: 'bank', name: 'Bank', type: 'bank', balance: 100, openingBalance: 100 })
}

describe('subscription renewal alerts', () => {
  beforeEach(reset)
  it('alerts once for a renewal inside the window and not for later ones', async () => {
    await db.subscriptions.bulkAdd([
      { id: 's1', name: 'Netflix', amount: 499, cycle: 'monthly', category: 'Fun', nextBilling: addDays(today(), 2), startDate: '2025-01-01', isActive: true },
      { id: 's2', name: 'Gym', amount: 999, cycle: 'monthly', category: 'Health', nextBilling: addDays(today(), 20), startDate: '2025-01-01', isActive: true },
      { id: 's3', name: 'Old', amount: 10, cycle: 'monthly', category: 'Other', nextBilling: addDays(today(), 1), startDate: '2025-01-01', isActive: false },
    ])
    expect(await NotificationGenerator.generateSubscriptionRenewals()).toBe(1)
    expect(await NotificationGenerator.generateSubscriptionRenewals()).toBe(0)
    const all = await db.notifications.toArray()
    expect(all).toHaveLength(1)
    expect(all[0].message).toContain('Netflix')
    expect(all[0].actionUrl).toBe('/subscriptions')
  })
})

describe('cash-flow shortfall alert', () => {
  beforeEach(reset)
  it('warns when a bill would take money below zero within two weeks', async () => {
    await db.bills.add({ id: 'b1', title: 'Rent', amount: 500, dueDate: addDays(today(), 5), category: 'Rent', isPaid: false, isRecurring: false })
    expect(await NotificationGenerator.generateCashFlowAlert()).toBe(1)
    expect(await NotificationGenerator.generateCashFlowAlert()).toBe(0)
    const [n] = await db.notifications.toArray()
    expect(n.actionUrl).toBe('/plannedpayments')
  })
  it('stays quiet when money covers the bills', async () => {
    await db.bills.add({ id: 'b1', title: 'Tea', amount: 20, dueDate: addDays(today(), 5), category: 'Food', isPaid: false, isRecurring: false })
    expect(await NotificationGenerator.generateCashFlowAlert()).toBe(0)
  })
  it('stays quiet when nothing is planned', async () => {
    expect(await NotificationGenerator.generateCashFlowAlert()).toBe(0)
  })
})

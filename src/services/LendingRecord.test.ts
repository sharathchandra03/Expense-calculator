import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('window', {})

const { db } = await import('@/db/schema')
const { LendingService } = await import('./LendingService')

describe('LendingService.removeRecord', () => {
  it('reverses every payment the record created', async () => {
    await db.accounts.add({ id: 'bank', name: 'Bank', type: 'bank', balance: 10_000, openingBalance: 10_000 })
    await db.lending.add({ id: 'l1', contactName: 'Asha', type: 'lent', amount: 0, interestRate: 0, interestType: 'none', status: 'active', createdAt: '2026-12-01', history: [] })
    await db.transaction('rw', LendingService.TABLES, async () => {
      await LendingService.record({ recordId: 'l1', kind: 'lent', contact: 'Asha', event: 'initial', amount: 2_000, accountId: 'bank' })
      await LendingService.record({ recordId: 'l1', kind: 'lent', contact: 'Asha', event: 'repayment', amount: 500, accountId: 'bank' })
    })
    expect((await db.accounts.get('bank'))!.balance).toBe(8_500)
    expect(await LendingService.removeRecord('l1')).toBe(2)
    expect((await db.accounts.get('bank'))!.balance).toBe(10_000)
    expect(await db.transactions.count()).toBe(0)
    expect(await db.lending.count()).toBe(0)
  })
})

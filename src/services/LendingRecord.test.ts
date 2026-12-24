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

describe('LendingService interest on settlement', () => {
  it('records the part above the principal as interest income', async () => {
    await db.accounts.put({ id: 'bank2', name: 'Bank 2', type: 'bank', balance: 0, openingBalance: 0 })
    await db.lending.add({ id: 'l2', contactName: 'Ravi', type: 'lent', amount: 10_000, interestRate: 12, interestType: 'simple', status: 'active', createdAt: '2026-01-01', history: [] })
    await db.transaction('rw', LendingService.TABLES, async () => {
      await LendingService.record({ recordId: 'l2', kind: 'lent', contact: 'Ravi', event: 'initial', amount: 10_000, accountId: 'bank2' })
      await LendingService.record({ recordId: 'l2', kind: 'lent', contact: 'Ravi', event: 'settlement', amount: 10_600, accountId: 'bank2' })
    })
    const { summarizeCashFlow, moneyFlow } = await import('./LedgerAccountingService')
    const rows = (await db.transactions.toArray()).filter(t => t.accountId === 'bank2')
    expect(summarizeCashFlow(rows).income).toBe(600)
    expect(moneyFlow(rows).in.repaidToYou).toBe(10_000)
    expect(moneyFlow(rows).out.lentOut).toBe(10_000)
  })
})

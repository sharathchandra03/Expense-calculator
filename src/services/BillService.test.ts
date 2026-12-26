import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('window', { localStorage, location: { origin: 'http://test' } })
vi.stubGlobal('navigator', { serviceWorker: undefined })
const { db } = await import('@/db/schema')
const { BillService, validateBillDraft } = await import('./BillService')

async function reset() {
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
  await db.accounts.add({ id: 'bank', name: 'Bank', type: 'bank', balance: 1000, openingBalance: 1000 })
}
const draft = (over = {}) => ({ title: 'Rent', amount: 400, dueDate: '2026-01-31', category: 'Rent', repeat: 'monthly' as const, ...over })

describe('BillService', () => {
  beforeEach(reset)

  it('validates input', () => {
    expect(validateBillDraft(draft({ title: ' ' }))).toBeTruthy()
    expect(validateBillDraft(draft({ amount: 0 }))).toBeTruthy()
    expect(validateBillDraft(draft({ amount: Number.NaN }))).toBeTruthy()
    expect(validateBillDraft(draft({ dueDate: '2026-13-01' }))).toBeTruthy()
    expect(validateBillDraft(draft())).toBeNull()
  })

  it('pays a recurring bill: transaction, balance, history and month-end roll', async () => {
    const id = await BillService.create(draft())
    const { transactionId, nextDue } = await BillService.pay(id, 'bank', '2026-01-30')
    expect(nextDue).toBe('2026-02-28')
    const tx = await db.transactions.get(transactionId)
    expect(tx).toMatchObject({ type: 'expense', amount: 400, accountId: 'bank', sourceEntityType: 'bill', sourceEntityId: id, date: '2026-01-30' })
    expect((await db.accounts.get('bank'))!.balance).toBe(600)
    await BillService.pay(id, 'bank', '2026-02-27')
    const bill = (await db.bills.get(id))!
    expect(bill.dueDate).toBe('2026-03-31')
    expect(bill.isPaid).toBe(false)
    expect(bill.payments).toHaveLength(2)
    expect((await db.accounts.get('bank'))!.balance).toBe(200)
  })

  it('undoes the latest payment exactly', async () => {
    const id = await BillService.create(draft())
    await BillService.pay(id, 'bank')
    await BillService.undoPayment(id)
    const bill = (await db.bills.get(id))!
    expect(bill.dueDate).toBe('2026-01-31')
    expect(bill.payments).toHaveLength(0)
    expect(await db.transactions.count()).toBe(0)
    expect((await db.accounts.get('bank'))!.balance).toBe(1000)
  })

  it('pays and reopens a one-time bill, and refuses to pay twice', async () => {
    const id = await BillService.create(draft({ repeat: 'none' }))
    await BillService.pay(id, 'bank')
    expect((await db.bills.get(id))!.isPaid).toBe(true)
    await expect(BillService.pay(id, 'bank')).rejects.toThrow(/already paid/)
    await BillService.undoPayment(id)
    expect((await db.bills.get(id))!.isPaid).toBe(false)
    expect((await db.accounts.get('bank'))!.balance).toBe(1000)
  })

  it('fails atomically for an unknown account', async () => {
    const id = await BillService.create(draft())
    await expect(BillService.pay(id, 'missing')).rejects.toThrow()
    expect((await db.bills.get(id))!.payments).toHaveLength(0)
    expect(await db.transactions.count()).toBe(0)
  })

  it('delete keeps past payments as normal expenses and undo re-links them', async () => {
    const id = await BillService.create(draft())
    const { transactionId } = await BillService.pay(id, 'bank')
    const snapshot = await BillService.remove(id)
    expect(await db.bills.get(id)).toBeUndefined()
    const tx = (await db.transactions.get(transactionId))!
    expect(tx.sourceEntityType).toBeUndefined()
    expect((await db.accounts.get('bank'))!.balance).toBe(600)
    await BillService.restore(snapshot!)
    expect((await db.transactions.get(transactionId))!.sourceEntityId).toBe(id)
    expect((await db.bills.get(id))!.payments).toHaveLength(1)
  })

  it('editing the schedule resets the anchor but keeps history', async () => {
    const id = await BillService.create(draft())
    await BillService.pay(id, 'bank')
    await BillService.update(id, draft({ dueDate: '2026-02-15', amount: 450 }))
    const bill = (await db.bills.get(id))!
    expect(bill.anchorDate).toBe('2026-02-15')
    expect(bill.amount).toBe(450)
    expect(bill.payments![0].amount).toBe(400)
  })
})

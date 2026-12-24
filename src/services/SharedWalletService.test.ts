import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('window', {})

const { db } = await import('@/db/schema')
const svc = await import('./SharedWalletService')
const { summarizeCashFlow } = await import('./LedgerAccountingService')
const { SharedWalletService, computeMemberStats, computeSettlements, equalShares } = svc

async function setup() {
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
  await db.accounts.add({ id: 'bank', name: 'Bank', type: 'bank', balance: 10_000, openingBalance: 10_000 })
  const id = await SharedWalletService.create({ name: 'Goa', ownerName: 'Me', members: ['Asha', 'Ravi'] })
  return (await db.sharedWallets.get(id))!
}

describe('shared wallets', () => {
  beforeEach(async () => { await setup() })

  it('equal shares are exact to the cent', () => {
    const shares = equalShares(100, ['a', 'b', 'c'])
    expect(shares.reduce((s, x) => s + x.amount, 0)).toBeCloseTo(100, 10)
  })

  it('books the owner\'s payment and nets repayments as reimbursement', async () => {
    const wallet = (await db.sharedWallets.toArray())[0]
    const [me, asha, ravi] = wallet.members
    await SharedWalletService.addExpense(wallet.id, { description: 'Hotel', amount: 3_000, paidBy: me.id, memberIds: [me.id, asha.id, ravi.id], accountId: 'bank' })
    expect((await db.accounts.get('bank'))!.balance).toBe(7_000)

    let w = (await db.sharedWallets.get(wallet.id))!
    expect(computeMemberStats(w)[me.id].net).toBe(2_000)
    expect(computeSettlements(w)).toHaveLength(2)

    await SharedWalletService.recordSettlement(wallet.id, { from: asha.id, to: me.id, amount: 1_000, accountId: 'bank' })
    await SharedWalletService.recordSettlement(wallet.id, { from: ravi.id, to: me.id, amount: 1_000, accountId: 'bank' })
    w = (await db.sharedWallets.get(wallet.id))!
    expect(computeSettlements(w)).toHaveLength(0)
    expect((await db.accounts.get('bank'))!.balance).toBe(9_000)
    expect(summarizeCashFlow(await db.transactions.toArray()).expenses).toBe(1_000)
  })

  it('records an owner payment to someone else as the owner\'s expense', async () => {
    const wallet = (await db.sharedWallets.toArray())[0]
    const [me, asha] = wallet.members
    await SharedWalletService.addExpense(wallet.id, { description: 'Cab', amount: 600, paidBy: asha.id, memberIds: [me.id, asha.id] })
    expect(await db.transactions.count()).toBe(0)
    await SharedWalletService.recordSettlement(wallet.id, { from: me.id, to: asha.id, amount: 300, accountId: 'bank' })
    expect((await db.accounts.get('bank'))!.balance).toBe(9_700)
    expect(computeSettlements((await db.sharedWallets.get(wallet.id))!)).toHaveLength(0)
  })

  it('reverses linked money when an entry or the wallet is deleted', async () => {
    const wallet = (await db.sharedWallets.toArray())[0]
    const [me, asha] = wallet.members
    await SharedWalletService.addExpense(wallet.id, { description: 'Dinner', amount: 400, paidBy: me.id, memberIds: [me.id, asha.id], accountId: 'bank' })
    const entry = (await db.sharedWallets.get(wallet.id))!.transactions[0]
    await SharedWalletService.removeEntry(wallet.id, entry.id)
    expect((await db.accounts.get('bank'))!.balance).toBe(10_000)

    await SharedWalletService.addExpense(wallet.id, { description: 'Lunch', amount: 200, paidBy: me.id, memberIds: [me.id], accountId: 'bank' })
    await SharedWalletService.remove(wallet.id)
    expect((await db.accounts.get('bank'))!.balance).toBe(10_000)
    expect(await db.transactions.count()).toBe(0)
  })

  it('rejects bad custom splits and removing members used in entries', async () => {
    const wallet = (await db.sharedWallets.toArray())[0]
    const [me, asha] = wallet.members
    await expect(SharedWalletService.addExpense(wallet.id, { description: 'x', amount: 100, paidBy: me.id, memberIds: [me.id, asha.id], custom: { [me.id]: 10, [asha.id]: 10 } })).rejects.toThrow(/add up/)
    await SharedWalletService.addExpense(wallet.id, { description: 'ok', amount: 100, paidBy: me.id, memberIds: [me.id, asha.id] })
    await expect(SharedWalletService.removeMember(wallet.id, asha.id)).rejects.toThrow(/recorded/)
  })
})

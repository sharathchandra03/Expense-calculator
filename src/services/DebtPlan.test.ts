import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('window', {})

const { db } = await import('@/db/schema')
const plan = await import('./DebtPlanService')
const { DebtService } = await import('./DebtService')
const { LendingService } = await import('./LendingService')
const { runPlan, comparePlan, plannerDebts, monthlySurplus, daysToDue, DebtPlanService } = plan

const debt = (p: Record<string, unknown>) => ({ id: 'd', name: 'Loan', balance: 10_000, interestRate: 12, minimumPayment: 500, createdAt: '2026-01-01T00:00:00.000Z', ...p }) as never

describe('runPlan', () => {
  it('agrees with the existing simulator and beats minimums-only', () => {
    const debts = [debt({ id: 'a', balance: 5_000, interestRate: 24, minimumPayment: 300 }), debt({ id: 'b', balance: 20_000, interestRate: 10, minimumPayment: 600 })]
    const sim = DebtService.simulate(debts, 500, 'avalanche')!
    const run = runPlan(debts, 500, 'avalanche')
    expect(run.months).toBe(sim.months)
    const cmp = comparePlan(debts, 500, 'avalanche')
    expect(cmp.interestSaved!).toBeGreaterThan(0)
    expect(cmp.monthsSaved!).toBeGreaterThan(0)
    expect(run.series[0]).toBe(25_000)
    expect(run.series.at(-1)).toBe(0)
  })
  it('flags minimums that never clear the debt', () => {
    const cmp = comparePlan([debt({ balance: 100_000, interestRate: 36, minimumPayment: 1_000 })], 5_000, 'avalanche')
    expect(cmp.minimumOnly.finished).toBe(false)
    expect(cmp.plan.finished).toBe(true)
    expect(cmp.interestSaved).toBeNull()
  })
})

describe('cards, surplus and due dates', () => {
  it('turns card dues into virtual debts without duplicating the account', () => {
    const accounts = [
      { id: 'c1', name: 'HDFC Card', type: 'card', balance: 80_000, creditLimit: 100_000 },
      { id: 'c2', name: 'Clear Card', type: 'card', balance: 50_000, creditLimit: 50_000 },
      { id: 'b', name: 'Bank', type: 'bank', balance: 1 },
    ] as never[]
    const list = plannerDebts([debt({ id: 'x' })], accounts)
    expect(list.map(d => d.id)).toEqual(['x', 'card:c1'])
    const card = list[1]
    expect(card.balance).toBe(20_000)
    expect(card.estimated).toBe(true)
    expect(card.minimumPayment).toBe(1_000)
  })
  it('estimates surplus from real income and spending, ignoring transfers', () => {
    const tx = (d: string, type: 'income' | 'expense', category: string, amount: number) => ({ id: d + category + amount, date: d, type, category, amount, accountId: 'a', description: '', isRecurring: false }) as never
    const now = new Date('2026-12-15T00:00:00')
    const rows = [
      tx('2026-11-01', 'income', 'Salary', 50_000), tx('2026-11-05', 'expense', 'Food', 20_000), tx('2026-11-06', 'expense', 'Transfer', 9_999),
      tx('2026-10-01', 'income', 'Salary', 50_000), tx('2026-10-05', 'expense', 'Food', 30_000),
    ]
    expect(monthlySurplus(rows, now)).toEqual({ amount: 25_000, months: 2 })
  })
  it('counts days to the next due day, rolling into next month', () => {
    const now = new Date('2026-12-10T10:00:00')
    expect(daysToDue(15, now)).toBe(5)
    expect(daysToDue(10, now)).toBe(0)
    expect(daysToDue(5, now)).toBe(26)
    expect(daysToDue(undefined, now)).toBeNull()
  })
})

async function reset() {
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
  await db.accounts.bulkAdd([
    { id: 'bank', name: 'Bank', type: 'bank', balance: 50_000, openingBalance: 50_000 },
    { id: 'card', name: 'Card', type: 'card', balance: 80_000, openingBalance: 80_000, creditLimit: 100_000 },
  ])
}

describe('debt links', () => {
  beforeEach(reset)

  it('paying a card debt is a linked card-payment transfer', async () => {
    await DebtPlanService.payCard('card', 'bank', 5_000)
    expect((await db.accounts.get('bank'))!.balance).toBe(45_000)
    expect((await db.accounts.get('card'))!.balance).toBe(85_000)
    expect((await db.transactions.toArray()).every(t => t.accounting === 'card_bill_payment')).toBe(true)
  })

  it('removing a logged payment restores balance, money and the lending entry', async () => {
    await db.lending.add({ id: 'l1', contactName: 'Bank loan', type: 'borrowed', amount: 10_000, interestRate: 0, interestType: 'none', status: 'active', createdAt: '2026-12-01', history: [] })
    await DebtService.importFromLending()
    const d = (await db.debts.toArray())[0]
    await DebtService.logPayment(d.id, 2_000, { accountId: 'bank', date: '2026-12-10' })
    expect((await db.accounts.get('bank'))!.balance).toBe(48_000)
    expect((await db.debts.get(d.id))!.balance).toBe(8_000)
    const payment = (await db.debts.get(d.id))!.payments![0]
    expect((await db.lending.get('l1'))!.history!.some(e => e.id === payment.id)).toBe(true)

    await DebtService.removePayment(d.id, payment.id)
    expect((await db.accounts.get('bank'))!.balance).toBe(50_000)
    expect((await db.debts.get(d.id))!.balance).toBe(10_000)
    expect((await db.lending.get('l1'))!.amount).toBe(10_000)
    expect(await db.transactions.count()).toBe(0)
  })

  it('a Lending repayment updates the linked debt', async () => {
    await db.lending.add({ id: 'l1', contactName: 'Loan', type: 'borrowed', amount: 6_000, interestRate: 0, interestType: 'none', status: 'active', createdAt: '2026-12-01', history: [] })
    await DebtService.importFromLending()
    await db.transaction('rw', LendingService.TABLES, async () => {
      await LendingService.record({ recordId: 'l1', kind: 'borrowed', contact: 'Loan', event: 'repayment', amount: 1_500 })
    })
    expect((await db.debts.toArray())[0].balance).toBe(4_500)
  })

  it('creates a reminder-only monthly plan once, and removes it with the debt', async () => {
    const id = await DebtService.create({ name: 'Car loan', balance: 50_000, interestRate: 9, minimumPayment: 4_000, dueDay: 12, accountId: 'bank' })
    const d = (await db.debts.get(id))!
    const planId = await DebtPlanService.enableReminder(d)
    expect(await DebtPlanService.enableReminder((await db.debts.get(id))!)).toBe(planId)
    const planned = (await db.plannedPayments.get(planId))!
    expect(planned.autoExecute).toBe(false)
    expect(planned.frequency).toBe('recurring')
    await DebtService.delete(id)
    expect(await db.plannedPayments.get(planId)).toBeUndefined()
  })
})

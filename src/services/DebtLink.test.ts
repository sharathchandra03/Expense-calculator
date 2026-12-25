import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
vi.stubGlobal('window', {})
const { db } = await import('@/db/schema')
const { DebtService } = await import('./DebtService')
const { moneyFlow, summarizeCashFlow } = await import('./LedgerAccountingService')
const { plannerDebts } = await import('./DebtPlanService')

const tx = (p: Record<string, unknown>) => ({ id: 't', date: new Date().toISOString().slice(0, 10), type: 'expense', category: 'Food', amount: 1_000, accountId: 'a', description: 'EMI', isRecurring: false, ...p }) as never

beforeEach(async () => {
  await Promise.all([db.transactions.clear(), db.debts.clear(), db.accounts.clear(), db.lending.clear()])
  await db.accounts.add({ id: 'a', name: 'Bank', type: 'bank', balance: 50_000 } as never)
})

describe('debt linked from an expense', () => {
  it('moves it out of spending into debt repayment, reduces the balance and leaves the account alone', async () => {
    await db.transactions.bulkAdd([tx({ id: 'salary', type: 'income', category: 'Salary', amount: 60_000 }), tx({ id: 'emi', amount: 5_000, description: 'Car EMI' })])
    const id = await DebtService.create({ name: 'Car loan', kind: 'auto_loan', balance: 20_000, interestRate: 0, minimumPayment: 5_000 })
    expect(DebtService.linkableExpenses(await db.transactions.toArray()).map(t => t.id)).toContain('emi')

    await DebtService.linkExpense('emi', id)
    const debt = (await db.debts.get(id))!
    expect(debt.balance).toBe(15_000)
    expect(debt.payments).toHaveLength(1)
    expect(debt.payments![0]).toMatchObject({ amount: 5_000, principal: 5_000, interest: 0, linkedExpense: true, transactionId: 'emi' })
    expect((await db.accounts.get('a'))!.balance).toBe(50_000) // not deducted twice

    const rows = await db.transactions.toArray()
    expect(summarizeCashFlow(rows).expenses).toBe(0)
    const flow = moneyFlow(rows)
    expect(flow.out).toMatchObject({ spent: 0, repaidByYou: 5_000 })
    expect(flow.net).toBe(55_000)
    expect(DebtService.linkableExpenses(rows).map(t => t.id)).not.toContain('emi')
    expect(plannerDebts(await db.debts.toArray(), []).find(d => d.id === id)!.balance).toBe(15_000)
    await expect(DebtService.linkExpense('emi', id)).rejects.toThrow()

    await DebtService.removePayment(id, debt.payments![0].id)
    const back = (await db.debts.get(id))!
    expect(back.balance).toBe(20_000)
    expect(back.payments).toHaveLength(0)
    const emi = (await db.transactions.get('emi'))!
    expect(emi).toMatchObject({ category: 'Food' })
    expect(emi.sourceEntityType).toBeUndefined()
    expect(summarizeCashFlow(await db.transactions.toArray()).expenses).toBe(5_000)
    expect((await db.accounts.get('a'))!.balance).toBe(50_000)
  })

  it('caps at the balance, marks paid and keeps the lending record in step', async () => {
    await db.transactions.add(tx({ id: 'big', amount: 3_000 }))
    await db.lending.add({ id: 'l1', type: 'borrowed', contactName: 'Ravi', amount: 2_000, status: 'active', history: [] } as never)
    const id = await DebtService.create({ name: 'Ravi', balance: 2_000, interestRate: 0, minimumPayment: 500 })
    await db.debts.update(id, { lendingId: 'l1' })
    await DebtService.linkExpense('big', id)
    expect(await db.debts.get(id)).toMatchObject({ balance: 0, status: 'paid' })
    expect(await db.lending.get('l1')).toMatchObject({ amount: 0, status: 'paid' })
    expect(moneyFlow(await db.transactions.toArray()).out.repaidByYou).toBe(3_000)
  })

  it('a new debt paid with Log payment also lands in Money out, not spending', async () => {
    const id = await DebtService.create({ name: 'Loan', balance: 10_000, interestRate: 12, minimumPayment: 1_000, accountId: 'a' })
    await DebtService.logPayment(id, 1_000, { accountId: 'a' })
    const rows = await db.transactions.toArray()
    expect(summarizeCashFlow(rows).expenses).toBe(0)
    expect(moneyFlow(rows).out.repaidByYou).toBe(1_000)
    expect((await db.accounts.get('a'))!.balance).toBe(49_000)
  })

  it('an expense can be linked to a credit card bill: card due drops, bank is not charged twice, not spending', async () => {
    const { TransferService } = await import('./TransferService')
    await db.accounts.add({ id: 'c', name: 'Card', type: 'card', balance: -400, creditLimit: 10_000 } as never)
    await db.transactions.add(tx({ id: 'bill', amount: 300, category: 'Bills', description: 'Card bill' }))
    await TransferService.linkExpenseAsCardPayment('bill', 'c')
    expect((await db.accounts.get('c'))!.balance).toBe(-100)
    expect((await db.accounts.get('a'))!.balance).toBe(50_000)
    const rows = await db.transactions.toArray()
    expect(summarizeCashFlow(rows).expenses).toBe(0)
    expect(moneyFlow(rows).out.spent).toBe(0)
    await expect(TransferService.linkExpenseAsCardPayment('bill', 'c')).rejects.toThrow()
  })
})

describe('loan auto-pay', () => {
  it('deducts the monthly payment on the due day, lowers the debt, and stops when paid off', async () => {
    const { DebtPlanService } = await import('./DebtPlanService')
    const { PlannedPaymentService } = await import('./PlannedPaymentService')
    const id = await DebtService.create({ name: 'Bike loan', balance: 2_500, interestRate: 0, minimumPayment: 1_000, dueDay: 5, accountId: 'a' })
    const planId = await DebtPlanService.enableReminder((await db.debts.get(id))!, 'a', 'auto')
    const plan = (await db.plannedPayments.get(planId))!
    expect(plan).toMatchObject({ autoExecute: true, debtId: id, amount: 1_000, frequency: 'recurring' })

    // Pretend two payments are already due (Jan 5 and Feb 5).
    await db.plannedPayments.update(planId, { date: '2026-01-05', recurrenceAnchorDate: '2026-01-05' })
    const created = await PlannedPaymentService.processDue(new Date('2026-02-06T10:00:00'))
    expect(created).toBeGreaterThanOrEqual(2)
    const debt = (await db.debts.get(id))!
    expect(debt.payments!.length).toBe(created)
    expect(debt.balance).toBe(2_500 - 1_000 * created)
    expect((await db.accounts.get('a'))!.balance).toBe(50_000 - 1_000 * created)
    const rows = await db.transactions.toArray()
    expect(rows.every(r => r.category === 'Debt Payment' && r.sourceEntityType === 'debt')).toBe(true)
    expect(summarizeCashFlow(rows).expenses).toBe(0)
    expect(moneyFlow(rows).out.repaidByYou).toBe(1_000 * created)

    // Last instalment is capped at what is left, then the plan stops.
    await db.plannedPayments.update(planId, { date: '2026-03-05', status: 'planned' })
    await PlannedPaymentService.processDue(new Date('2026-03-06T10:00:00'))
    const done = (await db.debts.get(id))!
    expect(done.balance).toBe(0)
    expect(done.status).toBe('paid')
    expect((await db.plannedPayments.get(planId))!.status).toBe('cancelled')
  })
})

describe('custom loan type', () => {
  it('stores the user-made type name with the debt', async () => {
    const id = await DebtService.create({ name: 'Gold loan', kind: 'other', kindLabel: '  Gold loan type ', balance: 5_000, interestRate: 9, minimumPayment: 500 })
    expect(await db.debts.get(id)).toMatchObject({ kind: 'other', kindLabel: 'Gold loan type' })
  })
})

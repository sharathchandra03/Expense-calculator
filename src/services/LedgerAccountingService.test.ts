import { describe, expect, it } from 'vitest'
import type { Transaction } from '@/db/schema'
import { accountingKind, moneyFlow, summarizeCashBasis, summarizeCashFlow } from './LedgerAccountingService'

const tx = (patch: Partial<Transaction>): Transaction => ({
  id: Math.random().toString(36), date: '2026-12-01', type: 'expense', category: 'Food',
  amount: 100, accountId: 'a', description: '', isRecurring: false, ...patch,
})

describe('cash-flow accounting', () => {
  it('ignores own-account transfers on both legs', () => {
    const flow = summarizeCashFlow([
      tx({ type: 'expense', category: 'Transfer', amount: 10_000 }),
      tx({ type: 'income', category: 'Transfer', amount: 10_000 }),
      tx({ type: 'income', category: 'Salary', amount: 50_000 }),
      tx({ type: 'expense', category: 'Food', amount: 2_000 }),
    ])
    expect(flow).toMatchObject({ income: 50_000, expenses: 2_000, net: 48_000 })
  })

  it('does not count lending, goals or investments as spending or income', () => {
    const flow = summarizeCashFlow([
      tx({ category: 'Lending', amount: 5_000 }),
      tx({ type: 'income', category: 'Lending', amount: 5_000 }),
      tx({ category: 'Savings', amount: 1_000 }),
      tx({ category: 'Investments', amount: 3_000 }),
      tx({ type: 'income', category: 'Borrowing', amount: 7_000 }),
    ])
    expect(flow.income).toBe(0)
    expect(flow.expenses).toBe(0)
  })

  it('counts only the interest portion of a debt payment as cost', () => {
    const flow = summarizeCashFlow([
      tx({ category: 'Debt Payment', amount: 1_000, accounting: 'debt_principal', principalAmount: 900, interestAmount: 100 }),
    ])
    expect(flow.expenses).toBe(100)
  })

  it('lets a refund reduce spending but never below zero', () => {
    const flow = summarizeCashFlow([
      tx({ amount: 500 }),
      tx({ type: 'income', category: 'Refund', amount: 800 }),
    ])
    expect(flow.expenses).toBe(0)
  })

  it('prefers a persisted classification over the category', () => {
    expect(accountingKind(tx({ category: 'Food', accounting: 'investment' }))).toBe('investment')
    expect(accountingKind(tx({ category: 'Transfer' }))).toBe('transfer_own')
  })
  it('counts the built-in Investment income category (returns) as income', () => {
    const flow = summarizeCashFlow([
      tx({ type: 'income', category: 'Investment', amount: 7_000 }),
      tx({ type: 'expense', category: 'Investments', amount: 3_000 }),
    ])
    expect(flow).toMatchObject({ income: 7_000, expenses: 0 })
  })
  it('re-derives a stale generic accounting after the type or category was edited', () => {
    expect(accountingKind(tx({ type: 'income', category: 'Salary', accounting: 'expense' }))).toBe('income')
    expect(accountingKind(tx({ type: 'expense', category: 'Transfer', accounting: 'expense' }))).toBe('transfer_own')
    expect(accountingKind(tx({ type: 'income', category: 'Salary', accounting: 'lending_principal' }))).toBe('lending_principal')
  })
  it('gives Home the same income as Overview, with card spend counted at bill payment', () => {
    const rows = [
      tx({ type: 'income', category: 'Salary', amount: 40_000, accountId: 'bank' }),
      tx({ type: 'income', category: 'Investment', amount: 8_000, accountId: 'bank' }),
      tx({ type: 'income', category: 'Lending', amount: 2_000, accountId: 'bank' }),
      tx({ type: 'expense', category: 'Food', amount: 1_000, accountId: 'bank' }),
      tx({ type: 'expense', category: 'Shopping', amount: 500, accountId: 'card' }),
      tx({ type: 'expense', category: 'Transfer', amount: 300, accountId: 'bank' }),
      tx({ type: 'income', category: 'Transfer', amount: 300, accountId: 'card' }),
    ]
    const home = summarizeCashBasis(rows, new Set(['card']))
    expect(home.income).toBe(summarizeCashFlow(rows).income)
    expect(home).toMatchObject({ income: 48_000, spent: 1_300, cardBills: 300, skippedCardSpend: 500, net: 48_700 }) // loan repaid (2,000) is money in
  })
  it('money in / out lists lending separately and net is the real change in money', () => {
    const rows = [
      tx({ type: 'income', category: 'Salary', amount: 43_000 }),
      tx({ type: 'income', category: 'Lending', accounting: 'lending_principal', amount: 4_000 }),
      tx({ type: 'income', category: 'Lending', accounting: 'lending_principal', amount: 5_300, principalAmount: 5_000, interestAmount: 300 }),
      tx({ type: 'expense', category: 'Lending', accounting: 'lending_principal', amount: 10_000 }),
      tx({ type: 'income', category: 'Borrowing', accounting: 'borrowing_principal', amount: 2_000 }),
      tx({ type: 'expense', category: 'Borrowing', accounting: 'borrowing_principal', amount: 1_100, principalAmount: 1_000, interestAmount: 100 }),
      tx({ type: 'income', category: 'Refund', amount: 1_306 }),
      tx({ type: 'expense', category: 'Food', amount: 2_581 }),
      tx({ type: 'expense', category: 'Investments', amount: 3_000 }),
      tx({ type: 'expense', category: 'Transfer', amount: 9_999 }),
      tx({ type: 'income', category: 'Transfer', amount: 9_999 }),
    ]
    const f = moneyFlow(rows)
    expect(f.in).toMatchObject({ income: 43_300, lendingInterest: 300, repaidToYou: 9_000, borrowed: 2_000 })
    expect(f.out).toMatchObject({ spent: 2_581 - 1_306 + 100, lentOut: 10_000, repaidByYou: 1_000, invested: 3_000 })
    const realChange = rows
      .filter(r => r.category !== 'Transfer')
      .reduce((s, r) => s + (r.type === 'income' ? r.amount : -r.amount), 0)
    expect(f.net).toBe(realChange)
    expect(summarizeCashFlow(rows).leftover).toBe(realChange)
    // Interest earned on lending is income; the principal is not.
    expect(summarizeCashFlow(rows).income).toBe(43_300)
  })
})

import { describe, expect, it } from 'vitest'
import type { Transaction } from '@/db/schema'
import { carryForwardBefore } from './LedgerAccountingService'

const tx = (id: string, type: 'income' | 'expense', amount: number, date: string, category = 'Other'): Transaction =>
  ({ id, type, amount, date, category, accountId: 'a1', description: '' }) as unknown as Transaction

describe('carryForwardBefore', () => {
  const rows = [
    tx('1', 'income', 1000, '2025-01-05', 'Salary'),
    tx('2', 'expense', 400, '2025-01-10', 'Food'),
    tx('3', 'expense', 100, '2025-02-02', 'Food'),
  ]
  it('is the net of everything before the start date', () => {
    expect(carryForwardBefore(rows, '2025-02-01')).toBe(600)
    expect(carryForwardBefore(rows, '2025-03-01')).toBe(500)
  })
  it('is 0 when nothing is earlier', () => {
    expect(carryForwardBefore(rows, '2025-01-01')).toBe(0)
  })
  it('goes negative when earlier spending beat income', () => {
    expect(carryForwardBefore([tx('4', 'expense', 50, '2025-01-01')], '2025-02-01')).toBe(-50)
  })
})

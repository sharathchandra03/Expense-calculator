import { describe, expect, it } from 'vitest'
import type { Budget, Transaction } from '@/db/schema'
import { BudgetManagementService } from './BudgetManagementService'

const baseBudget: Budget = {
  id: 'budget-1',
  name: 'January budget',
  category: 'Food',
  categories: ['Food'],
  categoryLimits: { Food: 5000 },
  limit: 10000,
  period: 'monthly',
  spent: 0,
  startDate: '2026-01-01',
  endDate: '2026-02-01',
  alertThreshold: 80,
  isActive: true,
}

const transactions: Transaction[] = [
  {
    id: 'food',
    date: '2026-01-10',
    type: 'expense',
    category: 'Food',
    amount: 750,
    accountId: 'cash',
    description: '',
    isRecurring: false,
  },
  {
    id: 'rent',
    date: '2026-01-12',
    type: 'expense',
    category: 'Rent',
    amount: 3000,
    accountId: 'cash',
    description: '',
    isRecurring: false,
  },
]

describe('BudgetManagementService category tracking', () => {
  it('calculates spend inside a saved historical period', () => {
    expect(BudgetManagementService.getAggregateStatus(baseBudget, transactions).spent).toBe(750)
  })

  it('tracks nothing when every explicit category was removed', () => {
    const budget = { ...baseBudget, category: '', categories: [], categoryLimits: {} }
    expect(BudgetManagementService.getAggregateStatus(budget, transactions).spent).toBe(0)
  })

  it('keeps legacy category-less overall budgets tracking all expenses', () => {
    const budget = { ...baseBudget, category: '', categories: undefined, categoryLimits: undefined }
    expect(BudgetManagementService.getAggregateStatus(budget, transactions).spent).toBe(3750)
  })
})

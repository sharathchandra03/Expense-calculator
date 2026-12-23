import { describe, expect, it } from 'vitest'
import type { Account, Asset, Investment, Lending, Transaction } from '@/db/schema'
import { WealthHistoryService, type WealthHistoryInput } from './WealthHistoryService'

const input = (overrides: Partial<WealthHistoryInput> = {}): WealthHistoryInput => ({
  accounts: [],
  transactions: [],
  assets: [],
  investments: [],
  lending: [],
  ...overrides,
})

describe('WealthHistoryService', () => {
  it('reconstructs account wealth and subtracts card dues', () => {
    const accounts: Account[] = [
      { id: 'bank', name: 'Bank', type: 'bank', balance: 1_200, openingBalance: 1_000 },
      { id: 'card', name: 'Card', type: 'card', balance: 900, openingBalance: 1_000, creditLimit: 1_000 },
    ]
    const transactions: Transaction[] = [
      { id: 'income', date: '2026-01-02', type: 'income', category: 'Salary', amount: 200, accountId: 'bank', description: '', isRecurring: false },
      { id: 'purchase', date: '2026-01-03', type: 'expense', category: 'Food', amount: 100, accountId: 'card', description: '', isRecurring: false },
    ]

    const points = WealthHistoryService.buildSeries(
      input({ accounts, transactions }),
      '2026-01-01',
      '2026-01-03',
    )

    expect(points.map(point => point.value)).toEqual([1_000, 1_200, 1_100])
  })

  it('uses creation boundaries and avoids counting account-mirror assets twice', () => {
    const accounts: Account[] = [{
      id: 'bank',
      name: 'Savings',
      type: 'bank',
      balance: 5_000,
      balanceHistory: [{ date: '2026-02-02', balance: 5_000 }],
    }]
    const assets: Asset[] = [
      { id: 'mirror', name: 'Savings', type: 'bank', balance: 5_000, valuationHistory: [{ date: '2026-02-02', value: 5_000 }] },
      { id: 'gold', name: 'Gold', type: 'gold', balance: 2_000, valuationHistory: [{ date: '2026-02-01', value: 1_500 }, { date: '2026-02-03', value: 2_000 }] },
    ]
    const investments: Investment[] = [{
      id: 'fund', name: 'Index fund', type: 'mutual_fund', quantity: 1, buyPrice: 1_000,
      currentPrice: 1_000, currentValue: 1_000, purchaseDate: '2026-02-03', accountId: 'bank',
    }]
    const lending: Lending[] = [{
      id: 'loan', contactName: 'A', type: 'lent', amount: 500, interestRate: 0,
      interestType: 'none', status: 'active', createdAt: '2026-02-02',
    }]

    const points = WealthHistoryService.buildSeries(
      input({ accounts, assets, investments, lending }),
      '2026-02-01',
      '2026-02-03',
    )

    expect(points.map(point => point.value)).toEqual([1_500, 7_000, 8_500])
    expect(WealthHistoryService.earliestKnownDate(input({ accounts, assets, investments, lending }))).toBe('2026-02-01')
  })
})

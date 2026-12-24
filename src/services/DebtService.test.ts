import { describe, expect, it } from 'vitest'
import type { DebtRecord } from '@/db/schema'
import { DebtService } from './DebtService'

const debt = (patch: Partial<DebtRecord>): DebtRecord => ({
  id: 'd', name: 'Loan', balance: 10_000, interestRate: 12, minimumPayment: 500,
  createdAt: '2026-01-01T00:00:00.000Z', ...patch,
})

describe('DebtService', () => {
  it('rolls a cleared debt\'s payment into the next debt', () => {
    const small = debt({ id: 's', balance: 1_000, interestRate: 0, minimumPayment: 500 })
    const big = debt({ id: 'b', balance: 5_000, interestRate: 0, minimumPayment: 500 })
    const result = DebtService.simulate([small, big], 0, 'snowball')!
    // total 6000 at a fixed 1000/month budget = 6 months, not 11.
    expect(result.months).toBe(6)
    expect(result.monthlyPayment).toBe(1_000)
  })

  it('refuses a debt-free date when the debt never amortises', () => {
    expect(DebtService.simulate([debt({ balance: 100_000, interestRate: 36, minimumPayment: 100 })], 0, 'avalanche')).toBeNull()
  })

  it('accrues interest by actual days, not a fresh month per payment', () => {
    expect(DebtService.accruedInterest(36_500, 10, '2026-01-01', '2026-01-01')).toBe(0)
    expect(DebtService.accruedInterest(36_500, 10, '2026-01-01', '2026-01-31')).toBeCloseTo(300, 5)
  })
})

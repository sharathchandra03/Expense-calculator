import { describe, expect, it } from 'vitest'
import type { Lending } from '@/db/schema'
import { LendingService } from './LendingService'

const base = (p: Partial<Lending>): Lending => ({
  id: 'l', contactName: 'A', type: 'lent', amount: 36_500, interestRate: 10,
  interestType: 'simple', status: 'active', createdAt: '2026-01-01', history: [], ...p,
})
const at = (d: string) => new Date(`${d}T00:00:00`)

describe('LendingService.accruedInterest', () => {
  it('simple interest uses actual days / 365', () => {
    expect(LendingService.accruedInterest(base({}), at('2026-01-31'))).toBeCloseTo(300, 1)
  })
  it('compounds monthly', () => {
    const v = LendingService.accruedInterest(base({ interestType: 'compound', interestRate: 12, amount: 10_000 }), at('2027-01-01'))
    expect(v).toBeCloseTo(10_000 * (Math.pow(1.01, 365 / 30.4375) - 1), 0)
  })
  it('stops accruing on repaid principal', () => {
    const rec = base({
      amount: 18_250,
      history: [
        { id: '1', kind: 'initial', date: '2026-01-01', amount: 36_500, balanceAfter: 36_500, createdAt: '2026-01-01T00:00:00Z' },
        { id: '2', kind: 'repayment', date: '2026-01-31', amount: 18_250, balanceAfter: 18_250, createdAt: '2026-01-31T00:00:00Z' },
      ],
    })
    // 30 days on 36,500 (=300) + 30 days on 18,250 (=150)
    expect(LendingService.accruedInterest(rec, at('2026-03-02'))).toBeCloseTo(450, 0)
  })
  it('returns zero for no-interest and settled records', () => {
    expect(LendingService.accruedInterest(base({ interestType: 'none' }))).toBe(0)
    expect(LendingService.accruedInterest(base({ status: 'paid' }))).toBe(0)
  })
})

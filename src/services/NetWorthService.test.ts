import { describe, expect, it } from 'vitest'
import type { Account, DebtRecord, Goal } from '@/db/schema'
import { NetWorthService } from './NetWorthService'

const bank: Account = { id: 'b', name: 'Bank', type: 'bank', balance: 900 }

describe('NetWorthService', () => {
  it('keeps money moved into a linked goal as an asset', () => {
    const goals = [{ id: 'g', fundingAccountId: 'b', currentAmount: 100 } as Goal]
    expect(NetWorthService.compute([bank], [], [], [], goals).netWorth).toBe(1_000)
  })

  it('subtracts standalone debts but not those mirrored by lending', () => {
    const debts = [
      { id: 'd1', balance: 400 } as DebtRecord,
      { id: 'd2', balance: 300, lendingId: 'l1' } as DebtRecord,
    ]
    const lending = [{ id: 'l1', type: 'borrowed', status: 'active', amount: 300 } as never]
    const result = NetWorthService.compute([bank], [], [], lending, [], debts)
    expect(result.debts).toBe(400)
    expect(result.netWorth).toBe(900 - 300 - 400)
  })

  it('subtracts card dues and treats overpayment as an asset', () => {
    const owed: Account = { id: 'c', name: 'Card', type: 'card', balance: 80_000, creditLimit: 100_000 }
    expect(NetWorthService.compute([owed], [], [], []).netWorth).toBe(-20_000)
    const over: Account = { ...owed, balance: 105_000 }
    expect(NetWorthService.compute([over], [], [], []).netWorth).toBe(5_000)
  })
})

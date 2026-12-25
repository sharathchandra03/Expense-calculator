import { describe, expect, it } from 'vitest'
import { EMPTY_FILTERS, activeFilterCount, applyFilters, hasLabel, type LedgerRow } from './ledger-utils'

const row = (id: string, tags?: string[]) => ({ tx: { id, type: 'expense', category: 'Food', tags, accountId: 'a', amount: 10, date: '2026-12-01' }, kind: 'tx', amount: 10, date: '2026-12-01' }) as unknown as LedgerRow

describe('label filter', () => {
  it('keeps only records with the label, ignoring case', () => {
    const rows = [row('1', ['Vacation 🏝']), row('2', ['business']), row('3')]
    const out = applyFilters(rows, { ...EMPTY_FILTERS, label: 'vacation 🏝' })
    expect(out.map(r => r.tx.id)).toEqual(['1'])
    expect(applyFilters(rows, EMPTY_FILTERS)).toHaveLength(3)
  })
  it('counts the label as an active filter', () => {
    expect(activeFilterCount({ ...EMPTY_FILTERS, label: 'business' })).toBe(1)
    expect(hasLabel(undefined, 'x')).toBe(false)
  })
})

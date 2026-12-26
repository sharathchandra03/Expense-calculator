import { describe, expect, it } from 'vitest'
import { searchDestination, type SearchResultType } from './search-destination'

describe('searchDestination', () => {
  it('routes every result type to its owning screen', () => {
    const expected: Record<SearchResultType, string> = {
      transaction: 'ledger', lending: 'lending', asset: 'assets', bill: 'bills', goal: 'goals',
    }
    for (const [type, tab] of Object.entries(expected)) {
      expect(searchDestination(type as SearchResultType)).toBe(tab)
    }
  })
})

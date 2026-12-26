export type SearchResultType = 'transaction' | 'lending' | 'asset' | 'bill' | 'goal'

const DESTINATIONS: Record<SearchResultType, string> = {
  transaction: 'ledger',
  lending: 'lending',
  asset: 'assets',
  bill: 'bills',
  goal: 'goals',
}

/** App tab that owns a global-search result of the given type. */
export function searchDestination(type: SearchResultType): string {
  return DESTINATIONS[type]
}

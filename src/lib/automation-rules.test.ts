import { describe, expect, it } from 'vitest'
import {
  findMatchingRule, loadRules, planBulkApply, RULES_STORAGE_KEY, ruleMatches, sanitiseRules, saveRules, validateRule,
  type AutomationRule,
} from './automation-rules'

const rule = (over: Partial<AutomationRule> = {}): AutomationRule => ({
  id: 'r1', text: 'swiggy', match: 'contains', txType: 'any', category: 'Food', enabled: true, createdAt: '2026-01-01T00:00:00.000Z', ...over,
})
const tx = (description: string, over: Partial<{ type: 'income' | 'expense'; amount: number }> = {}) => ({ description, type: 'expense' as const, amount: 250, ...over })

describe('ruleMatches', () => {
  it('matches case-insensitively and ignores extra spaces', () => {
    expect(ruleMatches(rule(), tx('  SWIGGY   order 123 '))).toBe(true)
  })
  it('supports equals and startsWith', () => {
    expect(ruleMatches(rule({ match: 'equals' }), tx('swiggy'))).toBe(true)
    expect(ruleMatches(rule({ match: 'equals' }), tx('swiggy order'))).toBe(false)
    expect(ruleMatches(rule({ match: 'startsWith' }), tx('swiggy order'))).toBe(true)
    expect(ruleMatches(rule({ match: 'startsWith' }), tx('order swiggy'))).toBe(false)
  })
  it('respects type and amount limits', () => {
    expect(ruleMatches(rule({ txType: 'income' }), tx('swiggy'))).toBe(false)
    expect(ruleMatches(rule({ minAmount: 300 }), tx('swiggy'))).toBe(false)
    expect(ruleMatches(rule({ maxAmount: 200 }), tx('swiggy'))).toBe(false)
    expect(ruleMatches(rule({ minAmount: 250, maxAmount: 250 }), tx('swiggy'))).toBe(true)
  })
  it('never matches disabled rules or empty notes', () => {
    expect(ruleMatches(rule({ enabled: false }), tx('swiggy'))).toBe(false)
    expect(ruleMatches(rule(), tx(''))).toBe(false)
  })
})

describe('findMatchingRule', () => {
  it('uses list order as priority', () => {
    const rules = [rule({ id: 'a', text: 'swiggy instamart', category: 'Groceries' }), rule({ id: 'b' })]
    expect(findMatchingRule(rules, tx('Swiggy Instamart'))?.id).toBe('a')
    expect(findMatchingRule(rules, tx('Swiggy dinner'))?.id).toBe('b')
    expect(findMatchingRule(rules, tx('Uber'))).toBeNull()
  })
})

describe('sanitiseRules and validateRule', () => {
  it('drops malformed rules and fixes unknown modes', () => {
    const out = sanitiseRules([null, { id: 'x' }, { id: 'y', text: ' Uber ', category: 'Transport', match: 'weird', txType: 'nope' }, 'text'])
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ id: 'y', text: 'Uber', match: 'contains', txType: 'any', enabled: true })
    expect(sanitiseRules('nope')).toEqual([])
  })
  it('validates required fields and amount order', () => {
    expect(validateRule({ text: '', category: 'Food' })).toBeTruthy()
    expect(validateRule({ text: 'a', category: '' })).toBeTruthy()
    expect(validateRule({ text: 'a', category: 'Food', minAmount: 10, maxAmount: 5 })).toBeTruthy()
    expect(validateRule({ text: 'a', category: 'Food', minAmount: 5, maxAmount: 10 })).toBeNull()
  })
})

describe('storage', () => {
  it('round-trips and survives corrupt data', () => {
    const mem = new Map<string, string>()
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
    saveRules([rule()], storage)
    expect(loadRules(storage)).toHaveLength(1)
    mem.set(RULES_STORAGE_KEY, '{not json')
    expect(loadRules(storage)).toEqual([])
    expect(loadRules(null)).toEqual([])
  })
})

describe('planBulkApply', () => {
  it('changes only rows whose category differs', () => {
    const rows = [
      { id: '1', description: 'Swiggy', type: 'expense' as const, amount: 100, category: 'Other' },
      { id: '2', description: 'Swiggy', type: 'expense' as const, amount: 100, category: 'Food' },
      { id: '3', description: 'Uber', type: 'expense' as const, amount: 100, category: 'Other' },
    ]
    expect(planBulkApply([rule()], rows)).toEqual([{ id: '1', category: 'Food', ruleId: 'r1' }])
  })
})

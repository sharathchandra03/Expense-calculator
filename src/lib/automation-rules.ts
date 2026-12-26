/**
 * Transaction rules (Plus: `automation_rules`).
 *
 * A rule says "when the note matches X, use category Y (and optionally labels)".
 * Rules live in one localStorage key listed in BACKUP_PREFERENCE_KEYS, so they
 * travel with local backup, restore and cloud continuity like every other
 * preference. Matching is pure so it can be tested and reused by import,
 * Quick Add and the bulk "apply to existing" action.
 */
export type RuleMatchMode = 'contains' | 'startsWith' | 'equals'
export type RuleTxType = 'any' | 'expense' | 'income'

export interface AutomationRule {
  id: string
  /** Text compared with the transaction note, case-insensitive. */
  text: string
  match: RuleMatchMode
  txType: RuleTxType
  minAmount?: number
  maxAmount?: number
  category: string
  tags?: string[]
  enabled: boolean
  createdAt: string
}

export interface RuleInput {
  description: string
  type: 'income' | 'expense'
  amount: number
}

export const RULES_STORAGE_KEY = 'pennyflow-automation-rules'
export const MAX_RULES = 200
export const MAX_RULE_TEXT = 80

const MATCH_MODES: readonly RuleMatchMode[] = ['contains', 'startsWith', 'equals']
const TX_TYPES: readonly RuleTxType[] = ['any', 'expense', 'income']

function normalise(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Keeps only well-formed rules. Anything else in storage is dropped. */
export function sanitiseRules(value: unknown): AutomationRule[] {
  if (!Array.isArray(value)) return []
  const out: AutomationRule[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Partial<AutomationRule>
    const text = typeof r.text === 'string' ? r.text.trim().slice(0, MAX_RULE_TEXT) : ''
    const category = typeof r.category === 'string' ? r.category.trim() : ''
    if (!text || !category || typeof r.id !== 'string' || !r.id) continue
    const min = typeof r.minAmount === 'number' && Number.isFinite(r.minAmount) && r.minAmount >= 0 ? r.minAmount : undefined
    const max = typeof r.maxAmount === 'number' && Number.isFinite(r.maxAmount) && r.maxAmount >= 0 ? r.maxAmount : undefined
    const tags = Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map(t => t.trim()) : undefined
    out.push({
      id: r.id,
      text,
      match: MATCH_MODES.includes(r.match as RuleMatchMode) ? (r.match as RuleMatchMode) : 'contains',
      txType: TX_TYPES.includes(r.txType as RuleTxType) ? (r.txType as RuleTxType) : 'any',
      minAmount: min,
      maxAmount: max,
      category,
      tags: tags && tags.length > 0 ? tags : undefined,
      enabled: r.enabled !== false,
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date(0).toISOString(),
    })
    if (out.length >= MAX_RULES) break
  }
  return out
}

/** Why a rule cannot be saved, or null when it is valid. */
export function validateRule(rule: Pick<AutomationRule, 'text' | 'category' | 'minAmount' | 'maxAmount'>): string | null {
  if (!rule.text.trim()) return 'Enter the text to look for.'
  if (rule.text.trim().length > MAX_RULE_TEXT) return `Keep the text under ${MAX_RULE_TEXT} characters.`
  if (!rule.category.trim()) return 'Choose a category.'
  if (rule.minAmount !== undefined && rule.maxAmount !== undefined && rule.minAmount > rule.maxAmount) {
    return 'The smallest amount cannot be above the largest amount.'
  }
  return null
}

export function ruleMatches(rule: AutomationRule, input: RuleInput): boolean {
  if (!rule.enabled) return false
  if (rule.txType !== 'any' && rule.txType !== input.type) return false
  if (rule.minAmount !== undefined && input.amount < rule.minAmount) return false
  if (rule.maxAmount !== undefined && input.amount > rule.maxAmount) return false
  const note = normalise(input.description)
  const needle = normalise(rule.text)
  if (!needle || !note) return false
  if (rule.match === 'equals') return note === needle
  if (rule.match === 'startsWith') return note.startsWith(needle)
  return note.includes(needle)
}

/** First enabled rule that matches. Order in the list is priority. */
export function findMatchingRule(rules: readonly AutomationRule[], input: RuleInput): AutomationRule | null {
  for (const rule of rules) if (ruleMatches(rule, input)) return rule
  return null
}

export function loadRules(storage: Pick<Storage, 'getItem'> | null = typeof window === 'undefined' ? null : window.localStorage): AutomationRule[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(RULES_STORAGE_KEY)
    return raw ? sanitiseRules(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

export function saveRules(rules: readonly AutomationRule[], storage: Pick<Storage, 'setItem'> | null = typeof window === 'undefined' ? null : window.localStorage): void {
  if (!storage) return
  try {
    storage.setItem(RULES_STORAGE_KEY, JSON.stringify(sanitiseRules(rules)))
  } catch {
    // Storage full or blocked: rules simply do not persist.
  }
}

export interface RuleTarget {
  id: string
  description: string
  type: 'income' | 'expense'
  amount: number
  category: string
}

/**
 * Which existing rows a bulk run would change. A row is changed only when a
 * rule matches and its category differs from the rule's category.
 */
export function planBulkApply(rules: readonly AutomationRule[], rows: readonly RuleTarget[]): { id: string; category: string; ruleId: string }[] {
  const plan: { id: string; category: string; ruleId: string }[] = []
  for (const row of rows) {
    const rule = findMatchingRule(rules, row)
    if (rule && rule.category !== row.category) plan.push({ id: row.id, category: rule.category, ruleId: rule.id })
  }
  return plan
}

/**
 * Non-React code (bank import) cannot call useSubscription. The provider
 * mirrors the entitlement here, so a downgrade stops automatic execution
 * everywhere while the saved rules stay untouched.
 */
let rulesEntitled = false
let rulesLimit: number | undefined
export function setAutomationRulesEntitled(entitled: boolean, limit?: number): void {
  rulesEntitled = entitled
  rulesLimit = limit
}
/**
 * The rules a plan may run: the first `limit` in list order (list order is
 * priority). Rules past the limit stay saved but do not run, so a downgrade
 * never deletes anything. No limit means all of them.
 */
export function limitRules(rules: readonly AutomationRule[], limit?: number): AutomationRule[] {
  return typeof limit === 'number' ? rules.slice(0, Math.max(0, limit)) : [...rules]
}
/** Saved rules the current plan may run. */
export function activeRules(): AutomationRule[] {
  return rulesEntitled ? limitRules(loadRules(), rulesLimit) : []
}

'use client'
import React, { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowDown, ArrowUp, Plus, Trash2, Wand2 } from 'lucide-react'
import { db, generateUUID } from '@/db/schema'
import { PageHeader } from '@/components/ui/page-header'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { useConfirm } from '@/components/ui/use-confirm'
import { useToast } from '@/components/ui/toast-notification'
import { FeatureGate } from '@/components/billing/feature-gate'
import { useSubscription } from '@/providers/SubscriptionProvider'
import { useCategoryItems } from '@/components/modules/custom-categories'
import { accountingKind } from '@/services/LedgerAccountingService'
import {
  MAX_RULES, MAX_RULE_TEXT, loadRules, planBulkApply, saveRules, validateRule,
  type AutomationRule, type RuleMatchMode, type RuleTxType,
} from '@/lib/automation-rules'

const MATCH_LABEL: Record<RuleMatchMode, string> = { contains: 'contains', startsWith: 'starts with', equals: 'is exactly' }
const inputClass = 'h-11 w-full rounded-xl border border-border bg-background px-3 text-[14px] text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30'

function RulesScreen({ onUpgrade }: { onUpgrade: () => void }) {
  const { showToast } = useToast()
  const { entitlement } = useSubscription()
  const access = entitlement('automation_rules')
  const limit = access.limit
  const { confirm, dialog } = useConfirm()
  const { expenseItems, incomeItems } = useCategoryItems()
  const [rules, setRules] = useState<AutomationRule[]>(() => loadRules())
  const atLimit = typeof limit === 'number' && rules.length >= limit
  const overLimit = typeof limit === 'number' && rules.length > limit
  const [text, setText] = useState('')
  const [match, setMatch] = useState<RuleMatchMode>('contains')
  const [txType, setTxType] = useState<RuleTxType>('expense')
  const [category, setCategory] = useState('')
  const [minAmount, setMinAmount] = useState('')
  const [maxAmount, setMaxAmount] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)

  const transactions = useLiveQuery(() => db.transactions.toArray(), [])
  const categoryNames = useMemo(() => {
    const items = txType === 'income' ? incomeItems : txType === 'expense' ? expenseItems : [...expenseItems, ...incomeItems]
    return [...new Set(items.map(i => i.name))]
  }, [txType, expenseItems, incomeItems])

  const commit = (next: AutomationRule[]) => {
    setRules(next)
    saveRules(next)
  }

  // Rows a bulk run may touch: plain income/expense rows only. Transfers,
  // investments, refunds, linked records and bank-imported rows keep their meaning.
  const plan = useMemo(() => {
    const rows = (transactions ?? []).filter(t =>
      !t.sourceEntityType && !t.movementId && !t.importedId
      && accountingKind(t) === t.type)
    return planBulkApply(rules, rows).filter(change => {
      const row = rows.find(r => r.id === change.id)
      return !!row && accountingKind({ type: row.type, category: change.category, accounting: undefined }) === row.type
    })
  }, [rules, transactions])

  const addRule = () => {
    const min = minAmount.trim() === '' ? undefined : Number(minAmount)
    const max = maxAmount.trim() === '' ? undefined : Number(maxAmount)
    if ((min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max))) {
      setFormError('Amounts must be numbers.')
      return
    }
    const draft: AutomationRule = {
      id: generateUUID(), text: text.trim(), match, txType, category, minAmount: min, maxAmount: max,
      enabled: true, createdAt: new Date().toISOString(),
    }
    const problem = validateRule(draft)
      ?? (atLimit ? `Your plan includes ${limit} rules. Upgrade to add more.` : null)
      ?? (rules.length >= MAX_RULES ? `You can have up to ${MAX_RULES} rules.` : null)
    if (problem) { setFormError(problem); return }
    setFormError(null)
    commit([...rules, draft])
    setText(''); setMinAmount(''); setMaxAmount('')
    showToast('Rule added. New entries use it automatically.', 'success')
  }

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= rules.length) return
    const next = [...rules]
    ;[next[index], next[target]] = [next[target], next[index]]
    commit(next)
  }

  const remove = async (rule: AutomationRule) => {
    const ok = await confirm({
      title: 'Delete this rule?',
      message: `Entries already categorised by "${rule.text}" keep their category.`,
      confirmLabel: 'Delete rule',
    })
    if (ok) commit(rules.filter(r => r.id !== rule.id))
  }

  const applyToExisting = async () => {
    if (plan.length === 0) return
    const ok = await confirm({
      title: `Recategorise ${plan.length} transaction${plan.length === 1 ? '' : 's'}?`,
      message: 'Only the category changes. Amounts and balances stay the same. Transfers, investments, linked records and bank-imported rows are left alone.',
      confirmLabel: 'Apply rules',
      variant: 'warning',
    })
    if (!ok) return
    setApplying(true)
    try {
      await db.transaction('rw', [db.transactions, db.systemLogs], async () => {
        for (const change of plan) await db.transactions.update(change.id, { category: change.category })
        await db.systemLogs.add({
          id: generateUUID(),
          timestamp: new Date().toISOString(),
          type: 'system',
          description: `Rules recategorised ${plan.length} transactions`,
        })
      })
      showToast(`${plan.length} transaction${plan.length === 1 ? '' : 's'} updated.`, 'success')
    } catch {
      showToast('Could not apply the rules. Nothing was changed.', 'error')
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="flex flex-col space-y-5 pb-6">
      <PageHeader title="Rules" subtitle="Categorise entries automatically" />

      <section className="space-y-3 rounded-[22px] border border-border bg-card p-4 shadow-card" aria-labelledby="new-rule">
        <h2 id="new-rule" className="text-[15px] font-bold text-foreground">New rule</h2>
        <SegmentedControl
          options={[{ value: 'expense', label: 'Expense' }, { value: 'income', label: 'Income' }, { value: 'any', label: 'Both' }]}
          value={txType}
          onChange={(v) => { setTxType(v); setCategory('') }}
          ariaLabel="Entry type"
        />
        <div className="grid gap-2">
          <select aria-label="How to match" value={match} onChange={e => setMatch(e.target.value as RuleMatchMode)} className={inputClass}>
            {(Object.keys(MATCH_LABEL) as RuleMatchMode[]).map(m => <option key={m} value={m}>Note {MATCH_LABEL[m]}</option>)}
          </select>
          <input aria-label="Text to look for" value={text} maxLength={MAX_RULE_TEXT} onChange={e => setText(e.target.value)} placeholder="e.g. swiggy" className={inputClass} />
        </div>
        <select aria-label="Category to use" value={category} onChange={e => setCategory(e.target.value)} className={inputClass}>
          <option value="">Choose a category</option>
          {categoryNames.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <p className="text-[11px] text-muted-foreground">Amount range (optional)</p>
        <div className="grid grid-cols-2 gap-2">
          <input aria-label="Smallest amount" inputMode="decimal" value={minAmount} onChange={e => setMinAmount(e.target.value)} placeholder="Min amount" className={inputClass} />
          <input aria-label="Largest amount" inputMode="decimal" value={maxAmount} onChange={e => setMaxAmount(e.target.value)} placeholder="Max amount" className={inputClass} />
        </div>
        {formError && <p role="alert" className="text-[12px] font-medium text-destructive">{formError}</p>}
        {atLimit ? (
          <button type="button" onClick={onUpgrade} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 text-[14px] font-bold text-primary-foreground active:scale-[0.98]">
            You have used all {limit} rules. See plans
          </button>
        ) : (
          <button type="button" onClick={addRule} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 text-[14px] font-bold text-primary-foreground active:scale-[0.98]">
            <Plus className="h-4 w-4" aria-hidden="true" /> Add rule
          </button>
        )}
      </section>

      <section aria-labelledby="your-rules" className="space-y-2">
        <h2 id="your-rules" className="px-1 text-[13px] font-bold uppercase tracking-wider text-muted-foreground">Your rules ({rules.length}{typeof limit === 'number' ? ` of ${limit}` : ''})</h2>
        {overLimit && (
          <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-200">
            Only the first {limit} rules run on your plan. The rest are kept and run again if you upgrade.
          </p>
        )}
        {rules.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border p-5 text-center text-[13px] text-muted-foreground">
            No rules yet. The first matching rule in this list wins.
          </p>
        ) : rules.map((rule, i) => (
          <div key={rule.id} className="flex items-center gap-2 rounded-2xl border border-border bg-card p-3">
            <input
              type="checkbox"
              checked={rule.enabled}
              onChange={e => commit(rules.map(r => r.id === rule.id ? { ...r, enabled: e.target.checked } : r))}
              aria-label={`Turn ${rule.enabled ? 'off' : 'on'} the rule for ${rule.text}`}
              className="h-5 w-5 flex-shrink-0 accent-primary"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-semibold text-foreground">Note {MATCH_LABEL[rule.match]} “{rule.text}”</p>
              <p className="truncate text-[12px] text-muted-foreground">
                → {rule.category}
                {rule.txType !== 'any' ? ` · ${rule.txType}` : ''}
                {rule.minAmount !== undefined ? ` · from ${rule.minAmount}` : ''}
                {rule.maxAmount !== undefined ? ` · up to ${rule.maxAmount}` : ''}
              </p>
            </div>
            <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className="flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
            <button type="button" onClick={() => move(i, 1)} disabled={i === rules.length - 1} aria-label="Move down" className="flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
            <button type="button" onClick={() => void remove(rule)} aria-label={`Delete rule for ${rule.text}`} className="flex h-10 w-10 items-center justify-center rounded-xl text-destructive"><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
      </section>

      {rules.length > 0 && (
        <button
          type="button"
          onClick={() => void applyToExisting()}
          disabled={plan.length === 0 || applying}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-primary/30 bg-primary/10 px-4 text-[14px] font-bold text-primary disabled:opacity-50"
        >
          <Wand2 className="h-4 w-4" aria-hidden="true" />
          {plan.length === 0 ? 'Existing entries already match' : `Apply to ${plan.length} existing entr${plan.length === 1 ? 'y' : 'ies'}`}
        </button>
      )}
      {dialog}
    </div>
  )
}

export function TransactionRules({ onNavigateToTab }: { onNavigateToTab?: (tab: string) => void }) {
  return (
    <FeatureGate feature="automation_rules" onUpgrade={() => onNavigateToTab?.('billing')}>
      <RulesScreen onUpgrade={() => onNavigateToTab?.('billing')} />
    </FeatureGate>
  )
}

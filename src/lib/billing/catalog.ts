import type { FeatureKey, PaidPlanCode, PlanCode, PlanDefinition, PublicPlan } from './types'

export const FEATURE_CATALOG: Record<FeatureKey, {
  label: string
  description: string
  minimumPlan: PlanCode
  preview: boolean
}> = {
  core_tracking: {
    label: 'Core money tracking',
    description: 'Manual accounts, transactions, budgets, goals, debts and lending.',
    minimumPlan: 'free',
    preview: false,
  },
  basic_analytics: {
    label: 'Basic analysis',
    description: 'Core spending, income and category views.',
    minimumPlan: 'free',
    preview: false,
  },
  advanced_analytics: {
    label: 'Advanced statistics',
    description: 'Comparisons, deeper reports, credit and net-worth analysis.',
    minimumPlan: 'plus',
    preview: true,
  },
  advanced_insights: {
    label: 'Insights and trends',
    description: 'Deeper recommendations, health-score trends and a 90-day cash-flow forecast.',
    minimumPlan: 'plus',
    preview: true,
  },
  cloud_sync: {
    label: 'Cloud backup',
    description: 'Keep your data in your account and restore it after reinstalling or switching device.',
    minimumPlan: 'free',
    preview: true,
  },
  bank_sync: {
    label: 'Bank and UPI import',
    description: 'Connect supported financial accounts and import activity.',
    minimumPlan: 'pro',
    preview: true,
  },
  bank_sync_runs: {
    label: 'On-demand bank syncs',
    description: 'Refresh connected accounts on demand during each billing month.',
    minimumPlan: 'pro',
    preview: true,
  },
  automation_rules: {
    label: 'Auto-categorise rules',
    description: 'Sort entries into categories automatically from their note. Free has 3 rules, Plus 25, Pro unlimited.',
    minimumPlan: 'free',
    preview: true,
  },
  advanced_export: {
    label: 'Advanced exports',
    description: 'Rich XLSX exports and advanced report formats. CSV stays free.',
    minimumPlan: 'plus',
    preview: true,
  },
  family_collaboration: {
    label: 'Family collaboration',
    description: 'Private and shared household scopes. Planned for a future add-on.',
    minimumPlan: 'pro',
    preview: true,
  },
  api_access: {
    label: 'API and MCP access',
    description: 'Scoped programmatic access. Planned for a future release.',
    minimumPlan: 'pro',
    preview: true,
  },
}

const freeFeatures: PlanDefinition['features'] = {
  core_tracking: { enabled: true },
  basic_analytics: { enabled: true },
  advanced_analytics: { enabled: false },
  advanced_insights: { enabled: false },
  cloud_sync: { enabled: true },
  bank_sync: { enabled: false },
  bank_sync_runs: { enabled: false, limit: 0, usagePeriod: 'month' },
  automation_rules: { enabled: true, limit: 3 },
  advanced_export: { enabled: false },
  family_collaboration: { enabled: false },
  api_access: { enabled: false },
}
const plusFeatures: PlanDefinition['features'] = {
  ...freeFeatures,
  advanced_analytics: { enabled: true },
  advanced_insights: { enabled: true },
  automation_rules: { enabled: true, limit: 25 },
  advanced_export: { enabled: true },
}
const proFeatures: PlanDefinition['features'] = {
  ...plusFeatures,
  bank_sync: { enabled: true },
  bank_sync_runs: { enabled: true, limit: 30, usagePeriod: 'month' },
  automation_rules: { enabled: true, limit: 200 },
}
const zero = { india: { amount: 0, currency: 'INR' as const }, international: { amount: 0, currency: 'USD' as const } }
export const PLAN_CATALOG: Record<PlanCode, PlanDefinition> = {
  free: {
    code: 'free',
    name: 'Free',
    description: 'Track every rupee yourself. Private, with backup included.',
    monthly: zero,
    annual: zero,
    features: freeFeatures,
    perks: [
      'Unlimited manual tracking',
      'Free cloud backup and restore',
      'Basic analysis and CSV export',
      '3 auto-categorise rules',
      '30-day cash-flow forecast',
    ],
  },
  plus: {
    code: 'plus',
    name: 'Plus',
    description: 'Understand your money with deeper analysis and automation.',
    // Prices are GST-inclusive display prices. Keep every monthly price under ₹100.
    monthly: {
      india: { amount: 49, currency: 'INR' },
      international: { amount: 1.49, currency: 'USD' },
    },
    annual: {
      india: { amount: 399, currency: 'INR' },
      international: { amount: 11.99, currency: 'USD' },
    },
    features: plusFeatures,
    highlight: true,
    badge: 'Most popular',
    perks: [
      'Everything in Free',
      'Advanced statistics with category drill-down',
      'Insights and health-score trends',
      '90-day cash-flow forecast',
      'Excel and report exports',
      '25 auto-categorise rules',
    ],
  },
  pro: {
    code: 'pro',
    name: 'Pro',
    description: 'Let your bank do the typing. Everything in Plus, plus auto-import.',
    monthly: {
      india: { amount: 99, currency: 'INR' },
      international: { amount: 2.99, currency: 'USD' },
    },
    annual: {
      india: { amount: 799, currency: 'INR' },
      international: { amount: 23.99, currency: 'USD' },
    },
    features: proFeatures,
    badge: 'Best value',
    perks: [
      'Everything in Plus',
      'Auto-import from banks and UPI',
      '30 on-demand bank syncs a month',
      'Unlimited auto-categorise rules',
      'Priority support',
    ],
  },
}
export const PLAN_ORDER: PlanCode[] = ['free', 'plus', 'pro']
export const PAID_PLANS: PaidPlanCode[] = ['plus', 'pro']
/** Higher number = more access. Used wherever two plans are compared. */
export const PLAN_RANK: Record<PlanCode, number> = { free: 0, plus: 1, pro: 2 }
export function isPaidPlan(code: string): code is PaidPlanCode {
  return code === 'plus' || code === 'pro'
}
export function minimumPlanForFeature(featureKey: FeatureKey): PlanCode {
  return FEATURE_CATALOG[featureKey].minimumPlan
}
export interface AnnualSaving {
  /** What twelve monthly payments would cost. */
  monthlyTotal: number
  annual: number
  saved: number
  /** Whole percent saved against paying monthly. */
  percent: number
  /** Annual price spread over twelve months, to one decimal at most. */
  perMonth: number
  /** Whole months of the monthly price that annual billing saves. */
  monthsFree: number
}
export function annualSaving(code: PaidPlanCode, region: 'india' | 'international' = 'india'): AnnualSaving {
  const plan = PLAN_CATALOG[code]
  const monthly = plan.monthly[region].amount
  const annual = plan.annual[region].amount
  const monthlyTotal = Math.round(monthly * 12 * 100) / 100
  const saved = Math.round((monthlyTotal - annual) * 100) / 100
  return {
    monthlyTotal,
    annual,
    saved,
    percent: monthlyTotal > 0 ? Math.round((saved / monthlyTotal) * 100) : 0,
    perMonth: Math.round((annual / 12) * 10) / 10,
    monthsFree: monthly > 0 ? Math.round(saved / monthly) : 0,
  }
}
export function publicPlans(): PublicPlan[] {
  return PLAN_ORDER.map((code) => {
    const plan = PLAN_CATALOG[code]
    return {
      code: plan.code,
      name: plan.name,
      description: plan.description,
      monthly: plan.monthly,
      annual: plan.annual,
      highlight: plan.highlight,
      badge: plan.badge,
      perks: plan.perks,
      features: (Object.keys(plan.features) as FeatureKey[]).map((key) => ({
        key,
        label: FEATURE_CATALOG[key].label,
        ...plan.features[key],
      })),
    }
  })
}

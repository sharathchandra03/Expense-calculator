import type { FeatureKey, PlanCode, PlanDefinition, PublicPlan } from './types'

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
    label: 'Advanced insights',
    description: 'Deeper recommendations based on your own financial history.',
    minimumPlan: 'plus',
    preview: true,
  },
  cloud_sync: {
    label: 'Cloud sync',
    description: 'Maintain an account-linked cloud copy for device continuity.',
    minimumPlan: 'plus',
    preview: true,
  },
  bank_sync: {
    label: 'Bank and UPI import',
    description: 'Connect supported financial accounts and import activity.',
    minimumPlan: 'plus',
    preview: true,
  },
  bank_sync_runs: {
    label: 'On-demand bank syncs',
    description: 'Refresh connected accounts on demand during each billing month.',
    minimumPlan: 'plus',
    preview: true,
  },
  automation_rules: {
    label: 'Automation rules',
    description: 'Apply learned merchant and category rules automatically.',
    minimumPlan: 'plus',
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
    minimumPlan: 'plus',
    preview: true,
  },
  api_access: {
    label: 'API and MCP access',
    description: 'Scoped programmatic access. Planned for a future release.',
    minimumPlan: 'plus',
    preview: true,
  },
}

const freeFeatures: PlanDefinition['features'] = {
  core_tracking: { enabled: true },
  basic_analytics: { enabled: true },
  advanced_analytics: { enabled: false },
  advanced_insights: { enabled: false },
  cloud_sync: { enabled: false },
  bank_sync: { enabled: false },
  bank_sync_runs: { enabled: false, limit: 0, usagePeriod: 'month' },
  automation_rules: { enabled: false },
  advanced_export: { enabled: false },
  family_collaboration: { enabled: false },
  api_access: { enabled: false },
}

const plusFeatures: PlanDefinition['features'] = {
  core_tracking: { enabled: true },
  basic_analytics: { enabled: true },
  advanced_analytics: { enabled: true },
  advanced_insights: { enabled: true },
  cloud_sync: { enabled: true },
  bank_sync: { enabled: true },
  bank_sync_runs: { enabled: true, limit: 30, usagePeriod: 'month' },
  automation_rules: { enabled: true },
  advanced_export: { enabled: true },
  family_collaboration: { enabled: false },
  api_access: { enabled: false },
}

export const PLAN_CATALOG: Record<PlanCode, PlanDefinition> = {
  free: {
    code: 'free',
    name: 'Free',
    description: 'Private, local money tracking with the complete manual core.',
    monthly: {
      india: { amount: 0, currency: 'INR' },
      international: { amount: 0, currency: 'USD' },
    },
    annual: {
      india: { amount: 0, currency: 'INR' },
      international: { amount: 0, currency: 'USD' },
    },
    features: freeFeatures,
  },
  plus: {
    code: 'plus',
    name: 'Plus',
    description: 'Automation, account continuity and deeper financial analysis.',
    monthly: {
      india: { amount: 129, currency: 'INR' },
      international: { amount: 4.99, currency: 'USD' },
    },
    annual: {
      india: { amount: 899, currency: 'INR' },
      international: { amount: 39.99, currency: 'USD' },
    },
    features: plusFeatures,
    highlight: true,
  },
}

export const PLAN_ORDER: PlanCode[] = ['free', 'plus']

export function isPlanCode(value: unknown): value is PlanCode {
  return value === 'free' || value === 'plus'
}

export function minimumPlanForFeature(featureKey: FeatureKey): PlanCode {
  return FEATURE_CATALOG[featureKey].minimumPlan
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
      features: (Object.keys(plan.features) as FeatureKey[]).map((key) => ({
        key,
        label: FEATURE_CATALOG[key].label,
        ...plan.features[key],
      })),
    }
  })
}

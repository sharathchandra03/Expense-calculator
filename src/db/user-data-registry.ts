/**
 * Canonical inventory of user-owned data. Add every new Dexie table here so
 * local backup, cloud continuity and account cleanup cannot silently diverge.
 * Commercial billing tables are server-owned and are intentionally absent.
 */
export const USER_DATA_TABLES = [
  'transactions',
  'accounts',
  'assets',
  'lending',
  'bills',
  'goals',
  'budgets',
  'investments',
  'customCategories',
  'tags',
  'notifications',
  'financialBriefs',
  'systemLogs',
  'userProfile',
  'debts',
  'subscriptions',
  'templates',
  'splits',
  'sharedWallets',
  'plannedPayments',
  'supportTickets',
  'financialConnections',
  'linkedAccounts',
  'syncHistory',
  'importedTransactions',
  'transactionOverrides',
  'classificationPrefs',
] as const

export type UserDataTableName = (typeof USER_DATA_TABLES)[number]

/** Tables whose presence means this device contains meaningful user content. */
export const USER_CONTENT_TABLES: readonly UserDataTableName[] = [
  'transactions', 'accounts', 'assets', 'lending', 'bills', 'goals', 'budgets',
  'investments', 'customCategories', 'tags', 'debts', 'subscriptions', 'templates',
  'splits', 'sharedWallets', 'plannedPayments', 'supportTickets',
  'financialConnections', 'linkedAccounts', 'importedTransactions',
  'transactionOverrides', 'classificationPrefs',
]

/**
 * Opt-in cloud continuity currently mirrors the full local dataset. This means
 * imported bank narrations and review state are uploaded to the user's RLS-
 * protected Supabase rows; product privacy copy must say so explicitly.
 */
export const CLOUD_SYNC_TABLES = USER_DATA_TABLES

/** Preference keys safe to put in a user backup. Auth tokens and PIN hashes are excluded. */
export const BACKUP_PREFERENCE_KEYS = [
  'finance-os-currency',
  'finance-os-theme',
  'finance-os-notifications',
  'finance-os-profile',
  'finance-os-onboarding-done',
  'finance-os-recent-searches',
  'finance-os-onboarding-last-shown',
  'pennyflow-app-config',
  'pennyflow-hidden-categories',
  'pennyflow-category-order',
  'pennyflow-custom-account-types',
  'pennyflow-hidden-account-types',
  'pennyflow-dash-order',
  'pennyflow-dash-hidden',
  'pennyflow-dash-compact',
  'pennyflow-overview-order',
  'pennyflow-analytics-order',
  'pennyflow-theme',
  'pennyflow-notes',
] as const

export const SYNC_PREFERENCE_KEYS: Record<string, (typeof BACKUP_PREFERENCE_KEYS)[number]> = {
  currency: 'finance-os-currency',
  theme: 'finance-os-theme',
  notifications: 'finance-os-notifications',
  profile: 'finance-os-profile',
  onboardingDone: 'finance-os-onboarding-done',
  recentSearches: 'finance-os-recent-searches',
  onboardingLastShown: 'finance-os-onboarding-last-shown',
  appConfig: 'pennyflow-app-config',
  hiddenCategories: 'pennyflow-hidden-categories',
  categoryOrder: 'pennyflow-category-order',
  customAccountTypes: 'pennyflow-custom-account-types',
  hiddenAccountTypes: 'pennyflow-hidden-account-types',
  dashOrder: 'pennyflow-dash-order',
  dashHidden: 'pennyflow-dash-hidden',
  dashCompact: 'pennyflow-dash-compact',
  overviewOrder: 'pennyflow-overview-order',
  analyticsOrder: 'pennyflow-analytics-order',
  pennyflowTheme: 'pennyflow-theme',
  notes: 'pennyflow-notes',
}

export function isUserDataTableName(value: string): value is UserDataTableName {
  return (USER_DATA_TABLES as readonly string[]).includes(value)
}

export function isBackupPreferenceKey(value: string): value is (typeof BACKUP_PREFERENCE_KEYS)[number] {
  return (BACKUP_PREFERENCE_KEYS as readonly string[]).includes(value)
}

/**
 * Canonical inventory of user-owned data. Add every new Dexie table and every
 * user-owned localStorage key here so backup, restore, cloud continuity and
 * account cleanup cannot silently diverge.
 *
 * Commercial billing tables and Supabase auth tokens are server-owned and are
 * intentionally absent.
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
 * Opt-in cloud backup mirrors the full local dataset. Imported bank narration,
 * attachments and review state are therefore included and must be disclosed in
 * the privacy policy.
 */
export const CLOUD_SYNC_TABLES = USER_DATA_TABLES

/** Preference keys safe to include in a backup. Auth tokens and lock secrets are excluded. */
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
  'pennyflow-category-meta',
  'pennyflow-default-category',
  'pennyflow-custom-account-types',
  'pennyflow-hidden-account-types',
  'pennyflow-dash-order',
  'pennyflow-dash-hidden',
  'pennyflow-dash-compact',
  'pennyflow-quick-actions',
  'pennyflow-overview-order',
  'pennyflow-analytics-order',
  'pennyflow-theme',
  'pennyflow-notes',
  'pennyflow-hero-period',
  'pennyflow-shortcuts-enabled',
  'pennyflow-widget-config',
  'pennyflow-widget-data',
  'pennyflow-dismissed-notifications',
  'pennyflow-notification-quickadd',
  'pennyflow-recurring-last-run',
  'hiddenSuggestedTags',
] as const

export type BackupPreferenceKey = (typeof BACKUP_PREFERENCE_KEYS)[number]

/**
 * User-owned operational/security keys that must be removed on a device clear
 * or account switch, but must never be copied into a backup.
 */
export const CLEANUP_ONLY_PREFERENCE_KEYS = [
  'pennyflow-last-activity',
  'pennyflow-last-backup',
  'pennyflow-last-sync',
  'pennyflow-account-linked',
  'pennyflow-cloud-generation',
  'pennyflow-local-owner-v1',
  'pennyflow-lock-biometric',
  'pennyflow-lock-delay',
  'pennyflow-lock-enabled',
  'pennyflow-lock-pin-hash',
  'pennyflow-support-session-id',
] as const

export const USER_LOCAL_STORAGE_KEYS: readonly string[] = [
  ...BACKUP_PREFERENCE_KEYS,
  ...CLEANUP_ONLY_PREFERENCE_KEYS,
]

/**
 * Legacy preference aliases used by the old row-per-table cloud format. New
 * atomic cloud backups store the original localStorage keys directly.
 */
export const SYNC_PREFERENCE_KEYS: Record<string, BackupPreferenceKey> = Object.fromEntries(
  BACKUP_PREFERENCE_KEYS.map((key) => [key, key]),
) as Record<string, BackupPreferenceKey>

export function isUserDataTableName(value: string): value is UserDataTableName {
  return (USER_DATA_TABLES as readonly string[]).includes(value)
}

export function isBackupPreferenceKey(value: string): value is BackupPreferenceKey {
  return (BACKUP_PREFERENCE_KEYS as readonly string[]).includes(value)
}

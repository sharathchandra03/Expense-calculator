/**
 * App Configuration Store
 * Local-first settings service for PennyFlow app preferences.
 * Only the values a user actually changed are stored (in localStorage), so a
 * default changed in a later release reaches everyone who never touched it.
 * Every key below is read by at least one screen; do not add a key without
 * wiring it up and exposing it in Settings.
 */
export interface AppConfig {
  // Transactions screen
  startScreen: 'daily' | 'calendar'
  ledgerSort: 'time' | 'date' | 'amount'
  swipeActionsEnabled: boolean
  descriptionVisible: boolean
  carryOverEnabled: boolean
  /** Show money put into investments inside Total spent (display only). */
  investmentsAsSpending: boolean
  // Regional
  weekStartDay: 'sunday' | 'monday' | 'saturday'
  monthlyStartDate: number // 1–28
  // Visual
  incomeExpenseColorStyle: 'green-red' | 'blue-red' | 'green-orange'
  timeFormat: '12h' | '24h'
  decimalFormat: 'default' | 'comma' | 'none'
  // Quick Add default ('' = none)
  defaultAccountId: string
  homeBalanceView: 'net' | 'total' | 'available'
  hapticsEnabled: boolean
  // Notifications (in-app inbox)
  dailyReminderEnabled: boolean
  dailyReminderTime: string // "HH:mm"
  budgetAlertsEnabled: boolean
  // Security
  /** Require fingerprint / face / screen lock before balances are revealed. */
  accountBalanceLock: boolean
  // Backup
  /** Back up to PennyFlow Cloud every 10 minutes while signed in. */
  autoBackupEnabled: boolean
}

export const STORAGE_KEY = 'pennyflow-app-config'

export const DEFAULT_CONFIG: AppConfig = {
  startScreen: 'daily',
  ledgerSort: 'time',
  swipeActionsEnabled: true,
  descriptionVisible: true,
  carryOverEnabled: false,
  investmentsAsSpending: false,
  weekStartDay: 'monday',
  monthlyStartDate: 1,
  incomeExpenseColorStyle: 'green-red',
  timeFormat: '12h',
  decimalFormat: 'default',
  defaultAccountId: '',
  homeBalanceView: 'net',
  hapticsEnabled: true,
  dailyReminderEnabled: false,
  dailyReminderTime: '19:00',
  budgetAlertsEnabled: true,
  accountBalanceLock: true,
  autoBackupEnabled: true,
}

let cacheRaw: string | null | undefined
let cache: AppConfig = DEFAULT_CONFIG

function parseOverrides(raw: string | null): Partial<AppConfig> {
  try {
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') return migrateLegacy(parsed)
    }
  } catch {}
  return {}
}

/**
 * Older builds saved the whole config on every change, which froze their old
 * defaults into storage. Drop those frozen defaults (and retired keys) so the
 * current defaults apply unless the user really picked something else.
 */
function migrateLegacy(parsed: Record<string, unknown>): Partial<AppConfig> {
  if (!('appIcon' in parsed)) return parsed as Partial<AppConfig>
  const out = { ...parsed }
  const frozen: Record<string, unknown> = {
    budgetAlertsEnabled: false,
    accountBalanceLock: false,
  }
  for (const [k, v] of Object.entries(frozen)) if (out[k] === v) delete out[k]
  for (const k of ['appIcon', 'analyticsDefaultView', 'timeInputBehavior', 'widgetEnabled', 'notificationQuickAdd',
    'passcodeEnabled', 'reminderEnabled', 'autocompleteEnabled', 'noteButtonVisible', 'autoGDriveBackup',
    'biometricLoginEnabled', 'defaultPaymentMode', 'defaultExpenseCategory', 'defaultIncomeCategory']) delete out[k]
  return out as Partial<AppConfig>
}

/**
 * Load full config from localStorage, merged with defaults. The parsed result is
 * cached against the raw stored string, so sync/restore/other-tab writes are
 * picked up automatically and repeated calls stay cheap.
 */
export function getAppConfig(): AppConfig {
  if (typeof window === 'undefined') return DEFAULT_CONFIG
  let raw: string | null = null
  try { raw = localStorage.getItem(STORAGE_KEY) } catch {}
  if (raw !== cacheRaw) {
    cacheRaw = raw
    cache = { ...DEFAULT_CONFIG, ...parseOverrides(raw) }
  }
  return cache
}

/** Update a single setting without touching others */
export function updateAppConfig<K extends keyof AppConfig>(key: K, value: AppConfig[K]): AppConfig {
  if (typeof window !== 'undefined') {
    try {
      let raw: string | null = null
      try { raw = localStorage.getItem(STORAGE_KEY) } catch {}
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...parseOverrides(raw), [key]: value }))
    } catch {}
  }
  return getAppConfig()
}

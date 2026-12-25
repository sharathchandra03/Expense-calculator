import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { getAppConfig } from '@/lib/app-config'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

const CURRENCY_SYMBOLS: { [key: string]: string } = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  CAD: 'CA$',
  AUD: 'A$',
  AED: 'د.إ',
  SGD: 'S$',
  CHF: 'CHF',
  CNY: '¥',
  KRW: '₩',
  BRL: 'R$',
  ZAR: 'R',
  MXN: 'MX$',
  THB: '฿',
}

// Cached currency to avoid reading localStorage on every call
let _cachedCurrency: string | null = null

/** Read (and cache) the user's currency preference */
function getActiveCurrency(): string {
  if (_cachedCurrency) return _cachedCurrency
  if (typeof window !== 'undefined') {
    _cachedCurrency = localStorage.getItem('finance-os-currency') || 'INR'
  }
  return _cachedCurrency || 'INR'
}

/** Call when currency preference changes to bust the cache */
export function invalidateCurrencyCache() {
  _cachedCurrency = null
  _currencyListeners.forEach(l => l())
}
const _currencyListeners = new Set<() => void>()
/** Subscribe to currency changes (used by CurrencyIcon). */
export function subscribeCurrency(cb: () => void) {
  _currencyListeners.add(cb)
  return () => { _currencyListeners.delete(cb) }
}
export function getActiveCurrencyCode(): string {
  return getActiveCurrency()
}

// Locale map for number formatting
const CURRENCY_LOCALES: { [key: string]: string } = {
  INR: 'en-IN',
  USD: 'en-US',
  EUR: 'de-DE',
  GBP: 'en-GB',
  JPY: 'ja-JP',
  CAD: 'en-CA',
  AUD: 'en-AU',
  AED: 'ar-AE',
  SGD: 'en-SG',
  CHF: 'de-CH',
  CNY: 'zh-CN',
  KRW: 'ko-KR',
  BRL: 'pt-BR',
  ZAR: 'en-ZA',
  MXN: 'es-MX',
  THB: 'th-TH',
}

/** Return the symbol for the active (or given) currency, e.g. "₹" */
export function getCurrencySymbol(currency?: string): string {
  const selectedCurrency = currency || getActiveCurrency()
  return CURRENCY_SYMBOLS[selectedCurrency] || '₹'
}

// Format currency helper — uses Indian number system for INR
export function formatCurrency(amount: number, currency?: string): string {
  const selectedCurrency = currency || getActiveCurrency()
  const symbol = CURRENCY_SYMBOLS[selectedCurrency] || '₹'
  const style = getAppConfig().decimalFormat
  // 'comma' = European separators (1.234,56); 'none' = whole units only.
  const locale = style === 'comma' ? 'de-DE' : (CURRENCY_LOCALES[selectedCurrency] || 'en-IN')
  // Show paise/cents only when the amount really has them: 4500 -> ₹4,500, 4500.5 -> ₹4,500.50
  const hasFraction = Math.round(Math.abs(amount) * 100) % 100 !== 0
  const digits = style === 'none' || !hasFraction ? 0 : 2
  const formatted = Math.abs(amount).toLocaleString(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
  return `${amount < 0 ? '-' : ''}${symbol}${formatted}`
}

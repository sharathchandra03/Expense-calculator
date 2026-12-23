'use client'

import { useSyncExternalStore } from 'react'
import {
  IndianRupee, DollarSign, ReceiptIndianRupee, ReceiptEuro, ReceiptPoundSterling, ReceiptJapaneseYen, ReceiptRussianRuble, ReceiptSwissFranc, ReceiptCent, Receipt, Euro, PoundSterling, JapaneseYen, RussianRuble, SwissFranc, Banknote,
  type LucideIcon,
} from 'lucide-react'
import { getActiveCurrencyCode, subscribeCurrency } from '@/lib/utils'

const ICON_BY_CURRENCY: Record<string, LucideIcon> = {
  INR: IndianRupee,
  USD: DollarSign,
  CAD: DollarSign,
  AUD: DollarSign,
  SGD: DollarSign,
  MXN: DollarSign,
  EUR: Euro,
  GBP: PoundSterling,
  JPY: JapaneseYen,
  CNY: JapaneseYen,
  RUB: RussianRuble,
  CHF: SwissFranc,
}

/** Money icon that follows the currency chosen in Settings (rupee for INR, dollar for USD, etc.). */
export const CurrencyIcon = ((props: React.ComponentProps<LucideIcon>) => {
  const code = useSyncExternalStore(subscribeCurrency, getActiveCurrencyCode, () => 'INR')
  const Icon = ICON_BY_CURRENCY[code] || Banknote
  return <Icon {...props} />
}) as LucideIcon

const RECEIPT_BY_CURRENCY: Record<string, LucideIcon> = {
  INR: ReceiptIndianRupee,
  EUR: ReceiptEuro,
  GBP: ReceiptPoundSterling,
  JPY: ReceiptJapaneseYen,
  CNY: ReceiptJapaneseYen,
  RUB: ReceiptRussianRuble,
  CHF: ReceiptSwissFranc,
  USD: ReceiptCent,
  CAD: ReceiptCent,
  AUD: ReceiptCent,
  SGD: ReceiptCent,
  MXN: ReceiptCent,
}

/** Bill / transaction receipt icon that shows the selected currency symbol. */
export const CurrencyReceiptIcon = ((props: React.ComponentProps<LucideIcon>) => {
  const code = useSyncExternalStore(subscribeCurrency, getActiveCurrencyCode, () => 'INR')
  const Icon = RECEIPT_BY_CURRENCY[code] || Receipt
  return <Icon {...props} />
}) as LucideIcon

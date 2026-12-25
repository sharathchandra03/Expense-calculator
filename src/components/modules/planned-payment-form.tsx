'use client'

/* ------------------------------------------------------------------ *
 * Planned Payment form screen
 * ------------------------------------------------------------------ *
 * Mirrors the Add-transaction flow (quick-add-modal) 1:1 — same segmented
 * income/expense tabs, big amount input + calculator, category sheet, payment
 * mode sheet, date/time pickers, note and labels — and adds a Frequency
 * control (one-time / recurring) for future cash-flow planning.
 *
 * It is intentionally UI-only: it collects a value and hands a PlannedPayment
 * draft to `onSave`. Persistence lives in PlannedPaymentService so the same
 * form can be used from Quick Add (create) and the Planned Payments page (edit).
 * ------------------------------------------------------------------ */

import { SegmentedControl } from '@/components/ui/segmented-control'
import React, { useState } from 'react'
import { useForm, useWatch, type Resolver } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import * as z from 'zod'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db/schema'
import type { PlannedPayment, PlannedPaymentFrequency } from '@/db/schema'
import type { PlannedPaymentDraft } from '@/services/PlannedPaymentService'
import { isValidDateKey, isValidTimeKey, localDateKey, localTimeKey } from '@/lib/planned-payment-schedule'
import { cn, getCurrencySymbol } from '@/lib/utils'
import { motion } from 'framer-motion'
import {
  ArrowLeft, Calendar, Clock, Calculator, Utensils, Wallet, AlignLeft,
  Save, Repeat, CalendarCheck, Zap, LoaderCircle,
} from 'lucide-react'
import { CalendarDatePicker } from '@/components/ui/calendar-date-picker'
import { ClockTimePicker } from '@/components/ui/clock-time-picker'
import { CategoryIcon } from '@/components/ui/category-icon'
import { useCategoryItems } from '@/components/modules/custom-categories'
import {
  BigAmountInput, CalculatorSheet, CategorySheet, PaymentModeSheet,
  FieldRow, SheetTrigger, PRIMARY_ACCENTS,
} from '@/components/modules/quick-add-modal'
import { LabelPicker } from '@/components/ui/label-picker'

type PlannedType = 'expense' | 'income'
type RecurrenceRule = 'weekly' | 'monthly' | 'yearly'

const plannedSchema = z.object({
  amount: z.union([z.number(), z.string()])
    .transform(value => Number(value))
    .pipe(z.number().finite('Enter a valid amount').positive('Amount must be positive')),
  category: z.string({ error: 'Category required' }).min(1, 'Category required'),
  accountId: z.string({ error: 'Account required' }).min(1, 'Account required'),
  description: z.string().optional().default(''),
  date: z.string().refine(isValidDateKey, 'Choose a valid date'),
  time: z.string().optional().default('').refine(value => !value || isValidTimeKey(value), 'Choose a valid time'),
})

type PlannedFormInput = z.input<typeof plannedSchema>
type PlannedFormOutput = z.output<typeof plannedSchema>

interface PlannedPaymentFormProps {
  /** Back / close affordance (top-left arrow). */
  onBack: () => void
  /** Called with a validated draft when the user taps save. */
  onSave: (draft: PlannedPaymentDraft) => void | Promise<void>
  /** When provided, the form opens in edit mode pre-filled with this record. */
  initial?: PlannedPayment
  onNavigateToTab?: (tab: string) => void
}

const RECURRENCE_OPTIONS: { key: RecurrenceRule; label: string }[] = [
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'yearly', label: 'Yearly' },
]

export function PlannedPaymentForm({ onBack, onSave, initial, onNavigateToTab }: PlannedPaymentFormProps) {
  const accounts = useLiveQuery(() => db.accounts.toArray()) || []
  const { expenseItems, incomeItems } = useCategoryItems()

  const [primary, setPrimary] = useState<PlannedType>(initial?.type ?? 'expense')
  const [frequency, setFrequency] = useState<PlannedPaymentFrequency>(initial?.frequency ?? 'one-time')
  const [recurrenceRule, setRecurrenceRule] = useState<RecurrenceRule>(initial?.recurrenceRule ?? 'monthly')
  const [tags, setTags] = useState<string[]>(initial?.tags ?? [])
  const [autoExecute, setAutoExecute] = useState<boolean>(initial?.autoExecute ?? true)
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)

  const form = useForm<PlannedFormInput, unknown, PlannedFormOutput>({
    resolver: zodResolver(plannedSchema) as Resolver<PlannedFormInput, unknown, PlannedFormOutput>,
    defaultValues: {
      amount: initial?.amount ?? '',
      category: initial?.category ?? '',
      accountId: initial?.accountId ?? '',
      description: initial?.description ?? '',
      date: initial?.date ?? localDateKey(tomorrow),
      time: initial?.time ?? localTimeKey(),
    },
  })

  // Sheet / picker visibility
  const [dateOpen, setDateOpen] = useState(false)
  const [clockOpen, setClockOpen] = useState(false)
  const [calcOpen, setCalcOpen] = useState(false)
  const [categorySheetOpen, setCategorySheetOpen] = useState(false)
  const [paymentSheetOpen, setPaymentSheetOpen] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const accent = PRIMARY_ACCENTS[primary]
  const currency = getCurrencySymbol()

  const formatDate = (d: string) =>
    d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Select date'

  const formatTime = (t: string) => {
    if (!t) return 'Set time'
    const [h, m] = t.split(':').map(Number)
    if (isNaN(h) || isNaN(m)) return 'Set time'
    const hr12 = h === 0 ? 12 : h > 12 ? h - 12 : h
    return `${hr12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
  }

  const date = useWatch({ control: form.control, name: 'date' }) || ''
  const time = useWatch({ control: form.control, name: 'time' }) || ''
  const amount = useWatch({ control: form.control, name: 'amount' })
  const category = useWatch({ control: form.control, name: 'category' }) || ''
  const accountId = useWatch({ control: form.control, name: 'accountId' }) || ''
  const selectedCategory = (primary === 'income' ? incomeItems : expenseItems).find(
    item => item.name.toLowerCase() === category.toLowerCase(),
  )
  const amountError = form.formState.errors.amount?.message as string | undefined
  const isSaving = form.formState.isSubmitting

  const handlePrimaryChange = (next: PlannedType) => {
    if (next === primary) return
    const currentCategory = form.getValues('category')
    const nextCategories = next === 'income' ? incomeItems : expenseItems
    if (currentCategory && !nextCategories.some(item => item.name.toLowerCase() === currentCategory.toLowerCase())) {
      form.setValue('category', '', { shouldValidate: false, shouldDirty: true })
    }
    setSaveError(null)
    setPrimary(next)
  }

  const submit = form.handleSubmit(async (data) => {
    setSaveError(null)
    if (!accounts.some(account => account.id === data.accountId)) {
      form.setError('accountId', { message: 'Choose an available account' })
      return
    }

    try {
      await onSave({
        id: initial?.id,
        type: primary,
        amount: Number(data.amount),
        category: data.category,
        accountId: data.accountId,
        date: data.date,
        time: data.time || undefined,
        description: data.description || '',
        frequency,
        recurrenceRule: frequency === 'recurring' ? recurrenceRule : undefined,
        tags: tags.length ? tags : undefined,
        autoExecute,
      })
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save this planned payment.')
    }
  })

  return (
    <motion.div
      key="planned-form"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      className="relative flex flex-1 flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center gap-3 px-5 pt-4 pb-3">
        <button onClick={onBack} className="w-9 h-9 rounded-full bg-secondary flex items-center justify-center text-foreground hover:bg-secondary/80 transition-colors" aria-label="Back">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h2 className="text-[20px] font-bold text-foreground tracking-tight">{initial ? 'Edit planned payment' : 'Planned payment'}</h2>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-4">
        {/* Segmented tabs — expense / income */}
        <SegmentedControl
          ariaLabel="Planned payment type"
          size="lg"
          className="mb-6"
          value={primary}
          onChange={handlePrimaryChange}
          options={[
            { value: 'expense' as PlannedType, label: 'Expense', color: '#f59e0b' },
            { value: 'income' as PlannedType, label: 'Income', color: '#22c55e' },
          ]}
        />

        {/* Date + Time row */}
        <div className="flex items-center justify-between mb-6">
          <button type="button" onClick={() => setDateOpen(true)} className="flex items-center gap-2.5">
            <span className="w-6 flex justify-center" style={{ color: accent.color }}><Calendar className="w-[22px] h-[22px]" /></span>
            <span className="text-[17px] font-semibold text-foreground">{formatDate(date)}</span>
          </button>
          <button type="button" onClick={() => setClockOpen(true)} className="flex items-center gap-2.5">
            <span className="w-6 flex justify-center" style={{ color: accent.color }}><Clock className="w-[22px] h-[22px]" /></span>
            <span className="text-[17px] font-semibold text-foreground">{formatTime(time)}</span>
          </button>
        </div>

        {/* Amount */}
        <div className="flex items-start gap-3 mb-6">
          <span className="mt-2 text-[22px] font-bold" style={{ color: accent.color }}>{currency}</span>
          <div className="flex-1">
            <p className="text-[12px] text-muted-foreground mb-0.5">Amount</p>
            <BigAmountInput
              value={amount || ''}
              onChange={(value) => form.setValue('amount', value, { shouldValidate: true })}
            />
            {amountError && <p className="text-[12px] text-destructive mt-1">{amountError}</p>}
          </div>
          <button
            type="button"
            onClick={() => setCalcOpen(true)}
            className="mt-1 w-10 h-10 rounded-full bg-secondary flex items-center justify-center text-muted-foreground hover:text-foreground active:scale-95 transition-all"
            aria-label="Open calculator"
          >
            <Calculator className="w-5 h-5" />
          </button>
        </div>

        {/* Category + payment mode */}
        <FieldRow icon={primary === 'income' ? Wallet : Utensils} accent={accent.color} label="Category" error={form.formState.errors.category?.message as string}>
          <SheetTrigger
            placeholder="Select category"
            value={category}
            icon={category
              ? <CategoryIcon
                  name={category}
                  type={primary}
                  isCustom={selectedCategory?.isCustom}
                  icon={selectedCategory?.icon}
                  color={selectedCategory?.color}
                  size={24}
                  iconSize={13}
                />
              : undefined}
            onClick={() => setCategorySheetOpen(true)}
          />
        </FieldRow>
        <FieldRow icon={Wallet} accent={accent.color} label="Account" error={form.formState.errors.accountId?.message as string}>
          <SheetTrigger
            placeholder="Select account"
            value={accounts.find(account => account.id === accountId)?.name}
            onClick={() => setPaymentSheetOpen(true)}
          />
        </FieldRow>

        {/* Frequency */}
        <h3 className="text-[16px] font-bold text-foreground mt-8 mb-4">Frequency</h3>
        <SegmentedControl
          ariaLabel="Frequency"
          size="lg"
          className="mb-4"
          value={frequency}
          onChange={setFrequency}
          options={[
            { value: 'one-time' as PlannedPaymentFrequency, label: <><CalendarCheck className="h-4 w-4" />One-time</> },
            { value: 'recurring' as PlannedPaymentFrequency, label: <><Repeat className="h-4 w-4" />Recurring</> },
          ]}
        />

        {/* Recurrence rule — only when recurring */}
        {frequency === 'recurring' && (
          <div className="grid grid-cols-3 gap-2 mb-2">
            {RECURRENCE_OPTIONS.map(({ key, label }) => {
              const active = recurrenceRule === key
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRecurrenceRule(key)}
                  className={cn(
                    'h-10 rounded-2xl text-[13px] font-semibold border transition-colors',
                    active ? 'text-background' : 'text-foreground border-border/60 bg-secondary/40'
                  )}
                  style={active ? { backgroundColor: accent.color, borderColor: accent.color } : undefined}
                >
                  {label}
                </button>
              )
            })}
          </div>
        )}
        <p className="text-[11px] text-muted-foreground/70 mb-2">
          {frequency === 'one-time'
            ? 'A single planned payment on the chosen date.'
            : `Repeats ${recurrenceRule} from the chosen date until you cancel it.`}
        </p>

        {/* Auto-execute toggle */}
        <button
          type="button"
          onClick={() => setAutoExecute(v => !v)}
          className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-secondary/40 border border-border/60 p-3.5 text-left"
          role="switch"
          aria-checked={autoExecute}
        >
          <span className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0" style={{ backgroundColor: accent.soft }}>
            <Zap className="w-[18px] h-[18px]" style={{ color: accent.color }} />
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-[14px] font-semibold text-foreground">Auto-log on due date</span>
            <span className="block text-[11px] text-muted-foreground leading-snug mt-0.5">
              {autoExecute
                ? 'Logs the transaction and updates your balance automatically when due.'
                : 'Reminder only — you tap “Mark done” to log it.'}
            </span>
          </span>
          <span
            className={cn('relative w-11 h-6 rounded-full flex-shrink-0 transition-colors', autoExecute ? '' : 'bg-secondary')}
            style={autoExecute ? { backgroundColor: accent.color } : undefined}
          >
            <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', autoExecute ? 'left-[22px]' : 'left-0.5')} />
          </span>
        </button>

        {/* Other details */}
        <h3 className="text-[16px] font-bold text-foreground mt-8 mb-4">Other details</h3>

        <div className="overflow-hidden rounded-2xl border border-border/60 bg-secondary/30 px-4">
          <div className="flex min-h-12 items-center gap-3">
            <AlignLeft className="h-5 w-5 flex-shrink-0" style={{ color: accent.color }} />
            <input
              {...form.register('description')}
              placeholder="Write a note"
              className="h-12 flex-1 bg-transparent text-[16px] text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>
          <div className="border-t border-border/60 py-0.5">
            <LabelPicker value={tags} onChange={setTags} accent={accent.color} />
          </div>
        </div>
        <div className="mb-5" />

        {saveError && (
          <p role="alert" className="rounded-2xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-[12px] font-medium text-destructive">
            {saveError}
          </p>
        )}

      </div>

      {/* Save bar: in normal flow so it sits right under the form on every screen */}
      <div className="shrink-0 border-t border-border/60 bg-background px-5 py-3">
        <button
          type="button"
          onClick={submit}
          disabled={isSaving}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-foreground text-[15px] font-semibold text-background transition-transform active:scale-[0.98] disabled:cursor-wait disabled:opacity-65"
          aria-label={isSaving ? 'Saving planned payment' : 'Save planned payment'}
        >
          {isSaving ? <LoaderCircle className="h-5 w-5 animate-spin" /> : <Save className="h-5 w-5" />}
          {isSaving ? 'Saving…' : initial ? 'Save changes' : 'Save planned payment'}
        </button>
      </div>
      {/* Pickers / sheets — reused from the add-transaction flow */}
      <CalendarDatePicker
        open={dateOpen}
        value={date}
        accent={accent.color}
        onConfirm={(d) => { form.setValue('date', d, { shouldValidate: true }); setDateOpen(false) }}
        onCancel={() => setDateOpen(false)}
      />
      <ClockTimePicker
        open={clockOpen}
        value={time}
        accent={accent.color}
        onConfirm={(t) => { form.setValue('time', t, { shouldValidate: true }); setClockOpen(false) }}
        onCancel={() => setClockOpen(false)}
      />
      <CalculatorSheet
        open={calcOpen}
        initialValue={String(amount || '')}
        onCancel={() => setCalcOpen(false)}
        onDone={(value) => { form.setValue('amount', value, { shouldValidate: true }); setCalcOpen(false) }}
      />
      <CategorySheet
        open={categorySheetOpen}
        type={primary}
        value={category}
        onClose={() => setCategorySheetOpen(false)}
        onSelect={(v) => { form.setValue('category', v, { shouldValidate: true }); setCategorySheetOpen(false) }}
      />
      <PaymentModeSheet
        open={paymentSheetOpen}
        title="Select account"
        accounts={accounts}
        value={accountId}
        onClose={() => setPaymentSheetOpen(false)}
        onSelect={(v) => { form.setValue('accountId', v, { shouldValidate: true }); setPaymentSheetOpen(false) }}
        onManage={() => { setPaymentSheetOpen(false); onNavigateToTab?.('accounts') }}
      />
    </motion.div>
  )
}

'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CalendarDays, Check, Download, FileSpreadsheet, FileText, Loader2, X } from 'lucide-react'
import type { Account, Transaction } from '@/db/schema'
import { cn, formatCurrency } from '@/lib/utils'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { CalendarDatePicker } from '@/components/ui/calendar-date-picker'
import { useToast } from '@/components/ui/toast-notification'
import { useSubscription } from '@/providers/SubscriptionProvider'
import { PlanLock } from '@/components/billing/feature-gate'

/* ------------------------------------------------------------------ *
 * Export sheet: choose a date range, what to include and a file format,
 * see a live preview, then download. Opened from the Analytics download icon.
 * ------------------------------------------------------------------ */

type TypeFilter = 'all' | 'expense' | 'income'
type Format = 'csv' | 'xlsx'
type Preset = 'current' | 'month' | '3m' | 'year' | 'all' | 'custom'

const toYMD = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

const fmtDate = (ymd: string) =>
  new Date(ymd + 'T00:00:00').toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })

interface ExportSheetProps {
  open: boolean
  onClose: () => void
  transactions: Transaction[]
  accounts: Account[]
  /** The range currently shown on Analytics ("Current view" preset). */
  currentRange: { start: string; end: string; label: string }
}

export function ExportSheet({ open, onClose, transactions, accounts, currentRange }: ExportSheetProps) {
  const { showToast } = useToast()
  const { can } = useSubscription()
  const canAdvancedExport = can('advanced_export')
  const today = toYMD(new Date())
  const firstTxDate = useMemo(
    () => transactions.reduce((min, t) => (t.date < min ? t.date : min), today),
    [transactions, today]
  )

  const [preset, setPreset] = useState<Preset>('current')
  const [start, setStart] = useState(currentRange.start)
  const [end, setEnd] = useState(currentRange.end)
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [includeTransfers, setIncludeTransfers] = useState(true)
  const [accountIds, setAccountIds] = useState<string[]>([]) // empty = all accounts
  const [format, setFormat] = useState<Format>('csv')
  const [withSummary, setWithSummary] = useState(true)
  const [picker, setPicker] = useState<null | 'start' | 'end'>(null)
  const [busy, setBusy] = useState(false)

  // Every time the sheet opens, start from the range shown on screen.
  useEffect(() => {
    if (!open) return
    setPreset('current')
    setStart(currentRange.start)
    setEnd(currentRange.end)
  }, [open, currentRange.start, currentRange.end])

  const applyPreset = (p: Preset) => {
    setPreset(p)
    const now = new Date()
    if (p === 'current') { setStart(currentRange.start); setEnd(currentRange.end) }
    if (p === 'month') { setStart(toYMD(new Date(now.getFullYear(), now.getMonth(), 1))); setEnd(today) }
    if (p === '3m') { setStart(toYMD(new Date(now.getFullYear(), now.getMonth() - 2, 1))); setEnd(today) }
    if (p === 'year') { setStart(toYMD(new Date(now.getFullYear(), 0, 1))); setEnd(today) }
    if (p === 'all') { setStart(firstTxDate); setEnd(today) }
    if (p === 'custom') setPicker('start')
  }

  const rows = useMemo(() => {
    return transactions
      .filter(t => {
        if (t.date < start || t.date > end) return false
        if (typeFilter !== 'all' && t.type !== typeFilter) return false
        if (!includeTransfers && t.category === 'Transfer') return false
        if (accountIds.length && !accountIds.includes(t.accountId)) return false
        return true
      })
      .sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')))
  }, [transactions, start, end, typeFilter, includeTransfers, accountIds])

  const totals = useMemo(() => {
    let spent = 0, income = 0
    rows.forEach(t => { if (t.type === 'expense') spent += t.amount; else income += t.amount })
    return { spent, income }
  }, [rows])

  const toggleAccount = (id: string) =>
    setAccountIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))

  const download = async () => {
    if (!rows.length || busy) return
    if (format === 'xlsx' && !canAdvancedExport) {
      showToast('Excel and summary exports are included with Plus. CSV stays free.', 'info')
      return
    }
    setBusy(true)
    try {
      const accName = (id: string) => accounts.find(a => a.id === id)?.name || ''
      const records = rows.map(t => ({
        Date: t.date,
        Time: t.time || '',
        Type: t.type === 'income' ? 'Income' : 'Expense',
        Category: t.category,
        Description: t.description || '',
        Amount: t.type === 'income' ? t.amount : -t.amount,
        Account: accName(t.accountId),
        'Payment mode': t.paymentMode || '',
        Tags: (t.tags || []).join(', '),
        Notes: t.notes || '',
      }))
      const base = `pennyflow-${start}-to-${end}`

      if (format === 'csv') {
        const headers = Object.keys(records[0])
        const esc = (v: unknown) => {
          const str = String(v ?? '')
          return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
        }
        const csv = [headers.join(','), ...records.map(r => headers.map(h => esc(r[h as keyof typeof r])).join(','))].join('\r\n')
        // BOM so Excel opens ₹ and other symbols correctly.
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `${base}.csv`
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      } else {
        const { Workbook } = await import('exceljs')
        const wb = new Workbook()
        wb.creator = 'PennyFlow'
        const ws = wb.addWorksheet('Transactions')
        const widths = [11, 7, 9, 18, 28, 12, 16, 13, 18, 24]
        ws.columns = Object.keys(records[0]).map((key, i) => ({ header: key, key, width: widths[i] ?? 14 }))
        ws.addRows(records)
        ws.getRow(1).font = { bold: true }
        ws.getColumn('Amount').numFmt = '#,##0.00'
        if (withSummary) {
          const byCat: Record<string, { spent: number; income: number }> = {}
          rows.forEach(t => {
            byCat[t.category] ??= { spent: 0, income: 0 }
            if (t.type === 'expense') byCat[t.category].spent += t.amount
            else byCat[t.category].income += t.amount
          })
          const ss = wb.addWorksheet('Summary')
          ss.columns = [{ width: 20 }, { width: 14 }, { width: 14 }, { width: 12 }]
          ss.addRows([
            ['PennyFlow export'],
            ['From', start, 'To', end],
            [],
            ['Total income', totals.income],
            ['Total spent', totals.spent],
            ['Net', totals.income - totals.spent],
            ['Transactions', rows.length],
            [],
            ['Category', 'Spent', 'Income'],
            ...Object.entries(byCat)
              .sort((x, y) => y[1].spent + y[1].income - (x[1].spent + x[1].income))
              .map(([c, v]) => [c, v.spent, v.income]),
          ])
          ss.getRow(1).font = { bold: true, size: 13 }
          ss.getRow(9).font = { bold: true }
        }
        const buffer = await wb.xlsx.writeBuffer()
        const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = `${base}.xlsx`
        document.body.appendChild(link)
        link.click()
        link.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
      showToast(`Downloaded ${rows.length} transactions`, 'success')
      onClose()
    } catch (err) {
      console.error('Export failed', err)
      showToast('Export failed. Please try again.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const PRESETS: { key: Preset; label: string }[] = [
    { key: 'current', label: currentRange.label },
    { key: 'month', label: 'This month' },
    { key: '3m', label: 'Last 3 months' },
    { key: 'year', label: 'This year' },
    { key: 'all', label: 'All time' },
    { key: 'custom', label: 'Custom' },
  ]

  return (
    <>
      <AnimatePresence>
        {open && (
          <>
            <motion.div
              key="export-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[9000] bg-black/50 backdrop-blur-[2px]"
              onClick={onClose}
            />
            <div key="export-wrap" className="pointer-events-none fixed inset-0 z-[9001] flex items-end justify-center sm:items-center sm:p-4">
              <motion.div
                initial={{ y: '100%' }}
                animate={{ y: 0 }}
                exit={{ y: '100%' }}
                transition={{ type: 'spring', damping: 32, stiffness: 320 }}
                className="pointer-events-auto flex max-h-[92dvh] w-full max-w-md flex-col rounded-t-[28px] bg-card shadow-elevated sm:rounded-[28px]"
                role="dialog"
                aria-modal="true"
                aria-label="Export transactions"
              >
                <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border sm:hidden" />
                {/* Header */}
                <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
                  <div>
                    <h3 className="text-[18px] font-bold tracking-tight text-foreground">Export transactions</h3>
                    <p className="text-[12px] text-muted-foreground">Pick the dates, what to include and a file type.</p>
                  </div>
                  <button onClick={onClose} aria-label="Close" className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-secondary">
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-4">
                  {/* Date range */}
                  <section>
                    <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">Date range</p>
                    <div className="flex flex-wrap gap-2">
                      {PRESETS.map(p => {
                        const on = preset === p.key
                        return (
                          <button
                            key={p.key}
                            type="button"
                            onClick={() => applyPreset(p.key)}
                            className={cn(
                              'h-9 rounded-full border px-3.5 text-[12.5px] font-semibold transition-colors',
                              on ? 'border-primary bg-primary text-primary-foreground shadow-fab' : 'border-border bg-card text-foreground hover:bg-secondary'
                            )}
                          >
                            {p.label}
                          </button>
                        )
                      })}
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      {(['start', 'end'] as const).map(which => (
                        <button
                          key={which}
                          type="button"
                          onClick={() => setPicker(which)}
                          className="flex items-center gap-2.5 rounded-2xl border border-border bg-secondary/40 px-3 py-2.5 text-left hover:bg-secondary"
                        >
                          <CalendarDays className="h-4 w-4 flex-shrink-0 text-primary" />
                          <span className="min-w-0">
                            <span className="block text-[10.5px] font-medium text-muted-foreground">{which === 'start' ? 'From' : 'To'}</span>
                            <span className="block truncate text-[13px] font-semibold text-foreground">{fmtDate(which === 'start' ? start : end)}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>

                  {/* What to include */}
                  <section>
                    <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">Include</p>
                    <SegmentedControl
                      ariaLabel="Transaction type"
                      value={typeFilter}
                      onChange={setTypeFilter}
                      options={[
                        { value: 'all' as TypeFilter, label: 'All' },
                        { value: 'expense' as TypeFilter, label: 'Expenses', color: '#f43f5e' },
                        { value: 'income' as TypeFilter, label: 'Income', color: '#10b981' },
                      ]}
                    />
                    <button
                      type="button"
                      role="switch"
                      aria-checked={includeTransfers}
                      onClick={() => setIncludeTransfers(v => !v)}
                      className="mt-3 flex w-full items-center justify-between rounded-2xl border border-border px-4 py-3 text-left"
                    >
                      <span>
                        <span className="block text-[13.5px] font-semibold text-foreground">Include transfers</span>
                        <span className="block text-[11.5px] text-muted-foreground">Money moved between your own accounts</span>
                      </span>
                      <Switch on={includeTransfers} />
                    </button>
                    {accounts.length > 1 && (
                      <div className="mt-3">
                        <p className="mb-2 text-[11.5px] font-medium text-muted-foreground">Accounts</p>
                        <div className="flex flex-wrap gap-2">
                          <Chip on={accountIds.length === 0} onClick={() => setAccountIds([])}>All accounts</Chip>
                          {accounts.map(a => (
                            <Chip key={a.id} on={accountIds.includes(a.id)} onClick={() => toggleAccount(a.id)}>{a.name}</Chip>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Format */}
                  <section>
                    <p className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">File type</p>
                    <div className="grid grid-cols-2 gap-2">
                      {([
                        { key: 'xlsx' as Format, title: 'Excel', desc: '.xlsx · opens in Excel / Sheets', icon: FileSpreadsheet, color: '#10b981' },
                        { key: 'csv' as Format, title: 'CSV', desc: '.csv · works everywhere', icon: FileText, color: '#6d5efc' },
                      ]).map(f => {
                        const on = format === f.key
                        return (
                          <button
                            key={f.key}
                            type="button"
                            onClick={() => {
                              if (f.key === 'xlsx' && !canAdvancedExport) {
                                showToast('Excel and summary exports are included with Plus. CSV stays free.', 'info')
                                onClose()
                                window.setTimeout(() => window.dispatchEvent(new CustomEvent('pennyflow:navigate-billing')), 180)
                                return
                              }
                              setFormat(f.key)
                            }}
                            aria-pressed={on}
                            className={cn(
                              'relative rounded-2xl border p-3 text-left transition-all',
                              on ? 'border-primary bg-primary/5 ring-2 ring-primary/20' : 'border-border hover:bg-secondary/50'
                            )}
                          >
                            <span className="flex h-9 w-9 items-center justify-center rounded-xl" style={{ backgroundColor: `${f.color}1a` }}>
                              <f.icon className="h-[18px] w-[18px]" style={{ color: f.color }} />
                            </span>
                            <span className="mt-2 flex items-center gap-1.5 text-[14px] font-semibold text-foreground">
                              {f.title}
                              {f.key === 'xlsx' && <PlanLock feature="advanced_export" />}
                            </span>
                            <span className="block text-[11px] leading-snug text-muted-foreground">{f.desc}</span>
                            {on && (
                              <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary">
                                <Check className="h-3 w-3 text-white" strokeWidth={3} />
                              </span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                    {format === 'xlsx' && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={withSummary}
                        onClick={() => setWithSummary(v => !v)}
                        className="mt-3 flex w-full items-center justify-between rounded-2xl border border-border px-4 py-3 text-left"
                      >
                        <span>
                          <span className="block text-[13.5px] font-semibold text-foreground">Add summary sheet</span>
                          <span className="block text-[11.5px] text-muted-foreground">Totals and spending by category</span>
                        </span>
                        <Switch on={withSummary} />
                      </button>
                    )}
                  </section>
                </div>

                {/* Preview + download */}
                <div className="safe-bottom border-t border-border bg-card px-5 pb-4 pt-3">
                  <div className="mb-3 flex items-center justify-between gap-3 text-[12px]">
                    <span className="font-semibold text-foreground">{rows.length} transactions</span>
                    <span className="flex items-center gap-3 whitespace-nowrap tabular-nums">
                      <span className="text-negative">-{formatCurrency(totals.spent)}</span>
                      <span className="text-positive">+{formatCurrency(totals.income)}</span>
                    </span>
                  </div>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.98 }}
                    disabled={!rows.length || busy}
                    onClick={download}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#8a7dff] to-[#5b3df5] text-[15px] font-semibold text-white shadow-fab disabled:opacity-40 disabled:shadow-none"
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" strokeWidth={2.4} />}
                    {rows.length ? `Download ${format === 'xlsx' ? 'Excel' : 'CSV'}` : 'Nothing to export in this range'}
                  </motion.button>
                </div>
              </motion.div>
            </div>
          </>
        )}
      </AnimatePresence>

      <CalendarDatePicker
        key={`${picker}-${start}-${end}`}
        open={picker !== null}
        value={picker === 'end' ? end : start}
        onCancel={() => setPicker(null)}
        onConfirm={d => {
          setPreset('custom')
          if (picker === 'start') {
            setStart(d)
            if (d > end) setEnd(d)
            setPicker('end')
          } else {
            setEnd(d)
            if (d < start) setStart(d)
            setPicker(null)
          }
        }}
      />
    </>
  )
}

function Switch({ on }: { on: boolean }) {
  return (
    <span className={cn('relative block h-6 w-11 flex-shrink-0 rounded-full transition-colors', on ? 'bg-primary' : 'bg-muted-foreground/30')}>
      <motion.span
        className="absolute left-0 top-0.5 block h-5 w-5 rounded-full bg-white shadow-sm"
        animate={{ x: on ? 22 : 2 }}
        transition={{ type: 'spring', stiffness: 500, damping: 30 }}
      />
    </span>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        'flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors',
        on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-secondary'
      )}
    >
      {on && <Check className="h-3 w-3" strokeWidth={3} />}
      {children}
    </button>
  )
}

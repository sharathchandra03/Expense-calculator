'use client'

import React, { useState, useCallback } from 'react'
import { db } from '@/db/schema'
import { useLiveQuery } from 'dexie-react-hooks'
import { formatCurrency, cn } from '@/lib/utils'
import { motion, AnimatePresence } from 'framer-motion'
import { Upload, Check, ArrowRight, Download, FileSpreadsheet, Undo2 } from 'lucide-react'
import type { CellValue, Workbook } from 'exceljs'
import { useToast } from '@/components/ui/toast-notification'
import { Select } from '@/components/ui/select'
import { PageHeader } from '@/components/ui/page-header'
import { Button } from '@/components/ui/button'
import { useSubscription } from '@/providers/SubscriptionProvider'
import { PlanLock } from '@/components/billing/feature-gate'
import { csvRow } from '@/lib/csv'
import { findMatchingRule, limitRules, loadRules } from '@/lib/automation-rules'
import { ImportBatchService, isDuplicateImport, summariseBatches, type ImportBatchSummary } from '@/services/ImportBatchService'
import { useConfirm } from '@/components/ui/use-confirm'

interface ParsedRow {
  date: string
  description: string
  amount: number
  type: 'expense' | 'income'
  category: string
}

function excelCellToString(value: CellValue): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toLocaleDateString('en-GB')
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value).trim()
  const record = value as unknown as Record<string, unknown>
  if (Array.isArray(record.richText)) {
    return record.richText
      .map((part) => part && typeof part === 'object' && 'text' in part ? String((part as { text: unknown }).text) : '')
      .join('')
      .trim()
  }
  const display = record.result ?? record.text ?? record.hyperlink ?? record.error
  if (display instanceof Date) return display.toLocaleDateString('en-GB')
  return display === null || display === undefined ? '' : String(display).trim()
}

/**
 * Phase 15: CSV / Bank Statement Import
 * Upload CSV → map columns → preview → import
 * Supports common Indian bank formats
 */
export function CSVImport() {
  const { can, entitlement } = useSubscription()
  const rulesAccess = entitlement('automation_rules')
  const rulesEnabled = rulesAccess.enabled
  const rulesLimit = rulesAccess.limit
  const canExcelExport = can('advanced_export')
  const rules = React.useMemo(() => (rulesEnabled ? limitRules(loadRules(), rulesLimit) : []), [rulesEnabled, rulesLimit])
  const [step, setStep] = useState<'upload' | 'sheet' | 'map' | 'preview' | 'done'>('upload')
  const [rawData, setRawData] = useState<string[][]>([])
  const [headers, setHeaders] = useState<string[]>([])
  const { showToast } = useToast()
  const [mapping, setMapping] = useState<{ date: number; description: number; amount: number; type: number; category: number }>({ date: 0, description: 1, amount: 2, type: -1, category: -1 })
  const [parsedRows, setParsedRows] = useState<ParsedRow[]>([])
  const [importCount, setImportCount] = useState(0)
  const [importing, setImporting] = useState(false)
  const [fileName, setFileName] = useState('')
  const [targetAccountId, setTargetAccountId] = useState('')
  const [lastBatchId, setLastBatchId] = useState<string | null>(null)
  const { confirm, dialog } = useConfirm()
  // Excel-specific state
  const [excelSheets, setExcelSheets] = useState<string[]>([])
  const [excelAllRows, setExcelAllRows] = useState<string[][]>([])
  const [selectedHeaderRow, setSelectedHeaderRow] = useState(0)
  const [workbookRef, setWorkbookRef] = useState<Workbook | null>(null)

  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const existingTx = useLiveQuery(() => db.transactions.toArray()) ?? []
  const safeAccounts = Array.isArray(accounts) ? accounts : []
  const safeExisting = Array.isArray(existingTx) ? existingTx : []
  // Every imported row goes to one account the user picks. Default: first bank account.
  const effectiveAccountId = safeAccounts.some(a => a.id === targetAccountId)
    ? targetAccountId
    : (safeAccounts.find(a => a.type === 'bank') || safeAccounts[0])?.id || ''
  const rowsWithDuplicates = React.useMemo(
    () => parsedRows.map(row => ({ ...row, isDuplicate: isDuplicateImport(safeExisting, row, effectiveAccountId) })),
    [parsedRows, safeExisting, effectiveAccountId],
  )
  const batches: ImportBatchSummary[] = useBatches(safeExisting)

  // Handle file upload - supports CSV and modern Excel (.xlsx)
  const handleFileUpload = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)

    const lowerName = file.name.toLowerCase()
    const isExcel = lowerName.endsWith('.xlsx')

    if (lowerName.endsWith('.xls')) {
      showToast('Legacy .xls files are not accepted securely. Save the file as .xlsx or CSV first.', 'info')
      e.target.value = ''
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast('Choose a file smaller than 10 MB.', 'error')
      e.target.value = ''
      return
    }

    if (isExcel) {
      const reader = new FileReader()
      reader.onload = async (evt) => {
        try {
          const buffer = evt.target?.result
          if (!(buffer instanceof ArrayBuffer)) throw new Error('File could not be read.')
          const ExcelJS = await import('exceljs')
          const workbook = new ExcelJS.Workbook()
          await workbook.xlsx.load(buffer)

          setWorkbookRef(workbook)
          const sheetNames = workbook.worksheets.map((sheet) => sheet.name)
          setExcelSheets(sheetNames)

          if (sheetNames.length > 1) {
            // Multiple sheets - let user pick
            setStep('sheet')
          } else if (sheetNames[0]) {
            // Single sheet - process directly
            processExcelSheet(workbook, sheetNames[0])
          } else {
            showToast('This workbook has no readable worksheets.', 'error')
          }
        } catch (err) {
          console.error('Excel parse error:', err)
          showToast('Could not read this Excel file. It may be corrupted or password-protected.', 'error')
        }
      }
      reader.readAsArrayBuffer(file)
    } else {
      // Parse CSV file
      const reader = new FileReader()
      reader.onload = (evt) => {
        const text = evt.target?.result as string
        const lines = text.split('\n').filter(l => l.trim())
        if (lines.length < 2) return

        const parseCSVLine = (line: string): string[] => {
          const result: string[] = []
          let current = ''
          let inQuotes = false
          for (const char of line) {
            if (char === '"') { inQuotes = !inQuotes; continue }
            if (char === ',' && !inQuotes) { result.push(current.trim()); current = ''; continue }
            current += char
          }
          result.push(current.trim())
          return result
        }

        const parsed = lines.map(l => parseCSVLine(l))
        setHeaders(parsed[0])
        setRawData(parsed.slice(1))
        autoDetectMapping(parsed[0])
        setStep('map')
      }
      reader.readAsText(file)
    }
  }, [])

  // Process a specific Excel sheet
  function processExcelSheet(workbook: Workbook, sheetName: string) {
    const sheet = workbook.getWorksheet(sheetName)
    if (!sheet) {
      showToast('This worksheet could not be found.', 'error')
      return
    }
    const columnCount = Math.max(sheet.actualColumnCount, sheet.columnCount)
    const jsonData: string[][] = []
    for (let rowNumber = 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const row = sheet.getRow(rowNumber)
      jsonData.push(Array.from(
        { length: columnCount },
        (_, index) => excelCellToString(row.getCell(index + 1).value),
      ))
    }

    // Filter out completely empty rows
    const nonEmptyRows = jsonData.filter(row => row.some(cell => cell.trim() !== ''))

    if (nonEmptyRows.length < 2) {
      showToast('This sheet appears to be empty or has less than 2 rows')
      return
    }

    // Find max columns across all rows
    const maxCols = Math.max(...nonEmptyRows.map(r => r?.length || 0))

    // Convert all cells to strings, pad short rows
    const allRows = nonEmptyRows.map(row =>
      Array.from({ length: maxCols }, (_, i) => row[i]?.trim() ?? '')
    )

    setExcelAllRows(allRows)

    // Smart header detection - look for the row that has the most "header-like" words
    const headerKeywords = ['date', 'amount', 'category', 'note', 'description', 'account', 'type', 'income', 'expense', 'inr', 'currency', 'debit', 'credit', 'narration', 'particular', 'subcategory']
    
    let bestHeaderIdx = 0
    let bestScore = 0

    for (let i = 0; i < Math.min(allRows.length, 15); i++) {
      const row = allRows[i]
      // Count how many cells match header keywords
      const score = row.filter(cell => {
        const lower = cell.toLowerCase()
        return headerKeywords.some(kw => lower.includes(kw))
      }).length

      // Also consider: row has 3+ non-empty cells that are text (not just numbers)
      const textCells = row.filter(c => c && isNaN(Number(c.replace(/[\/\-\:\.]/g, '')))).length

      const totalScore = score * 3 + textCells // Keyword matches weighted heavily

      if (totalScore > bestScore) {
        bestScore = totalScore
        bestHeaderIdx = i
      }
    }

    setSelectedHeaderRow(bestHeaderIdx)
    applyHeaderRow(allRows, bestHeaderIdx)
  }

  // Apply a specific row as the header
  const applyHeaderRow = (allRows: string[][], headerIdx: number) => {
    let headerRow = allRows[headerIdx]
    let dataRows = allRows.slice(headerIdx + 1)

    // Remove empty leading columns (some apps have blank first column)
    const firstNonEmptyCol = headerRow.findIndex(h => h.trim() !== '')
    if (firstNonEmptyCol > 0) {
      headerRow = headerRow.slice(firstNonEmptyCol)
      dataRows = dataRows.map(r => r.slice(firstNonEmptyCol))
    }

    // Filter out data rows that are completely empty
    dataRows = dataRows.filter(row => row.some(cell => cell.trim() !== ''))

    setHeaders(headerRow)
    setRawData(dataRows)
    autoDetectMapping(headerRow)
    setStep('map')
  }

  // Select Excel sheet
  const handleSheetSelect = (sheetName: string) => {
    if (workbookRef) {
      processExcelSheet(workbookRef, sheetName)
    }
  }

  // Change header row selection
  const handleHeaderRowChange = (rowIdx: number) => {
    setSelectedHeaderRow(rowIdx)
    applyHeaderRow(excelAllRows, rowIdx)
  }

  // Auto-detect column mapping from headers
  function autoDetectMapping(headerRow: string[]) {
    const h = headerRow.map(col => col.toLowerCase())
    const isExpenseAppFormat = h.some(c => c.includes('income/expense')) || (h.includes('note') && h.includes('inr'))

    if (isExpenseAppFormat) {
      const dateIdx = h.findIndex(c => c === 'date')
      const noteIdx = h.findIndex(c => c === 'note')
      const amtIdx = h.findIndex(c => c === 'inr' || c === 'amount')
      const typeIdx = h.findIndex(c => c.includes('income/expense'))
      const catIdx = h.findIndex(c => c === 'category')
      setMapping({ date: dateIdx >= 0 ? dateIdx : 0, description: noteIdx >= 0 ? noteIdx : 1, amount: amtIdx >= 0 ? amtIdx : 5, type: typeIdx >= 0 ? typeIdx : -1, category: catIdx >= 0 ? catIdx : -1 })
    } else {
      const dateIdx = h.findIndex(c => c.includes('date') || c.includes('txn') || c.includes('value'))
      const descIdx = h.findIndex(c => c.includes('desc') || c.includes('narration') || c.includes('particular') || c.includes('remark') || c.includes('note'))
      const amtIdx = h.findIndex(c => c.includes('amount') || c.includes('debit') || c.includes('withdrawal') || c.includes('inr'))
      const typeIdx = h.findIndex(c => c.includes('type') || c.includes('cr/dr') || c.includes('credit') || c.includes('income/expense'))
      const catIdx = h.findIndex(c => c.includes('category'))
      setMapping({ date: dateIdx >= 0 ? dateIdx : 0, description: descIdx >= 0 ? descIdx : 1, amount: amtIdx >= 0 ? amtIdx : 2, type: typeIdx, category: catIdx >= 0 ? catIdx : -1 })
    }
  }

  // Export transactions as CSV
  const handleExportCSV = useCallback(async () => {
    const allTx = await db.transactions.toArray()
    const accounts = await db.accounts.toArray()
    const headers = ['Date', 'Type', 'Category', 'Description', 'Amount', 'Account']
    const rows = allTx.map(tx => {
      const acc = accounts.find(a => a.id === tx.accountId)
      return [tx.date, tx.type, tx.category, tx.description, tx.amount.toString(), acc?.name || '']
    })
    const csvContent = [csvRow(headers), ...rows.map(r => csvRow(r))].join('\n')
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `PennyFlow_Export_${new Date().toISOString().split('T')[0]}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }, [])

  // Export transactions as Excel
  const handleExportExcel = useCallback(async () => {
    if (!canExcelExport) {
      showToast('Excel exports are included with Plus. CSV stays free.', 'info')
      return
    }
    const allTx = await db.transactions.toArray()
    const accounts = await db.accounts.toArray()
    const ExcelJS = await import('exceljs')
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Transactions')
    sheet.columns = [
      { header: 'Date', key: 'date', width: 12 },
      { header: 'Type', key: 'type', width: 12 },
      { header: 'Category', key: 'category', width: 18 },
      { header: 'Description', key: 'description', width: 30 },
      { header: 'Amount', key: 'amount', width: 14 },
      { header: 'Account', key: 'account', width: 18 },
    ]
    sheet.addRows(allTx.map((tx) => {
      const account = accounts.find((item) => item.id === tx.accountId)
      return {
        date: tx.date,
        type: tx.type,
        category: tx.category,
        description: tx.description,
        amount: tx.amount,
        account: account?.name ?? '',
      }
    }))
    sheet.getRow(1).font = { bold: true }
    const buffer = await workbook.xlsx.writeBuffer()
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `PennyFlow_Export_${new Date().toISOString().split('T')[0]}.xlsx`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }, [canExcelExport, showToast])

  // Parse rows with mapping
  const handleParsePreview = useCallback(() => {
    const rows: ParsedRow[] = rawData.map(row => {
      const dateRaw = row[mapping.date] || ''
      const desc = row[mapping.description] || ''
      const amtRaw = row[mapping.amount] || '0'

      // Parse date (try multiple formats)
      let date = ''
      const dateClean = dateRaw.replace(/['"]/g, '').trim()
      
      // Try DD/MM/YYYY HH:MM:SS format (expense app exports)
      const dtParts = dateClean.split(' ')
      const datePart = dtParts[0]
      const slashParts = datePart.split('/')
      if (slashParts.length === 3 && slashParts[2].length === 4) {
        const [day, month, year] = slashParts
        date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
      }
      
      if (!date) {
        const d = new Date(dateClean)
        if (!isNaN(d.getTime())) {
          date = d.toISOString().split('T')[0]
        } else {
          // Try DD/MM/YYYY or DD-MM-YYYY
          const parts = dateClean.split(/[\/\-.]/)
          if (parts.length === 3) {
            const [day, month, year] = parts
            const yearFull = year.length === 2 ? `20${year}` : year
            const parsed = new Date(`${yearFull}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`)
            if (!isNaN(parsed.getTime())) date = parsed.toISOString().split('T')[0]
          }
        }
      }

      // Parse amount
      const amount = Math.abs(parseFloat(amtRaw.replace(/[₹,$,\s]/g, '')) || 0)

      // Determine type
      let type: 'expense' | 'income' = 'expense'
      if (mapping.type >= 0) {
        const typeVal = (row[mapping.type] || '').toLowerCase()
        if (typeVal.includes('cr') || typeVal.includes('credit') || typeVal === 'income') type = 'income'
        if (typeVal === 'expense' || typeVal.includes('dr') || typeVal.includes('debit')) type = 'expense'
      } else if (amtRaw.startsWith('+') || amtRaw.includes('CR')) {
        type = 'income'
      }

      // Auto-categorize — use CSV category if mapped, otherwise detect from description
      let category = 'Other'
      if (mapping.category >= 0 && row[mapping.category]) {
        // Clean emoji prefix from category (e.g., "🍜 Food" → "Food")
        category = row[mapping.category].replace(/[\u{1F000}-\u{1FFFF}]/gu, '').trim() || 'Other'
      } else {
        category = autoDetectCategory(desc)
      }
      // Plus rules take priority over the built-in keyword guess.
      if (rulesEnabled) {
        const rule = findMatchingRule(rules, { description: desc, type, amount })
        if (rule) category = rule.category
      }

      // Duplicate detection
      const isDuplicate = safeExisting.some(tx =>
        tx.date === date && tx.amount === amount && tx.description.toLowerCase() === desc.toLowerCase()
      )

      return { date, description: desc, amount, type, category, isDuplicate }
    }).filter(r => r.date && r.amount > 0)

    setParsedRows(rows)
    setStep('preview')
  }, [rawData, mapping, rulesEnabled, rules])

  // Import to DB as one undoable batch
  const handleImport = useCallback(async () => {
    setImporting(true)
    const toImport = rowsWithDuplicates.filter(r => !r.isDuplicate)
    try {
      const { batchId, created } = await ImportBatchService.importRows(toImport, effectiveAccountId, fileName || 'File import')
      setLastBatchId(batchId)
      setImportCount(created)
      setStep('done')
    } catch (err) {
      console.error('CSV import failed:', err)
      showToast('The import failed. Nothing was added.', 'error')
    } finally {
      setImporting(false)
    }
  }, [rowsWithDuplicates, effectiveAccountId, fileName, showToast])
  const undoBatch = useCallback(async (batch: Pick<ImportBatchSummary, 'id' | 'label' | 'count'>) => {
    const ok = await confirm({
      title: 'Undo this import?',
      message: `This removes the ${batch.count} transaction${batch.count === 1 ? '' : 's'} from ${batch.label} and puts account balances back. Entries linked to other features are kept.`,
      confirmLabel: 'Undo import',
      variant: 'warning',
    })
    if (!ok) return
    try {
      const { removed, kept } = await ImportBatchService.rollback(batch.id)
      if (batch.id === lastBatchId) { setLastBatchId(null); setImportCount(0) }
      showToast(`${removed} transaction${removed === 1 ? '' : 's'} removed${kept ? `, ${kept} kept` : ''}.`, 'success')
    } catch {
      showToast('Could not undo the import. Nothing was changed.', 'error')
    }
  }, [confirm, lastBatchId, showToast])
  const reset = () => {
    setStep('upload')
    setRawData([])
    setHeaders([])
    setParsedRows([])
    setImportCount(0)
  }

  return (
    <div className="flex flex-col space-y-5 pb-6">
      <PageHeader title="Import & Export" subtitle="Import transactions from CSV or Excel, or export your data" />

      {/* Step Indicator */}
      <div className="flex items-center gap-2">
        {['Upload', 'Map', 'Preview', 'Done'].map((label, i) => {
          const steps = ['upload', 'map', 'preview', 'done']
          const currentStepIdx = step === 'sheet' ? 0 : steps.indexOf(step)
          return (
            <div key={label} className="flex items-center gap-2">
              <div className={cn(
                "w-6 h-6 rounded-full flex items-center justify-center text-[9px] font-bold",
                i <= currentStepIdx ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"
              )}>
                {i < currentStepIdx ? <Check className="w-3 h-3" /> : i + 1}
              </div>
              <span className={cn("text-[10px] font-medium", i <= currentStepIdx ? "text-foreground" : "text-muted-foreground")}>{label}</span>
              {i < 3 && <ArrowRight className="w-3 h-3 text-muted-foreground/40" />}
            </div>
          )
        })}
      </div>

      <AnimatePresence mode="wait">
        {step === 'upload' && (
          <motion.div key="upload" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
            <label className="flex flex-col items-center justify-center p-8 rounded-2xl border-2 border-dashed border-border/60 bg-secondary/20 hover:bg-secondary/30 cursor-pointer transition-colors">
              <Upload className="w-8 h-8 text-muted-foreground/50 mb-3" />
              <p className="text-sm font-semibold text-foreground">Drop CSV or Excel file to import</p>
              <p className="text-[10px] text-muted-foreground mt-1">Supports .csv and .xlsx files up to 10 MB</p>
              <input type="file" accept=".csv,.txt,.xlsx" onChange={handleFileUpload} className="hidden" />
            </label>

            <div className="p-3 rounded-xl bg-secondary/30 border border-border/30 space-y-1">
              <p className="text-[10px] font-bold text-muted-foreground uppercase">Supported Formats</p>
              <p className="text-[10px] text-muted-foreground">• Excel files (.xlsx)</p>
              <p className="text-[10px] text-muted-foreground">• CSV files (.csv) from expense apps or bank statements</p>
              <p className="text-[10px] text-muted-foreground">• Any file with Date, Description, Amount columns</p>
            </div>

            {batches.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-border/30">
                <p className="text-[10px] font-bold text-muted-foreground uppercase">Recent imports</p>
                {batches.slice(0, 5).map(batch => (
                  <div key={batch.id} className="flex items-center gap-3 rounded-xl bg-secondary/30 p-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-semibold text-foreground">{batch.label}</p>
                      <p className="text-[10px] text-muted-foreground">{batch.count} transactions · {batch.at ? new Date(batch.at).toLocaleDateString() : ''}</p>
                    </div>
                    <button onClick={() => void undoBatch(batch)} className="flex min-h-9 items-center gap-1 rounded-lg border border-border px-3 text-[11px] font-semibold text-foreground">
                      <Undo2 className="w-3.5 h-3.5" aria-hidden="true" /> Undo
                    </button>
                  </div>
                ))}
              </div>
            )}
            {/* Export section */}
            <div className="pt-2 border-t border-border/30">
              <p className="text-[10px] font-bold text-muted-foreground uppercase mb-2">Export Your Data</p>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={handleExportCSV} className="flex items-center justify-center gap-2 h-10 rounded-xl bg-secondary hover:bg-secondary/70 transition-colors text-[12px] font-semibold text-foreground">
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>
                <button onClick={handleExportExcel} className="flex items-center justify-center gap-2 h-10 rounded-xl bg-secondary hover:bg-secondary/70 transition-colors text-[12px] font-semibold text-foreground">
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Export Excel <PlanLock feature="advanced_export" />
                </button>
              </div>
            </div>
          </motion.div>
        )}

        {/* Sheet selection step (for multi-sheet Excel files) */}
        {step === 'sheet' && (
          <motion.div key="sheet" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
            <p className="text-xs font-semibold text-foreground">This file has multiple sheets. Pick one:</p>
            <div className="space-y-2">
              {excelSheets.map((name) => (
                <button
                  key={name}
                  onClick={() => handleSheetSelect(name)}
                  className="w-full flex items-center gap-3 p-3 rounded-xl bg-card border border-border hover:border-ring/40 transition-colors text-left"
                >
                  <FileSpreadsheet className="w-5 h-5 text-muted-foreground flex-shrink-0" />
                  <span className="text-[13px] font-medium text-foreground">{name}</span>
                </button>
              ))}
            </div>
            <button onClick={() => { setStep('upload'); setExcelSheets([]) }} className="text-[12px] text-muted-foreground hover:text-foreground transition-colors">
              ← Pick a different file
            </button>
          </motion.div>
        )}

        {step === 'map' && (
          <motion.div key="map" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
            {/* Header row picker for Excel */}
            {excelAllRows.length > 0 && (
              <div className="p-3 rounded-xl bg-secondary/30 border border-border/30 space-y-2">
                <p className="text-[10px] font-bold text-muted-foreground uppercase">Header Row</p>
                <p className="text-[10px] text-muted-foreground">If columns look wrong, pick which row has the column names:</p>
                <Select
                  value={String(selectedHeaderRow)}
                  onChange={(e) => handleHeaderRowChange(parseInt(e.target.value))}
                  className="h-9 rounded-lg"
                >
                  {excelAllRows.slice(0, 10).map((row, i) => (
                    <option key={i} value={String(i)}>Row {i + 1}: {row.slice(0, 4).filter(Boolean).join(' | ')}</option>
                  ))}
                </Select>
              </div>
            )}

            <p className="text-xs font-semibold text-foreground">Map your columns ({rawData.length} rows detected)</p>

            <div className="space-y-3">
              {(['date', 'description', 'amount'] as const).map(field => (
                <div key={field} className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground capitalize w-24">{field}</span>
                  <Select
                    value={String(mapping[field])}
                    onChange={(e) => setMapping({ ...mapping, [field]: parseInt(e.target.value) })}
                    className="flex-1 h-9 rounded-xl"
                  >
                    {headers.map((h, i) => <option key={i} value={String(i)}>{h || `Column ${i + 1}`}</option>)}
                  </Select>
                </div>
              ))}
            </div>

            {/* Preview first 3 rows */}
            <div className="p-3 rounded-xl bg-secondary/30 border border-border/30 space-y-1">
              <p className="text-[9px] font-bold text-muted-foreground uppercase">Sample Data</p>
              {rawData.slice(0, 3).map((row, i) => (
                <p key={i} className="text-[10px] text-muted-foreground truncate">
                  {row[mapping.date]} | {row[mapping.description]} | {row[mapping.amount]}
                </p>
              ))}
            </div>

            <Button onClick={handleParsePreview} className="w-full">Parse &amp; Preview</Button>
          </motion.div>
        )}

        {step === 'preview' && (
          <motion.div key="preview" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-foreground">{parsedRows.length} transactions parsed</p>
              <p className="text-[10px] text-muted-foreground">
                {rowsWithDuplicates.filter(r => r.isDuplicate).length} already in this account, skipped
              </p>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-muted-foreground">Import into</span>
              <Select
                value={effectiveAccountId}
                onChange={(e) => setTargetAccountId(e.target.value)}
                className="h-9 flex-1 rounded-xl"
                aria-label="Account to import into"
              >
                {safeAccounts.length === 0 && <option value="">New account (Imported Account)</option>}
                {safeAccounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            </div>
            <div className="max-h-64 overflow-y-auto space-y-1.5 rounded-xl border border-border/30 p-2">
              {rowsWithDuplicates.slice(0, 20).map((row, i) => (
                <div key={i} className={cn(
                  "flex items-center justify-between p-2 rounded-lg text-[10px]",
                  row.isDuplicate ? "bg-destructive/5 opacity-50 line-through" : "bg-secondary/30"
                )}>
                  <div className="flex-1 min-w-0">
                    <span className="font-medium text-foreground truncate block">{row.description}</span>
                    <span className="text-muted-foreground">{row.date} • {row.category}</span>
                  </div>
                  <span className={cn("font-bold ml-2", row.type === 'income' ? "text-emerald-500" : "text-foreground")}>
                    {row.type === 'income' ? '+' : '-'}{formatCurrency(row.amount)}
                  </span>
                </div>
              ))}
              {parsedRows.length > 20 && <p className="text-[10px] text-muted-foreground text-center py-2">...and {parsedRows.length - 20} more</p>}
            </div>

            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setStep('map')} className="flex-1">Back</Button>
              <Button onClick={handleImport} disabled={importing} className="flex-1">
                {importing ? 'Importing...' : `Import ${rowsWithDuplicates.filter(r => !r.isDuplicate).length} Records`}
              </Button>
            </div>
          </motion.div>
        )}

        {step === 'done' && (
          <motion.div key="done" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="flex flex-col items-center py-8 space-y-4">
            <div className="w-14 h-14 rounded-full bg-emerald-500/20 flex items-center justify-center">
              <Check className="w-7 h-7 text-emerald-500" />
            </div>
            <p className="text-lg font-bold text-foreground">Import Complete</p>
            <p className="text-xs text-muted-foreground">{importCount} transactions added to your ledger</p>
            <div className="flex gap-2">
              {lastBatchId && importCount > 0 && (
                <button onClick={() => { const b = batches.find(x => x.id === lastBatchId); if (b) void undoBatch(b) }} className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-border text-sm font-semibold text-foreground">
                  <Undo2 className="w-4 h-4" aria-hidden="true" /> Undo import
                </button>
              )}
              <button onClick={reset} className="px-4 py-2 rounded-xl bg-secondary text-sm font-semibold text-foreground">Import More</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {dialog}
    </div>
  )
}

/** Import batches present in the ledger, newest first. */
function useBatches(transactions: Parameters<typeof summariseBatches>[0]): ImportBatchSummary[] {
  return React.useMemo(() => summariseBatches(transactions), [transactions])
}

// Auto-categorize based on description keywords
function autoDetectCategory(desc: string): string {
  const d = desc.toLowerCase()
  if (d.includes('salary') || d.includes('payroll')) return 'Salary'
  if (d.includes('swiggy') || d.includes('zomato') || d.includes('food') || d.includes('restaurant') || d.includes('cafe')) return 'Food'
  if (d.includes('uber') || d.includes('ola') || d.includes('rapido') || d.includes('petrol') || d.includes('fuel') || d.includes('metro')) return 'Transport'
  if (d.includes('amazon') || d.includes('flipkart') || d.includes('myntra') || d.includes('shopping')) return 'Shopping'
  if (d.includes('netflix') || d.includes('spotify') || d.includes('hotstar') || d.includes('prime')) return 'Subscriptions'
  if (d.includes('electric') || d.includes('water') || d.includes('gas') || d.includes('broadband') || d.includes('wifi')) return 'Utilities'
  if (d.includes('rent') || d.includes('landlord')) return 'Rent'
  if (d.includes('hospital') || d.includes('doctor') || d.includes('pharmacy') || d.includes('medical')) return 'Healthcare'
  if (d.includes('school') || d.includes('college') || d.includes('course') || d.includes('tuition')) return 'Education'
  if (d.includes('interest') || d.includes('dividend') || d.includes('mutual fund')) return 'Investment returns'
  return 'Other'
}

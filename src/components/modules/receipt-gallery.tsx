'use client'

import React, { useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Archive, Camera, Download, FileImage, ImagePlus, Pencil, Plus, ReceiptText, Search, Trash2, X,
} from 'lucide-react'
import { db, type Transaction } from '@/db/schema'
import { cn, formatCurrency } from '@/lib/utils'
import { Amount } from '@/components/ui/amount'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast-notification'
import { useUndo } from '@/components/ui/undo-toast'
import { BottomSheet } from '@/components/modules/ledger/ledger-ui'
import { TransactionEditSheet } from '@/components/modules/transaction-edit-sheet'
import { EmptyPanel, HeroIconButton, HeroStat, ScreenHero, StatusChip } from '@/components/ui/people-kit'
import {
  ReceiptService, dataUrlBytes, formatBytes, hasReceipt, type ReceiptTransaction,
} from '@/services/ReceiptService'

type Range = 'all' | '30d' | 'year'

const monthKey = (date: string) => date.slice(0, 7)
const monthLabel = (key: string) =>
  new Date(`${key}-01T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
const fmtDate = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })

export function ReceiptGallery() {
  const transactions = useLiveQuery(() => db.transactions.toArray()) ?? []
  const accounts = useLiveQuery(() => db.accounts.toArray()) ?? []
  const { showToast } = useToast()
  const { showUndo } = useUndo()

  const [search, setSearch] = useState('')
  const [range, setRange] = useState<Range>('all')
  const [category, setCategory] = useState<string | null>(null)
  const [viewingId, setViewingId] = useState<string | null>(null)
  const [editing, setEditing] = useState<Transaction | null>(null)
  const [removing, setRemoving] = useState<ReceiptTransaction | null>(null)
  const [adding, setAdding] = useState(false)
  const [exporting, setExporting] = useState(false)

  const all = useMemo(() => transactions.filter(hasReceipt), [transactions])
  const accountName = (id: string) => accounts.find(a => a.id === id)?.name ?? ''

  const categories = useMemo(() => {
    const counts = new Map<string, number>()
    all.forEach(tx => counts.set(tx.category, (counts.get(tx.category) ?? 0) + 1))
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name).slice(0, 8)
  }, [all])

  const visible = useMemo(() => {
    const now = new Date()
    const cutoff = range === '30d'
      ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29)
      : range === 'year' ? new Date(now.getFullYear(), 0, 1) : null
    const q = search.trim().toLowerCase()
    return all
      .filter(tx => !cutoff || new Date(`${tx.date}T00:00:00`) >= cutoff)
      .filter(tx => !category || tx.category === category)
      .filter(tx => !q || `${tx.description} ${tx.category} ${tx.notes ?? ''} ${accountName(tx.accountId)}`.toLowerCase().includes(q))
      .sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? ''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, range, category, search, accounts])

  const groups = useMemo(() => {
    const map = new Map<string, ReceiptTransaction[]>()
    visible.forEach(tx => map.set(monthKey(tx.date), [...(map.get(monthKey(tx.date)) ?? []), tx]))
    return [...map.entries()]
  }, [visible])

  const totalValue = all.reduce((s, tx) => s + tx.amount, 0)
  const totalBytes = all.reduce((s, tx) => s + dataUrlBytes(tx.receiptImage), 0)
  const viewing = visible.find(tx => tx.id === viewingId) ?? all.find(tx => tx.id === viewingId) ?? null
  const viewIndex = viewing ? visible.findIndex(tx => tx.id === viewing.id) : -1

  const exportAll = async () => {
    setExporting(true)
    try {
      const count = await ReceiptService.exportZip(visible.length > 0 ? visible : all)
      showToast(`${count} receipt${count === 1 ? '' : 's'} saved as a .zip`, 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Export failed', 'error')
    } finally {
      setExporting(false)
    }
  }

  const confirmRemove = async () => {
    const target = removing
    setRemoving(null)
    if (!target) return
    const image = await ReceiptService.remove(target.id)
    setViewingId(null)
    if (image) showUndo('Receipt removed. The transaction is unchanged.', () => ReceiptService.restore(target.id, image))
  }

  return (
    <div className="flex flex-col pb-6">
      <ScreenHero
        title="Receipts"
        subtitle="Proof for every purchase"
        action={
          <div className="flex gap-2">
            <HeroIconButton label="Export receipts as zip" onClick={() => void exportAll()}><Archive className={cn('h-5 w-5', exporting && 'animate-pulse')} /></HeroIconButton>
            <HeroIconButton label="Add receipt" onClick={() => setAdding(true)}><Plus className="h-5 w-5" /></HeroIconButton>
          </div>
        }
      >
        <div className="grid grid-cols-3 gap-3">
          <HeroStat label="Receipts"><span className="text-[22px] font-extrabold tabular-nums">{all.length}</span></HeroStat>
          <HeroStat label="Value" className="col-span-1"><Amount value={totalValue} size="sm" className="text-white" /></HeroStat>
          <HeroStat label="Storage"><span className="text-[15px] font-extrabold">{formatBytes(totalBytes)}</span></HeroStat>
        </div>
      </ScreenHero>

      {all.length > 0 && (
        <div className="mt-5 space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by merchant, category or account"
              aria-label="Search receipts"
              className="h-12 w-full rounded-2xl border border-border bg-card pl-11 pr-4 text-[14.5px] placeholder:text-muted-foreground/60 focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>
          <SegmentedControl<Range>
            ariaLabel="Receipt date range"
            value={range}
            onChange={setRange}
            options={[{ value: 'all', label: 'All' }, { value: '30d', label: '30 days' }, { value: 'year', label: 'This year' }]}
          />
          {categories.length > 1 && (
            <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5">
              {[null, ...categories].map(name => (
                <button
                  key={name ?? 'all'}
                  onClick={() => setCategory(name)}
                  className={cn('h-9 flex-shrink-0 whitespace-nowrap rounded-full border px-3.5 text-[12.5px] font-semibold',
                    category === name ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground')}
                >
                  {name ?? 'All categories'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-5">
        {all.length === 0 ? (
          <EmptyPanel
            icon={ReceiptText}
            title="No receipts yet"
            text="Add a photo to any transaction. Attach one now, or when you add an expense."
            action={<button onClick={() => setAdding(true)} className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-[14px] font-bold text-primary-foreground"><Camera className="h-4 w-4" />Add a receipt</button>}
          />
        ) : groups.length === 0 ? (
          <EmptyPanel icon={Search} title="No matches" text="Try a different search, date range or category." />
        ) : groups.map(([key, items]) => (
          <section key={key} className="mb-6">
            <div className="mb-2.5 flex items-baseline justify-between px-1">
              <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">{monthLabel(key)}</h2>
              <span className="text-[11.5px] font-semibold text-muted-foreground">{items.length} · {formatCurrency(items.reduce((s, t) => s + t.amount, 0))}</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {items.map((tx, i) => (
                <motion.button
                  key={tx.id}
                  type="button"
                  initial={{ opacity: 0, scale: 0.97 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: Math.min(i, 8) * 0.025 }}
                  onClick={() => setViewingId(tx.id)}
                  aria-label={`${tx.description || tx.category}, ${formatCurrency(tx.amount)}, ${fmtDate(tx.date)}`}
                  className="group relative aspect-[4/5] overflow-hidden rounded-[20px] border border-border bg-secondary shadow-card"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={tx.receiptImage} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-active:scale-105" />
                  <div className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black/95 via-black/70 to-transparent pt-10 px-3 pb-3 text-left">
                    <p className="truncate text-[13px] font-bold text-white">{tx.description || tx.category}</p>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] text-white/70">{fmtDate(tx.date)}</span>
                      <span className="whitespace-nowrap text-[12px] font-extrabold text-white">{formatCurrency(tx.amount)}</span>
                    </div>
                  </div>
                </motion.button>
              ))}
            </div>
          </section>
        ))}
      </div>

      <AnimatePresence>
        {viewing && !editing && (
          <Viewer
            tx={viewing}
            accountName={accountName(viewing.accountId)}
            position={viewIndex >= 0 ? { index: viewIndex, total: visible.length } : undefined}
            onPrev={viewIndex > 0 ? () => setViewingId(visible[viewIndex - 1].id) : undefined}
            onNext={viewIndex >= 0 && viewIndex < visible.length - 1 ? () => setViewingId(visible[viewIndex + 1].id) : undefined}
            onClose={() => setViewingId(null)}
            onEdit={() => setEditing(viewing)}
            onRemove={() => setRemoving(viewing)}
          />
        )}
        {adding && <AddReceiptSheet transactions={transactions} onClose={() => setAdding(false)} />}
        {editing && <TransactionEditSheet key={editing.id} tx={editing} onClose={() => setEditing(null)} />}
      </AnimatePresence>

      <ConfirmDialog
        isOpen={!!removing}
        title="Remove this receipt photo?"
        message="Only the photo is removed. The transaction and its amount stay exactly as they are. You can undo right after."
        confirmLabel="Remove photo"
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  )
}

/* ─────────────────────────────── Viewer ─────────────────────────────── */

function Viewer({
  tx, accountName, position, onPrev, onNext, onClose, onEdit, onRemove,
}: {
  tx: ReceiptTransaction
  accountName: string
  position?: { index: number; total: number }
  onPrev?: () => void
  onNext?: () => void
  onClose: () => void
  onEdit: () => void
  onRemove: () => void
}) {
  const [zoom, setZoom] = useState(false)
  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-[8000] flex flex-col bg-black"
      role="dialog" aria-modal="true" aria-label="Receipt"
      onKeyDown={e => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowLeft') onPrev?.(); if (e.key === 'ArrowRight') onNext?.() }}
    >
      <div className="flex items-center justify-between px-4 pb-2 pt-[max(1rem,env(safe-area-inset-top))] text-white">
        <button onClick={onClose} aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10"><X className="h-5 w-5" /></button>
        {position && <span className="text-[12.5px] font-semibold text-white/70">{position.index + 1} of {position.total}</span>}
        <button onClick={() => ReceiptService.download(tx)} aria-label="Download receipt" className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10"><Download className="h-5 w-5" /></button>
      </div>

      <div className="relative min-h-0 flex-1 overflow-auto" onClick={() => setZoom(z => !z)}>
        <div className="flex min-h-full items-center justify-center p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={tx.receiptImage} alt={`Receipt for ${tx.description || tx.category}`} className={cn('rounded-2xl object-contain transition-all', zoom ? 'max-w-none w-[180%]' : 'max-h-full max-w-full')} />
        </div>
        {onPrev && <button onClick={e => { e.stopPropagation(); onPrev() }} aria-label="Previous receipt" className="absolute left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white">‹</button>}
        {onNext && <button onClick={e => { e.stopPropagation(); onNext() }} aria-label="Next receipt" className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white">›</button>}
      </div>

      <div className="rounded-t-[28px] bg-card px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-[17px] font-bold text-foreground">{tx.description || tx.category}</p>
            <p className="mt-0.5 text-[12.5px] text-muted-foreground">{fmtDate(tx.date)}{accountName ? ` · ${accountName}` : ''}</p>
          </div>
          <Amount value={tx.amount} size="lg" className={tx.type === 'income' ? 'text-positive' : 'text-foreground'} />
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <StatusChip tone="neutral">{tx.category}</StatusChip>
          {tx.source === 'imported' && <StatusChip tone="neutral">Bank import</StatusChip>}
          <StatusChip tone="neutral">{formatBytes(dataUrlBytes(tx.receiptImage))}</StatusChip>
        </div>
        <div className="mt-4 flex gap-2.5">
          <button onClick={onEdit} className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-primary/10 text-[13px] font-bold text-primary"><Pencil className="h-4 w-4" />Open transaction</button>
          <button onClick={onRemove} aria-label="Remove receipt photo" className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-red-500/10 text-red-500"><Trash2 className="h-4 w-4" /></button>
        </div>
      </div>
    </motion.div>
  )
}

/* ───────────────────────────── Add a receipt ───────────────────────────── */

function AddReceiptSheet({ transactions, onClose }: { transactions: Transaction[]; onClose: () => void }) {
  const { showToast } = useToast()
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<Transaction | null>(null)
  const [busy, setBusy] = useState(false)
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase()
    return transactions
      .filter(tx => !tx.receiptImage && tx.category !== 'Transfer' && tx.type === 'expense')
      .filter(tx => !q || `${tx.description} ${tx.category}`.toLowerCase().includes(q))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 40)
  }, [transactions, query])

  const onFile = async (file: File | undefined) => {
    if (!file || !target) return
    setBusy(true)
    try {
      await ReceiptService.attach(target.id, file)
      showToast('Receipt attached', 'success')
      onClose()
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not attach the photo', 'error')
      setBusy(false)
    }
  }

  return (
    <BottomSheet title="Add a receipt" subtitle={target ? `For ${target.description || target.category}` : 'Choose the transaction it belongs to'} onClose={onClose} tall>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={e => { void onFile(e.target.files?.[0]); e.target.value = '' }} />
      <input ref={galleryRef} type="file" accept="image/*" hidden onChange={e => { void onFile(e.target.files?.[0]); e.target.value = '' }} />

      {target ? (
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between rounded-2xl bg-secondary/60 p-4">
            <div className="min-w-0"><p className="truncate text-[15px] font-bold">{target.description || target.category}</p><p className="text-[12px] text-muted-foreground">{fmtDate(target.date)}</p></div>
            <Amount value={target.amount} size="lg" />
          </div>
          <button disabled={busy} onClick={() => cameraRef.current?.click()} className="flex h-14 w-full items-center gap-3 rounded-2xl bg-primary px-5 text-[15px] font-bold text-primary-foreground disabled:opacity-60"><Camera className="h-5 w-5" />{busy ? 'Saving…' : 'Take a photo'}</button>
          <button disabled={busy} onClick={() => galleryRef.current?.click()} className="flex h-14 w-full items-center gap-3 rounded-2xl border border-border px-5 text-[15px] font-bold disabled:opacity-60"><ImagePlus className="h-5 w-5 text-primary" />Choose from gallery</button>
          <button onClick={() => setTarget(null)} className="h-10 w-full text-[13px] font-semibold text-muted-foreground">Pick a different transaction</button>
          <p className="text-center text-[11.5px] text-muted-foreground">Photos are resized and stored privately on this device.</p>
        </div>
      ) : (
        <div className="space-y-3 pt-1">
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search recent expenses" aria-label="Search transactions"
              className="h-12 w-full rounded-2xl border border-border bg-secondary/60 pl-11 pr-4 text-[14.5px] focus:border-primary/60 focus:outline-none" />
          </div>
          {candidates.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-muted-foreground">No expenses without a receipt{query ? ' match that search' : ''}.</p>
          ) : candidates.map(tx => (
            <button key={tx.id} onClick={() => setTarget(tx)} className="flex w-full items-center gap-3 rounded-2xl border border-border bg-card p-3.5 text-left active:scale-[0.99]">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><FileImage className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1"><p className="truncate text-[14px] font-semibold">{tx.description || tx.category}</p><p className="text-[11.5px] text-muted-foreground">{fmtDate(tx.date)} · {tx.category}</p></div>
              <Amount value={tx.amount} size="md" />
            </button>
          ))}
        </div>
      )}
    </BottomSheet>
  )
}

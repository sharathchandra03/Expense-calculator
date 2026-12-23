'use client'

import React, { useCallback, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, NotebookPen, Pencil, Pin, PinOff, StickyNote, Trash2, X } from 'lucide-react'
import { useUndo } from '@/components/ui/undo-toast'
import { cn } from '@/lib/utils'
import { LedgerTxRow, type RowContext } from './ledger-row'
import { EmptyBlock, Panel, SectionTitle } from './ledger-ui'
import { tap, type LedgerRow } from './ledger-utils'

const KEY = 'pennyflow-notes'
export interface JournalNote { id: string; text: string; createdAt: string; updatedAt?: string; pinned?: boolean }

/** Reads notes, upgrading the old format (array of plain strings). */
function readNotes(): JournalNote[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(raw)) return []
    return raw
      .map((n, i): JournalNote | null => {
        if (typeof n === 'string') return n.trim() ? { id: `legacy-${i}`, text: n, createdAt: '' } : null
        if (n && typeof n.text === 'string') return { id: n.id ?? `n-${i}`, text: n.text, createdAt: n.createdAt ?? '', updatedAt: n.updatedAt, pinned: !!n.pinned }
        return null
      })
      .filter((n): n is JournalNote => !!n)
  } catch { return [] }
}
const writeNotes = (notes: JournalNote[]) => {
  try { localStorage.setItem(KEY, JSON.stringify(notes)) } catch {}
}

function stamp(iso: string) {
  if (!iso) return 'Earlier'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' +
    d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

/** Free-form money journal plus every transaction in the period that has a note attached. */
export function LedgerNotes({ noteRows, ctx }: { noteRows: LedgerRow[]; ctx: RowContext }) {
  const { showUndo } = useUndo()
  const [notes, setNotes] = useState<JournalNote[]>(() => (typeof window === 'undefined' ? [] : readNotes()))
  const [draft, setDraft] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const taRef = useRef<HTMLTextAreaElement>(null)

  const commit = useCallback((next: JournalNote[]) => { setNotes(next); writeNotes(next) }, [])
  const sorted = [...notes].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.createdAt || '').localeCompare(a.createdAt || ''))

  const add = () => {
    const text = draft.trim()
    if (!text) return
    tap(10)
    commit([{ id: crypto.randomUUID?.() ?? String(Date.now()), text, createdAt: new Date().toISOString() }, ...notes])
    setDraft('')
  }
  const saveEdit = () => {
    const text = editText.trim()
    if (!editingId || !text) return
    commit(notes.map(n => (n.id === editingId ? { ...n, text, updatedAt: new Date().toISOString() } : n)))
    setEditingId(null)
  }
  const remove = (n: JournalNote) => {
    tap(10)
    commit(notes.filter(x => x.id !== n.id))
    showUndo('Note deleted', () => commit([n, ...readNotes()]))
  }
  const togglePin = (n: JournalNote) => { tap(); commit(notes.map(x => (x.id === n.id ? { ...x, pinned: !x.pinned } : x))) }

  return (
    <div className="space-y-5 px-4 pt-4">
      <Panel className="p-3">
        <textarea
          ref={taRef}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) add() }}
          rows={draft ? 3 : 2}
          maxLength={1000}
          placeholder="Write a money note: goals, reminders, why you spent…"
          className="w-full resize-none rounded-xl bg-secondary/60 px-3.5 py-3 text-[14px] leading-relaxed text-foreground outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/40"
        />
        <div className="mt-2 flex items-center justify-between px-1">
          <span className="text-[11px] text-muted-foreground">{draft.length}/1000</span>
          <button
            onClick={add}
            disabled={!draft.trim()}
            className="flex h-10 items-center gap-1.5 rounded-full bg-primary px-5 text-[13px] font-bold text-primary-foreground transition-all active:scale-95 disabled:opacity-40"
          >
            <NotebookPen className="h-4 w-4" /> Save note
          </button>
        </div>
      </Panel>

      <section>
        <SectionTitle>Journal</SectionTitle>
        {sorted.length === 0 ? (
          <Panel className="p-0">
            <EmptyBlock icon={NotebookPen} title="No notes yet" text="Jot down anything about your money. Notes stay on this device and back up with your data." />
          </Panel>
        ) : (
          <div className="space-y-2.5">
            <AnimatePresence initial={false}>
              {sorted.map(n => (
                <motion.div
                  key={n.id}
                  layout
                  initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -40 }}
                  transition={{ duration: 0.2 }}
                  className={cn('rounded-[18px] border bg-card p-3.5 shadow-card', n.pinned ? 'border-primary/40' : 'border-border')}
                >
                  {editingId === n.id ? (
                    <>
                      <textarea
                        autoFocus
                        value={editText}
                        onChange={e => setEditText(e.target.value)}
                        rows={4}
                        maxLength={1000}
                        className="w-full resize-none rounded-xl bg-secondary/60 px-3 py-2.5 text-[14px] leading-relaxed text-foreground outline-none focus:ring-2 focus:ring-primary/40"
                      />
                      <div className="mt-2 flex justify-end gap-2">
                        <button onClick={() => setEditingId(null)} className="flex h-9 items-center gap-1 rounded-full bg-secondary px-4 text-[12.5px] font-semibold text-foreground"><X className="h-3.5 w-3.5" />Cancel</button>
                        <button onClick={saveEdit} disabled={!editText.trim()} className="flex h-9 items-center gap-1 rounded-full bg-primary px-4 text-[12.5px] font-bold text-primary-foreground disabled:opacity-40"><Check className="h-3.5 w-3.5" />Save</button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-foreground">{n.text}</p>
                      <div className="mt-2.5 flex items-center justify-between">
                        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          {n.pinned && <Pin className="h-3 w-3 text-primary" />}
                          {stamp(n.createdAt)}{n.updatedAt ? ' · edited' : ''}
                        </span>
                        <div className="-mr-1.5 flex items-center">
                          <IconBtn label={n.pinned ? 'Unpin note' : 'Pin note'} onClick={() => togglePin(n)}>{n.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}</IconBtn>
                          <IconBtn label="Edit note" onClick={() => { setEditingId(n.id); setEditText(n.text) }}><Pencil className="h-4 w-4" /></IconBtn>
                          <IconBtn label="Delete note" onClick={() => remove(n)} danger><Trash2 className="h-4 w-4" /></IconBtn>
                        </div>
                      </div>
                    </>
                  )}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </section>

      <section>
        <SectionTitle>Notes on transactions</SectionTitle>
        {noteRows.length === 0 ? (
          <Panel className="flex items-center gap-3 p-3.5">
            <StickyNote className="h-5 w-5 flex-shrink-0 text-muted-foreground" />
            <p className="text-[12.5px] text-muted-foreground">Notes you add while editing a transaction appear here for this month.</p>
          </Panel>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-[20px] border border-border bg-card shadow-card">
            {noteRows.map(r => (
              <div key={r.id}>
                <LedgerTxRow row={r} ctx={ctx} showDate />
                <p className="-mt-1 mb-3 ml-[72px] mr-4 whitespace-pre-wrap break-words rounded-xl bg-secondary/60 px-3 py-2 text-[12.5px] italic leading-snug text-muted-foreground">{r.tx.notes}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function IconBtn({ children, label, onClick, danger }: { children: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className={cn('flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors active:scale-90', danger ? 'hover:bg-red-500/10 hover:text-red-500' : 'hover:bg-secondary hover:text-foreground')}
    >
      {children}
    </button>
  )
}

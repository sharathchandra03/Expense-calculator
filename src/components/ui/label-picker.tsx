'use client'

/**
 * Labels (tags) picker shared by every form that can label a record.
 *
 * In the form it is one compact row: the chosen labels, plus "Add". The full
 * list, search, create and delete live in a bottom sheet so the form stays
 * short. Labels are saved in `db.tags`, stored on the record as `tags`, and
 * are used by Transactions filters, search and the label report.
 */

import React, { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useLiveQuery } from 'dexie-react-hooks'
import { Check, ChevronRight, Hash, Plus, Search, Trash2, X } from 'lucide-react'
import { db, generateUUID } from '@/db/schema'
import { cn } from '@/lib/utils'
import { useConfirm } from '@/components/ui/use-confirm'

export const SUGGESTED_LABELS = ['vacation 🏝', 'amazon 📦', 'business']

const HIDDEN_KEY = 'hiddenSuggestedTags'
const key = (s: string) => s.trim().toLowerCase()

function readHidden(): string[] {
  if (typeof window === 'undefined') return []
  try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]') } catch { return [] }
}

/** Every label the user can pick: saved ones, built-in suggestions not dismissed, and any already on the record. */
function useLabelOptions(extra: string[]) {
  const saved = useLiveQuery(async () => (await db.tags.toArray()).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')), [], [])
  const [hidden, setHidden] = useState<string[]>(readHidden)
  const options = useMemo(() => {
    const hide = new Set(hidden.map(key))
    const seen = new Set<string>()
    const list: string[] = []
    const push = (name: string) => { const k = key(name); if (name.trim() && !seen.has(k)) { seen.add(k); list.push(name.trim()) } }
    SUGGESTED_LABELS.filter(t => !hide.has(key(t))).forEach(push)
    saved.forEach(t => push(t.name))
    extra.forEach(push)
    return list
  }, [saved, hidden, extra])

  const create = async (name: string, color?: string) => {
    const clean = name.trim().replace(/^#+/, '').trim()
    if (!clean) return null
    const existing = options.find(o => key(o) === key(clean))
    if (existing) return existing
    try { await db.tags.add({ id: generateUUID(), name: clean, color, createdAt: new Date().toISOString() }) } catch (e) { console.error('Could not save label', e) }
    return clean
  }
  const remove = async (name: string) => {
    const match = saved.find(t => key(t.name) === key(name))
    if (match) { try { await db.tags.delete(match.id) } catch (e) { console.error('Could not delete label', e) } }
    if (SUGGESTED_LABELS.some(t => key(t) === key(name))) {
      const next = [...hidden, name]
      setHidden(next)
      try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(next)) } catch { /* ignore */ }
    }
  }
  return { options, create, remove }
}

export function LabelPicker({ value, onChange, accent, hint }: {
  value: string[]
  onChange: (next: string[]) => void
  accent: string
  hint?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className="flex min-h-11 w-full items-start gap-3">
        <Hash className="mt-2.5 h-5 w-5 flex-shrink-0" style={{ color: accent }} />
        {value.length === 0 ? (
          <button type="button" onClick={() => setOpen(true)} className="flex min-h-11 flex-1 items-center justify-between text-left">
            <span className="text-[16px] text-muted-foreground">{hint ?? 'Add labels'}</span>
            <ChevronRight className="h-5 w-5 text-muted-foreground" />
          </button>
        ) : (
          <div className="flex min-h-11 flex-1 flex-wrap items-center gap-2 py-1.5">
            {value.map(t => (
              <span key={t} className="inline-flex items-center gap-1 rounded-full border py-1 pl-3 pr-1.5 text-[13px] font-semibold text-foreground"
                style={{ borderColor: accent, backgroundColor: `${accent}1f` }}>
                {t}
                <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter(x => x !== t))}
                  className="flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground active:scale-90">
                  <X className="h-3 w-3" strokeWidth={3} />
                </button>
              </span>
            ))}
            <button type="button" onClick={() => setOpen(true)}
              className="inline-flex h-7 items-center gap-1 rounded-full border-[1.5px] border-dashed px-3 text-[13px] font-semibold"
              style={{ borderColor: `${accent}80`, color: accent }}>
              <Plus className="h-3.5 w-3.5" />Add
            </button>
          </div>
        )}
      </div>
      <AnimatePresence>
        {open && <LabelSheet value={value} onChange={onChange} accent={accent} onClose={() => setOpen(false)} />}
      </AnimatePresence>
    </>
  )
}

function LabelSheet({ value, onChange, accent, onClose }: {
  value: string[]
  onChange: (next: string[]) => void
  accent: string
  onClose: () => void
}) {
  const { options, create, remove } = useLabelOptions(value)
  const usage = useLiveQuery(async () => {
    const map: Record<string, number> = {}
    await db.transactions.each(t => { for (const tag of t.tags ?? []) map[key(tag)] = (map[key(tag)] ?? 0) + 1 })
    return map
  }, [], {} as Record<string, number>)
  const [query, setQuery] = useState('')
  const { confirm, dialog: confirmDialog } = useConfirm()
  const askDelete = async (t: string) => {
    if (!(await confirm({ title: 'Delete label?', message: `"${t}" is removed from your saved labels. Records that already use it keep it.` }))) return
    await remove(t)
    onChange(value.filter(x => key(x) !== key(t)))
  }
  const q = key(query.replace(/^#+/, ''))
  const shown = q ? options.filter(o => key(o).includes(q)) : options
  const exact = options.some(o => key(o) === q)
  const toggle = (t: string) => onChange(value.some(x => key(x) === key(t)) ? value.filter(x => key(x) !== key(t)) : [...value, t])
  const add = async () => {
    const label = await create(query, accent)
    if (label && !value.some(x => key(x) === key(label))) onChange([...value, label])
    setQuery('')
  }

  return (
    <>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[10010] bg-black/55 backdrop-blur-[2px]" onClick={onClose} />
      <div className="pointer-events-none fixed inset-0 z-[10011] flex items-end justify-center sm:items-center sm:p-4">
        <motion.div
          initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }}
          transition={{ type: 'spring', damping: 32, stiffness: 320 }}
          className="pointer-events-auto flex max-h-[82vh] w-full flex-col rounded-t-[28px] bg-card shadow-elevated sm:max-w-md sm:rounded-[28px]"
          role="dialog" aria-modal="true" aria-label="Labels"
        >
          <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border" />
          <div className="px-5 pb-3 pt-3">
            <h3 className="text-[18px] font-bold text-foreground">Labels</h3>
            <p className="mt-0.5 text-[12px] text-muted-foreground">Use labels to group records and filter or report on them later.</p>
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void add() } }}
                placeholder="Search or create a label"
                className="h-11 w-full rounded-2xl border border-border bg-secondary/50 pl-10 pr-3 text-[14px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-3">
            {q && !exact && (
              <button type="button" onClick={() => void add()}
                className="mb-2 flex min-h-12 w-full items-center gap-3 rounded-2xl border border-dashed px-3.5 text-left text-[14px] font-semibold"
                style={{ borderColor: `${accent}80`, color: accent }}>
                <Plus className="h-4 w-4" />Create “{query.trim().replace(/^#+/, '')}”
              </button>
            )}
            {shown.length === 0 && !q && <p className="py-8 text-center text-[13px] text-muted-foreground">No labels yet. Type a name above to create one.</p>}
            <div className="overflow-hidden rounded-2xl border border-border">
              {shown.map((t, i) => {
                const on = value.some(x => key(x) === key(t))
                const n = usage[key(t)] ?? 0
                return (
                  <div key={t} className={cn('flex min-h-[52px] items-center', i > 0 && 'border-t border-border/60')}>
                    <button type="button" onClick={() => toggle(t)} className="flex min-h-[52px] min-w-0 flex-1 items-center gap-3 px-3.5 text-left">
                      <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border-[1.5px]"
                        style={on ? { backgroundColor: accent, borderColor: accent, color: '#fff' } : { borderColor: accent }}>
                        {on && <Check className="h-3 w-3" strokeWidth={3.5} />}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[14.5px] font-semibold text-foreground">{t}</span>
                      <span className="flex-shrink-0 text-[11.5px] text-muted-foreground">{n > 0 ? `${n} ${n === 1 ? 'record' : 'records'}` : 'Unused'}</span>
                    </button>
                    <button type="button" aria-label={`Delete ${t}`} onClick={() => void askDelete(t)}
                      className="flex h-[52px] w-12 flex-shrink-0 items-center justify-center text-muted-foreground active:scale-90">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
          <div className="border-t border-border px-5 py-3">
            <button type="button" onClick={onClose}
              className="h-12 w-full rounded-2xl text-[14px] font-bold text-white active:scale-[0.98]" style={{ backgroundColor: accent }}>
              Done{value.length > 0 ? ` (${value.length})` : ''}
            </button>
          </div>
        </motion.div>
      </div>
      {confirmDialog}
    </>
  )
}

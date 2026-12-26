'use client'

/* ------------------------------------------------------------------ *
 * Feedback & support: pick a topic, fill a short guided form, get a
 * ticket ID, follow its status. Submission, offline queue and sync live
 * in SupportService; this file is presentation plus client validation
 * that mirrors the server limits in /api/support.
 * ------------------------------------------------------------------ */

import React, { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  AlertTriangle, BellOff, BookOpen, Bug, Check, CheckCircle2, ChevronRight, Clock,
  Copy, HelpCircle, ImagePlus, Lightbulb, Mail, MessageSquare, ShieldCheck, Star, X,
} from 'lucide-react'
import { db, type SupportTicket, type SupportTicketAttachment, type SupportTicketCategory } from '@/db/schema'
import { cn } from '@/lib/utils'
import { haptic } from '@/lib/haptics'
import { HeroStars } from '@/components/ui/hero-stars'
import { BackButton } from '@/components/ui/back-button'
import { useToast } from '@/components/ui/toast-notification'
import {
  formatFileSize, markRepliesSeen, readFileAsAttachment, refreshTicketUpdates, submitSupportTicket, syncPendingTickets, unreadReplies, validateAttachment,
  type SubmitTicketData,
} from '@/services/SupportService'

// ============================================================================
// Constants (limits match the server schema in src/app/api/support/route.ts)
// ============================================================================

type ViewState = 'dashboard' | 'form' | 'success' | 'history'

const LIMITS = {
  subjectMin: 3,
  subject: 160,
  description: 10_000,
  steps: 5_000,
  behaviour: 2_000,
  problem: 2_000,
  suggestion: 5_000,
  attachments: 3,
}

interface CategoryOption {
  id: SupportTicketCategory
  label: string
  description: string
  icon: React.ElementType
}

const CATEGORIES: CategoryOption[] = [
  { id: 'bug', label: 'Report a bug', description: 'Something is broken or shows the wrong number', icon: Bug },
  { id: 'issue', label: 'Report an issue', description: 'Slow, confusing or hard to use', icon: AlertTriangle },
  { id: 'feature_request', label: 'Suggest a feature', description: 'An idea or improvement', icon: Lightbulb },
  { id: 'question', label: 'Ask a question', description: 'How do I…?', icon: HelpCircle },
  { id: 'feedback', label: 'Share feedback', description: 'Tell us what you think', icon: MessageSquare },
]

const STATUS: Record<SupportTicket['status'], { label: string; tone: string }> = {
  open: { label: 'Received', tone: 'bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-primary' },
  in_review: { label: 'In review', tone: 'bg-amber-500/12 text-amber-700 dark:text-amber-300' },
  investigating: { label: 'Investigating', tone: 'bg-sky-500/12 text-sky-700 dark:text-sky-300' },
  resolved: { label: 'Resolved', tone: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400' },
  closed: { label: 'Closed', tone: 'bg-secondary text-muted-foreground' },
}

const EASE = [0.32, 0.72, 0, 1] as const
const categoryOf = (id: SupportTicketCategory) => CATEGORIES.find(c => c.id === id) ?? CATEGORIES[4]

// ============================================================================
// Main
// ============================================================================

export function HelpSupport({ onNavigateToTab }: { onNavigateToTab?: (tab: string) => void } = {}) {
  // Other screens (e.g. the rating sheet) can open the form straight away via a one-time preset.
  const [preset] = useState<{ category: SupportTicketCategory; rating?: number } | null>(() => {
    try {
      const raw = sessionStorage.getItem('pennyflow:support-preset')
      if (!raw) return null
      sessionStorage.removeItem('pennyflow:support-preset')
      const parsed = JSON.parse(raw)
      return CATEGORIES.some(c => c.id === parsed?.category) ? parsed : null
    } catch { return null }
  })
  const [view, setView] = useState<ViewState>(preset ? 'form' : 'dashboard')
  const [selectedCategory, setSelectedCategory] = useState<SupportTicketCategory | null>(preset?.category ?? null)
  const [submittedTicketId, setSubmittedTicketId] = useState<string | null>(null)
  const { showToast } = useToast()

  useEffect(() => {
    void refreshTicketUpdates()
    const handleOnline = async () => {
      const synced = await syncPendingTickets()
      if (synced > 0) showToast(`${synced} saved report${synced > 1 ? 's' : ''} sent`, 'success')
      void refreshTicketUpdates()
    }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [showToast])

  useEffect(() => {
    document.querySelector('.app-scroll')?.scrollTo({ top: 0 })
  }, [view])

  const goDashboard = () => {
    setView('dashboard')
    setSelectedCategory(null)
    setSubmittedTicketId(null)
  }

  const transition = { duration: 0.32, ease: EASE }
  return (
    <div className="mx-auto max-w-2xl">
      <AnimatePresence mode="wait">
        {view === 'dashboard' && (
          <motion.div key="dashboard" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={transition}>
            <SupportDashboard
              onCategorySelect={(cat) => { haptic(8); setSelectedCategory(cat); setView('form') }}
              onViewHistory={() => setView('history')}
              onNavigate={(tab) => onNavigateToTab?.(tab)}
            />
          </motion.div>
        )}
        {view === 'form' && selectedCategory && (
          <motion.div key="form" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={transition}>
            <ReportForm
              category={selectedCategory}
              initialRating={preset?.rating}
              onBack={() => setView('dashboard')}
              onSuccess={(id) => { setSubmittedTicketId(id); setView('success') }}
            />
          </motion.div>
        )}
        {view === 'success' && submittedTicketId && (
          <motion.div key="success" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={transition}>
            <SuccessView ticketId={submittedTicketId} onNewTicket={goDashboard} onViewHistory={() => setView('history')} />
          </motion.div>
        )}
        {view === 'history' && (
          <motion.div key="history" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={transition}>
            <TicketHistory onBack={goDashboard} onNew={goDashboard} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// ============================================================================
// Shared pieces
// ============================================================================

/** Full-bleed purple header used by every view of this screen. */
function Hero({ title, subtitle, onBack, children }: { title: string; subtitle: string; onBack?: () => void; children?: React.ReactNode }) {
  return (
    <header className="hero-gradient relative isolate -mx-5 -mt-6 overflow-hidden rounded-b-[28px] px-5 pb-6 pt-6 text-white">
      <HeroStars />
      <div className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
      <div className="relative flex items-center gap-3">
        <BackButton variant="hero" onClick={onBack} />
        <div className="min-w-0">
          <h1 className="truncate text-[22px] font-bold leading-tight tracking-[-0.02em]">{title}</h1>
          <p className="truncate text-[12px] text-white/75">{subtitle}</p>
        </div>
      </div>
      {children && <div className="relative mt-5">{children}</div>}
    </header>
  )
}

function SectionHead({ index, title, caption }: { index: string; title: string; caption: string }) {
  return (
    <div className="flex items-start gap-2.5 px-1">
      <span className="pf-index mt-[3px] text-[12px] font-bold tabular-nums leading-none">{index}</span>
      <div className="min-w-0 flex-1">
        <h2 className="text-[17px] font-bold leading-none tracking-[-0.02em] text-foreground">{title}</h2>
        <p className="mt-1.5 text-[11.5px] leading-none text-muted-foreground">{caption}</p>
      </div>
    </div>
  )
}

function Tray({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('pf-tray rounded-[24px] p-1.5', className)}>
      <div className="pf-tray-core overflow-hidden rounded-[19px]">{children}</div>
    </div>
  )
}

function TrayLink({ icon: Icon, title, hint, onClick, last }: { icon: React.ElementType; title: string; hint: string; onClick: () => void; last?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cn('flex min-h-[60px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors active:bg-accent/70', !last && 'border-b border-[color-mix(in_srgb,var(--primary)_9%,var(--border))]')}
    >
      <span className="pf-line-tile flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[12px]">
        <Icon className="h-[18px] w-[18px]" strokeWidth={1.7} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold text-foreground">{title}</span>
        <span className="block truncate text-[11px] text-muted-foreground">{hint}</span>
      </span>
      <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground/70" />
    </button>
  )
}

// ============================================================================
// Dashboard
// ============================================================================

function SupportDashboard({ onCategorySelect, onViewHistory, onNavigate }: {
  onCategorySelect: (cat: SupportTicketCategory) => void
  onViewHistory: () => void
  onNavigate: (tab: string) => void
}) {
  const tickets = useLiveQuery(() => db.supportTickets.orderBy('createdAt').reverse().toArray(), []) ?? []
  const open = tickets.filter(t => t.status !== 'resolved' && t.status !== 'closed').length
  const pending = tickets.filter(t => t.syncStatus === 'pending').length
  const newReplies = tickets.reduce((n, t) => n + unreadReplies(t), 0)
  const latest = tickets[0]
  const [featured, ...rest] = CATEGORIES

  return (
    <div className="space-y-6 pb-2">
      <Hero title="Feedback & support" subtitle="Tell us what is wrong or what would help">
        <div className="flex items-center gap-3 rounded-2xl bg-white/15 p-3 backdrop-blur">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-white/20"><Clock className="h-5 w-5" /></span>
          <p className="text-[12.5px] leading-snug text-white/90">
            We usually reply within <strong className="font-semibold text-white">24 hours</strong>. Reports with a screenshot get fixed fastest.
          </p>
        </div>
      </Hero>

      {tickets.length > 0 && (
        <button
          onClick={onViewHistory}
          className="pf-ink group relative flex w-full items-center gap-3 overflow-hidden rounded-[22px] p-4 text-left active:scale-[0.98] transition-transform"
        >
          <span className="pf-ink-glow pointer-events-none absolute -right-10 -top-12 h-32 w-32 rounded-full" aria-hidden="true" />
          <span className="pf-gold-tile relative flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[14px] text-[16px] font-bold tabular-nums">
            {tickets.length}
          </span>
          <span className="relative min-w-0 flex-1">
            <span className="flex items-center gap-2 text-[14.5px] font-semibold text-white">
              Your reports
              {newReplies > 0 && <span className="rounded-full bg-[#f6d889] px-2 py-0.5 text-[10.5px] font-bold text-[#2a1f6b]">{newReplies} new {newReplies === 1 ? 'reply' : 'replies'}</span>}
            </span>
            <span className="block truncate text-[11.5px] text-white/60">
              {open ? `${open} open` : 'All answered'}{pending ? ` · ${pending} waiting to send` : ''}
              {latest ? ` · latest ${STATUS[latest.status].label.toLowerCase()}` : ''}
            </span>
          </span>
          <ChevronRight className="relative h-5 w-5 flex-shrink-0 text-white/50" />
        </button>
      )}

      <section className="space-y-3" aria-label="What is this about">
        <SectionHead index="01" title="What is this about?" caption="Pick one so we ask only what matters" />
        <button
          onClick={() => onCategorySelect(featured.id)}
          className="pf-ink group relative flex min-h-[92px] w-full items-center gap-3 overflow-hidden rounded-[22px] p-4 text-left active:scale-[0.98] transition-transform"
        >
          <span className="pf-ink-glow pointer-events-none absolute -right-10 -top-12 h-32 w-32 rounded-full" aria-hidden="true" />
          <span className="pf-gold-tile relative flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[14px]">
            <featured.icon className="h-5 w-5" strokeWidth={1.8} />
          </span>
          <span className="relative min-w-0 flex-1">
            <span className="block text-[15px] font-semibold text-white">{featured.label}</span>
            <span className="block text-[11.5px] text-white/60">{featured.description}</span>
          </span>
          <ChevronRight className="relative h-5 w-5 flex-shrink-0 text-white/50" />
        </button>
        <div className="pf-tray rounded-[24px] p-1.5">
          <div className="grid grid-cols-2 gap-1.5">
            {rest.map(cat => (
              <button
                key={cat.id}
                onClick={() => onCategorySelect(cat.id)}
                className="pf-soft-tile flex min-h-[104px] flex-col justify-between rounded-[18px] p-3 text-left active:scale-[0.97] transition-transform duration-300"
              >
                <span className="pf-line-tile flex h-9 w-9 items-center justify-center rounded-[12px]">
                  <cat.icon className="h-[18px] w-[18px]" strokeWidth={1.7} />
                </span>
                <span>
                  <span className="block text-[13px] font-semibold text-foreground">{cat.label}</span>
                  <span className="mt-0.5 line-clamp-2 min-h-[2.6em] text-[10.5px] leading-snug text-muted-foreground">{cat.description}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="space-y-3" aria-label="Find an answer">
        <SectionHead index="02" title="Find an answer" caption="Often quicker than waiting for a reply" />
        <Tray>
          <TrayLink icon={BookOpen} title="FAQs" hint="Answers to common questions" onClick={() => onNavigate('faq')} />
          <TrayLink icon={BellOff} title="Not getting notifications?" hint="Run a quick check and fix it" onClick={() => onNavigate('notifhelp')} />
          <TrayLink icon={Mail} title="Contact us" hint="Email and other ways to reach us" onClick={() => onNavigate('contact')} last />
        </Tray>
      </section>

      <p className="flex items-start gap-2 px-1 text-[11px] leading-relaxed text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-primary" />
        Reports include your device type, screen size and app version. Never your balances or transactions.
      </p>
    </div>
  )
}

// ============================================================================
// Form
// ============================================================================

function ReportForm({ category, initialRating, onBack, onSuccess }: {
  category: SupportTicketCategory
  initialRating?: number
  onBack: () => void
  onSuccess: (ticketId: string) => void
}) {
  const { showToast } = useToast()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [attachments, setAttachments] = useState<SupportTicketAttachment[]>([])
  const [rating, setRating] = useState<number>(initialRating ?? 0)
  const [errors, setErrors] = useState<Partial<Record<'subject' | 'description' | 'stepsToReproduce', string>>>({})
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [formData, setFormData] = useState({
    subject: '', description: '', stepsToReproduce: '', expectedBehaviour: '', actualBehaviour: '', problemToSolve: '', suggestion: '',
  })
  const info = categoryOf(category)
  const online = typeof navigator === 'undefined' ? true : navigator.onLine

  const updateField = (field: keyof typeof formData, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
    if (field in errors) setErrors(prev => ({ ...prev, [field]: undefined }))
  }

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    let count = attachments.length
    for (const file of files) {
      if (count >= LIMITS.attachments) { showToast(`You can add up to ${LIMITS.attachments} images`, 'info'); break }
      const validation = validateAttachment(file)
      if (!validation.valid) { showToast(validation.error || 'That file cannot be added', 'error'); continue }
      try {
        const att = await readFileAsAttachment(file)
        setAttachments(prev => [...prev, att])
        count++
      } catch {
        showToast('Could not read that image', 'error')
      }
    }
  }

  const validate = (): boolean => {
    const next: typeof errors = {}
    const subject = formData.subject.trim()
    if (subject.length < LIMITS.subjectMin) next.subject = `Write at least ${LIMITS.subjectMin} characters.`
    if (category !== 'feedback' && !formData.description.trim()) next.description = 'Tell us a little more.'
    if (category === 'bug' && !formData.stepsToReproduce.trim()) next.stepsToReproduce = 'List the steps so we can repeat it.'
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const handleSubmit = async () => {
    if (!validate()) { haptic(20); return }
    setIsSubmitting(true)
    try {
      const data: SubmitTicketData = {
        category,
        subject: formData.subject.trim(),
        description: formData.description.trim(),
        attachments,
      }
      if (category === 'bug') {
        data.stepsToReproduce = formData.stepsToReproduce.trim()
        data.expectedBehaviour = formData.expectedBehaviour.trim()
        data.actualBehaviour = formData.actualBehaviour.trim()
      }
      if (category === 'feature_request') {
        data.problemToSolve = formData.problemToSolve.trim()
        data.suggestion = formData.suggestion.trim()
      }
      if (category === 'feedback') data.rating = rating || undefined
      const ticket = await submitSupportTicket(data)
      haptic(14)
      onSuccess(ticket.id)
    } catch {
      showToast('Could not send right now. Your report is saved and will be sent automatically.', 'info')
    } finally {
      setIsSubmitting(false)
    }
  }

  const descriptionLabel = category === 'feedback' ? 'Your feedback' : category === 'question' ? 'Your question' : 'What happened'
  const descriptionHint = {
    bug: 'Which screen, what you tapped, what you saw.',
    issue: 'What felt slow, confusing or hard?',
    feature_request: 'Describe the feature in a sentence or two.',
    question: 'Ask in your own words.',
    feedback: 'Anything you like or would change.',
  }[category]

  return (
    <div className="space-y-5 pb-2">
      <Hero title={info.label} subtitle={info.description} onBack={onBack}>
        <div className="flex items-center gap-2 text-[11.5px] text-white/80">
          <span className="flex h-6 items-center rounded-full bg-white/15 px-2.5 font-semibold">Takes about a minute</span>
          {!online && <span className="flex h-6 items-center rounded-full bg-amber-400/25 px-2.5 font-semibold text-amber-100">Offline · will send later</span>}
        </div>
      </Hero>

      <Tray>
        <div className="space-y-5 p-4">
          <Field label="Subject" required error={errors.subject} count={[formData.subject.length, LIMITS.subject]}>
            <TextInput
              value={formData.subject}
              maxLength={LIMITS.subject}
              invalid={!!errors.subject}
              onChange={v => updateField('subject', v)}
              placeholder={category === 'bug' ? 'e.g. Balance wrong after a transfer' : 'A short title'}
            />
          </Field>
          <Field label={descriptionLabel} required={category !== 'feedback'} hint={descriptionHint} error={errors.description} count={[formData.description.length, LIMITS.description]}>
            <TextArea value={formData.description} maxLength={LIMITS.description} invalid={!!errors.description} rows={4} onChange={v => updateField('description', v)} placeholder="Write here…" />
          </Field>

          {category === 'bug' && (
            <>
              <Field label="Steps to repeat it" required hint="One step per line." error={errors.stepsToReproduce}>
                <TextArea value={formData.stepsToReproduce} maxLength={LIMITS.steps} invalid={!!errors.stepsToReproduce} rows={3} onChange={v => updateField('stepsToReproduce', v)} placeholder={'1. Open Accounts\n2. Tap Transfer\n3. …'} />
              </Field>
              <div className="grid grid-cols-1 gap-4">
                <Field label="What you expected">
                  <TextInput value={formData.expectedBehaviour} maxLength={LIMITS.behaviour} onChange={v => updateField('expectedBehaviour', v)} placeholder="What should have happened?" />
                </Field>
                <Field label="What happened instead">
                  <TextInput value={formData.actualBehaviour} maxLength={LIMITS.behaviour} onChange={v => updateField('actualBehaviour', v)} placeholder="What did you see?" />
                </Field>
              </div>
            </>
          )}

          {category === 'feature_request' && (
            <>
              <Field label="The problem it would solve">
                <TextArea value={formData.problemToSolve} maxLength={LIMITS.problem} rows={3} onChange={v => updateField('problemToSolve', v)} placeholder="What is hard today?" />
              </Field>
              <Field label="How you would like it to work">
                <TextArea value={formData.suggestion} maxLength={LIMITS.suggestion} rows={3} onChange={v => updateField('suggestion', v)} placeholder="Your idea" />
              </Field>
            </>
          )}

          {category === 'feedback' && (
            <Field label="How do you rate PennyFlow?" hint="Optional">
              <div className="flex items-center gap-1" role="radiogroup" aria-label="Rating">
                {[1, 2, 3, 4, 5].map(star => (
                  <button
                    key={star}
                    role="radio"
                    aria-checked={rating === star}
                    aria-label={`${star} star${star > 1 ? 's' : ''}`}
                    onClick={() => { haptic(6); setRating(rating === star ? 0 : star) }}
                    className="flex h-11 w-11 items-center justify-center rounded-xl active:scale-90 transition-transform"
                  >
                    <Star className={cn('h-7 w-7 transition-colors', star <= rating ? 'fill-[#f6c44f] text-[#e2a93b]' : 'text-muted-foreground/35')} strokeWidth={1.6} />
                  </button>
                ))}
                {rating > 0 && <span className="ml-1 text-[12px] font-semibold text-muted-foreground">{['', 'Poor', 'Fair', 'Good', 'Great', 'Excellent'][rating]}</span>}
              </div>
            </Field>
          )}
        </div>
      </Tray>

      <Tray>
        <div className="p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[12px] font-bold text-foreground">Screenshots <span className="font-medium text-muted-foreground">(optional)</span></span>
            <span className="text-[11px] tabular-nums text-muted-foreground">{attachments.length}/{LIMITS.attachments}</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {attachments.map(att => (
              <div key={att.id} className="relative aspect-square overflow-hidden rounded-2xl bg-secondary ring-1 ring-inset ring-border/60">
                {att.thumbnail
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={att.thumbnail} alt={att.name} className="h-full w-full object-cover" />
                  : <span className="flex h-full w-full items-center justify-center text-[10px] text-muted-foreground">{att.name}</span>}
                <button
                  onClick={() => setAttachments(prev => prev.filter(a => a.id !== att.id))}
                  aria-label={`Remove ${att.name}`}
                  className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <span className="absolute inset-x-0 bottom-0 bg-black/55 px-1.5 py-0.5 text-[9px] text-white">{formatFileSize(att.size)}</span>
              </div>
            ))}
            {attachments.length < LIMITS.attachments && (
              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex aspect-square flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-[color-mix(in_srgb,var(--primary)_30%,transparent)] text-primary active:bg-accent/60"
              >
                <ImagePlus className="h-5 w-5" strokeWidth={1.7} />
                <span className="text-[10.5px] font-semibold">Add image</span>
              </button>
            )}
          </div>
          <p className="mt-2.5 text-[10.5px] text-muted-foreground">JPEG, PNG, GIF or WebP · up to 2 MB each.</p>
          <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple onChange={handleFileSelect} className="hidden" />
        </div>
      </Tray>

      <button
        onClick={() => void handleSubmit()}
        disabled={isSubmitting}
        className="pf-cta pf-cta-plus flex min-h-[54px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-[15px] font-bold disabled:opacity-70"
      >
        {isSubmitting ? (
          <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" /> Sending…</>
        ) : (
          <><span>{online ? 'Send report' : 'Save and send later'}</span><ChevronRight className="pf-cta-icon h-4 w-4" /></>
        )}
      </button>
      <p className="flex items-start justify-center gap-1.5 px-2 text-center text-[10.5px] leading-relaxed text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-primary" />
        We add your device type, screen size and app version. Never your money data.
      </p>
    </div>
  )
}

function Field({ label, required, hint, error, count, children }: {
  label: string; required?: boolean; hint?: string; error?: string; count?: [number, number]; children: React.ReactNode
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-[12px] font-bold text-foreground">
          {label}{required && <span className="ml-0.5 text-primary">*</span>}
        </span>
        {count && count[0] > count[1] * 0.8 && (
          <span className="text-[10.5px] tabular-nums text-muted-foreground">{count[0]}/{count[1]}</span>
        )}
      </div>
      {hint && <p className="-mt-1 mb-1.5 text-[11px] text-muted-foreground">{hint}</p>}
      {children}
      {error && <p role="alert" className="mt-1.5 text-[11.5px] font-medium text-destructive">{error}</p>}
    </div>
  )
}

const inputClass = (invalid?: boolean) => cn(
  'w-full rounded-2xl border bg-background px-4 text-[14.5px] text-foreground placeholder:text-muted-foreground/70 transition-shadow focus:outline-none focus:ring-2',
  invalid ? 'border-destructive/50 focus:ring-destructive/25' : 'border-border/70 focus:ring-primary/30',
)

function TextInput({ value, onChange, placeholder, maxLength, invalid }: { value: string; onChange: (v: string) => void; placeholder?: string; maxLength?: number; invalid?: boolean }) {
  return <input value={value} maxLength={maxLength} aria-invalid={invalid} onChange={e => onChange(e.target.value)} placeholder={placeholder} className={cn(inputClass(invalid), 'h-12')} />
}

function TextArea({ value, onChange, placeholder, rows, maxLength, invalid }: { value: string; onChange: (v: string) => void; placeholder?: string; rows?: number; maxLength?: number; invalid?: boolean }) {
  return <textarea value={value} rows={rows} maxLength={maxLength} aria-invalid={invalid} onChange={e => onChange(e.target.value)} placeholder={placeholder} className={cn(inputClass(invalid), 'resize-none py-3 leading-relaxed')} />
}

// ============================================================================
// Success
// ============================================================================

function SuccessView({ ticketId, onNewTicket, onViewHistory }: { ticketId: string; onNewTicket: () => void; onViewHistory: () => void }) {
  const [copied, setCopied] = useState(false)
  const reduce = useReducedMotion()
  const ticket = useLiveQuery(() => db.supportTickets.get(ticketId), [ticketId])
  const queued = ticket?.syncStatus === 'pending'

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(ticketId)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = ticketId
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    setCopied(true)
    haptic(8)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="space-y-5 pb-2 pt-2">
      <BackButton />
      <section className="pf-ink relative overflow-hidden rounded-[28px] px-6 pb-6 pt-8 text-center">
        <span className="pf-ink-glow pointer-events-none absolute left-1/2 top-0 h-48 w-48 -translate-x-1/2 rounded-full" aria-hidden="true" />
        <motion.div
          initial={reduce ? false : { scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', damping: 14, stiffness: 220, delay: 0.1 }}
          className="pf-gold-tile relative mx-auto flex h-16 w-16 items-center justify-center rounded-[20px]"
        >
          <Check className="h-8 w-8" strokeWidth={2.6} />
        </motion.div>
        <h2 className="relative mt-5 text-[22px] font-bold tracking-[-0.02em] text-white">{queued ? 'Saved on this phone' : 'Thanks, we got it'}</h2>
        <p className="relative mx-auto mt-1.5 max-w-[270px] text-[13px] leading-relaxed text-white/70">
          {queued
            ? 'It could not be sent yet. PennyFlow will send it automatically the next time you are online.'
            : 'We read every report and usually reply within 24 hours.'}
        </p>
        <div className="relative mx-auto mt-5 flex max-w-[280px] items-center justify-between gap-2 rounded-2xl bg-white/[0.08] py-2 pl-4 pr-2 ring-1 ring-inset ring-white/12">
          <span className="text-left">
            <span className="block text-[9.5px] font-semibold uppercase tracking-[0.14em] text-white/55">Ticket ID</span>
            <span className="block font-mono text-[16px] font-bold tracking-wider text-[#f6d889]">{ticketId}</span>
          </span>
          <button onClick={() => void handleCopy()} aria-label="Copy ticket ID" className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-white active:scale-95 transition-transform">
            {copied ? <CheckCircle2 className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}
          </button>
        </div>
        {copied && <p className="relative mt-2 text-[11px] font-semibold text-emerald-300">Copied</p>}
      </section>
      <div className="grid grid-cols-2 gap-2">
        <button onClick={onViewHistory} className="min-h-12 rounded-2xl border border-border/70 bg-card text-[13.5px] font-semibold text-foreground active:bg-accent">My reports</button>
        <button onClick={onNewTicket} className="min-h-12 rounded-2xl bg-primary text-[13.5px] font-bold text-primary-foreground active:scale-[0.98] transition-transform">Send another</button>
      </div>
    </div>
  )
}

// ============================================================================
// History
// ============================================================================

function TicketHistory({ onBack, onNew }: { onBack: () => void; onNew: () => void }) {
  const tickets = useLiveQuery(() => db.supportTickets.orderBy('createdAt').reverse().toArray(), [])
  const [openId, setOpenId] = useState<string | null>(null)
  const list = tickets ?? []
  const open = list.filter(t => t.status !== 'resolved' && t.status !== 'closed').length

  return (
    <div className="space-y-5 pb-2">
      <Hero title="My reports" subtitle={list.length ? `${list.length} report${list.length === 1 ? '' : 's'} · ${open} open` : 'Nothing sent yet'} onBack={onBack} />
      {tickets === undefined ? (
        <div className="space-y-2">{[0, 1, 2].map(i => <div key={i} className="skeleton-shimmer h-[76px] rounded-[20px]" />)}</div>
      ) : list.length ? (
        <Tray>
          <ul>
            {list.map((t, i) => {
              const cat = categoryOf(t.category)
              const status = STATUS[t.status] ?? STATUS.open
              const expanded = openId === t.id
              return (
                <li key={t.id} className={cn(i < list.length - 1 && 'border-b border-[color-mix(in_srgb,var(--primary)_9%,var(--border))]')}>
                  <button
                    onClick={() => { setOpenId(expanded ? null : t.id); if (!expanded) void markRepliesSeen(t.id) }}
                    aria-expanded={expanded}
                    className="flex w-full items-center gap-3 px-3.5 py-3 text-left active:bg-accent/60"
                  >
                    <span className="pf-line-tile flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[12px]">
                      <cat.icon className="h-[17px] w-[17px]" strokeWidth={1.7} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[13.5px] font-semibold text-foreground">{t.subject}</span>
                        {unreadReplies(t) > 0 && <span className="h-2 w-2 flex-shrink-0 rounded-full bg-primary" aria-label="New reply" />}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className="font-mono">{t.id}</span>
                        <span aria-hidden="true">·</span>
                        <span>{new Date(t.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
                      </span>
                    </span>
                    <span className="flex flex-shrink-0 flex-col items-end gap-1">
                      {t.syncStatus === 'pending'
                        ? <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">Waiting to send</span>
                        : <span className={cn('rounded-full px-2 py-0.5 text-[10.5px] font-semibold', status.tone)}>{status.label}</span>}
                    </span>
                  </button>
                  <AnimatePresence initial={false}>
                    {expanded && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.25, ease: EASE }}
                        className="overflow-hidden"
                      >
                        <div className="space-y-2 px-3.5 pb-3.5 pl-[60px] text-[12px] leading-relaxed text-muted-foreground">
                          <p className="font-semibold text-foreground">{cat.label}</p>
                          {t.description && <p className="whitespace-pre-wrap">{t.description}</p>}
                          {t.stepsToReproduce && <p className="whitespace-pre-wrap"><span className="font-semibold text-foreground">Steps: </span>{t.stepsToReproduce}</p>}
                          {t.suggestion && <p className="whitespace-pre-wrap"><span className="font-semibold text-foreground">Idea: </span>{t.suggestion}</p>}
                          {typeof t.rating === 'number' && t.rating > 0 && <p>Rating: {'★'.repeat(t.rating)}</p>}
                          {t.attachments?.length ? <p>{t.attachments.length} image{t.attachments.length > 1 ? 's' : ''} attached</p> : null}
                          {(t.messages ?? []).filter(m => m.sender === 'support').map(m => (
                            <div key={m.id} className="mt-2 rounded-2xl rounded-tl-md bg-[color-mix(in_srgb,var(--primary)_8%,var(--card))] px-3.5 py-2.5 ring-1 ring-inset ring-[color-mix(in_srgb,var(--primary)_14%,transparent)]">
                              <p className="mb-1 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-primary">
                                <ShieldCheck className="h-3.5 w-3.5" /> PennyFlow support
                                <span className="font-medium normal-case tracking-normal text-muted-foreground">· {new Date(m.timestamp).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
                              </p>
                              <p className="whitespace-pre-wrap text-[12.5px] text-foreground">{m.message}</p>
                            </div>
                          ))}
                          {!(t.messages ?? []).some(m => m.sender === 'support') && t.syncStatus === 'synced' && (
                            <p className="text-[11px] italic">No reply yet. You will get a notification when we answer.</p>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </li>
              )
            })}
          </ul>
        </Tray>
      ) : (
        <Tray>
          <div className="flex flex-col items-center px-6 py-10 text-center">
            <span className="pf-line-tile flex h-12 w-12 items-center justify-center rounded-2xl"><MessageSquare className="h-5 w-5" strokeWidth={1.7} /></span>
            <p className="mt-3 text-[14px] font-bold text-foreground">No reports yet</p>
            <p className="mt-1 text-[12px] text-muted-foreground">What you send appears here with its status.</p>
            <button onClick={onNew} className="mt-4 min-h-11 rounded-full bg-primary px-5 text-[13px] font-bold text-primary-foreground">Send a report</button>
          </div>
        </Tray>
      )}
    </div>
  )
}

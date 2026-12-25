'use client'

import { InfoTip } from '@/components/ui/info-tip'
import { HeroStars } from '@/components/ui/hero-stars'
import React, { useMemo } from 'react'
import { ArrowLeft, BellOff, ChevronRight, Clock, Copy, FileText, HelpCircle, Mail, MessageSquare, Shield, Trash2 } from 'lucide-react'
import { useAuth } from '@/providers/AuthProvider'
import { useSubscription } from '@/providers/SubscriptionProvider'
import { useToast } from '@/components/ui/toast-notification'
import { APP_NAME, APP_VERSION, SUPPORT_EMAIL, SUPPORT_REPLY_TIME, getDeviceInfo } from '@/lib/app-info'
import { goBack } from '@/lib/navigation'

/**
 * Contact screen: the two ways to reach the team (in-app ticket, email) plus
 * the self-serve pages that answer most questions. The email is pre-filled with
 * non-identifying technical details so the first reply can be useful.
 */
export function ContactUs({ onNavigateToTab }: { onNavigateToTab?: (tab: string) => void } = {}) {
  const { user } = useAuth()
  const { summary } = useSubscription()
  const { showToast } = useToast()

  const details = useMemo(() => {
    const d = getDeviceInfo()
    return [
      `App: ${APP_NAME} ${APP_VERSION} (${d.mode})`,
      `Device: ${d.platform}, screen ${d.screen}`,
      `Language: ${d.language}`,
      `Connection: ${d.online ? 'online' : 'offline'}`,
      `Account: ${user ? 'signed in' : 'guest'}, plan ${summary.planCode}`,
    ].join('\n')
  }, [user, summary.planCode])

  const navigate = (tab: string) => onNavigateToTab?.(tab)

  const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`${APP_NAME} support`)}&body=${encodeURIComponent(
    `Hi ${APP_NAME} team,\n\n(Describe your question or problem here.)\n\n\n--- Details that help us fix it. Please keep. ---\n${details}\n`,
  )}`

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text)
      showToast(done)
    } catch {
      showToast('Could not copy. Select the text and copy it manually.')
    }
  }

  return (
    <div className="-mx-5 -mt-6 min-h-full bg-background">
      <header className="hero-gradient isolate relative overflow-hidden px-5 pb-7 pt-6 text-white">
        <HeroStars />
        <div className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-center gap-3">
          <button onClick={goBack} aria-label="Back" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 transition-colors hover:bg-white/25">
            <ArrowLeft className="h-5 w-5 text-white" />
          </button>
          <div>
            <h1 className="text-[22px] font-bold leading-tight">Contact us</h1>
            <p className="text-[12px] text-white/70">A real person reads every message</p>
          </div>
        </div>
        <div className="relative mt-5 flex items-center gap-3 rounded-2xl bg-white/15 p-3 backdrop-blur">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-white/20">
            <Clock className="h-5 w-5" />
          </span>
          <p className="text-[13px] leading-snug text-white/90">We usually reply {SUPPORT_REPLY_TIME}. Bug reports with screenshots get fixed fastest.</p>
        </div>
      </header>

      <div className="space-y-6 px-4 pb-2 pt-6">
        <section className="space-y-2.5">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Reach us</h2>
          <button
            onClick={() => navigate('support')}
            className="flex w-full items-center gap-3.5 rounded-[20px] border border-primary/20 bg-card p-4 text-left shadow-card active:scale-[0.99]"
          >
            <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <MessageSquare className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-foreground">Message us in the app</span>
              <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">Report a bug or ask a question</span>
            </span>
            <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
          </button>

          <div className="rounded-[20px] border border-border bg-card p-4 shadow-card">
            <div className="flex items-center gap-3.5">
              <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600">
                <Mail className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-foreground">Email</span>
                <span className="mt-0.5 block break-all text-[12.5px] text-muted-foreground">{SUPPORT_EMAIL}</span>
              </span>
            </div>
            <div className="mt-3.5 grid grid-cols-2 gap-2.5">
              <a href={mailto} className="flex h-11 items-center justify-center gap-2 rounded-xl bg-primary text-[13px] font-bold text-primary-foreground active:scale-[0.98]">
                <Mail className="h-4 w-4" /> Write email
              </a>
              <button onClick={() => copy(SUPPORT_EMAIL, 'Email address copied')} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border text-[13px] font-semibold text-foreground active:scale-[0.98]">
                <Copy className="h-4 w-4" /> Copy address
              </button>
            </div>
          </div>
        </section>

        <section className="space-y-2.5">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Try these first</h2>
          <div className="overflow-hidden rounded-[20px] border border-border bg-card shadow-card">
            <LinkRow icon={HelpCircle} label="FAQs" hint="Answers to common questions" onClick={() => navigate('faq')} />
            <LinkRow icon={BellOff} label="Not receiving notifications?" hint="Run a quick check and fix it" onClick={() => navigate('notifhelp')} />
            <LinkRow icon={MessageSquare} label="My earlier messages" hint="See what you have sent us" onClick={() => navigate('support')} last />
          </div>
        </section>

        <section className="space-y-2.5">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Details we attach to emails</h2>
          <div className="rounded-[20px] border border-border bg-card p-4 shadow-card">
            <pre className="whitespace-pre-wrap break-words font-sans text-[12px] leading-relaxed text-muted-foreground">{details}</pre>
            <p className="mt-2 text-[11px] text-muted-foreground">No transactions, balances or personal data are included.</p>
            <button onClick={() => copy(details, 'Details copied')} className="mt-3 flex h-10 items-center gap-2 rounded-xl bg-secondary px-3.5 text-[12.5px] font-semibold text-foreground active:scale-[0.98]">
              <Copy className="h-3.5 w-3.5" /> Copy details
            </button>
          </div>
        </section>

        <section className="space-y-2.5">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">Policies</h2>
          <div className="overflow-hidden rounded-[20px] border border-border bg-card shadow-card">
            <LinkRow icon={Shield} label="Privacy policy" onClick={() => window.location.assign('/privacy')} />
            <LinkRow icon={FileText} label="Terms of service" onClick={() => window.location.assign('/terms')} />
            <LinkRow icon={Trash2} label="Delete my account" onClick={() => window.location.assign('/account-deletion')} last />
          </div>
        </section>
      </div>
    </div>
  )
}

function LinkRow({ icon: Icon, label, hint, onClick, last }: { icon: React.ElementType; label: string; hint?: string; onClick: () => void; last?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`flex min-h-[56px] w-full items-center gap-3.5 px-4 py-3 text-left transition-colors hover:bg-accent/60 active:bg-accent ${last ? '' : 'border-b border-border/70'}`}
    >
      <Icon className="h-[19px] w-[19px] flex-shrink-0 text-primary" strokeWidth={1.8} />
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-medium text-foreground">{label}</span>
        {hint && <span className="mt-0.5 block text-[12px] text-muted-foreground">{hint}</span>}
      </span>
      <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground/70" />
    </button>
  )
}

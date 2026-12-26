'use client'

import { InfoTip } from '@/components/ui/info-tip'
import { HeroStars } from '@/components/ui/hero-stars'
import { haptic } from '@/lib/haptics'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { AnimatePresence, animate, motion, useReducedMotion } from 'framer-motion'
import {
  Activity,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Heart,
  HeartPulse,
  Info,
  PieChart,
  Shield,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Wallet,
  Zap,
} from 'lucide-react'
import { db } from '@/db/schema'
import { getAppConfig } from '@/lib/app-config'
import { HealthTrend } from '@/components/modules/health-trend'
import { loadHealthHistory, recordTodayInStorage, type HealthSnapshot } from '@/lib/health-history'
import { localDateKey } from '@/lib/planned-payment-schedule'
import { cn } from '@/lib/utils'
import { BackButton } from '@/components/ui/back-button'
import {
  FinancialHealthService,
  type FinancialHealthResult,
  type HealthRecommendation,
  type MetricResult,
  type MetricStatus,
} from '@/services/FinancialHealthService'

interface FinancialHealthProps {
  onNavigateToTab?: (tab: string) => void
}

const METRIC_STYLE: Record<string, { icon: React.ElementType; color: string; shortLabel: string }> = {
  savingsRate: { icon: Wallet, color: '#8b5cf6', shortLabel: 'Savings' },
  cashFlowStability: { icon: BarChart3, color: '#06b6d4', shortLabel: 'Cash flow' },
  budgetAdherence: { icon: Target, color: '#6366f1', shortLabel: 'Budgets' },
  emergencyFund: { icon: Shield, color: '#10b981', shortLabel: 'Emergency' },
  debtHealth: { icon: CreditCard, color: '#f43f5e', shortLabel: 'Debt' },
  investmentConsistency: { icon: PieChart, color: '#f59e0b', shortLabel: 'Investing' },
  billDiscipline: { icon: Zap, color: '#ec4899', shortLabel: 'Bills' },
  lendingRecovery: { icon: Heart, color: '#14b8a6', shortLabel: 'Lending' },
}

const STATUS_LABELS: Record<MetricStatus, string> = {
  excellent: 'Excellent',
  good: 'Good',
  fair: 'Fair',
  needs_improvement: 'Needs work',
  poor: 'Needs attention',
  not_configured: 'Not set up',
}

const MILESTONES = [
  { score: 30, label: 'Needs work' },
  { score: 50, label: 'Fair' },
  { score: 70, label: 'Good' },
  { score: 85, label: 'Excellent' },
]


export function FinancialHealthDetail({ onNavigateToTab }: FinancialHealthProps) {
  const transactions = useLiveQuery(() => db.transactions.toArray())
  const lending = useLiveQuery(() => db.lending.toArray())
  const assets = useLiveQuery(() => db.assets.toArray())
  const bills = useLiveQuery(() => db.bills.toArray())
  const budgets = useLiveQuery(() => db.budgets.toArray())
  const goals = useLiveQuery(() => db.goals.toArray())
  const investments = useLiveQuery(() => db.investments.toArray())
  const accounts = useLiveQuery(() => db.accounts.toArray())
  const debts = useLiveQuery(() => db.debts.toArray())

  const health: FinancialHealthResult = useMemo(() => {
    return FinancialHealthService.calculate({
      transactions: Array.isArray(transactions) ? transactions : [],
      lending: Array.isArray(lending) ? lending : [],
      assets: Array.isArray(assets) ? assets : [],
      bills: Array.isArray(bills) ? bills : [],
      budgets: Array.isArray(budgets) ? budgets : [],
      goals: Array.isArray(goals) ? goals : [],
      investments: Array.isArray(investments) ? investments : [],
      accounts: Array.isArray(accounts) ? accounts : [],
      debts: Array.isArray(debts) ? debts : [],
    })
  }, [transactions, lending, assets, bills, budgets, goals, investments, accounts, debts])

  const prefersReducedMotion = useReducedMotion()
  // Save one score snapshot per day so the Plus trend has history to show.
  const dataLoaded = [transactions, lending, assets, bills, budgets, goals, investments, accounts, debts].every(Array.isArray)
  const [history, setHistory] = useState<HealthSnapshot[]>(() => loadHealthHistory())
  useEffect(() => {
    if (!dataLoaded || !health.hasData) return
    const signals: Record<string, number> = {}
    for (const metric of health.metrics) if (metric.available) signals[metric.id] = metric.score
    setHistory(recordTodayInStorage({ date: localDateKey(), score: health.score, signals }))
  }, [dataLoaded, health])
  const signalLabels = useMemo(() => Object.fromEntries(health.metrics.map(m => [m.id, m.label])), [health.metrics])
  const [selectedMetricId, setSelectedMetricId] = useState<string | null>(null)
  const [showAllActions, setShowAllActions] = useState(false)
  const [methodOpen, setMethodOpen] = useState(false)

  const scoreColor = FinancialHealthService.getScoreColor(health.score)
  const scoreLabel = FinancialHealthService.getScoreLabel(health.score)
  const activeMetrics = useMemo(() => health.metrics.filter(metric => metric.available), [health.metrics])
  const weakestMetric = useMemo(
    () => [...activeMetrics].sort((a, b) => a.score - b.score)[0] ?? health.metrics[0],
    [activeMetrics, health.metrics]
  )
  const selectedMetric = health.metrics.find(metric => metric.id === selectedMetricId) ?? weakestMetric
  const selectedRecommendation = selectedMetric
    ? health.allRecommendations.find(recommendation => recommendation.metric === selectedMetric.label)
    : undefined
  const healthySignals = activeMetrics.filter(metric => metric.score >= 70).length
  const attentionSignals = activeMetrics.filter(metric => metric.score < 70).length
  const nextMilestone = MILESTONES.find(milestone => health.score < milestone.score)
  const secondaryRecommendations = health.allRecommendations.slice(1)
  const visibleSecondaryRecommendations = showAllActions
    ? secondaryRecommendations
    : secondaryRecommendations.slice(0, 2)

  const selectMetric = (id: string) => {
    if (id !== selectedMetric?.id) haptic(7)
    setSelectedMetricId(id)
  }

  const navigate = (tab?: string) => {
    if (!tab || !onNavigateToTab) return
    haptic(12)
    onNavigateToTab(tab)
  }

  const toggleMethod = () => {
    haptic(7)
    setMethodOpen(open => !open)
  }

  const toggleActions = () => {
    haptic(7)
    setShowAllActions(show => !show)
  }

  return (
    <div className="-mx-5 -mt-6 min-h-full overflow-x-hidden bg-background pb-2">
      <HealthHero
        health={health}
        scoreColor={scoreColor}
        scoreLabel={scoreLabel}
        activeCount={activeMetrics.length}
        healthyCount={healthySignals}
        attentionCount={attentionSignals}
        nextMilestone={nextMilestone}
        reduceMotion={Boolean(prefersReducedMotion)}
      />

      <motion.main
        initial={prefersReducedMotion ? false : 'hidden'}
        animate="show"
        variants={{
          hidden: {},
          show: { transition: { staggerChildren: prefersReducedMotion ? 0 : 0.08, delayChildren: prefersReducedMotion ? 0 : 0.08 } },
        }}
        className="space-y-7 px-4 pt-6"
      >
        <motion.section variants={rise} aria-label="Score trend">
          <HealthTrend history={history} labels={signalLabels} onUpgrade={() => navigate('billing')} />
        </motion.section>
        <motion.section variants={rise} aria-labelledby="health-plan-title">
          <SectionHeading
            id="health-plan-title"
            eyebrow="Next best move"
            title="Your action plan"
            detail={health.allRecommendations.length ? `${health.allRecommendations.length} prioritised` : 'Looking strong'}
          />

          {health.topRecommendation ? (
            <PriorityAction
              recommendation={health.topRecommendation}
              metric={health.metrics.find(metric => metric.label === health.topRecommendation?.metric)}
              reduceMotion={Boolean(prefersReducedMotion)}
              onAction={navigate}
            />
          ) : (
            <StrongState activeCount={activeMetrics.length} />
          )}

          {secondaryRecommendations.length > 0 && (
            <div className="mt-3 overflow-hidden rounded-[22px] border border-border bg-card shadow-card">
              <AnimatePresence initial={false} mode="popLayout">
                {visibleSecondaryRecommendations.map((recommendation, index) => (
                  <ActionRow
                    key={`${recommendation.metric}-${recommendation.message}`}
                    recommendation={recommendation}
                    index={index + 2}
                    reduceMotion={Boolean(prefersReducedMotion)}
                    onAction={navigate}
                  />
                ))}
              </AnimatePresence>

              {secondaryRecommendations.length > 2 && (
                <button
                  type="button"
                  onClick={toggleActions}
                  className="flex min-h-[48px] w-full items-center justify-center gap-1.5 border-t border-border bg-secondary/25 px-4 text-[12px] font-semibold text-primary"
                  aria-expanded={showAllActions}
                >
                  {showAllActions ? 'Show fewer steps' : `Show ${secondaryRecommendations.length - 2} more step${secondaryRecommendations.length - 2 === 1 ? '' : 's'}`}
                  <motion.span animate={{ rotate: showAllActions ? 180 : 0 }} transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}>
                    <ChevronDown className="h-4 w-4" />
                  </motion.span>
                </button>
              )}
            </div>
          )}
        </motion.section>

        <motion.section variants={rise} aria-labelledby="health-signals-title">
          <div className="mb-4 flex items-start justify-between gap-3 px-0.5">
            <div className="min-w-0">
              <p className="text-[9.5px] font-extrabold uppercase tracking-[0.16em] text-primary">Score breakdown</p>
              <h2 id="health-signals-title" className="mt-0.5 text-[18px] font-bold tracking-tight text-foreground">Explore your signals</h2>
              <p className="mt-1 text-[11.5px] text-muted-foreground">Tap any signal to see what drives its score.</p>
            </div>
            <span className="mt-1 flex flex-shrink-0 items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1.5 text-[10px] font-semibold text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-positive" />
              {activeMetrics.length}/{health.metrics.length} active
            </span>
          </div>

          <div
            className="relative overflow-hidden rounded-[28px] border border-[#dcd6f3] p-2.5 dark:border-white/10"
            style={{
              background: 'linear-gradient(155deg, color-mix(in srgb, var(--card) 92%, var(--primary) 8%) 0%, color-mix(in srgb, var(--secondary) 58%, var(--card)) 100%)',
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,.55), 0 2px 4px rgba(36,26,82,.08), 0 18px 40px -20px rgba(76,63,214,.38)',
            }}
          >
            <span aria-hidden className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#f6d889]/70 to-transparent" />
            <span aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-40 w-40 rounded-full bg-primary/10 blur-3xl" />
            <span aria-hidden className="pointer-events-none absolute -bottom-20 -left-16 h-40 w-40 rounded-full bg-amber-300/[0.07] blur-3xl" />

            <div className="relative grid grid-cols-4 gap-2" role="group" aria-label="Financial health signals">
              {health.metrics.map((metric, index) => (
                <MetricSelector
                  key={metric.id}
                  metric={metric}
                  selected={selectedMetric?.id === metric.id}
                  index={index}
                  reduceMotion={Boolean(prefersReducedMotion)}
                  onSelect={() => selectMetric(metric.id)}
                />
              ))}
            </div>

            <div
              className="relative mt-2.5 overflow-hidden rounded-[24px] border border-[#dcd6f3] dark:border-white/10"
              style={{
                background: 'linear-gradient(180deg, var(--card) 0%, color-mix(in srgb, var(--secondary) 42%, var(--card)) 100%)',
                boxShadow: 'inset 0 1px 0 rgba(255,255,255,.62), 0 12px 28px -18px rgba(76,63,214,.34)',
              }}
            >
              <AnimatePresence mode="wait" initial={false}>
                {selectedMetric && (
                  <MetricDetail
                    key={selectedMetric.id}
                    metric={selectedMetric}
                    recommendation={selectedRecommendation}
                    reduceMotion={Boolean(prefersReducedMotion)}
                    onAction={onNavigateToTab ? navigate : undefined}
                  />
                )}
              </AnimatePresence>
            </div>
          </div>
        </motion.section>

        <motion.section variants={rise} className="overflow-hidden rounded-[24px] border border-border bg-card shadow-card">
          <button
            type="button"
            onClick={toggleMethod}
            className="flex min-h-[72px] w-full items-center gap-3 px-4 text-left"
            aria-expanded={methodOpen}
            aria-controls="health-score-method"
          >
            <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[15px] bg-primary/10 text-primary">
              <Info className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-bold text-foreground">How your score is built</span>
              <span className="mt-0.5 block text-[11.5px] text-muted-foreground">Weighted from active signals only</span>
            </span>
            <motion.span
              animate={{ rotate: methodOpen ? 180 : 0 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.22 }}
              className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground"
            >
              <ChevronDown className="h-4 w-4" />
            </motion.span>
          </button>

          <AnimatePresence initial={false}>
            {methodOpen && (
              <motion.div
                id="health-score-method"
                initial={prefersReducedMotion ? { opacity: 1 } : { height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={prefersReducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                transition={{ duration: prefersReducedMotion ? 0 : 0.28, ease: [0.32, 0.72, 0, 1] }}
                className="overflow-hidden"
              >
                <div className="border-t border-border px-4 pb-4 pt-4">
                  <p className="flex items-center gap-1 text-[12px] leading-relaxed text-muted-foreground">
                    Each signal is scored 0 to 100, then weighted
                    <InfoTip title="How the score works">
                      PennyFlow scores each part of your financial behaviour from 0 to 100, then combines the active signals using the weights below. Missing categories receive no weight, so they do not reduce your score.
                    </InfoTip>
                  </p>

                  <div className="mt-4 space-y-3">
                    {health.metrics.filter(metric => metric.available).map((metric, index) => {
                      const style = getMetricStyle(metric.id)
                      return (
                        <div key={metric.id}>
                          <div className="mb-1.5 flex items-center justify-between gap-3">
                            <span className="truncate text-[11.5px] font-medium text-foreground">{metric.label}</span>
                            <span className="flex-shrink-0 text-[11px] font-bold tabular-nums text-muted-foreground">
                              {Math.round(metric.effectiveWeight)}%
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                            <motion.div
                              initial={{ width: 0 }}
                              animate={{ width: `${metric.effectiveWeight}%` }}
                              transition={{ duration: prefersReducedMotion ? 0 : 0.65, delay: prefersReducedMotion ? 0 : index * 0.04 }}
                              className="h-full rounded-full"
                              style={{ backgroundColor: style.color }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  <div className="mt-4 flex items-start gap-2.5 rounded-2xl bg-secondary/60 px-3 py-3">
                    <Shield className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Calculated on this device and refreshed automatically.
                    </p>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.section>
      </motion.main>
    </div>
  )
}

const rise = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.42, ease: [0.32, 0.72, 0, 1] } },
}

function HealthHero({
  health,
  scoreColor,
  scoreLabel,
  activeCount,
  healthyCount,
  attentionCount,
  nextMilestone,
  reduceMotion,
}: {
  health: FinancialHealthResult
  scoreColor: string
  scoreLabel: string
  activeCount: number
  healthyCount: number
  attentionCount: number
  nextMilestone?: { score: number; label: string }
  reduceMotion: boolean
}) {
  const trend = {
    improving: { icon: TrendingUp, label: 'Improving', color: '#86efac' },
    declining: { icon: TrendingDown, label: 'Needs attention', color: '#fda4af' },
    stable: { icon: Activity, label: 'Holding steady', color: '#fde68a' },
  }[health.trend]
  const TrendIcon = trend.icon
  const updatedAt = new Date(health.lastCalculated).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

  return (
    <header className="hero-gradient isolate relative overflow-hidden rounded-b-[34px] px-5 pb-7 pt-6 text-white shadow-elevated">
      <HeroStars />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.14]"
        style={{
          backgroundImage: 'radial-gradient(circle at 1px 1px, rgba(255,255,255,.55) 1px, transparent 0)',
          backgroundSize: '22px 22px',
          maskImage: 'linear-gradient(to bottom, black, transparent 76%)',
          WebkitMaskImage: 'linear-gradient(to bottom, black, transparent 76%)',
        }}
      />
      <motion.div
        aria-hidden
        className="pointer-events-none absolute -right-20 top-16 h-64 w-64 rounded-full bg-fuchsia-300/25 blur-3xl"
        animate={reduceMotion ? undefined : { scale: [1, 1.12, 1], opacity: [0.24, 0.42, 0.24] }}
        transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.div
        aria-hidden
        className="pointer-events-none absolute -left-24 -top-24 h-56 w-56 rounded-full bg-cyan-300/20 blur-3xl"
        animate={reduceMotion ? undefined : { scale: [1.08, 0.96, 1.08], opacity: [0.2, 0.34, 0.2] }}
        transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
      />

      <motion.div
        initial={reduceMotion ? false : { opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42 }}
        className="relative flex items-center gap-3"
      >
        <BackButton variant="hero" />
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[15px] bg-white/15 ring-1 ring-white/20 backdrop-blur-md">
          <HeartPulse className="h-5 w-5" strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-[21px] font-bold tracking-tight">Financial health</h1>
          <p className="text-[11.5px] text-white/65">Your complete money wellness score</p>
        </div>
      </motion.div>

      <div className="relative mt-4 flex flex-col items-center">
        <ScoreOrb
          score={health.score}
          hasData={health.hasData}
          scoreColor={scoreColor}
          scoreLabel={scoreLabel}
          reduceMotion={reduceMotion}
        />

        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: reduceMotion ? 0 : 0.55, duration: 0.35 }}
          className="-mt-1 flex items-center gap-2 rounded-full bg-[#17122f]/45 px-3 py-1.5 text-[10.5px] font-semibold ring-1 ring-white/15 backdrop-blur-xl"
        >
          <TrendIcon className="h-3.5 w-3.5" style={{ color: trend.color }} />
          <span>{trend.label} this month</span>
          <span className="h-3 w-px bg-white/20" />
          <span className="text-white/60">Updated {updatedAt}</span>
        </motion.div>

        <motion.p
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: reduceMotion ? 0 : 0.68 }}
          className="mt-3 max-w-[280px] text-center text-[11.5px] leading-relaxed text-white/70"
        >
          {activeCount > 0
            ? `${healthyCount} of ${activeCount} active signal${activeCount === 1 ? '' : 's'} ${healthyCount === 1 ? 'is' : 'are'} scoring 70 or above.`
            : 'Add financial activity to begin measuring your score.'}
        </motion.p>
      </div>

      <motion.div
        initial={reduceMotion ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: reduceMotion ? 0 : 0.75, duration: 0.4 }}
        className="relative mt-5 grid grid-cols-3 gap-2 overflow-hidden rounded-[26px] p-2 ring-1 ring-white/20 backdrop-blur-2xl shadow-[inset_0_1px_0_rgba(255,255,255,.16),0_16px_34px_rgba(12,8,42,.22)]"
        style={{ background: 'linear-gradient(145deg, rgba(16,12,42,.28) 0%, rgba(255,255,255,.10) 100%)' }}
      >
        <span aria-hidden className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent" />
        <span aria-hidden className="pointer-events-none absolute -top-12 left-1/2 h-20 w-40 -translate-x-1/2 rounded-full bg-white/10 blur-2xl" />
        <HeroStat label="Active" value={`${activeCount}/8`} hint="measured" />
        <HeroStat
          label="Focus"
          value={attentionCount ? String(attentionCount) : 'Clear'}
          hint={attentionCount ? 'below good' : 'all on track'}
          tone={attentionCount ? 'warm' : 'good'}
        />
        <HeroStat
          label="Next level"
          value={nextMilestone ? `+${nextMilestone.score - health.score}` : 'Top tier'}
          hint={nextMilestone ? `to ${nextMilestone.label}` : 'highest range'}
          tone={nextMilestone ? 'brand' : 'good'}
        />
      </motion.div>
    </header>
  )
}

function ScoreOrb({
  score,
  hasData,
  scoreColor,
  scoreLabel,
  reduceMotion,
}: {
  score: number
  hasData: boolean
  scoreColor: string
  scoreLabel: string
  reduceMotion: boolean
}) {
  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, scale: 0.84 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: 'spring', stiffness: 180, damping: 20, delay: reduceMotion ? 0 : 0.12 }}
      className="relative h-[224px] w-[224px]"
      role="img"
      aria-label={hasData ? `Financial health score ${score} out of 100, ${scoreLabel}` : 'Financial health score not available'}
    >
      <motion.div
        aria-hidden
        className="absolute inset-5 rounded-full opacity-40 blur-2xl"
        style={{ backgroundColor: scoreColor }}
        animate={reduceMotion ? undefined : { scale: [0.92, 1.08, 0.92], opacity: [0.25, 0.42, 0.25] }}
        transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut' }}
      />
      <svg viewBox="0 0 200 200" className="relative h-full w-full overflow-visible" aria-hidden>
        <defs>
          <linearGradient id="financial-health-ring" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor={scoreColor} />
          </linearGradient>
          <filter id="financial-health-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <motion.g
          style={{ transformOrigin: '100px 100px' }}
          animate={reduceMotion ? undefined : { rotate: 360 }}
          transition={{ duration: 28, repeat: Infinity, ease: 'linear' }}
        >
          <circle cx="100" cy="100" r="96" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="1.5" strokeDasharray="2 10" />
        </motion.g>
        <circle cx="100" cy="100" r="85" fill="rgba(15,10,40,.22)" stroke="rgba(255,255,255,.13)" strokeWidth="1" />
        <circle cx="100" cy="100" r="76" fill="none" stroke="rgba(255,255,255,.13)" strokeWidth="13" />
        <motion.circle
          cx="100"
          cy="100"
          r="76"
          pathLength="100"
          fill="none"
          stroke="url(#financial-health-ring)"
          strokeWidth="13"
          strokeLinecap="round"
          strokeDasharray="100"
          initial={{ strokeDashoffset: 100 }}
          animate={{ strokeDashoffset: hasData ? 100 - score : 100 }}
          transition={{ duration: reduceMotion ? 0 : 1.3, delay: reduceMotion ? 0 : 0.24, ease: [0.22, 1, 0.36, 1] }}
          transform="rotate(-90 100 100)"
          filter="url(#financial-health-glow)"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="flex items-end leading-none">
          {hasData ? (
            <AnimatedScore value={score} reduceMotion={reduceMotion} />
          ) : (
            <span className="text-[56px] font-black tracking-[-0.06em]">—</span>
          )}
          <span className="mb-2 ml-1 text-[11px] font-semibold text-white/50">/100</span>
        </div>
        <div className="mt-1 flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 ring-1 ring-white/10">
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: scoreColor }} />
          <span className="text-[10.5px] font-bold">{hasData ? scoreLabel : 'No data yet'}</span>
        </div>
      </div>
    </motion.div>
  )
}

function AnimatedScore({ value, reduceMotion }: { value: number; reduceMotion: boolean }) {
  if (reduceMotion) {
    return <span className="text-[58px] font-black tabular-nums tracking-[-0.065em]">{value}</span>
  }
  return <CountingScore value={value} />
}

function CountingScore({ value }: { value: number }) {
  const previousValue = useRef(0)
  const [displayValue, setDisplayValue] = useState(0)

  useEffect(() => {
    const controls = animate(previousValue.current, value, {
      duration: 1.05,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: latest => setDisplayValue(Math.round(latest)),
    })
    previousValue.current = value
    return () => controls.stop()
  }, [value])

  return <span className="text-[58px] font-black tabular-nums tracking-[-0.065em]">{displayValue}</span>
}

function HeroStat({
  label,
  value,
  hint,
  tone = 'brand',
}: {
  label: string
  value: string
  hint: string
  tone?: 'brand' | 'good' | 'warm'
}) {
  const accentColor = tone === 'good' ? '#86efac' : tone === 'warm' ? '#fde68a' : '#c4b5fd'
  const valueColor = tone === 'good' ? '#86efac' : tone === 'warm' ? '#fde68a' : '#ffffff'

  return (
    <div className="relative z-10 flex min-h-[96px] min-w-0 flex-col items-center justify-center rounded-[18px] border border-white/10 bg-white/[0.065] px-2 py-3 text-center shadow-[inset_0_1px_0_rgba(255,255,255,.08)]">
      <span className="flex items-center justify-center gap-1.5 text-[10px] font-semibold tracking-[0.01em] text-white/65">
        <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full" style={{ backgroundColor: accentColor, boxShadow: `0 0 8px ${accentColor}80` }} />
        {label}
      </span>
      <span
        className="mt-2 max-w-full truncate text-[21px] font-black leading-none tabular-nums tracking-tight"
        style={{ color: valueColor }}
      >
        {value}
      </span>
      <span className="mt-1.5 max-w-full truncate text-[9.5px] font-medium text-white/50">{hint}</span>
    </div>
  )
}

function SectionHeading({ id, eyebrow, title, detail }: { id: string; eyebrow: string; title: string; detail: string }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3 px-0.5">
      <div className="min-w-0">
        <p className="text-[9.5px] font-extrabold uppercase tracking-[0.16em] text-primary">{eyebrow}</p>
        <h2 id={id} className="mt-0.5 text-[18px] font-bold tracking-tight text-foreground">{title}</h2>
      </div>
      <span className="mb-0.5 flex-shrink-0 rounded-full bg-secondary px-2.5 py-1 text-[10px] font-semibold text-muted-foreground">
        {detail}
      </span>
    </div>
  )
}

function PriorityAction({
  recommendation,
  metric,
  reduceMotion,
  onAction,
}: {
  recommendation: HealthRecommendation
  metric?: MetricResult
  reduceMotion: boolean
  onAction: (tab?: string) => void
}) {
  const accent = metric ? getMetricStyle(metric.id).color : '#6d5efc'

  return (
    <motion.article
      className="relative overflow-hidden rounded-[26px] border border-primary/20 bg-card p-4 shadow-card"
    >
      <div className="pointer-events-none absolute -right-14 -top-16 h-40 w-40 rounded-full bg-primary/10 blur-3xl" />
      <div className="relative flex items-start gap-3">
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[15px] bg-primary text-white shadow-[0_8px_22px_rgba(109,94,252,.28)]">
          <Sparkles className="h-[19px] w-[19px]" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-primary">Start here</p>
            {metric?.available && (
              <span className="flex-shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums" style={{ backgroundColor: `${accent}17`, color: accent }}>
                {metric.score}/100
              </span>
            )}
          </div>
          <h3 className="mt-0.5 text-[14px] font-bold text-foreground">{recommendation.metric}</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">{recommendation.message}</p>
        </div>
      </div>

      {recommendation.targetTab && (
        <motion.button
          type="button"
          whileTap={reduceMotion ? undefined : { scale: 0.985 }}
          onClick={() => onAction(recommendation.targetTab)}
          className="relative mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 overflow-hidden rounded-[16px] bg-primary px-4 text-[12.5px] font-bold text-primary-foreground shadow-[0_8px_20px_rgba(109,94,252,.24)]"
        >
          {!reduceMotion && (
            <motion.span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 skew-x-[-20deg] bg-gradient-to-r from-transparent via-white/25 to-transparent"
              animate={{ x: ['0%', '430%'] }}
              transition={{ duration: 2.4, repeat: Infinity, repeatDelay: 2.6, ease: 'easeInOut' }}
            />
          )}
          <span className="relative">{recommendation.actionLabel}</span>
          <ArrowRight className="relative h-4 w-4" />
        </motion.button>
      )}
    </motion.article>
  )
}

function StrongState({ activeCount }: { activeCount: number }) {
  return (
    <div className="overflow-hidden rounded-[26px] border border-emerald-500/20 bg-card p-4 shadow-card">
      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[15px] bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="h-5 w-5" />
        </span>
        <div>
          <h3 className="text-[14px] font-bold text-foreground">Your active signals are in a strong range</h3>
          <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
            {activeCount} active signal{activeCount === 1 ? '' : 's'} currently need no recommended action. Keep tracking to maintain the picture.
          </p>
        </div>
      </div>
    </div>
  )
}

function ActionRow({
  recommendation,
  index,
  reduceMotion,
  onAction,
}: {
  recommendation: HealthRecommendation
  index: number
  reduceMotion: boolean
  onAction: (tab?: string) => void
}) {
  return (
    <motion.div
      layout={!reduceMotion}
      initial={reduceMotion ? false : { opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.24 }}
      className="overflow-hidden border-b border-border last:border-b-0"
    >
      <button
        type="button"
        onClick={() => onAction(recommendation.targetTab)}
        disabled={!recommendation.targetTab}
        className="flex min-h-[76px] w-full items-center gap-3 px-4 py-3 text-left disabled:cursor-default"
      >
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-secondary text-[10px] font-extrabold tabular-nums text-primary">
          {String(index).padStart(2, '0')}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] font-bold text-foreground">{recommendation.metric}</span>
          <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">{recommendation.message}</span>
          {recommendation.targetTab && (
            <span className="mt-1 block text-[10.5px] font-semibold text-primary">{recommendation.actionLabel}</span>
          )}
        </span>
        {recommendation.targetTab && (
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ChevronRight className="h-4 w-4" />
          </span>
        )}
      </button>
    </motion.div>
  )
}

function MetricSelector({
  metric,
  selected,
  index,
  reduceMotion,
  onSelect,
}: {
  metric: MetricResult
  selected: boolean
  index: number
  reduceMotion: boolean
  onSelect: () => void
}) {
  const style = getMetricStyle(metric.id)
  const Icon = style.icon
  const statusColor = FinancialHealthService.getStatusColor(metric.status)
  const cardSurface = selected
    ? {
        background: 'linear-gradient(145deg, #9587ff 0%, #715ffc 44%, #4c36c7 100%)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,.38), inset 0 -1px 0 rgba(37,22,105,.28), 0 0 0 1px rgba(248,211,118,.28), 0 14px 28px -12px rgba(109,94,252,.68)',
      }
    : {
        background: 'linear-gradient(180deg, var(--card) 0%, color-mix(in srgb, var(--secondary) 38%, var(--card)) 100%)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,.42), 0 1px 2px rgba(36,26,82,.06), 0 10px 20px -14px rgba(76,63,214,.28)',
      }

  return (
    <motion.button
      type="button"
      aria-pressed={selected}
      aria-label={`${metric.label}, ${metric.available ? `score ${metric.score} out of 100` : 'not set up'}`}
      onClick={onSelect}
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: metric.available ? 1 : 0.68, y: 0 }}
      transition={{ delay: reduceMotion ? 0 : index * 0.03 }}
      whileTap={reduceMotion ? undefined : { scale: 0.96 }}
      className={cn(
        'relative flex h-[102px] min-w-0 flex-col items-start overflow-hidden rounded-[19px] border px-2 py-2.5 pb-4 text-left',
        selected ? 'border-[#f6d889]/35 text-white' : 'border-border/90 text-foreground'
      )}
      style={cardSurface}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -right-7 -top-7 h-20 w-20 rounded-full opacity-25 blur-2xl"
        style={{ backgroundColor: selected ? '#ffffff' : style.color }}
      />
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-x-3 top-0 h-px bg-gradient-to-r from-transparent to-transparent',
          selected ? 'via-[#fff2b7]/80' : 'via-white/70 dark:via-white/15'
        )}
      />
      {selected && !reduceMotion && (
        <motion.span
          aria-hidden
          className="pointer-events-none absolute -left-8 inset-y-0 w-5 bg-gradient-to-r from-transparent via-white/16 to-transparent blur-[1px]"
          animate={{ x: [0, 125] }}
          transition={{ duration: 1.35, repeat: Infinity, repeatDelay: 2.8, ease: 'easeInOut' }}
        />
      )}

      <motion.span
        className="relative flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[11px] border"
        animate={{ scale: selected && !reduceMotion ? 1.06 : 1 }}
        transition={{ type: 'spring', stiffness: 360, damping: 24 }}
        style={selected
          ? {
              background: 'linear-gradient(145deg, rgba(255,255,255,.26), rgba(255,255,255,.11))',
              color: '#ffffff',
              borderColor: 'rgba(255,255,255,.22)',
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,.3), 0 6px 14px rgba(35,20,110,.24)',
            }
          : {
              background: `linear-gradient(145deg, ${style.color}24, ${style.color}0d)`,
              color: style.color,
              borderColor: `${style.color}20`,
              boxShadow: `inset 0 1px 0 rgba(255,255,255,.28), 0 5px 12px ${style.color}12`,
            }}
      >
        <Icon className="h-4 w-4" strokeWidth={2.25} />
      </motion.span>

      <span
        className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full ring-2 ring-current/10"
        style={{ backgroundColor: statusColor, boxShadow: `0 0 8px ${statusColor}90` }}
      />

      <span className={cn('relative mt-1.5 max-w-full truncate text-[9.5px] font-semibold leading-tight', selected ? 'text-white/[0.78]' : 'text-muted-foreground')}>
        {style.shortLabel}
      </span>
      <span className="relative mt-auto truncate text-[19px] font-black leading-none tabular-nums tracking-tight">
        {metric.available ? metric.score : '—'}
      </span>

      <span className={cn('absolute inset-x-2.5 bottom-2 h-[3px] overflow-hidden rounded-full', selected ? 'bg-white/15' : 'bg-foreground/[0.07]')}>
        <motion.span
          className="block h-full rounded-full"
          initial={{ width: 0 }}
          animate={{ width: metric.available ? `${metric.score}%` : '0%' }}
          transition={{ duration: reduceMotion ? 0 : 0.62, delay: reduceMotion ? 0 : index * 0.025, ease: [0.22, 1, 0.36, 1] }}
          style={{
            background: selected ? 'linear-gradient(90deg, #fff7d6 0%, #f6c85f 100%)' : statusColor,
            boxShadow: selected ? '0 0 8px rgba(246,200,95,.55)' : `0 0 7px ${statusColor}65`,
          }}
        />
      </span>
    </motion.button>
  )
}

function MetricDetail({
  metric,
  recommendation,
  reduceMotion,
  onAction,
}: {
  metric: MetricResult
  recommendation?: HealthRecommendation
  reduceMotion: boolean
  onAction?: (tab?: string) => void
}) {
  const style = getMetricStyle(metric.id)
  const Icon = style.icon
  const statusColor = FinancialHealthService.getStatusColor(metric.status)
  const scoreImpact = metric.score * metric.effectiveWeight / 100
  const formattedImpact = Number.isInteger(scoreImpact) ? String(scoreImpact) : scoreImpact.toFixed(1)
  const target = metric.score < 70
    ? { score: 70, label: 'Good' }
    : metric.score < 85
      ? { score: 85, label: 'Excellent' }
      : { score: 100, label: 'Top range' }
  const currentPosition = Math.min(98, Math.max(2, metric.score))

  return (
    <motion.article
      initial={reduceMotion ? { opacity: 1 } : { opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -16 }}
      transition={{ duration: reduceMotion ? 0 : 0.24, ease: [0.32, 0.72, 0, 1] }}
      className="p-4"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-[16px]" style={{ backgroundColor: `${style.color}18`, color: style.color }}>
          <Icon className="h-5 w-5" strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[14px] font-bold leading-snug text-foreground">{metric.label}</p>
              <StatusPill status={metric.status} color={statusColor} />
            </div>
            <div className="flex flex-shrink-0 items-baseline gap-0.5">
              <span className="text-[28px] font-black tabular-nums tracking-tight text-foreground">{metric.available ? metric.score : '—'}</span>
              {metric.available && <span className="text-[10px] font-semibold text-muted-foreground">/100</span>}
            </div>
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">{metric.explanation}</p>
        </div>
      </div>

      {metric.available ? (
        <>
          <div className="mt-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[10.5px] font-semibold text-muted-foreground">Score position</span>
              <span className="flex items-center gap-1 text-[10px] font-semibold text-foreground">
                <Target className="h-3 w-3 text-primary" />
                {metric.score >= 85 ? 'Excellent range' : `${target.label} starts at ${target.score}`}
              </span>
            </div>
            <div
              className="relative mt-2.5 h-2 rounded-full bg-secondary"
              role="progressbar"
              aria-label={`${metric.label} score`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={metric.score}
            >
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${metric.score}%` }}
                transition={{ duration: reduceMotion ? 0 : 0.72, ease: [0.22, 1, 0.36, 1] }}
                className="relative h-full rounded-full"
                style={{ backgroundColor: statusColor }}
              >
                <span className="absolute inset-y-0 right-0 w-5 bg-gradient-to-r from-transparent to-white/45" />
              </motion.div>
              {metric.score < 85 && (
                <span
                  aria-hidden
                  className="absolute -top-1 h-4 w-px bg-foreground/25"
                  style={{ left: `${target.score}%` }}
                />
              )}
              <motion.span
                aria-hidden
                initial={reduceMotion ? false : { left: '2%' }}
                animate={{ left: `${currentPosition}%` }}
                transition={{ duration: reduceMotion ? 0 : 0.72, ease: [0.22, 1, 0.36, 1] }}
                className="absolute -top-1 h-4 w-4 -translate-x-1/2 rounded-full border-[3px] border-card shadow-[0_2px_8px_rgba(0,0,0,.22)]"
                style={{ backgroundColor: statusColor }}
              />
            </div>
          </div>

          <div className="mt-4 grid grid-cols-3 divide-x divide-border rounded-[18px] bg-secondary/55 py-3">
            <MetricFact label="Weight" value={`${Math.round(metric.effectiveWeight)}%`} />
            <MetricFact label="Score impact" value={`${formattedImpact} pts`} />
            <MetricFact label="To excellent" value={metric.score >= 85 ? 'Reached' : `${85 - metric.score} pts`} />
          </div>
        </>
      ) : (
        <div className="mt-4 rounded-[16px] border border-dashed border-border bg-secondary/35 px-3 py-3 text-[11px] leading-relaxed text-muted-foreground">
          This signal will join your score automatically once PennyFlow has enough related data.
        </div>
      )}

      {recommendation?.targetTab && onAction && (
        <motion.button
          type="button"
          whileTap={reduceMotion ? undefined : { scale: 0.985 }}
          onClick={() => onAction(recommendation.targetTab)}
          className="mt-3 flex min-h-[50px] w-full items-center gap-3 rounded-[17px] border border-primary/15 bg-primary/[0.07] px-3 text-left"
        >
          <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[11px] bg-primary/[0.12] text-primary">
            <Sparkles className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[9.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Recommended next</span>
            <span className="mt-0.5 block truncate text-[12px] font-bold text-foreground">{recommendation.actionLabel}</span>
          </span>
          <ArrowRight className="h-4 w-4 flex-shrink-0 text-primary" />
        </motion.button>
      )}
    </motion.article>
  )
}

function MetricFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col items-center px-2 text-center">
      <span className="text-[9.5px] font-medium text-muted-foreground">{label}</span>
      <span className="mt-0.5 text-[12px] font-extrabold tabular-nums text-foreground">{value}</span>
    </div>
  )
}

function StatusPill({ status, color }: { status: MetricStatus; color: string }) {
  return (
    <span className="mt-1.5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[9.5px] font-bold" style={{ backgroundColor: `${color}14`, color }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
      {STATUS_LABELS[status]}
    </span>
  )
}

function getMetricStyle(metricId: string) {
  return METRIC_STYLE[metricId] ?? { icon: Activity, color: '#6d5efc', shortLabel: 'Signal' }
}

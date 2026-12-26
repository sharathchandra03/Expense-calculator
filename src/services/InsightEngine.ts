/**
 * InsightEngine: on-device analysis of the user's own money data.
 *
 * Every insight is derived from real records and compared against the user's
 * OWN history (the last few complete months), never against generic averages.
 * Thresholds keep noise out: an insight only appears when the difference is
 * both large in percent and meaningful in rupees.
 *
 * Spending analysis excludes money that isn't consumption: transfers between
 * own accounts, money lent/borrowed, and debt movements.
 */
import type { Account, Bill, Budget, Goal, Lending, PlannedPayment, Subscription, Transaction } from '@/db/schema'
import { BudgetManagementService } from '@/services/BudgetManagementService'
import { formatCurrency } from '@/lib/utils'
import { isConsumption, isEarnedIncome } from '@/services/LedgerAccountingService'

export type InsightKind = 'alert' | 'opportunity' | 'pattern' | 'win'

export interface InsightAction {
  label: string
  tab: string
}

export interface RichInsight {
  id: string
  kind: InsightKind
  /** Legacy fields kept for older callers. */
  type: 'spike' | 'trend' | 'unusual' | 'suggestion' | 'positive'
  severity: 'info' | 'warning' | 'positive'
  title: string
  message: string
  /** Concrete next step. */
  recommendation?: string
  /** Headline number shown as a pill, e.g. "+64%" or "₹12,400/yr". */
  metric?: string
  /** 0–100; higher shows first. */
  priority: number
  category?: string
  amount?: number
  action?: InsightAction
  /** Which of the user's own data this finding was read from, e.g. "Labels". */
  basis?: string
}

export interface InsightInput {
  transactions: Transaction[]
  budgets?: Budget[]
  accounts?: Account[]
  bills?: Bill[]
  subscriptions?: Subscription[]
  goals?: Goal[]
  lending?: Lending[]
  plannedPayments?: PlannedPayment[]
  now?: Date
}

export interface InsightReport {
  insights: RichInsight[]
  /** Facts about the analysis itself, for the "based on…" line. */
  meta: {
    transactionsAnalysed: number
    monthsOfHistory: number
    baselineMonths: number
    monthToDateSpend: number
    projectedMonthSpend: number | null
    usualMonthSpend: number | null
    savingsRate: number | null
    topCategory: { name: string; share: number } | null
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

// Whole-word matches only (so "Coffee" isn't mistaken for a "fee").
const FIXED_RE = /\b(rent|emi|loans?|insurance|utilit\w*|bills?|subscriptions?|education|fees?|tuition|mortgage|tax(es)?)\b/i

const isSpend = isConsumption
const isIncome = isEarnedIncome
const isFixedCategory = (c: string) => FIXED_RE.test(c)

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const monthKey = (date: string) => date.slice(0, 7)
const dayOf = (date: string) => Number(date.slice(8, 10))
const parse = (date: string) => new Date(date + 'T00:00:00')
const daysBetween = (a: string, b: string) => Math.round((parse(b).getTime() - parse(a).getTime()) / 86_400_000)
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)
const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const pct = (x: number) => `${x >= 0 ? '+' : ''}${Math.round(x)}%`
const money = (x: number) => formatCurrency(Math.round(x)).replace(/\.00$/, '')

/** "Swiggy Order #1234" → "swiggy order". Groups the same merchant/payee. */
function merchantKey(t: Transaction): string {
  const raw = (t.description || '').toLowerCase()
  const cleaned = raw
    .replace(/[#*]?\d[\d\s\-/:.]*/g, ' ')
    .replace(/[^a-z\s&]/g, ' ')
    .replace(/\b(upi|imps|neft|payment|paid|to|for|via|txn|ref|order)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.length >= 3 ? cleaned : ''
}
const titleCase = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase())

function monthsBack(now: Date, n: number): string[] {
  const out: string[] = []
  for (let i = 1; i <= n; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

export class InsightEngine {
  static analyse(input: InsightInput): InsightReport {
    const now = input.now ?? new Date()
    const today = ymd(now)
    const tx = input.transactions.filter(t => t.date && t.date <= today)
    const spend = tx.filter(isSpend)
    const income = tx.filter(isIncome)
    const out: RichInsight[] = []

    const curMonth = today.slice(0, 7)
    const dayNow = now.getDate()
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
    const daysLeft = daysInMonth - dayNow

    const firstDate = tx.reduce((m, t) => (t.date < m ? t.date : m), today)
    const monthsOfHistory = Math.max(0, (now.getFullYear() - parse(firstDate).getFullYear()) * 12 + now.getMonth() - parse(firstDate).getMonth())

    // Baseline = up to 3 complete months before this one that have spending.
    const spendByMonth = new Map<string, Transaction[]>()
    for (const t of spend) {
      const k = monthKey(t.date)
      if (!spendByMonth.has(k)) spendByMonth.set(k, [])
      spendByMonth.get(k)!.push(t)
    }
    const baselineMonths = monthsBack(now, 3).filter(m => (spendByMonth.get(m)?.length ?? 0) > 0)
    const nBase = baselineMonths.length
    const baseTx = baselineMonths.flatMap(m => spendByMonth.get(m) ?? [])
    const mtdTx = spendByMonth.get(curMonth) ?? []
    const mtd = sum(mtdTx.map(t => t.amount))
    const usualMonth = nBase ? sum(baseTx.map(t => t.amount)) / nBase : null

    /* ---------- 1. Month projection (historic-remainder method) ---------- */
    // Projected = spent so far + what you usually spend in the rest of the month.
    // This handles rent/EMI landing early in the month far better than a
    // straight-line "spent ÷ days × month" estimate.
    let projected: number | null = null
    if (nBase) {
      const usualAfterToday = sum(baseTx.filter(t => dayOf(t.date) > dayNow).map(t => t.amount)) / nBase
      const usualByToday = sum(baseTx.filter(t => dayOf(t.date) <= dayNow).map(t => t.amount)) / nBase
      projected = mtd + usualAfterToday
      const diff = projected - (usualMonth ?? 0)
      if (usualMonth && dayNow >= 5 && diff > Math.max(usualMonth * 0.12, 1000)) {
        const cap = Math.max(0, ((usualMonth ?? 0) - mtd) / Math.max(1, daysLeft))
        out.push({
          id: 'month-projection-high',
          kind: 'alert',
          type: 'spike',
          severity: 'warning',
          title: `On course to overspend by ${money(diff)}`,
          message: `You've spent ${money(mtd)} so far (usually ${money(usualByToday)} by day ${dayNow}). At your usual pace for the rest of the month you'll end near ${money(projected)}, versus your normal ${money(usualMonth)}.`,
          recommendation: cap > 0
            ? `Keep the remaining ${daysLeft} days under ${money(cap)}/day to finish at your usual level.`
            : `You've already passed your usual monthly total. Pause non-essential spending for the rest of the month.`,
          metric: pct((diff / usualMonth) * 100),
          priority: 92,
          amount: projected,
          action: { label: 'See breakdown', tab: 'analytics' },
        })
      } else if (usualMonth && dayNow >= 10 && -diff > Math.max(usualMonth * 0.1, 1000)) {
        out.push({
          id: 'month-projection-low',
          kind: 'win',
          type: 'positive',
          severity: 'positive',
          title: `Heading for a ${money(-diff)} cheaper month`,
          message: `You're on track to spend about ${money(projected)} this month, below your usual ${money(usualMonth)}.`,
          recommendation: `Move ${money(-diff * 0.7)} into savings or a goal now, before it gets spent.`,
          metric: pct((diff / usualMonth) * 100),
          priority: 70,
          action: { label: 'Open goals', tab: 'goals' },
        })
      }
    }

    /* ---------- 2. Category changes vs your own history (same point in month) ---------- */
    const cats = new Set([...mtdTx, ...baseTx].map(t => t.category))
    const catRows: { cat: string; now: number; usual: number; usualFull: number }[] = []
    for (const cat of cats) {
      const nowAmt = sum(mtdTx.filter(t => t.category === cat).map(t => t.amount))
      const usualByToday = nBase ? sum(baseTx.filter(t => t.category === cat && dayOf(t.date) <= dayNow).map(t => t.amount)) / nBase : 0
      const usualFull = nBase ? sum(baseTx.filter(t => t.category === cat).map(t => t.amount)) / nBase : 0
      catRows.push({ cat, now: nowAmt, usual: usualByToday, usualFull })
    }
    if (nBase && dayNow >= 4) {
      const floor = Math.max(800, (usualMonth ?? 0) * 0.04)
      catRows
        .filter(r => r.now - r.usual > floor && (r.usual === 0 ? r.now > floor * 1.5 : r.now > r.usual * 1.5))
        .sort((a, b) => b.now - b.usual - (a.now - a.usual))
        .slice(0, 3)
        .forEach((r, i) => {
          const drivers = topMerchants(mtdTx.filter(t => t.category === r.cat), 2)
          const extra = r.now - r.usual
          out.push({
            id: `cat-up-${r.cat}`,
            kind: 'alert',
            type: 'trend',
            severity: 'warning',
            title: r.usual > 0 ? `${r.cat} is running ${Math.round((r.now / r.usual - 1) * 100)}% above normal` : `New spending on ${r.cat}`,
            message: `${money(r.now)} so far this month vs ${money(r.usual)} you'd normally have spent by now${drivers ? `. Biggest items: ${drivers}` : ''}.`,
            recommendation: r.usualFull > 0
              ? r.now >= r.usualFull
                ? `You're already ${money(r.now - r.usualFull)} past a typical full month of ${r.cat} (${money(r.usualFull)}). Pause it until next month.`
                : `Your typical month for ${r.cat} is ${money(r.usualFull)}. Keep the rest of the month under ${money(r.usualFull - r.now)}.`
              : `Decide if this is a one-off. If it will repeat, add a budget for ${r.cat}.`,
            metric: r.usual > 0 ? pct((r.now / r.usual - 1) * 100) : `+${money(extra)}`,
            priority: 84 - i * 3,
            category: r.cat,
            amount: r.now,
            action: { label: 'Set a budget', tab: 'budgets' },
          })
        })
      // Wins: categories clearly below usual.
      catRows
        .filter(r => dayNow >= 15 && r.usual > floor && r.now < r.usual * 0.6)
        .sort((a, b) => b.usual - b.now - (a.usual - a.now))
        .slice(0, 2)
        .forEach(r => out.push({
          id: `cat-down-${r.cat}`,
          kind: 'win',
          type: 'positive',
          severity: 'positive',
          title: `${r.cat} spending is down ${Math.round((1 - r.now / r.usual) * 100)}%`,
          message: `${money(r.now)} so far vs ${money(r.usual)} you usually spend by this date.`,
          recommendation: `That's ${money(r.usual - r.now)} freed up. Keep the habit going.`,
          metric: pct((r.now / r.usual - 1) * 100),
          priority: 55,
          category: r.cat,
        }))
    }

    /* ---------- 3. Where the money goes (last 90 days) ---------- */
    const since90 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89))
    const last90 = spend.filter(t => t.date >= since90)
    const total90 = sum(last90.map(t => t.amount))
    const flexible90 = last90.filter(t => !isFixedCategory(t.category))
    let topCategory: InsightReport['meta']['topCategory'] = null
    if (total90 > 0 && last90.length >= 8) {
      const byCat = groupSum(last90, t => t.category)
      const ranked = [...byCat.entries()].sort((a, b) => b[1] - a[1])
      const [c1, v1] = ranked[0]
      topCategory = { name: c1, share: v1 / total90 }
      const top3 = ranked.slice(0, 3)
      const top3Share = sum(top3.map(r => r[1])) / total90
      const days = Math.max(30, Math.min(90, daysBetween(firstDate, today) + 1))
      const yearly = (v1 / days) * 365
      const variable = ranked.filter(([c]) => !isFixedCategory(c))
      const biggestFlexible = variable[0]
      out.push({
        id: 'where-money-goes',
        kind: 'pattern',
        type: 'suggestion',
        severity: 'info',
        title: `${c1} takes ${Math.round((v1 / total90) * 100)}% of your spending`,
        message: `${top3.map(([c, v]) => `${c} ${Math.round((v / total90) * 100)}%`).join(', ')}: together ${Math.round(top3Share * 100)}% of the ${money(total90)} you spent recently. At this rate ${c1} costs about ${money(yearly)} a year.`,
        recommendation: biggestFlexible
          ? `${biggestFlexible[0]} is your biggest flexible cost. Trimming it by 15% saves about ${money((biggestFlexible[1] / days) * 365 * 0.15)} a year.`
          : undefined,
        metric: `${Math.round((v1 / total90) * 100)}%`,
        priority: 60,
        category: c1,
        action: { label: 'See categories', tab: 'analytics' },
      })
    }

    /* ---------- 4. Small purchases that add up (last 30 days) ---------- */
    const since30 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29))
    const last30 = spend.filter(t => t.date >= since30)
    const total30 = sum(last30.map(t => t.amount))
    if (last30.length >= 10 && total30 > 0) {
      const threshold = Math.max(150, Math.min(600, median(last30.map(t => t.amount))))
      const small = last30.filter(t => t.amount <= threshold && !isFixedCategory(t.category))
      const smallTotal = sum(small.map(t => t.amount))
      const flexible30 = sum(last30.filter(t => !isFixedCategory(t.category)).map(t => t.amount))
      if (small.length >= 8 && flexible30 > 0 && smallTotal >= flexible30 * 0.08) {
        const where = topCategories(small, 2)
        out.push({
          id: 'small-purchases',
          kind: 'opportunity',
          type: 'suggestion',
          severity: 'info',
          title: `${small.length} small purchases added up to ${money(smallTotal)}`,
          message: `Purchases under ${money(threshold)} made up ${Math.round((smallTotal / flexible30) * 100)}% of your day-to-day spending in the last 30 days${where ? `, mostly ${where}` : ''}. Each one feels minor, together they don't.`,
          recommendation: `Cutting a third of these saves about ${money((smallTotal / 3) * 12)} a year.`,
          metric: `${money(smallTotal * 12)}/yr`,
          priority: 66,
          action: { label: 'Review transactions', tab: 'ledger' },
        })
      }
    }

    /* ---------- 5. Recurring payments + price increases ---------- */
    const recurring = detectRecurring(spend, now)
    const essentials = recurring.filter(r => r.essential)
    const optional = recurring.filter(r => !r.essential)
    if (recurring.length >= 2) {
      const monthly = sum(recurring.map(r => r.monthlyCost))
      const optMonthly = sum(optional.map(r => r.monthlyCost))
      const income3 = sum(income.filter(t => t.date >= since90).map(t => t.amount)) / 3
      out.push({
        id: 'recurring-total',
        kind: 'pattern',
        type: 'suggestion',
        severity: 'info',
        title: `${money(monthly)}/month is already committed before you spend a rupee`,
        message: `${recurring.length} payments repeat every month: ${recurring.slice(0, 4).map(r => `${r.name} ${money(r.monthlyCost)}`).join(', ')}${recurring.length > 4 ? ` and ${recurring.length - 4} more` : ''}. That's ${money(monthly * 12)} a year${income3 > 0 ? ` (${Math.round((monthly / income3) * 100)}% of income)` : ''}${essentials.length ? `, of which ${money(sum(essentials.map(r => r.monthlyCost)))} is essentials like ${essentials[0].name}` : ''}.`,
        recommendation: optional.length
          ? `Review the optional ones (${optional.slice(0, 3).map(r => r.name).join(', ')}): ${money(optMonthly * 12)} a year. Keep only what you'd sign up for again today.`
          : `These look essential. Check once a year for a cheaper plan or provider.`,
        metric: `${money(monthly * 12)}/yr`,
        priority: 62,
        action: { label: 'Subscriptions', tab: 'subscriptions' },
      })
    }
    recurring
      .filter(r => r.increasePct >= 5)
      .slice(0, 2)
      .forEach(r => out.push({
        id: `price-up-${r.key}`,
        kind: 'alert',
        type: 'unusual',
        severity: 'warning',
        title: `${r.name} now costs ${Math.round(r.increasePct)}% more`,
        message: `Your last payment was ${money(r.latest)}, up from ${money(r.previous)}. Price rises on repeating payments are easy to miss.`,
        recommendation: `Check if a cheaper plan exists. The increase alone costs ${money((r.latest - r.previous) * 12)} a year.`,
        metric: pct(r.increasePct),
        priority: 80,
        amount: r.latest,
      }))

    /* ---------- 6. Subscriptions you may not use ---------- */
    for (const sub of (input.subscriptions ?? []).filter(s => s.isActive && s.lastUsed)) {
      const idle = daysBetween(sub.lastUsed!, today)
      if (idle >= 45) {
        const monthlyCost = sub.cycle === 'yearly' ? sub.amount / 12 : sub.cycle === 'weekly' ? sub.amount * 4.33 : sub.amount
        out.push({
          id: `sub-idle-${sub.id}`,
          kind: 'opportunity',
          type: 'suggestion',
          severity: 'info',
          title: `${sub.name} unused for ${idle} days`,
          message: `You're still paying about ${money(monthlyCost)}/month for it.`,
          recommendation: `Cancel or pause it to save ${money(monthlyCost * 12)} a year.`,
          metric: `${money(monthlyCost * 12)}/yr`,
          priority: 74,
          action: { label: 'Manage', tab: 'subscriptions' },
        })
      }
    }

    /* ---------- 7. Weekend vs weekday ---------- */
    if (flexible90.length >= 15) {
      const weekendDays = countDays(since90, today, d => d === 0 || d === 6)
      const weekDays = countDays(since90, today, d => d > 0 && d < 6)
      const we = sum(flexible90.filter(t => [0, 6].includes(parse(t.date).getDay())).map(t => t.amount)) / Math.max(1, weekendDays)
      const wd = sum(flexible90.filter(t => ![0, 6].includes(parse(t.date).getDay())).map(t => t.amount)) / Math.max(1, weekDays)
      if (wd > 0 && we > wd * 1.5 && (we - wd) * 8 > 1000) {
        out.push({
          id: 'weekend-spend',
          kind: 'pattern',
          type: 'trend',
          severity: 'info',
          title: `Weekends cost you ${(we / wd).toFixed(1)}× more per day`,
          message: `You spend about ${money(we)} per weekend day vs ${money(wd)} on weekdays (excluding bills and rent).`,
          recommendation: `Plan one low-cost weekend a month. That alone saves about ${money((we - wd) * 2 * 12)} a year.`,
          metric: `${(we / wd).toFixed(1)}×`,
          priority: 52,
        })
      }
    }

    /* ---------- 8. Late-night spending ---------- */
    const timed = last90.filter(t => t.time && !isFixedCategory(t.category))
    if (timed.length >= 12) {
      const late = timed.filter(t => { const h = Number(t.time!.slice(0, 2)); return h >= 22 || h < 5 })
      const lateAmt = sum(late.map(t => t.amount))
      const timedAmt = sum(timed.map(t => t.amount))
      if (late.length >= 4 && lateAmt >= timedAmt * 0.12) {
        out.push({
          id: 'late-night',
          kind: 'pattern',
          type: 'trend',
          severity: 'info',
          title: `${Math.round((lateAmt / timedAmt) * 100)}% of day-to-day spending happens after 10 PM`,
          message: `${late.length} late-night purchases totalling ${money(lateAmt)} in the last 90 days${topCategories(late, 1) ? `, mostly ${topCategories(late, 1)}` : ''}. Late purchases are more often impulse buys.`,
          recommendation: `Try a "sleep on it" rule: leave items in the cart until the next morning.`,
          metric: money(lateAmt),
          priority: 48,
        })
      }
    }

    /* ---------- 9. Payday splurge ---------- */
    const paydays = detectPaydays(income, now)
    if (paydays.length >= 2) {
      let after = 0, afterDays = 0
      for (const p of paydays) {
        const end = ymd(new Date(parse(p).getTime() + 6 * 86_400_000))
        after += sum(spend.filter(t => t.date >= p && t.date <= end && !isFixedCategory(t.category)).map(t => t.amount))
        afterDays += 7
      }
      const flexDaily = sum(flexible90.map(t => t.amount)) / 90
      const afterDaily = after / afterDays
      if (flexDaily > 0 && afterDaily > flexDaily * 1.6) {
        out.push({
          id: 'payday-effect',
          kind: 'pattern',
          type: 'trend',
          severity: 'info',
          title: `You spend ${(afterDaily / flexDaily).toFixed(1)}× more in the week after payday`,
          message: `About ${money(afterDaily)}/day in the 7 days after income arrives, vs ${money(flexDaily)}/day on average.`,
          recommendation: `Automate savings on payday: move a fixed amount out first, then spend what's left.`,
          metric: `${(afterDaily / flexDaily).toFixed(1)}×`,
          priority: 58,
          action: { label: 'Set up a goal', tab: 'goals' },
        })
      }
    }

    /* ---------- 10. Savings rate ---------- */
    let savingsRate: number | null = null
    const inc3 = sum(income.filter(t => baselineMonths.includes(monthKey(t.date))).map(t => t.amount))
    const exp3 = sum(baseTx.map(t => t.amount))
    if (nBase >= 1 && inc3 > 0) {
      savingsRate = (inc3 - exp3) / inc3
      const monthlyInc = inc3 / nBase
      if (savingsRate < 0) {
        out.push({
          id: 'savings-negative',
          kind: 'alert',
          type: 'spike',
          severity: 'warning',
          title: `You spent ${money((exp3 - inc3) / nBase)}/month more than you earned`,
          message: `Over the last ${nBase} month${nBase > 1 ? 's' : ''}, spending (${money(exp3 / nBase)}/mo) exceeded income (${money(monthlyInc)}/mo). The gap is coming from savings or credit.`,
          recommendation: `Target a ${money((exp3 - inc3) / nBase)} monthly cut. Start with ${topCategory?.name ?? 'your largest category'}.`,
          metric: `${Math.round(savingsRate * 100)}%`,
          priority: 95,
          action: { label: 'Make a budget', tab: 'budgets' },
        })
      } else if (savingsRate < 0.2) {
        out.push({
          id: 'savings-low',
          kind: 'opportunity',
          type: 'suggestion',
          severity: 'info',
          title: `You save ${Math.round(savingsRate * 100)}% of your income`,
          message: `Of ${money(monthlyInc)} coming in each month, about ${money(monthlyInc - exp3 / nBase)} is left over.`,
          recommendation: `Reaching 20% needs ${money(monthlyInc * 0.2 - (monthlyInc - exp3 / nBase))} less spending per month, roughly ${money((monthlyInc * 0.2 - (monthlyInc - exp3 / nBase)) / 30)} a day.`,
          metric: `${Math.round(savingsRate * 100)}%`,
          priority: 68,
        })
      } else {
        out.push({
          id: 'savings-good',
          kind: 'win',
          type: 'positive',
          severity: 'positive',
          title: `Strong saver: ${Math.round(savingsRate * 100)}% of income kept`,
          message: `You've kept about ${money((inc3 - exp3) / nBase)} a month over the last ${nBase} month${nBase > 1 ? 's' : ''}.`,
          recommendation: `Put idle cash to work: a goal or investment beats a low-interest account.`,
          metric: `${Math.round(savingsRate * 100)}%`,
          priority: 50,
          action: { label: 'Investments', tab: 'investments' },
        })
      }
    }

    /* ---------- 11. Cash runway + upcoming outflows ---------- */
    const liquid = sum((input.accounts ?? []).filter(a => ['cash', 'bank', 'wallet'].includes(a.type)).map(a => a.balance || 0))
    const dailyBurn = usualMonth ? usualMonth / 30 : total90 > 0 ? total90 / 90 : 0
    if (dailyBurn > 0 && (input.accounts ?? []).length) {
      const in14 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 14))
      const upcomingBills = (input.bills ?? []).filter(b => !b.isPaid && b.dueDate >= today && b.dueDate <= in14)
      const upcomingPlanned = (input.plannedPayments ?? []).filter(p => p.status === 'planned' && p.type === 'expense' && p.date >= today && p.date <= in14)
      const due = sum(upcomingBills.map(b => b.amount)) + sum(upcomingPlanned.map(p => p.amount))
      const runway = Math.max(0, (liquid - due) / dailyBurn)
      if (liquid < 0) {
        out.push({
          id: 'cash-overdrawn',
          kind: 'alert',
          type: 'spike',
          severity: 'warning',
          title: `Cash & bank are ${money(-liquid)} in the minus`,
          message: `Recorded spending is higher than the money in your cash, bank and wallet accounts. Either a balance is out of date or some income wasn't logged.`,
          recommendation: `Open Accounts and correct each balance to match your bank app. Future transactions will add up from there.`,
          metric: `-${money(-liquid)}`,
          priority: 96,
          action: { label: 'Accounts', tab: 'accounts' },
        })
      } else if (due > 0 && liquid - due < 0) {
        out.push({
          id: 'cash-short',
          kind: 'alert',
          type: 'spike',
          severity: 'warning',
          title: `${money(due)} is due in the next 14 days`,
          message: `Your cash and bank balance is ${money(liquid)}, which doesn't cover upcoming bills and planned payments.`,
          recommendation: `Move ${money(due - liquid)} into your spending account or reschedule a payment.`,
          metric: `-${money(due - liquid)}`,
          priority: 97,
          action: { label: 'Accounts', tab: 'accounts' },
        })
      } else if (runway < 30) {
        out.push({
          id: 'runway-low',
          kind: 'alert',
          type: 'spike',
          severity: 'warning',
          title: `Cash lasts about ${Math.floor(runway)} days at your usual pace`,
          message: `${money(liquid)} available${due ? ` (${money(due)} already due in 14 days)` : ''}, and you typically spend ${money(dailyBurn)} a day.`,
          recommendation: `Aim for at least 3 months (${money(dailyBurn * 90)}) as an emergency buffer.`,
          metric: `${Math.floor(runway)}d`,
          priority: 88,
          action: { label: 'Accounts', tab: 'accounts' },
        })
      } else if (runway >= 180 && savingsRate !== null && savingsRate > 0) {
        out.push({
          id: 'runway-high',
          kind: 'opportunity',
          type: 'suggestion',
          severity: 'info',
          title: `${Math.floor(runway / 30)} months of spending is sitting in cash`,
          message: `${money(liquid)} in cash and bank accounts covers your usual spending for a long time.`,
          recommendation: `Keep about 6 months (${money(dailyBurn * 180)}) liquid and consider investing the remaining ${money(liquid - dailyBurn * 180)}.`,
          metric: `${Math.floor(runway / 30)} mo`,
          priority: 45,
          action: { label: 'Investments', tab: 'investments' },
        })
      }
    }

    /* ---------- 11b. Credit cards ---------- */
    const cards = (input.accounts ?? []).filter(a => a.type === 'card' && (a.creditLimit ?? 0) > 0)
    if (cards.length) {
      const dues = sum(cards.map(c => Math.max(0, (c.creditLimit ?? 0) - (c.balance || 0))))
      const limit = sum(cards.map(c => c.creditLimit ?? 0))
      const util = limit > 0 ? dues / limit : 0
      if (dues > 0 && liquid < dues) {
        out.push({
          id: 'card-dues-uncovered',
          kind: 'alert', type: 'spike', severity: 'warning',
          title: `Card dues of ${money(dues)} exceed your cash`,
          message: `You have ${money(liquid)} in cash and bank but owe ${money(dues)} on cards. Unpaid card balances usually attract 36–42% yearly interest.`,
          recommendation: `Pay at least ${money(Math.min(dues, Math.max(0, liquid * 0.8)))} now and pause card spending until the gap closes.`,
          metric: `-${money(dues - liquid)}`,
          priority: 93,
          action: { label: 'Pay bill', tab: 'accounts' },
        })
      } else if (util >= 0.3) {
        out.push({
          id: 'card-utilisation',
          kind: 'pattern', type: 'suggestion', severity: 'info',
          title: `You're using ${Math.round(util * 100)}% of your card limit`,
          message: `${money(dues)} owed across ${cards.length} card${cards.length > 1 ? 's' : ''} with a combined limit of ${money(limit)}. Staying under 30% helps your credit score.`,
          recommendation: `Paying ${money(dues - limit * 0.3)} brings you under 30%.`,
          metric: `${Math.round(util * 100)}%`,
          priority: 63,
          action: { label: 'Pay bill', tab: 'accounts' },
        })
      }
    }

    /* ---------- 12. Budget pacing ---------- */
    for (const b of (input.budgets ?? []).filter(b => b.isActive && b.limit > 0)) {
      if (BudgetManagementService.getTiming(b) !== 'active') continue
      const { start, end } = BudgetManagementService.getCurrentPeriod(b)
      const spent = BudgetManagementService.calculateBudgetSpend(input.transactions, b, start, end)
      const totalDays = Math.max(1, daysBetween(start, end))
      const elapsed = Math.min(totalDays, Math.max(1, daysBetween(start, today) + 1))
      const left = totalDays - elapsed
      const proj = (spent / elapsed) * totalDays
      if (spent > b.limit) {
        out.push({
          id: `budget-over-${b.id}`,
          kind: 'alert', type: 'spike', severity: 'warning',
          title: `${b.name} budget is over by ${money(spent - b.limit)}`,
          message: `${money(spent)} spent of ${money(b.limit)}, with ${left} day${left === 1 ? '' : 's'} still to go.`,
          recommendation: `Avoid new spending in this budget until it resets, or raise the limit if it was unrealistic.`,
          metric: `${Math.round((spent / b.limit) * 100)}%`,
          priority: 90, amount: spent,
          action: { label: 'Open budget', tab: 'budgets' },
        })
      } else if (elapsed >= 3 && proj > b.limit * 1.05) {
        const perDay = (b.limit - spent) / Math.max(1, left)
        out.push({
          id: `budget-pace-${b.id}`,
          kind: 'alert', type: 'trend', severity: 'warning',
          title: `${b.name} will run out ${Math.max(1, Math.round(left - (b.limit - spent) / (spent / elapsed)))} days early`,
          message: `At ${money(spent / elapsed)}/day you'll reach about ${money(proj)} against a ${money(b.limit)} limit.`,
          recommendation: `Stay under ${money(perDay)}/day for the remaining ${left} days to finish on budget.`,
          metric: `${Math.round((spent / b.limit) * 100)}% used`,
          priority: 86,
          action: { label: 'Open budget', tab: 'budgets' },
        })
      }
    }
    if (!(input.budgets ?? []).some(b => b.isActive) && usualMonth && usualMonth > 0 && nBase >= 2) {
      out.push({
        id: 'no-budget',
        kind: 'opportunity', type: 'suggestion', severity: 'info',
        title: `Set a budget around ${money(Math.round(usualMonth * 0.9 / 500) * 500)}`,
        message: `You usually spend ${money(usualMonth)} a month but have no budget to compare against.`,
        recommendation: `A budget 10% below your usual spend is ambitious but realistic, and Home will warn you before you go over.`,
        priority: 54,
        action: { label: 'Create budget', tab: 'budgets' },
      })
    }

    /* ---------- 13. Unusual single transactions (last 14 days) ---------- */
    const since14 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13))
    const byCatHist = new Map<string, number[]>()
    for (const t of spend.filter(t => t.date < since14)) {
      if (!byCatHist.has(t.category)) byCatHist.set(t.category, [])
      byCatHist.get(t.category)!.push(t.amount)
    }
    spend
      .filter(t => t.date >= since14)
      .map(t => ({ t, hist: byCatHist.get(t.category) ?? [] }))
      .filter(({ t, hist }) => hist.length >= 5 && t.amount >= Math.max(1000, median(hist) * 3))
      .sort((a, b) => b.t.amount / median(b.hist) - a.t.amount / median(a.hist))
      .slice(0, 2)
      .forEach(({ t, hist }) => out.push({
        id: `unusual-${t.id}`,
        kind: 'alert', type: 'unusual', severity: 'info',
        title: `Unusually large ${t.category} expense`,
        message: `${money(t.amount)}${t.description && t.description !== t.category ? ` for "${t.description}"` : ''} on ${parse(t.date).toLocaleDateString('en-US', { day: 'numeric', month: 'short' })} is ${(t.amount / median(hist)).toFixed(1)}× your typical ${t.category} purchase (${money(median(hist))}).`,
        recommendation: `If it was a one-off, no action needed. If not, check it's correct.`,
        metric: `${(t.amount / median(hist)).toFixed(1)}×`,
        priority: 64, category: t.category, amount: t.amount,
        action: { label: 'View', tab: 'ledger' },
      }))

    /* ---------- 14. Top merchant ---------- */
    const merchantTx = flexible90.filter(t => merchantKey(t))
    const merchants = groupSum(merchantTx, t => merchantKey(t))
    const counts = groupCount(merchantTx, t => merchantKey(t))
    const topM = [...merchants.entries()].sort((a, b) => b[1] - a[1])[0]
    if (topM && (counts.get(topM[0]) ?? 0) >= 4 && total90 > 0 && topM[1] >= total90 * 0.08) {
      const n = counts.get(topM[0])!
      out.push({
        id: 'top-merchant',
        kind: 'pattern', type: 'trend', severity: 'info',
        title: `${titleCase(topM[0])} is where you spend most often`,
        message: `${n} payments totalling ${money(topM[1])} in 90 days (${Math.round((topM[1] / total90) * 100)}% of spending), about ${money(topM[1] / n)} each.`,
        recommendation: `Look for a membership, bulk deal or cheaper alternative. Even 10% off saves ${money((topM[1] / 90) * 365 * 0.1)} a year.`,
        metric: `${n}×`,
        priority: 50,
      })
    }

    /* ---------- 15. Lending ---------- */
    const lent = (input.lending ?? []).filter(l => l.status === 'active' && l.type === 'lent')
    const overdue = lent.filter(l => l.expectedRepaymentDate && l.expectedRepaymentDate < today)
    if (overdue.length) {
      const amt = sum(overdue.map(l => l.amount))
      out.push({
        id: 'lending-overdue',
        kind: 'alert', type: 'suggestion', severity: 'warning',
        title: `${money(amt)} owed to you is overdue`,
        message: `${overdue.slice(0, 3).map(l => `${l.contactName} (${money(l.amount)}, due ${parse(l.expectedRepaymentDate!).toLocaleDateString('en-US', { day: 'numeric', month: 'short' })})`).join(', ')}.`,
        recommendation: `Send a friendly reminder today. Agreeing a date in writing improves repayment.`,
        metric: `${overdue.length}`,
        priority: 82,
        action: { label: 'Lending', tab: 'lending' },
      })
    }
    const lentTotal = sum(lent.map(l => l.amount))
    if (lentTotal > 0 && liquid > 0 && lentTotal > liquid * 0.5) {
      out.push({
        id: 'lending-exposure',
        kind: 'pattern', type: 'suggestion', severity: 'info',
        title: `${money(lentTotal)} is lent out`,
        message: `That's ${Math.round((lentTotal / liquid) * 100)}% of your cash and bank balance, money you can't use until it's repaid.`,
        recommendation: `Avoid new loans until some of this comes back.`,
        priority: 56,
        action: { label: 'Lending', tab: 'lending' },
      })
    }

    /* ---------- 16. Goals feasibility ---------- */
    const monthlySurplus = savingsRate !== null && nBase ? (inc3 - exp3) / nBase : null
    for (const g of (input.goals ?? []).filter(g => g.currentAmount < g.targetAmount && g.targetDate && g.targetDate > today)) {
      const monthsLeft = Math.max(1, daysBetween(today, g.targetDate) / 30.4)
      const need = (g.targetAmount - g.currentAmount) / monthsLeft
      if (monthlySurplus !== null && need > Math.max(0, monthlySurplus)) {
        out.push({
          id: `goal-gap-${g.id}`,
          kind: 'alert', type: 'suggestion', severity: 'info',
          title: `"${g.title}" needs ${money(need)}/month`,
          message: `To reach ${money(g.targetAmount)} by ${parse(g.targetDate).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}, but you've been saving about ${money(Math.max(0, monthlySurplus))}/month overall.`,
          recommendation: monthlySurplus > 0
            ? `Either extend the date to ${projectDate(today, (g.targetAmount - g.currentAmount) / monthlySurplus)} or free up ${money(need - monthlySurplus)}/month.`
            : `Spending more than you earn makes this goal unreachable. Fix the monthly gap first.`,
          priority: 72,
          action: { label: 'Goals', tab: 'goals' },
        })
        break // one goal insight is enough
      }
    }

    /* ---------- 17. Last 7 days velocity ---------- */
    const since7 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6))
    const week = sum(spend.filter(t => t.date >= since7 && !isFixedCategory(t.category)).map(t => t.amount))
    const prior = spend.filter(t => t.date >= since90 && t.date < since7 && !isFixedCategory(t.category))
    const priorWeekly = prior.length ? (sum(prior.map(t => t.amount)) / Math.max(1, daysBetween(since90, since7))) * 7 : 0
    if (priorWeekly > 0 && week > priorWeekly * 1.6 && week - priorWeekly > 1000 && !out.some(i => i.id === 'month-projection-high')) {
      out.push({
        id: 'week-spike',
        kind: 'alert', type: 'spike', severity: 'warning',
        title: `This week's spending is ${Math.round((week / priorWeekly - 1) * 100)}% above normal`,
        message: `${money(week)} on day-to-day spending in the last 7 days vs a usual ${money(priorWeekly)}.`,
        recommendation: `Keep the next 7 days under ${money(priorWeekly * 0.8)} to balance it out.`,
        metric: pct((week / priorWeekly - 1) * 100),
        priority: 78,
      })
    }

    /* ---------- 18. Deep signals: labels, descriptions, notes, payment mode ---------- */
    out.push(...deepSignals({
      spend, income, accounts: input.accounts ?? [], now, today, since90, total90, usualMonth, nBase, last90, last30, flexible90, topCategory,
    }))

    /* ---------- Getting started ---------- */
    if (!out.length) {
      out.push({
        id: 'need-data',
        kind: 'pattern', type: 'suggestion', severity: 'info',
        title: tx.length ? 'Building your spending profile' : 'Add transactions to unlock insights',
        message: tx.length
          ? `${tx.length} transactions recorded. Insights get sharper after about a month of history, as they compare you with your own habits.`
          : 'Insights compare each month with your own history. Log income and expenses for a few weeks to get started.',
        recommendation: 'Log everything for 30 days, including small cash purchases. They are often the most revealing.',
        priority: 10,
      })
    }

    const insights = dedupe(out).sort((a, b) => b.priority - a.priority)
    return {
      insights,
      meta: {
        transactionsAnalysed: tx.length,
        monthsOfHistory,
        baselineMonths: nBase,
        monthToDateSpend: mtd,
        projectedMonthSpend: projected,
        usualMonthSpend: usualMonth,
        savingsRate,
        topCategory,
      },
    }
  }
}

/* ------------------------------------------------------------------ */
/* Internal analysis helpers                                           */
/* ------------------------------------------------------------------ */

function groupSum(xs: Transaction[], key: (t: Transaction) => string) {
  const m = new Map<string, number>()
  for (const t of xs) m.set(key(t), (m.get(key(t)) ?? 0) + t.amount)
  return m
}
function groupCount(xs: Transaction[], key: (t: Transaction) => string) {
  const m = new Map<string, number>()
  for (const t of xs) m.set(key(t), (m.get(key(t)) ?? 0) + 1)
  return m
}
function topCategories(xs: Transaction[], n: number) {
  return [...groupSum(xs, t => t.category).entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([c]) => c).join(' and ')
}
function topMerchants(xs: Transaction[], n: number) {
  const m = groupSum(xs.filter(t => merchantKey(t)), t => merchantKey(t))
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${titleCase(k)} ${money(v)}`).join(', ')
}
function countDays(from: string, to: string, pred: (dow: number) => boolean) {
  let n = 0
  for (let d = parse(from); d <= parse(to); d.setDate(d.getDate() + 1)) if (pred(d.getDay())) n++
  return n
}
function projectDate(from: string, months: number) {
  const d = parse(from)
  d.setMonth(d.getMonth() + Math.ceil(months))
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
}

interface Recurring { key: string; name: string; monthlyCost: number; latest: number; previous: number; increasePct: number; essential: boolean }

const ESSENTIAL_RE = /\b(rent|emi|loans?|mortgage|insurance|tax(es)?|fees?|tuition|school|maintenance)\b/i

/**
 * A payment counts as recurring when the same payee appears once a month in
 * at least 3 different months, roughly a month apart, at a similar amount,
 * and is still active. Things bought several times a month (coffee, groceries)
 * are habits, not recurring payments, so they are excluded.
 */
function detectRecurring(spend: Transaction[], now: Date): Recurring[] {
  const since = ymd(new Date(now.getFullYear(), now.getMonth() - 6, 1))
  const groups = new Map<string, Transaction[]>()
  for (const t of spend.filter(t => t.date >= since)) {
    const k = merchantKey(t) || `cat:${t.category.toLowerCase()}`
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(t)
  }
  const out: Recurring[] = []
  for (const [key, list] of groups) {
    if (key.startsWith('cat:') && !isFixedCategory(key)) continue // category-only groups are too broad unless fixed
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date))
    const months = [...new Set(sorted.map(t => monthKey(t.date)))]
    if (months.length < 3) continue
    // Mostly one payment per month (allow a single double month, e.g. a late + early payment).
    const perMonthCounts = months.map(m => sorted.filter(t => monthKey(t.date) === m).length)
    if (perMonthCounts.filter(c => c > 1).length > 1 || Math.max(...perMonthCounts) > 2) continue
    const perMonth = months.map(m => sorted.filter(t => monthKey(t.date) === m).reduce((a, b) => (b.date > a.date ? b : a)))
    // Similar amount: all but the latest within ±20% of the median (the latest may be a price change).
    const history = perMonth.slice(0, -1)
    const med = median(history.map(t => t.amount))
    if (!history.every(t => Math.abs(t.amount - med) <= med * 0.2)) continue
    const latest = perMonth[perMonth.length - 1].amount
    if (latest > med * 1.6 || latest < med * 0.5) continue
    const gaps = perMonth.slice(1).map((t, i) => daysBetween(perMonth[i].date, t.date))
    if (!gaps.every(g => g >= 20 && g <= 40)) continue
    if (daysBetween(perMonth[perMonth.length - 1].date, ymd(now)) > 45) continue // no longer active
    const previous = perMonth[perMonth.length - 2].amount
    const name = key.startsWith('cat:') ? titleCase(key.slice(4)) : titleCase(key)
    const cat = perMonth[perMonth.length - 1].category.toLowerCase()
    out.push({
      key,
      name,
      monthlyCost: latest,
      latest,
      previous,
      increasePct: previous > 0 ? ((latest - previous) / previous) * 100 : 0,
      essential: ESSENTIAL_RE.test(key) || ESSENTIAL_RE.test(cat),
    })
  }
  return out.sort((a, b) => b.monthlyCost - a.monthlyCost)
}

/** Largest income credit per month for the last 4 months = likely payday. */
function detectPaydays(income: Transaction[], now: Date): string[] {
  const since = ymd(new Date(now.getFullYear(), now.getMonth() - 4, 1))
  const byMonth = new Map<string, Transaction>()
  for (const t of income.filter(t => t.date >= since)) {
    const k = monthKey(t.date)
    const cur = byMonth.get(k)
    if (!cur || t.amount > cur.amount) byMonth.set(k, t)
  }
  const cutoff = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7))
  return [...byMonth.values()].filter(t => t.date <= cutoff).map(t => t.date)
}

function dedupe(xs: RichInsight[]) {
  const seen = new Set<string>()
  return xs.filter(i => (seen.has(i.id) ? false : (seen.add(i.id), true)))
}

/* ------------------------------------------------------------------ */
/* Deep signals                                                        */
/* ------------------------------------------------------------------ */

interface DeepCtx {
  spend: Transaction[]
  income: Transaction[]
  accounts: Account[]
  now: Date
  today: string
  since90: string
  total90: number
  usualMonth: number | null
  nBase: number
  last90: Transaction[]
  last30: Transaction[]
  flexible90: Transaction[]
  topCategory: InsightReport['meta']['topCategory']
}

interface Theme { id: string; name: string; re: RegExp; noun: string; cut: number; tip: string }

/** Spending themes read from descriptions, notes, labels and categories together. */
const THEMES: Theme[] = [
  { id: 'delivery', name: 'Food delivery', re: /\b(swiggy|zomato|eatsure|uber ?eats|food delivery|dunzo)\b/i, noun: 'orders', cut: 0.3, tip: 'Cooking at home for just 1 in 3 orders' },
  { id: 'quick', name: 'Quick commerce', re: /\b(blinkit|zepto|instamart|bigbasket|jiomart|grofers)\b/i, noun: 'orders', cut: 0.25, tip: 'Consolidating into one weekly order' },
  { id: 'cabs', name: 'Cabs and rides', re: /\b(uber|ola|rapido|cab|taxi|auto ?rickshaw)\b/i, noun: 'rides', cut: 0.25, tip: 'Using metro, bus or a shared ride for short trips' },
  { id: 'shopping', name: 'Online shopping', re: /\b(amazon|flipkart|myntra|ajio|meesho|nykaa|tata ?cliq)\b/i, noun: 'orders', cut: 0.2, tip: 'A 48-hour wait before checkout' },
  { id: 'streaming', name: 'Streaming and apps', re: /\b(netflix|prime video|hotstar|spotify|youtube premium|disney|sony ?liv|zee5|jio ?cinema|apple music)\b/i, noun: 'payments', cut: 0.4, tip: 'Keeping one service at a time' },
  { id: 'dining', name: 'Eating out', re: /\b(restaurant|dining|dine|cafe|caf\u00e9|starbucks|mcdonald\w*|kfc|burger|pizza|bar|pub|brewery|lunch|dinner|brunch)\b/i, noun: 'meals', cut: 0.2, tip: 'Swapping one outing a week for home cooking' },
  { id: 'coffee', name: 'Coffee and chai', re: /\b(coffee|chai|tea|latte|cappuccino|starbucks|barista|chaayos)\b/i, noun: 'cups', cut: 0.3, tip: 'Making half of them at home' },
  { id: 'gifts', name: 'Gifts and occasions', re: /\b(gift|birthday|anniversary|wedding|party|festival|diwali|christmas)\b/i, noun: 'purchases', cut: 0.15, tip: 'Setting an occasion budget up front' },
  { id: 'fuel', name: 'Fuel', re: /\b(petrol|diesel|fuel|cng|indian oil|bharat petroleum|hp pump|shell)\b/i, noun: 'fill-ups', cut: 0.1, tip: 'Combining errands into fewer trips' },
  { id: 'vices', name: 'Alcohol and tobacco', re: /\b(liquor|wine|beer|whisky|vodka|cigarette|smoke|tobacco|vape)\b/i, noun: 'purchases', cut: 0.3, tip: 'Cutting back by a third' },
]

const IMPULSE_RE = /\b(impulse|impulsive|craving|treat|splurge|unplanned|on a whim|sale|offer|discount|deal|cashback)\b/i

const textOf = (t: Transaction) => [t.description, t.notes, (t.tags ?? []).join(' '), t.category].filter(Boolean).join(' ')
const labelsOf = (t: Transaction) => (t.tags ?? []).map(x => x.replace(/^#/, '').trim()).filter(Boolean)

function deepSignals(c: DeepCtx): RichInsight[] {
  const out: RichInsight[] = []
  const { last90, last30, flexible90, total90, now, today, since90 } = c
  if (last90.length < 6 || total90 <= 0) return out
  const since30 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29))
  const since60 = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 59))

  /* ---- Labels ---- */
  const byLabel = new Map<string, { name: string; tx: Transaction[] }>()
  for (const t of last90) {
    for (const l of labelsOf(t)) {
      const k = l.toLowerCase()
      if (!byLabel.has(k)) byLabel.set(k, { name: l, tx: [] })
      byLabel.get(k)!.tx.push(t)
    }
  }
  const labelRows = [...byLabel.values()]
    .map(l => ({ ...l, total: sum(l.tx.map(t => t.amount)) }))
    .sort((a, b) => b.total - a.total)

  const clusterIds = new Set<string>()
  for (const l of labelRows) {
    const dates = l.tx.map(t => t.date).sort()
    const span = daysBetween(dates[0], dates[dates.length - 1]) + 1
    if (l.tx.length >= 4 && span <= 10 && l.total >= Math.max(2000, total90 * 0.08) && clusterIds.size < 1) {
      clusterIds.add(l.name.toLowerCase())
      const cats = [...groupSum(l.tx, t => t.category).entries()].sort((a, b) => b[1] - a[1])
      out.push({
        id: `label-event-${l.name.toLowerCase()}`,
        kind: 'pattern', type: 'trend', severity: 'info', basis: 'Labels',
        title: `"${l.name}" cost ${money(l.total)} over ${span} days`,
        message: `${l.tx.length} transactions labelled ${l.name} on ${dates[0] === dates[dates.length - 1] ? 'one day' : `${span} consecutive days`}, about ${money(l.total / span)} a day. ${cats[0][0]} was ${Math.round((cats[0][1] / l.total) * 100)}% of it${cats[1] ? `, then ${cats[1][0]} (${Math.round((cats[1][1] / l.total) * 100)}%)` : ''}.`,
        recommendation: `Use this as the budget for the next "${l.name}"-type event. It is ${Math.round((l.total / total90) * 100)}% of everything you spent in the last 90 days.`,
        metric: money(l.total),
        priority: 68, amount: l.total,
        action: { label: 'Open ledger', tab: 'ledger' },
      })
    }
  }
  let labelOut = 0
  for (const l of labelRows) {
    if (labelOut >= 2 || clusterIds.has(l.name.toLowerCase())) continue
    if (l.tx.length < 4 || l.total < Math.max(1200, total90 * 0.05)) continue
    const recent = sum(l.tx.filter(t => t.date >= since30).map(t => t.amount))
    const before = sum(l.tx.filter(t => t.date >= since90 && t.date < since30).map(t => t.amount)) / 2
    const cats = [...groupSum(l.tx, t => t.category).entries()].sort((a, b) => b[1] - a[1])
    const spread = cats.length > 1 ? `, spread across ${cats.slice(0, 3).map(([k]) => k).join(', ')}` : ''
    if (before > 0 && recent > before * 1.5 && recent - before > 800) {
      out.push({
        id: `label-up-${l.name.toLowerCase()}`,
        kind: 'alert', type: 'trend', severity: 'warning', basis: 'Labels',
        title: `"${l.name}" spending is ${Math.round((recent / before - 1) * 100)}% above its usual pace`,
        message: `${money(recent)} labelled ${l.name} in the last 30 days against about ${money(before)} a month before that${spread}.`,
        recommendation: `Decide whether this is a phase or the new normal. If it will continue, plan for ${money(recent)} a month.`,
        metric: pct((recent / before - 1) * 100),
        priority: 79,
        action: { label: 'Open ledger', tab: 'ledger' },
      })
    } else {
      out.push({
        id: `label-top-${l.name.toLowerCase()}`,
        kind: 'pattern', type: 'suggestion', severity: 'info', basis: 'Labels',
        title: `"${l.name}" is ${Math.round((l.total / total90) * 100)}% of what you spend`,
        message: `${l.tx.length} transactions, ${money(l.total)} in 90 days, about ${money(l.total / l.tx.length)} each${spread}. A category view would split this up and hide it.`,
        recommendation: `At this pace "${l.name}" costs ${money((l.total / 90) * 365)} a year. Check it matches how much it matters to you.`,
        metric: `${Math.round((l.total / total90) * 100)}%`,
        priority: 61,
        action: { label: 'See labels', tab: 'analytics' },
      })
    }
    labelOut++
  }
  if (!labelRows.length && last90.length >= 20) {
    out.push({
      id: 'label-none',
      kind: 'opportunity', type: 'suggestion', severity: 'info', basis: 'Labels',
      title: 'Labels would make these insights sharper',
      message: `None of your ${last90.length} recent expenses carry a label. Categories say what you bought, labels say why: a trip, a person, work, an event.`,
      recommendation: 'Label a few expenses (Work, Family, Trip) and the cost of each shows up here on its own.',
      priority: 30,
    })
  }

  /* ---- Themes read from descriptions, notes, labels and category together ---- */
  const themeOut: RichInsight[] = []
  for (const th of THEMES) {
    const hits = last90.filter(t => th.re.test(textOf(t)))
    if (hits.length < 4) continue
    const total = sum(hits.map(t => t.amount))
    if (total < Math.max(1200, total90 * 0.04)) continue
    const cats = [...groupSum(hits, t => t.category).entries()].sort((a, b) => b[1] - a[1])
    const recent = sum(hits.filter(t => t.date >= since30).map(t => t.amount))
    const before = sum(hits.filter(t => t.date >= since90 && t.date < since30).map(t => t.amount)) / 2
    const perWeek = hits.length / (90 / 7)
    const spread = cats.length > 1 ? ` It's spread over ${cats.slice(0, 3).map(([k]) => k).join(', ')}, so no single category shows the full cost.` : ''
    const rising = before > 0 && recent > before * 1.5 && recent - before > 700
    themeOut.push({
      id: `theme-${th.id}`,
      kind: rising ? 'alert' : 'pattern', type: 'trend', severity: rising ? 'warning' : 'info', basis: 'Descriptions & notes',
      title: rising ? `${th.name} is up ${Math.round((recent / before - 1) * 100)}% this month` : `${th.name}: ${money(total)} in 90 days`,
      message: `${hits.length} ${th.noun} (about ${perWeek.toFixed(1)} a week) at ${money(total / hits.length)} each.${rising ? ` The last 30 days alone were ${money(recent)}.` : ''}${spread}`,
      recommendation: `${th.tip} would save about ${money(((total / 90) * 365) * th.cut)} a year.`,
      metric: rising ? pct((recent / before - 1) * 100) : `${money((total / 90) * 365)}/yr`,
      priority: rising ? 77 : 64, amount: total,
      action: { label: 'Review transactions', tab: 'ledger' },
    })
  }
  out.push(...themeOut.sort((a, b) => b.priority - a.priority || (b.amount ?? 0) - (a.amount ?? 0)).slice(0, 3))

  /* ---- Impulse and sale-driven purchases, from the words the user wrote ---- */
  const impulse = last90.filter(t => IMPULSE_RE.test([t.description, t.notes, (t.tags ?? []).join(' ')].filter(Boolean).join(' ')))
  const impulseTotal = sum(impulse.map(t => t.amount))
  if (impulse.length >= 3 && impulseTotal >= Math.max(1000, total90 * 0.03)) {
    out.push({
      id: 'impulse-notes',
      kind: 'opportunity', type: 'suggestion', severity: 'info', basis: 'Descriptions & notes',
      title: `${impulse.length} purchases were treats, deals or impulse buys`,
      message: `Based on your own notes and descriptions, ${money(impulseTotal)} went on purchases you described as treats, sales or impulse buys${topCategories(impulse, 2) ? `, mostly ${topCategories(impulse, 2)}` : ''}.`,
      recommendation: `Give these a monthly allowance of ${money(Math.round((impulseTotal / 3) / 100) * 100)}. A discount only saves money on things you were going to buy anyway.`,
      metric: money(impulseTotal),
      priority: 59, amount: impulseTotal,
    })
  }

  /* ---- Payment mode: card, cash and digital, from the account used or the import ---- */
  const acc = new Map(c.accounts.map(a => [a.id, a]))
  const modeOf = (t: Transaction): 'card' | 'cash' | 'digital' => {
    const pm = (t.paymentMode ?? '').toUpperCase()
    const a = acc.get(t.accountId)
    if (a?.type === 'card' || pm === 'CARD' || pm === 'CREDIT') return 'card'
    if (a?.type === 'cash' || pm === 'ATM' || pm === 'CASH') return 'cash'
    return 'digital'
  }
  if (flexible90.length >= 10) {
    const flexTotal = sum(flexible90.map(t => t.amount))
    const card = flexible90.filter(t => modeOf(t) === 'card')
    const cash = flexible90.filter(t => modeOf(t) === 'cash')
    const digital = flexible90.filter(t => modeOf(t) === 'digital')
    const cardTotal = sum(card.map(t => t.amount))
    const cashTotal = sum(cash.map(t => t.amount))
    if (card.length >= 6 && cardTotal >= flexTotal * 0.45) {
      const cardAvg = cardTotal / card.length
      const digAvg = digital.length >= 5 ? sum(digital.map(t => t.amount)) / digital.length : 0
      const cards = c.accounts.filter(a => a.type === 'card' && (a.creditLimit ?? 0) > 0)
      const dues = sum(cards.map(a => Math.max(0, (a.creditLimit ?? 0) - (a.balance || 0))))
      out.push({
        id: 'mode-card-heavy',
        kind: 'pattern', type: 'trend', severity: 'info', basis: 'Payment mode',
        title: `${Math.round((cardTotal / flexTotal) * 100)}% of everyday spending goes on cards`,
        message: `${money(cardTotal)} across ${card.length} card payments in 90 days, mostly ${topCategories(card, 2)}.${digAvg > 0 && cardAvg > digAvg * 1.4 ? ` A card purchase averages ${money(cardAvg)} against ${money(digAvg)} by UPI or bank, so cards carry your bigger buys.` : ''}`,
        recommendation: dues > 0
          ? `Card dues stand at ${money(dues)} right now. Treat that as already spent when you plan the month.`
          : `Spending on credit is billed later, so it's easy to lose track. Review the card total weekly, not at statement time.`,
        metric: `${Math.round((cardTotal / flexTotal) * 100)}%`,
        priority: 60,
        action: { label: 'Accounts', tab: 'accounts' },
      })
    }
    if (cash.length >= 8 && cashTotal >= flexTotal * 0.3) {
      out.push({
        id: 'mode-cash-heavy',
        kind: 'pattern', type: 'trend', severity: 'info', basis: 'Payment mode',
        title: `${Math.round((cashTotal / flexTotal) * 100)}% of your spending is in cash`,
        message: `${cash.length} cash payments worth ${money(cashTotal)} in 90 days, mostly ${topCategories(cash, 2)}. Cash is the easiest money to lose track of.`,
        recommendation: `Log each cash spend the same day. If your cash balance and this total drift apart, unlogged spending is the likely gap.`,
        metric: `${Math.round((cashTotal / flexTotal) * 100)}%`,
        priority: 57,
        action: { label: 'Accounts', tab: 'accounts' },
      })
    }
  }

  /* ---- Categories that rose three months in a row ---- */
  const months = monthsBack(now, 3).reverse() // oldest first
  const monthTx = months.map(m => c.spend.filter(t => monthKey(t.date) === m))
  if (monthTx.every(x => x.length > 0)) {
    const cats = new Set(monthTx.flat().map(t => t.category))
    const floor = Math.max(1500, (c.usualMonth ?? 0) * 0.05)
    const creeping = [...cats]
      .filter(cat => !isFixedCategory(cat))
      .map(cat => monthTx.map(x => sum(x.filter(t => t.category === cat).map(t => t.amount))))
      .map((v, i) => ({ cat: [...cats].filter(k => !isFixedCategory(k))[i], v }))
      .filter(({ v }) => v[0] > 0 && v[1] >= v[0] * 1.1 && v[2] >= v[1] * 1.1 && v[2] >= floor)
      .sort((a, b) => b.v[2] - b.v[0] - (a.v[2] - a.v[0]))[0]
    if (creeping) {
      const [a, b, d] = creeping.v
      out.push({
        id: `creep-${creeping.cat}`,
        kind: 'alert', type: 'trend', severity: 'warning', basis: 'Spending history',
        title: `${creeping.cat} has grown three months running`,
        message: `${money(a)}, then ${money(b)}, then ${money(d)}. That is ${Math.round((d / a - 1) * 100)}% higher than three months ago, with no single large purchase behind it. Slow increases like this rarely get noticed.`,
        recommendation: `Cap ${creeping.cat} at ${money(Math.round(b / 100) * 100)} for next month. Going back to that level saves about ${money((d - b) * 12)} a year.`,
        metric: pct((d / a - 1) * 100),
        priority: 76, category: creeping.cat,
        action: { label: 'Set a budget', tab: 'budgets' },
      })
    }
  }

  /* ---- Income stability ---- */
  const incMonths = monthsBack(now, 4)
    .map(m => sum(c.income.filter(t => monthKey(t.date) === m).map(t => t.amount)))
    .filter(v => v > 0)
  if (incMonths.length >= 3) {
    const mean = sum(incMonths) / incMonths.length
    const sd = Math.sqrt(sum(incMonths.map(v => (v - mean) ** 2)) / incMonths.length)
    const cv = sd / mean
    if (cv > 0.25) {
      const low = Math.min(...incMonths), high = Math.max(...incMonths)
      out.push({
        id: 'income-variable',
        kind: 'pattern', type: 'trend', severity: 'info', basis: 'Income',
        title: `Your income swings ${Math.round(cv * 100)}% from month to month`,
        message: `Monthly income ranged from ${money(low)} to ${money(high)} over the last ${incMonths.length} months, averaging ${money(mean)}.`,
        recommendation: `Plan fixed costs against your lowest month (${money(low)}), not the average, and keep ${c.usualMonth ? money(c.usualMonth * 3) : 'three months of spending'} as a buffer.`,
        metric: `±${Math.round(cv * 100)}%`,
        priority: 57,
        action: { label: 'Goals', tab: 'goals' },
      })
    }
  }

  return out
}

import type { Metadata } from 'next'
import { LegalPage, SUPPORT_EMAIL } from '@/components/legal/legal-page'

export const metadata: Metadata = { title: 'Terms of Service · PennyFlow', alternates: { canonical: '/terms' } }

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      intro="By using PennyFlow you agree to these terms. PennyFlow is a personal finance tracker for individuals."
    >
      <section>
        <h2>The service</h2>
        <p>PennyFlow lets you record and analyse your own money. Core manual tracking, local backup and data export are free. Plus and Pro are optional paid plans. Plus adds deeper analysis, insights and advanced exports. Pro adds automatic bank and UPI import and unlimited auto-categorise rules.</p>
      </section>
      <section>
        <h2>Your data and your responsibility</h2>
        <p>You own your data. Keep your own backups. Balances and reports are calculated from what you enter or import, so they are only as accurate as that information. PennyFlow is not financial, tax, investment or legal advice.</p>
      </section>
      <section>
        <h2>Subscriptions and cancellation</h2>
        <ul>
          <li>Plus and Pro renew monthly or yearly until cancelled. Prices and renewal dates are shown before you pay.</li>
          <li>You can cancel renewal in Plan &amp; billing at any time. Your plan stays active until the end of the paid period. If you upgrade from Plus to Pro, the Plus renewal stops and Pro starts immediately.</li>
          <li>If a paid plan ends, your data stays on your device and remains readable and exportable. Cloud backup stays free. Features above your new plan, such as extra rules, stop running but nothing is deleted.</li>
          <li>Refunds follow the policy shown at checkout and applicable law.</li>
        </ul>
      </section>
      <section>
        <h2>Acceptable use</h2>
        <p>Do not misuse the service, attempt to access other users&apos; data, overload our systems, or upload unlawful content in support requests.</p>
      </section>
      <section>
        <h2>Availability</h2>
        <p>We work to keep PennyFlow available but provide it as is. Features that depend on third parties, such as bank connections, may be unavailable in your region or at times.</p>
      </section>
      <section>
        <h2>Liability</h2>
        <p>To the extent permitted by law, we are not liable for indirect losses or for losses caused by data you did not back up. Nothing here limits rights you have under consumer law.</p>
      </section>
      <section>
        <h2>Ending your account</h2>
        <p>You can delete your account at any time. See <a href="/account-deletion">account deletion</a>. We may suspend accounts that breach these terms.</p>
      </section>
      <section>
        <h2>Changes and contact</h2>
        <p>We will update this page when terms change. Contact <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      </section>
    </LegalPage>
  )
}

import type { Metadata } from 'next'
import { LegalPage, SUPPORT_EMAIL } from '@/components/legal/legal-page'

export const metadata: Metadata = { title: 'Privacy Policy · PennyFlow', alternates: { canonical: '/privacy' } }

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro="PennyFlow is a personal finance tracker. Your financial records live on your own device by default. This page explains exactly what leaves it, when, and how you can delete it."
    >
      <section>
        <h2>What stays on your device</h2>
        <p>Transactions, accounts, budgets, goals, debts, lending, receipts, notes and settings are stored in your browser or app storage (IndexedDB and local storage). Without signing in, none of this is sent to us.</p>
      </section>
      <section>
        <h2>What we store if you sign in</h2>
        <ul>
          <li><strong>Account identity</strong>: your Google account name, email and ID, handled by Supabase Authentication.</li>
          <li><strong>Cloud backup (optional)</strong>: a complete copy of your PennyFlow data, including imported bank narrations and receipt images if you have them, stored in your private row in our database. Only you can read it. You can restore it or delete it at any time in Settings.</li>
          <li><strong>Billing</strong>: plan, status, dates and payment references from Razorpay. We never receive or store card or UPI credentials.</li>
          <li><strong>Bank connection consent records</strong>: consent status and audit events only. Fetched bank data is returned to your device and not kept on our server.</li>
        </ul>
      </section>
      <section>
        <h2>Support requests</h2>
        <p>If you contact support, we store your message, any screenshots you attach, a random support session ID, and basic diagnostics (app version, platform, screen size, language, time zone). Signed-in tickets include your account email. Support email notifications are sent through Resend.</p>
      </section>
      <section>
        <h2>What we do not do</h2>
        <ul>
          <li>No advertising and no sale of personal data.</li>
          <li>No behavioural analytics or third-party tracking SDKs in the app.</li>
          <li>We do not read SMS or notifications.</li>
        </ul>
      </section>
      <section>
        <h2>Service providers</h2>
        <p>Supabase (authentication, database, storage), Google (sign-in), Razorpay (payments), Resend (support email) and Vercel (hosting). Each processes data only to provide its service.</p>
      </section>
      <section>
        <h2>Security</h2>
        <p>Data is encrypted in transit. Cloud data is protected by per-user access rules. Data on your device is protected by your device&apos;s own security; the in-app PIN is a privacy screen and does not encrypt stored records.</p>
      </section>
      <section>
        <h2>Retention and deletion</h2>
        <p>Cloud backups are kept until you delete them or delete your account. When you delete your account we remove your cloud data, support tickets and attachments, stop any renewal, revoke bank consents and delete your sign-in. We may keep payment records we are legally required to keep, without linking them to a sign-in.</p>
        <p>See <a href="/account-deletion">how to delete your account</a>.</p>
      </section>
      <section>
        <h2>Your choices</h2>
        <p>You can export your data (CSV or full backup), restore it, delete your cloud copy, or delete your account in Settings. To ask for anything else, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      </section>
      <section>
        <h2>Not financial advice</h2>
        <p>PennyFlow records and summarises information you provide. It does not give investment, tax or legal advice and does not lend or move money.</p>
      </section>
    </LegalPage>
  )
}

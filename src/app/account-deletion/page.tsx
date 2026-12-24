import type { Metadata } from 'next'
import { LegalPage, SUPPORT_EMAIL } from '@/components/legal/legal-page'

export const metadata: Metadata = { title: 'Delete your account · PennyFlow', alternates: { canonical: '/account-deletion' } }

export default function AccountDeletionPage() {
  return (
    <LegalPage
      title="Delete your PennyFlow account"
      intro="You can delete your account and data yourself, inside the app, at any time."
    >
      <section>
        <h2>In the app</h2>
        <ol className="space-y-1">
          <li>Open PennyFlow and go to <strong>More → Settings</strong>.</li>
          <li>Scroll to <strong>Danger Zone</strong> and choose <strong>Delete Account</strong>.</li>
          <li>PennyFlow first saves a complete backup file to your device, then confirms the deletion.</li>
        </ol>
      </section>
      <section>
        <h2>What is deleted</h2>
        <ul>
          <li>Your cloud backup and any older synced data.</li>
          <li>Support tickets and screenshots linked to your account.</li>
          <li>Bank connection consents (revoked with the provider) and their audit records.</li>
          <li>Active Plus renewals (cancelled immediately).</li>
          <li>Your sign-in account.</li>
          <li>All PennyFlow data and settings stored on the device you used.</li>
        </ul>
      </section>
      <section>
        <h2>What may be kept</h2>
        <p>Payment records that law requires us to keep may be retained without a link to a sign-in. Nothing else is kept.</p>
      </section>
      <section>
        <h2>Cannot access the app?</h2>
        <p>Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from the address you signed in with and ask for deletion. We will confirm by reply.</p>
      </section>
    </LegalPage>
  )
}

import Link from 'next/link'

import { SUPPORT_EMAIL } from '@/lib/app-info'
import { LegalBackButton } from './legal-back-button'
export const LEGAL_VERSION = '2026-12-24'
export { SUPPORT_EMAIL }

export function LegalPage({
  title,
  intro,
  children,
}: {
  title: string
  intro: string
  children: React.ReactNode
}) {
  return (
    <main className="mx-auto min-h-screen max-w-2xl bg-white px-5 py-10 text-[15px] leading-7 text-neutral-800">
      <LegalBackButton />
      <nav aria-label="Legal pages" className="mb-8 flex flex-wrap gap-4 text-sm font-semibold text-[#4c3fd6]">
        <Link href="/">PennyFlow</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/account-deletion">Delete your account</Link>
      </nav>
      <h1 className="text-3xl font-bold text-neutral-950">{title}</h1>
      <p className="mt-1 text-sm text-neutral-500">Version {LEGAL_VERSION}</p>
      <p className="mt-5">{intro}</p>
      <div className="mt-6 space-y-6 [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-neutral-950 [&_li]:ml-5 [&_li]:list-disc [&_a]:font-semibold [&_a]:text-[#4c3fd6] [&_a]:underline">
        {children}
      </div>
      <p className="mt-10 border-t border-neutral-200 pt-5 text-sm text-neutral-500">
        Questions? Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
      </p>
    </main>
  )
}

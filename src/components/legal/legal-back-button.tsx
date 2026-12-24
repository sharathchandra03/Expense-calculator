'use client'

import { ArrowLeft } from 'lucide-react'

/** Top-left back button for the standalone legal pages. Returns to the page the user came from. */
export function LegalBackButton() {
  const goBack = () => {
    if (window.history.length > 1) window.history.back()
    // Full navigation on purpose: this is a standalone page outside the app router tree.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    else window.location.href = '/'
  }
  return (
    <button
      type="button"
      onClick={goBack}
      aria-label="Back"
      className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100 text-neutral-900 transition-colors hover:bg-neutral-200 active:scale-95"
    >
      <ArrowLeft className="h-5 w-5" />
    </button>
  )
}

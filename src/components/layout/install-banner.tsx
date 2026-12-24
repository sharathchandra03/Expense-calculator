'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Download, X } from 'lucide-react'

const DISMISS_KEY = 'pennyflow-install-banner-dismissed'
const SHOW_AGAIN_AFTER_MS = 7 * 24 * 60 * 60 * 1000

/** True when the page is already running as the installed app (TWA / PWA). */
function isInstalledApp(): boolean {
  if (window.matchMedia('(display-mode: standalone)').matches) return true
  try {
    if (document.referrer.startsWith('android-app://')) sessionStorage.setItem('pennyflow-in-twa', '1')
    if (sessionStorage.getItem('pennyflow-in-twa') === '1') return true
  } catch {}
  return false
}

/** Small dismissible banner on the website that points visitors to the Android app download page. */
export function InstallBanner() {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (isInstalledApp()) return
    try {
      const dismissedAt = Number(localStorage.getItem(DISMISS_KEY) || 0)
      if (dismissedAt && Date.now() - dismissedAt < SHOW_AGAIN_AFTER_MS) return
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVisible(true)
  }, [])

  if (!visible) return null

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())) } catch {}
    setVisible(false)
  }

  return (
    <div className="absolute inset-x-3 top-3 z-40 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#4c3fd6] to-[#7c5cff] p-2.5 pl-3.5 text-white shadow-[0_12px_30px_-10px_rgba(76,63,214,0.7)]" style={{ marginTop: 'env(safe-area-inset-top)' }}>
      <Download className="h-5 w-5 flex-shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-bold leading-tight">Get the PennyFlow app</p>
        <p className="text-[11px] text-white/75">Faster, full screen, works offline</p>
      </div>
      <Link href="/download" className="flex-shrink-0 rounded-full bg-white px-3.5 py-2 text-[12px] font-bold text-[#4c3fd6] active:scale-95">
        Install
      </Link>
      <button type="button" onClick={dismiss} aria-label="Dismiss" className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-white/15">
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}

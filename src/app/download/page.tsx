import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Download PennyFlow for Android',
  description: 'Install the PennyFlow Android app.',
  alternates: { canonical: '/download' },
}

const APK_PATH = '/downloads/PennyFlow.apk'

const STEPS = [
  'Tap “Download for Android” and open the PennyFlow.apk file when it finishes.',
  'If Android asks, allow “Install unknown apps” for your browser, then go back and tap Install.',
  'Open PennyFlow from your home screen.',
]

export default function DownloadPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center bg-[#f3f1fb] px-6 py-12 text-center text-neutral-900">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/app-assets/pennyflow-logo.png" alt="" width={88} height={88} className="h-22 w-22 rounded-[26px] shadow-[0_20px_55px_rgba(79,70,229,0.24)]" style={{ height: 88, width: 88 }} />
      <h1 className="mt-5 text-3xl font-bold tracking-tight">PennyFlow for Android</h1>
      <p className="mt-2 text-[15px] text-neutral-600">Money, beautifully organized. Private by design.</p>

      <a
        href={APK_PATH}
        download="PennyFlow.apk"
        className="mt-8 w-full rounded-2xl bg-gradient-to-r from-[#4c3fd6] to-[#7c5cff] px-6 py-4 text-[16px] font-bold text-white shadow-[0_16px_36px_-12px_rgba(76,63,214,0.7)] active:scale-[0.99]"
      >
        Download for Android
      </a>
      <p className="mt-2 text-xs text-neutral-500">Android 7.0 or newer</p>

      <ol className="mt-8 w-full space-y-3 text-left">
        {STEPS.map((step, i) => (
          <li key={step} className="flex gap-3 rounded-2xl bg-white p-4 text-[14px] leading-snug shadow-sm">
            <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[#6d5efc] text-xs font-bold text-white">{i + 1}</span>
            <span>{step}</span>
          </li>
        ))}
      </ol>

      <div className="mt-8 w-full rounded-2xl border border-[#6d5efc]/20 bg-white/60 p-4 text-left text-[13px] leading-snug text-neutral-600">
        <p className="font-semibold text-neutral-900">On a laptop or iPhone?</p>
        <p className="mt-1">Open this page on your Android phone to install the app. You can also use PennyFlow right here in your browser. On iPhone, tap Share, then “Add to Home Screen”.</p>
      </div>

      <Link href="/" className="mt-8 text-sm font-semibold text-[#4c3fd6]">Open PennyFlow in the browser</Link>
    </main>
  )
}

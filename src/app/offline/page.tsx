export const metadata = { title: 'Offline · PennyFlow', robots: { index: false } }

export default function OfflinePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#f3f1fb] p-6 text-center text-[#171326]">
      <h1 className="text-2xl font-bold">You are offline</h1>
      <p className="max-w-sm text-sm leading-6 opacity-70">
        PennyFlow stores your data on this device. Screens you have already opened still work.
        Reconnect to open a screen that has not loaded yet.
      </p>
      {/* Full reload on purpose: it must hit the service worker, not client routing. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/" className="mt-2 inline-flex min-h-11 items-center rounded-2xl bg-[#6d5efc] px-5 text-sm font-bold text-white">Open PennyFlow</a>
    </main>
  )
}

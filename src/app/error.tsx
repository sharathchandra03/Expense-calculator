'use client'

export default function RouteError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-bold">Something went wrong</h1>
      <p className="max-w-sm text-sm opacity-70">Your saved data is safe on this device. Try again.</p>
      <button onClick={() => retry()} className="min-h-11 rounded-2xl bg-[#6d5efc] px-5 text-sm font-bold text-white">Try again</button>
    </main>
  )
}

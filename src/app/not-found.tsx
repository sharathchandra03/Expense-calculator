import Link from 'next/link'

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-xl font-bold">Page not found</h1>
      <Link href="/" className="inline-flex min-h-11 items-center rounded-2xl bg-[#6d5efc] px-5 text-sm font-bold text-white">Back to PennyFlow</Link>
    </main>
  )
}

'use client'

import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { supabase, isSupabaseConfigured, checkSupabaseReachable } from '@/lib/supabase'
import { LocalDataService, type LocalAccessResult } from '@/services/LocalDataService'
import type { User, Session } from '@supabase/supabase-js'
import { Cloud, Download, LockKeyhole, LogIn, Trash2 } from 'lucide-react'

interface AuthContextType {
  user: User | null
  session: Session | null
  loading: boolean
  isConfigured: boolean
  reachable: boolean | null
  signInWithGoogle: () => Promise<{ error?: string }>
  signOut: () => Promise<void>
  checkReachability: () => Promise<boolean>
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  loading: true,
  isConfigured: false,
  reachable: null,
  signInWithGoogle: async () => ({}),
  signOut: async () => {},
  checkReachability: async () => false,
})

function cleanOAuthParamsFromUrl() {
  try {
    const url = new URL(window.location.href)
    const oauthParams = ['code', 'state', 'error', 'error_description', 'provider_token']
    let changed = false
    oauthParams.forEach(param => {
      if (url.searchParams.has(param)) {
        url.searchParams.delete(param)
        changed = true
      }
    })
    if (url.hash && /access_token|refresh_token|expires_in/.test(url.hash)) {
      url.hash = ''
      changed = true
    }
    if (changed) window.history.replaceState({}, '', url.toString())
  } catch {
    // URL cleanup is cosmetic.
  }
}

function DataAccessBlocker({
  access,
  user,
  onSignIn,
  onSignOutOnly,
  onClear,
}: {
  access: LocalAccessResult
  user: User | null
  onSignIn: () => Promise<void>
  onSignOutOnly: () => Promise<void>
  onClear: () => Promise<void>
}) {
  const [busy, setBusy] = useState<'signin' | 'signout' | 'clear' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async (kind: 'signin' | 'signout' | 'clear', action: () => Promise<void>) => {
    setBusy(kind)
    setError(null)
    try {
      await action()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The action could not be completed.')
      setBusy(null)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f3f1fb] p-5 text-[#171326] dark:bg-[#090812] dark:text-white">
      <section className="w-full max-w-md rounded-[28px] border border-black/5 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-[#15131f]" aria-labelledby="local-data-title">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#6d5efc]/10 text-[#6d5efc]">
          <LockKeyhole className="h-6 w-6" />
        </div>
        <h1 id="local-data-title" className="mt-5 text-2xl font-bold">Your local data is locked</h1>
        <p className="mt-2 text-sm leading-6 text-black/60 dark:text-white/65">
          {access.reason === 'different_account'
            ? 'This browser contains finance data owned by a different PennyFlow account. PennyFlow blocked the app before showing or uploading those records.'
            : 'This browser contains finance data from a signed-in account. Sign in with the same account to unlock it.'}
        </p>

        <div className="mt-5 space-y-3">
          {user ? (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void run('signout', onSignOutOnly)}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#6d5efc] px-4 text-sm font-bold text-white disabled:opacity-60"
            >
              <LogIn className="h-4 w-4" />
              {busy === 'signout' ? 'Signing out…' : 'Sign out and use the data owner account'}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy !== null || !isSupabaseConfigured}
              onClick={() => void run('signin', onSignIn)}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#6d5efc] px-4 text-sm font-bold text-white disabled:opacity-60"
            >
              <Cloud className="h-4 w-4" />
              {busy === 'signin' ? 'Opening sign in…' : 'Sign in to unlock'}
            </button>
          )}

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void run('clear', onClear)}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-red-500/20 bg-red-500/5 px-4 text-sm font-semibold text-red-600 disabled:opacity-60 dark:text-red-400"
          >
            {busy === 'clear' ? <Download className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
            {busy === 'clear' ? 'Creating safety backup…' : 'Back up, then clear this device'}
          </button>
        </div>
        {error && <p role="alert" className="mt-4 rounded-xl bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-300">{error}</p>}
        <p className="mt-4 text-[11px] leading-5 text-black/45 dark:text-white/45">
          Clearing this device never cancels a subscription or deletes a cloud account. Use Delete Account inside Settings for that.
        </p>
      </section>
    </main>
  )
}

function AuthLoadingScreen() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background text-foreground" role="status" aria-label="PennyFlow is loading">
      <div className="flex flex-col items-center gap-3">
        <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-primary/25 border-t-primary" />
        <p className="text-sm font-medium text-muted-foreground">Loading PennyFlow…</p>
      </div>
    </main>
  )
}
const PUBLIC_PATHS = ['/privacy', '/terms', '/account-deletion', '/offline']

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const isPublicPage = PUBLIC_PATHS.includes(pathname ?? '')
  const [user, setUser] = useState<User | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [reachable, setReachable] = useState<boolean | null>(null)
  const [access, setAccess] = useState<LocalAccessResult | null>(null)

  const checkReachability = async (): Promise<boolean> => {
    const ok = await checkSupabaseReachable()
    setReachable(ok)
    return ok
  }

  const lastResolvedUserId = useRef<string | null | undefined>(undefined)
  const resolveSession = async (nextSession: Session | null) => {
    const nextUser = nextSession?.user ?? null
    const nextId = nextUser?.id ?? null
    setSession(nextSession)
    // Same user (token refresh, tab focus): keep the app mounted. Only a real
    // identity change re-checks ownership, and then the loading screen shows.
    if (lastResolvedUserId.current !== nextId) {
      setUser(nextUser)
      setAccess(null)
      setLoading(true)
    }
    lastResolvedUserId.current = nextId
    const result = await LocalDataService.resolveAccess(nextId)
    setUser(nextUser)
    setAccess(result)
    setLoading(false)
    if (nextSession) cleanOAuthParamsFromUrl()
  }

  useEffect(() => {
    let active = true
    if (!isSupabaseConfigured) {
      LocalDataService.resolveAccess(null).then(result => {
        if (!active) return
        setReachable(false)
        setAccess(result)
        setLoading(false)
      })
      return () => { active = false }
    }

    checkSupabaseReachable().then(value => { if (active) setReachable(value) })
    supabase.auth.getSession()
      .then(({ data }) => { if (active) return resolveSession(data.session) })
      .catch(() => {
        if (!active) return
        LocalDataService.resolveAccess(null).then(result => {
          if (!active) return
          setAccess(result)
          setLoading(false)
        })
      })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (active) void resolveSession(nextSession)
    })
    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  const signInWithGoogle = async (): Promise<{ error?: string }> => {
    if (!isSupabaseConfigured) return { error: 'Cloud sign-in is not configured on this build.' }

    const ok = await checkSupabaseReachable()
    setReachable(ok)
    if (!ok) {
      return { error: 'The cloud server cannot be reached. Your local data has not been changed.' }
    }

    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
        queryParams: { access_type: 'offline', prompt: 'consent' },
      },
    })
    return error ? { error: error.message } : {}
  }

  const createSafetyBackup = async () => {
    let backedUp = false
    if (user) {
      const { SyncService } = await import('@/services/SyncService')
      const cloud = await SyncService.pushToCloud(user.id).catch(() => ({ success: false }))
      backedUp = cloud.success
    }
    if (!backedUp) {
      const { DataExportService } = await import('@/services/DataExportService')
      const local = await DataExportService.downloadFullBackup().catch(() => ({ success: false }))
      backedUp = local.success
    }
    if (!backedUp) throw new Error('PennyFlow stopped because it could not create a complete safety backup.')
  }

  const signOut = async () => {
    await createSafetyBackup()
    await LocalDataService.clearDevice()
    if (isSupabaseConfigured) {
      const { error } = await supabase.auth.signOut()
      if (error) throw new Error(`Could not sign out: ${error.message}`)
    }
    setUser(null)
    setSession(null)
    window.location.reload()
  }

  const signOutWithoutClearingOwnerData = async () => {
    if (isSupabaseConfigured) {
      const { error } = await supabase.auth.signOut()
      if (error) throw new Error(`Could not sign out: ${error.message}`)
    }
    window.location.reload()
  }

  const clearBlockedData = async () => {
    if (!window.confirm('Create a complete backup, then permanently clear the finance data stored in this browser?')) return
    const { DataExportService } = await import('@/services/DataExportService')
    const backup = await DataExportService.downloadFullBackup()
    if (!backup.success) throw new Error(backup.error || 'The safety backup did not complete.')
    await LocalDataService.clearDevice({ nextOwnerUserId: user?.id })
    setAccess(await LocalDataService.resolveAccess(user?.id ?? null))
    window.location.reload()
  }

  const value = { user, session, loading, isConfigured: isSupabaseConfigured, reachable, signInWithGoogle, signOut, checkReachability }

  // Legal pages hold no finance data and must be readable without signing in.
  if (isPublicPage) return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>

  if (!loading && access && !access.allowed) {
    return (
      <AuthContext.Provider value={value}>
        <DataAccessBlocker
          access={access}
          user={user}
          onSignIn={async () => {
            const result = await signInWithGoogle()
            if (result.error) throw new Error(result.error)
          }}
          onSignOutOnly={signOutWithoutClearingOwnerData}
          onClear={clearBlockedData}
        />
      </AuthContext.Provider>
    )
  }

  return (
    <AuthContext.Provider value={value}>
      {access?.allowed ? children : <AuthLoadingScreen />}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)

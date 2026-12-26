import { db, SupportTicket, SupportTicketCategory, SupportTicketDiagnostics, SupportTicketAttachment, generateUUID } from '@/db/schema'
import { APP_VERSION } from '@/lib/app-info'
import { supabase, isSupabaseConfigured } from '@/lib/supabase'

// ============================================================================
// TICKET ID GENERATOR
// ============================================================================

/**
 * Generate a unique, human-readable ticket ID (e.g., PF-7A3X2)
 */
export function generateTicketId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // No ambiguous chars (0/O, 1/I/L)
  let code = ''
  for (let i = 0; i < 5; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return `PF-${code}`
}

// ============================================================================
// SESSION ID (anonymous guest tracking)
// ============================================================================

/**
 * Get or create a persistent anonymous session ID for guest users.
 * Stored in localStorage so it survives page reloads but not cross-device.
 */
export function getSessionId(): string {
  const key = 'pennyflow-support-session-id'
  let sessionId = localStorage.getItem(key)
  if (!sessionId) {
    sessionId = `guest_${generateUUID()}`
    localStorage.setItem(key, sessionId)
  }
  return sessionId
}

// ============================================================================
// DIAGNOSTICS COLLECTOR
// ============================================================================

/**
 * Automatically collect device/app diagnostics without prompting the user.
 * This data helps debug issues efficiently.
 */
export function collectDiagnostics(): SupportTicketDiagnostics {
  const ua = navigator.userAgent
  const platform = detectPlatform(ua)
  const os = detectOS(ua)
  const deviceType = detectDeviceType(ua)

  // Get theme from localStorage or provider
  const theme = localStorage.getItem('pennyflow-theme') || 
                document.documentElement.classList.contains('dark') ? 'dark' : 'light'

  return {
    appVersion: APP_VERSION,
    platform,
    deviceType,
    os: os.name,
    osVersion: os.version,
    screenSize: `${window.innerWidth}x${window.innerHeight}`,
    theme,
    language: navigator.language || 'en',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    timestamp: new Date().toISOString(),
    internetStatus: navigator.onLine ? 'online' : 'offline',
    sessionId: getSessionId(),
  }
}

function detectPlatform(ua: string): string {
  if (/android/i.test(ua)) return 'Android'
  if (/iPad|iPhone|iPod/.test(ua)) return 'iOS'
  if (/Win/.test(ua)) return 'Windows'
  if (/Mac/.test(ua)) return 'macOS'
  if (/Linux/.test(ua)) return 'Linux'
  return 'Unknown'
}

function detectOS(ua: string): { name: string; version: string } {
  const osPatterns: Array<{ regex: RegExp; name: string }> = [
    { regex: /Windows NT (\d+\.\d+)/, name: 'Windows' },
    { regex: /Mac OS X (\d+[._]\d+[._]?\d*)/, name: 'macOS' },
    { regex: /Android (\d+\.?\d*)/, name: 'Android' },
    { regex: /iPhone OS (\d+_\d+)/, name: 'iOS' },
    { regex: /Linux/, name: 'Linux' },
  ]

  for (const { regex, name } of osPatterns) {
    const match = ua.match(regex)
    if (match) {
      return { name, version: (match[1] || '').replace(/_/g, '.') }
    }
  }
  return { name: 'Unknown', version: '' }
}

function detectDeviceType(ua: string): string {
  if (/Mobi|Android.*Mobile|iPhone/.test(ua)) return 'Mobile'
  if (/iPad|Android(?!.*Mobile)|Tablet/.test(ua)) return 'Tablet'
  return 'Desktop'
}


// ============================================================================
// TICKET SUBMISSION
// ============================================================================

export interface SubmitTicketData {
  category: SupportTicketCategory
  subject: string
  description: string
  stepsToReproduce?: string
  expectedBehaviour?: string
  actualBehaviour?: string
  problemToSolve?: string
  suggestion?: string
  rating?: number
  attachments?: SupportTicketAttachment[]
}

/**
 * Submit a new support ticket. Saves locally first (offline-first),
 * then attempts to sync if online.
 */
export async function submitSupportTicket(data: SubmitTicketData): Promise<SupportTicket> {
  const ticketId = generateTicketId()
  const diagnostics = collectDiagnostics()
  const now = new Date().toISOString()

  const ticket: SupportTicket = {
    id: ticketId,
    userId: diagnostics.userId,
    guestId: diagnostics.userId ? undefined : diagnostics.sessionId,
    category: data.category,
    subject: data.subject,
    description: data.description,
    stepsToReproduce: data.stepsToReproduce,
    expectedBehaviour: data.expectedBehaviour,
    actualBehaviour: data.actualBehaviour,
    problemToSolve: data.problemToSolve,
    suggestion: data.suggestion,
    rating: data.rating,
    attachments: data.attachments || [],
    diagnostics,
    priority: determinePriority(data.category),
    status: 'open',
    createdAt: now,
    updatedAt: now,
    syncStatus: 'pending', // upgraded to 'synced' below once pushed to Supabase
    messages: [],
  }

  // Save to local DB
  await db.supportTickets.add(ticket)

  // Log to system
  await db.systemLogs.add({
    id: generateUUID(),
    timestamp: now,
    type: 'system',
    description: `Support ticket ${ticketId} submitted: ${data.subject}`,
  })

  // Attempt to push to Supabase so the submission is captured server-side.
  // Offline-first: if this fails (offline / not configured), the ticket stays
  // 'pending' locally and syncPendingTickets() retries when back online.
  if (navigator.onLine && isSupabaseConfigured) {
    try {
      await pushTicketToSupabase(ticket)
      await db.supportTickets.update(ticketId, { syncStatus: 'synced' })
      ticket.syncStatus = 'synced'
    } catch {
      await db.supportTickets.update(ticketId, { syncStatus: 'pending' })
      ticket.syncStatus = 'pending'
    }
  } else {
    // No backend available — keep locally, mark pending for later sync.
    await db.supportTickets.update(ticketId, { syncStatus: 'pending' })
    ticket.syncStatus = 'pending'
  }

  return ticket
}

// ============================================================================
// SUPABASE PUSH (server-side capture)
// ============================================================================

const SUPPORT_BUCKET = 'support-attachments'


/**
 * Push a locally-saved ticket to Supabase: upload each screenshot to Storage,
 * then insert the ticket row (attributed to the signed-in account when there
 * is one). Returns true on success.
 *
 * Throws on failure so callers can mark the ticket 'pending'/'failed' and retry.
 */
export async function pushTicketToSupabase(ticket: SupportTicket): Promise<boolean> {
  if (!isSupabaseConfigured) return false

  // The server validates the ticket, rate-limits it, stores attachments and
  // attributes it to the signed-in account (if any) from the verified token.
  const { data: { session } } = await supabase.auth.getSession()
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`

  const { userId: _omitIdentity, ...diagnostics } = ticket.diagnostics
  void _omitIdentity
  const response = await fetch('/api/support', {
    method: 'POST',
    headers,
    cache: 'no-store',
    body: JSON.stringify({
      id: ticket.id,
      guestId: session?.user ? undefined : (ticket.guestId ?? ticket.diagnostics.sessionId),
      category: ticket.category,
      subject: ticket.subject,
      description: ticket.description || undefined,
      stepsToReproduce: ticket.stepsToReproduce || undefined,
      expectedBehaviour: ticket.expectedBehaviour || undefined,
      actualBehaviour: ticket.actualBehaviour || undefined,
      problemToSolve: ticket.problemToSolve || undefined,
      suggestion: ticket.suggestion || undefined,
      rating: ticket.rating || undefined,
      priority: ticket.priority,
      diagnostics,
      attachments: (ticket.attachments || [])
        .filter(att => att.data)
        .map(att => ({ id: att.id, name: att.name, type: att.type, data: att.data })),
    }),
  })
  if (!response.ok) throw new Error(`Support request failed (${response.status})`)
  return true
}

/**
 * Determine initial priority based on category
 */
function determinePriority(category: SupportTicketCategory): SupportTicket['priority'] {
  switch (category) {
    case 'bug':
      return 'high'
    case 'issue':
      return 'medium'
    case 'feature_request':
      return 'low'
    case 'question':
      return 'low'
    case 'feedback':
      return 'low'
    default:
      return 'medium'
  }
}

// ============================================================================
// OFFLINE QUEUE & SYNC
// ============================================================================

/**
 * Retry syncing any pending tickets when connection is restored.
 * Call this on 'online' event.
 */
export async function syncPendingTickets(): Promise<number> {
  const pendingTickets = await db.supportTickets
    .where('syncStatus')
    .equals('pending')
    .toArray()

  if (!isSupabaseConfigured || !navigator.onLine) return 0

  let synced = 0
  for (const ticket of pendingTickets) {
    try {
      await pushTicketToSupabase(ticket)
      await db.supportTickets.update(ticket.id, {
        syncStatus: 'synced',
        updatedAt: new Date().toISOString(),
      })
      synced++
    } catch {
      // Leave as 'pending' so we retry on the next online event rather than
      // marking 'failed' (which would never be retried automatically).
      await db.supportTickets.update(ticket.id, { syncStatus: 'pending' })
    }
  }

  return synced
}

/**
 * Get all user's support tickets (for ticket history)
 */
export async function getUserTickets(): Promise<SupportTicket[]> {
  return db.supportTickets
    .orderBy('createdAt')
    .reverse()
    .toArray()
}


// ============================================================================
// ATTACHMENT UTILITIES
// ============================================================================

const MAX_FILE_SIZE = 2 * 1024 * 1024 // 2MB
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

export interface AttachmentValidationResult {
  valid: boolean
  error?: string
}

/**
 * Validate a file before attaching
 */
export function validateAttachment(file: File): AttachmentValidationResult {
  if (file.size > MAX_FILE_SIZE) {
    return { valid: false, error: `File too large. Maximum size is 2MB (got ${(file.size / 1024 / 1024).toFixed(1)}MB)` }
  }
  if (!ALLOWED_TYPES.includes(file.type)) {
    return { valid: false, error: `Unsupported file type: ${file.type}. Allowed: JPEG, PNG, GIF or WebP images.` }
  }
  return { valid: true }
}

/**
 * Read a file and return a base64-encoded attachment object
 */
export function readFileAsAttachment(file: File): Promise<SupportTicketAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      const data = e.target?.result as string
      resolve({
        id: generateUUID(),
        name: file.name,
        type: file.type,
        size: file.size,
        data,
        thumbnail: file.type.startsWith('image/') ? data : undefined,
      })
    }
    reader.onerror = () => reject(new Error('Failed to read file'))
    reader.readAsDataURL(file)
  })
}

/**
 * Format file size for display
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// ============================================================================
// ADMIN (OPERATOR) — read all tickets via secure RPC
// ============================================================================

export interface AdminTicketAttachment {
  name: string
  type: string
  size: number
  path?: string
  url?: string | null
}

export interface AdminTicket {
  id: string
  user_id: string | null
  user_email: string | null
  guest_id: string | null
  category: SupportTicketCategory
  subject: string
  description: string | null
  steps_to_reproduce: string | null
  expected_behaviour: string | null
  actual_behaviour: string | null
  problem_to_solve: string | null
  suggestion: string | null
  rating: number | null
  attachments: AdminTicketAttachment[]
  diagnostics: Record<string, unknown> | null
  priority: string
  status: string
  created_at: string
  updated_at: string
}

/**
 * Fetch ALL support tickets. Only succeeds when the signed-in user is an
 * operator (enforced server-side by the SECURITY DEFINER RPC). Throws
 * 'not authorized' otherwise.
 */
export async function adminListTickets(): Promise<AdminTicket[]> {
  if (!isSupabaseConfigured) throw new Error('Cloud not configured')
  const { data, error } = await supabase.rpc('admin_list_support_tickets')
  if (error) throw new Error(error.message)
  return (data ?? []) as AdminTicket[]
}

export interface AdminReply { id: string; ticket_id: string; body: string; created_at: string }

/** Replies already sent on a ticket (operator only). */
export async function adminListReplies(id: string): Promise<AdminReply[]> {
  const { data, error } = await supabase.rpc('admin_list_ticket_replies', { p_id: id })
  if (error) throw new Error(error.message)
  return (data ?? []) as AdminReply[]
}

/**
 * Sends a reply (operator only). The sender sees it in My reports and gets a
 * notification; signed-in senders are also emailed. Optionally sets status.
 */
export async function adminReply(id: string, body: string, status?: string): Promise<AdminReply> {
  const text = body.trim()
  if (!text) throw new Error('Write a reply first.')
  if (text.length > 5000) throw new Error('Keep the reply under 5,000 characters.')
  const { data, error } = await supabase.rpc('admin_reply_ticket', { p_id: id, p_body: text, p_status: status ?? null })
  if (error) throw new Error(error.message)
  return data as AdminReply
}

/** Update a ticket's status (operator only). */
export async function adminUpdateTicketStatus(id: string, status: string): Promise<void> {
  const { error } = await supabase.rpc('admin_update_ticket_status', { p_id: id, p_status: status })
  if (error) throw new Error(error.message)
}

/**
 * Generate a fresh signed URL for a stored attachment path. Operators have a
 * storage read policy so this works from their session.
 */
export async function adminSignAttachment(path: string, expiresSec = 60 * 60): Promise<string | null> {
  if (!path) return null
  const { data } = await supabase.storage
    .from(SUPPORT_BUCKET)
    .createSignedUrl(path, expiresSec)
  return data?.signedUrl ?? null
}

// ============================================================================
// REPLIES AND STATUS FROM SUPPORT
// ============================================================================

const STATUS_WORD: Record<string, string> = {
  open: 'received', in_review: 'in review', investigating: 'being investigated', resolved: 'resolved', closed: 'closed',
}

/** Replies the sender has not opened yet. */
export function unreadReplies(ticket: SupportTicket): number {
  const seen = ticket.repliesSeenAt ?? ''
  return (ticket.messages ?? []).filter(m => m.sender === 'support' && m.timestamp > seen).length
}

/** Marks every reply on a ticket as read. */
export async function markRepliesSeen(ticketId: string): Promise<void> {
  const t = await db.supportTickets.get(ticketId)
  const last = (t?.messages ?? []).filter(m => m.sender === 'support').map(m => m.timestamp).sort().at(-1)
  if (t && last && (t.repliesSeenAt ?? '') < last) await db.supportTickets.update(ticketId, { repliesSeenAt: last })
}

let refreshing: Promise<number> | null = null

/**
 * Pulls status changes and support replies for this device's tickets and
 * adds an in-app notification for each new reply. Never throws. Returns the
 * number of new replies.
 */
export function refreshTicketUpdates(): Promise<number> {
  if (refreshing) return refreshing
  refreshing = (async () => {
    try {
      if (!isSupabaseConfigured || typeof navigator === 'undefined' || !navigator.onLine) return 0
      const local = (await db.supportTickets.toArray()).filter(t => t.syncStatus === 'synced')
      if (!local.length) return 0
      const { data: { session } } = await supabase.auth.getSession()
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`
      const body = {
        tickets: local.slice(-50).map(t => {
          const guestId = t.guestId ?? t.diagnostics?.sessionId
          return { id: t.id, ...(guestId && /^guest_/.test(guestId) ? { guestId } : {}) }
        }),
      }
      const res = await fetch('/api/support/updates', { method: 'POST', headers, cache: 'no-store', body: JSON.stringify(body) })
      if (!res.ok) return 0
      const json = await res.json() as { tickets?: Array<{ id: string; status: SupportTicket['status']; updatedAt: string; replies: Array<{ id: string; body: string; createdAt: string }> }> }
      let fresh = 0
      for (const remote of json.tickets ?? []) {
        const t = local.find(x => x.id === remote.id)
        if (!t) continue
        const known = new Set((t.messages ?? []).map(m => m.id))
        const added = remote.replies.filter(r => !known.has(r.id))
        const statusChanged = remote.status && remote.status !== t.status
        if (!added.length && !statusChanged) continue
        const messages = [
          ...(t.messages ?? []),
          ...added.map(r => ({ id: r.id, sender: 'support' as const, message: r.body, timestamp: r.createdAt })),
        ].sort((a, b) => a.timestamp.localeCompare(b.timestamp))
        await db.supportTickets.update(t.id, { status: remote.status ?? t.status, messages, updatedAt: remote.updatedAt ?? t.updatedAt })
        for (const r of added) {
          fresh++
          const id = `support_reply:${r.id}`
          if (await db.notifications.get(id)) continue
          await db.notifications.put({
            id,
            type: 'system',
            title: `Support replied · ${t.id}`,
            message: r.body.length > 140 ? `${r.body.slice(0, 137)}…` : r.body,
            read: false,
            timestamp: r.createdAt || new Date().toISOString(),
            actionUrl: '/support',
          })
        }
        if (!added.length && statusChanged) {
          const id = `support_status:${t.id}:${remote.status}`
          if (!(await db.notifications.get(id))) {
            await db.notifications.put({
              id, type: 'system', title: `Report ${t.id} is ${STATUS_WORD[remote.status] ?? remote.status}`,
              message: t.subject, read: false, timestamp: new Date().toISOString(), actionUrl: '/support',
            })
          }
        }
      }
      return fresh
    } catch {
      return 0
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

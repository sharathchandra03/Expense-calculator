'use client'

import { useState, useEffect } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db/schema'
import { Bell, Trash2, CheckCircle2, Clock } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BackButton } from '@/components/ui/back-button'
import { motion, AnimatePresence } from 'framer-motion'
import { NotificationService } from '@/services/NotificationService'
import { NotificationGenerator, dismissNotification } from '@/services/NotificationGenerator'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'

// Notification actionUrl values look like '/bills'; they map 1:1 to app tabs.
const tabFromActionUrl = (url?: string) => (url && /^\/[a-z]+$/.test(url) ? url.slice(1) : null)

export function NotificationsCenter({ onNavigateToTab }: { onNavigateToTab?: (tab: string) => void } = {}) {
  const [clearConfirm, setClearConfirm] = useState(false)

  // Refresh alerts when the user opens this tab so bills/budgets/goals that
  // changed mid-session surface without needing an app reload. Deduped by
  // stable ids in the generator, so this won't create duplicates.
  useEffect(() => {
    NotificationGenerator.generateAll().catch(() => {})
  }, [])
  const notifications = useLiveQuery(() => db.notifications.orderBy('timestamp').reverse().toArray()) ?? []
  const safeNotifications = Array.isArray(notifications) ? notifications : []

  const unreadCount = NotificationService.getUnreadCount(safeNotifications)
  // Only unread notifications stay in the active list. Marking one read (or
  // "Mark All Read") removes it from view instead of leaving it dimmed but
  // still present, which read as "nothing happened".
  const visibleNotifications = safeNotifications.filter(n => !n.read)
  const grouped = NotificationService.groupByType(visibleNotifications)

  const handleMarkAsRead = async (id: string) => {
    const notif = safeNotifications.find(n => n.id === id)
    if (notif) {
      await db.notifications.update(id, { read: true })
    }
  }

  const handleMarkAllAsRead = async () => {
    const updates = safeNotifications
      .filter(n => !n.read)
      .map(n => db.notifications.update(n.id, { read: true }))
    await Promise.all(updates)
  }

  const handleDelete = async (id: string) => {
    dismissNotification(id)   // remember this id — the generator won't re-create it
    await db.notifications.delete(id)
  }

  const handleDeleteAll = async () => {
    setClearConfirm(true)
  }

  const handleConfirmDeleteAll = async () => {
    safeNotifications.forEach(n => dismissNotification(n.id))
    await Promise.all(safeNotifications.map(n => db.notifications.delete(n.id)))
    setClearConfirm(false)
  }

  const getNotificationIcon = (type: string) => {
    switch (type) {
      case 'bill_due': return '📋'
      case 'lending_due': return '🤝'
      case 'budget_warning': return '⚠️'
      case 'goal_progress': return '🎯'
      case 'transaction': return '💰'
      default: return '📢'
    }
  }

  // Titles are stored with a leading emoji (e.g. "⚠️ Budget Alert"), and the
  // list already shows an emoji icon next to the title — strip the one baked
  // into the title so we don't render the same kind of glyph twice.
  const stripLeadingEmoji = (title: string) =>
    title.replace(/^[\p{Extended_Pictographic}\u200d\uFE0F\u20E3]+\s*/u, '').trim()

  return (
    <div className="flex flex-col space-y-5 pb-6">
      <div className="flex items-center justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <BackButton />
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight">Notifications</h1>
            <p className="text-xs text-muted-foreground">
              {unreadCount} unread • {safeNotifications.length} total
            </p>
          </div>
        </div>
        {unreadCount > 0 && (
          <button
            onClick={handleMarkAllAsRead}
            className="text-xs px-3 py-2 rounded-full bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
          >
            Mark All Read
          </button>
        )}
      </div>

      {/* Notification Groups */}
      {visibleNotifications.length > 0 ? (
        <div className="space-y-4">
          {Object.entries(grouped).map(([type, notifs]) => (
            <div key={type} className="space-y-2">
              <p className="text-xs font-bold text-muted-foreground uppercase">{type.replace('_', ' ')}</p>
              <div className="space-y-2">
                <AnimatePresence mode="popLayout">
                  {notifs.map((notif) => (
                    <motion.div
                      key={notif.id}
                      layout
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      className={cn(
                        'p-4 rounded-2xl border transition-all',
                        notif.read
                          ? 'bg-card/50 border-border/30 opacity-75'
                          : 'bg-card border-border/50'
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-lg">{getNotificationIcon(notif.type)}</span>
                            <p className="text-sm font-bold">{stripLeadingEmoji(notif.title)}</p>
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">{notif.message}</p>
                          {onNavigateToTab && tabFromActionUrl(notif.actionUrl) && (
                            <button
                              onClick={() => { void handleMarkAsRead(notif.id); onNavigateToTab(tabFromActionUrl(notif.actionUrl)!) }}
                              className="mt-2 text-[12px] font-semibold text-primary"
                            >
                              Open
                            </button>
                          )}
                          <p className="text-[10px] text-muted-foreground/60 mt-2">
                            <Clock className="w-3 h-3 inline mr-1" />
                            {new Date(notif.timestamp).toLocaleString()}
                          </p>
                        </div>
                        <div className="flex gap-1">
                          {!notif.read && (
                            <button
                              onClick={() => handleMarkAsRead(notif.id)}
                              className="p-2 hover:bg-primary/10 rounded-lg transition-colors"
                              title="Mark as read"
                            >
                              <CheckCircle2 className="w-4 h-4 text-primary" />
                            </button>
                          )}
                          <button
                            onClick={() => handleDelete(notif.id)}
                            className="p-2 hover:bg-destructive/10 rounded-lg transition-colors"
                            title="Delete"
                          >
                            <Trash2 className="w-4 h-4 text-muted-foreground" />
                          </button>
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            </div>
          ))}

          {safeNotifications.length > 0 && (
            <button
              onClick={handleDeleteAll}
              className="w-full h-10 rounded-full border border-destructive/30 text-destructive text-xs font-semibold uppercase tracking-wider hover:bg-destructive/10 transition-colors"
            >
              Clear All
            </button>
          )}
        </div>
      ) : (
        <div className="text-center py-12 bg-secondary/20 rounded-3xl border border-dashed border-border/50">
          <Bell className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
          <p className="text-xs font-bold text-muted-foreground">No notifications</p>
          <p className="text-[10px] text-muted-foreground/75 mt-1">Your notifications will appear here</p>
          {onNavigateToTab && (
            <button onClick={() => onNavigateToTab('notifhelp')} className="mt-3 text-[12px] font-semibold text-primary">
              Not getting alerts? Run a check
            </button>
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={clearConfirm}
        title="Clear All Notifications?"
        message="This will remove all notifications. This cannot be undone."
        confirmLabel="Clear All"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={handleConfirmDeleteAll}
        onCancel={() => setClearConfirm(false)}
      />
    </div>
  )
}

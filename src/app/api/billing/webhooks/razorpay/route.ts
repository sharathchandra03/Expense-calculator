import { createHash } from 'node:crypto'
import { getBillingProvider } from '@/lib/billing/providers'
import { requireRazorpayConfig } from '@/lib/billing/server/config'
import { billingFail, billingJson, billingServerError } from '@/lib/billing/server/http'
import { getBillingStore } from '@/lib/billing/server/store'
import { normalizeRazorpayRefundWebhook, normalizeRazorpayWebhook } from '@/lib/billing/webhook'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    requireRazorpayConfig()
    const signature = req.headers.get('x-razorpay-signature') ?? ''
    const providerEventId = req.headers.get('x-razorpay-event-id') ?? ''
    if (!signature || !providerEventId) {
      return billingFail(400, 'missing_webhook_headers', 'Required webhook headers are missing.')
    }

    const rawBody = await req.text()
    if (!getBillingProvider().verifyWebhookSignature(rawBody, signature)) {
      return billingFail(400, 'invalid_signature', 'Webhook signature verification failed.')
    }

    const payload = JSON.parse(rawBody) as unknown
    const hash = createHash('sha256').update(rawBody).digest('hex')
    const eventType = payload && typeof payload === 'object' && 'event' in payload
      ? String((payload as { event?: unknown }).event ?? '')
      : ''
    const store = getBillingStore()

    // Only terminal refund events change money/access. Created, failed and
    // speed-change events are recorded by Razorpay but must not remove access.
    // Dispute lifecycle events are acknowledged and handled by the operator.
    const REFUND_APPLIED = new Set(['refund.processed', 'payment.refunded'])
    if (eventType.startsWith('refund.') && !REFUND_APPLIED.has(eventType)) {
      return billingJson({ received: true, result: 'ignored_non_terminal_refund' })
    }
    if (eventType.startsWith('payment.dispute.')) {
      console.warn('[billing:webhook] dispute event received', eventType)
      return billingJson({ received: true, result: 'dispute_acknowledged' })
    }

    const result = REFUND_APPLIED.has(eventType)
      ? await store.applyRefundEvent(normalizeRazorpayRefundWebhook({
          payload,
          providerEventId,
          payloadHash: hash,
        }))
      : await store.applyProviderEvent(normalizeRazorpayWebhook({
          payload,
          providerEventId,
          payloadHash: hash,
        }))
    if (result === 'unmatched') {
      return billingFail(503, 'subscription_not_ready', 'Subscription mapping is not ready. Retry this event.')
    }
    return billingJson({ received: true, result })
  } catch (error) {
    if (error instanceof SyntaxError) return billingFail(400, 'invalid_json', 'Webhook body is invalid.')
    return billingServerError('webhook', error)
  }
}

interface RazorpayCheckoutResponse {
  razorpay_payment_id: string
  razorpay_subscription_id: string
  razorpay_signature: string
}

interface RazorpayCheckoutOptions {
  key: string
  subscription_id: string
  name: string
  description: string
  image?: string
  handler: (response: RazorpayCheckoutResponse) => void | Promise<void>
  prefill?: { name?: string; email?: string; contact?: string }
  notes?: Record<string, string>
  theme?: { color?: string }
  modal?: { ondismiss?: () => void }
}

interface RazorpayCheckoutInstance {
  open(): void
  on(event: string, handler: (response: unknown) => void): void
}

interface Window {
  Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayCheckoutInstance
}

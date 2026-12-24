/**
 * Operator menu visibility only. Real authorization is enforced server-side by
 * Supabase (`support_admins` / `billing_admins`, keyed by immutable user UUID).
 *
 * Configure with NEXT_PUBLIC_OPERATOR_EMAILS (comma separated). Nothing is
 * hard-coded, so no personal identity ships in the public bundle.
 */
export const OPERATOR_EMAILS: string[] = (process.env.NEXT_PUBLIC_OPERATOR_EMAILS ?? '')
  .split(',')
  .map(email => email.trim().toLowerCase())
  .filter(Boolean)

/** Case-insensitive check used only to show or hide operator menu entries. */
export function isOperatorEmail(email: string | null | undefined): boolean {
  if (!email) return false
  return OPERATOR_EMAILS.includes(email.trim().toLowerCase())
}

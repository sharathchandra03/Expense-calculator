/**
 * Public app metadata shared by Contact, Rate, Help and the legal pages.
 * Override the values per environment with the NEXT_PUBLIC_* variables
 * documented in .env.example.
 */
export const APP_NAME = 'PennyFlow'
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || '0.1.0'
/** Where users write to. Replies come from the same Gmail (see the support Edge Function). */
export const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || 'ksharath2003@gmail.com'
/** Android package ID of the Play Store wrapper (permanent once published). */
export const PLAY_PACKAGE_ID = process.env.NEXT_PUBLIC_PLAY_PACKAGE_ID || 'com.pennyflow.app'
export const PLAY_STORE_URL =
  process.env.NEXT_PUBLIC_PLAY_STORE_URL || `https://play.google.com/store/apps/details?id=${PLAY_PACKAGE_ID}`
/** Typical reply time shown on the Contact screen. */
export const SUPPORT_REPLY_TIME = 'within 24 hours'

export interface DeviceInfo {
  platform: string
  mode: 'Play Store app' | 'Installed app' | 'Browser'
  language: string
  online: boolean
  screen: string
}

/** Non-identifying technical details that help support reproduce a problem. */
export function getDeviceInfo(): DeviceInfo {
  if (typeof window === 'undefined') {
    return { platform: 'Unknown', mode: 'Browser', language: 'en', online: true, screen: '' }
  }
  const ua = navigator.userAgent
  const android = /Android\s([\d.]+)/.exec(ua)
  const ios = /OS\s([\d_]+)\slike Mac OS X/.exec(ua)
  const platform = android ? `Android ${android[1]}` : ios ? `iOS ${ios[1].replace(/_/g, '.')}` : /Mac/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : 'Other'
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches
  const fromTwa = document.referrer.startsWith('android-app://')
  return {
    platform,
    mode: fromTwa ? 'Play Store app' : standalone ? 'Installed app' : 'Browser',
    language: navigator.language,
    online: navigator.onLine,
    screen: `${window.screen.width}x${window.screen.height}`,
  }
}

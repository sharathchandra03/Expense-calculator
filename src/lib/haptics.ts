import { getAppConfig } from '@/lib/app-config'

/** Short vibration tap. Respects Settings > Haptics and silently no-ops where unsupported. */
export function haptic(ms: number | number[] = 8): void {
  try {
    if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return
    if (!getAppConfig().hapticsEnabled) return
    navigator.vibrate(ms)
  } catch {}
}

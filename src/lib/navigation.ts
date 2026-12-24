/** Window event that asks the app shell (app/page.tsx) to go back one screen. */
export const BACK_EVENT = 'pennyflow:navigate-back'

/** Return to the screen the user came from. Falls back to Home when there is none. */
export function goBack() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(BACK_EVENT))
}

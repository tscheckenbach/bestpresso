import type { LiveTdsErrorCode } from './liveTds.ts'

export const LIVE_TDS_NOTICE_DURATION_MS = 5000

export interface LiveTdsNoticeTimers {
  set: (callback: () => void, delayMs: number) => number
  clear: (timer: number) => void
}

const browserTimers: LiveTdsNoticeTimers = {
  set: (callback, delayMs) => window.setTimeout(callback, delayMs),
  clear: timer => window.clearTimeout(timer),
}

/** Keeps notice lifetime independent from the measurement phase retained for retrying. */
export function scheduleLiveTdsNoticeHide(hide: () => void, timers: LiveTdsNoticeTimers = browserTimers) {
  const timer = timers.set(hide, LIVE_TDS_NOTICE_DURATION_MS)
  return () => timers.clear(timer)
}

export function measuredTdsNoticeKey(code: LiveTdsErrorCode) {
  if (code === 'saveFailed') return 'liveTdsNotice.saveFailed' as const
  if (code === 'shotMismatch') return 'liveTdsNotice.shotMismatch' as const
  return undefined
}

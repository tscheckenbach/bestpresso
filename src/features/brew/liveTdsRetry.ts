/** Cancellation is shared by the retry loop and its UI so a pending reconnect timer is always cleared. */
export class LiveTdsAborted extends Error {
  constructor() {
    super('aborted')
    this.name = 'LiveTdsAborted'
  }
}

export type LiveTdsRetryReason = 'disconnected' | 'rejected' | 'timeout'
export type LiveTdsRetryCode = 'sensorDisconnected' | 'measureRejected' | 'measureTimeout'

export interface LiveTdsRetryInfo {
  attempt: number
  attempts: number
  reason: LiveTdsRetryReason
  code: LiveTdsRetryCode
  detail?: string
}

export const cancelledLiveTdsRetry = (retry: LiveTdsRetryInfo) => ({
  kind: 'error' as const,
  code: retry.code,
  detail: retry.detail,
  cancelled: true as const,
})

export interface LiveTdsRunTimers {
  set: (callback: () => void, delayMs: number) => unknown
  clear: (timer: unknown) => void
}

export interface LiveTdsRunControl {
  isActive: () => boolean
  sleep: (ms: number) => Promise<void>
  cancel: () => void
}

const browserTimers: LiveTdsRunTimers = {
  set: (callback, delayMs) => setTimeout(callback, delayMs),
  clear: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
}

/** A run owns at most one retry delay. Cancelling rejects it immediately and removes its timer. */
export function createLiveTdsRunControl(timers: LiveTdsRunTimers = browserTimers): LiveTdsRunControl {
  let active = true
  let pending: { timer: unknown; reject: (error: LiveTdsAborted) => void } | undefined
  return {
    isActive: () => active,
    sleep: (ms) => {
      if (!active) return Promise.reject(new LiveTdsAborted())
      return new Promise<void>((resolve, reject) => {
        const timer = timers.set(() => {
          pending = undefined
          if (active) resolve()
          else reject(new LiveTdsAborted())
        }, ms)
        pending = { timer, reject }
      })
    },
    cancel: () => {
      if (!active) return
      active = false
      const waiting = pending
      pending = undefined
      if (waiting) {
        timers.clear(waiting.timer)
        waiting.reject(new LiveTdsAborted())
      }
    },
  }
}

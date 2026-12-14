// Which TDS the R2 ends on (#1066, 2026-09-24). Decaid 0.8.6's `execute measure` sends the R2 "single test"
// and resolves on the FIRST result packet (package 2) that follows - `_handleEvent` completes every waiter
// on `DifluidR2EventKind.reading` (decentespresso/decaid v0.8.6, difluid_r2_sensor.dart). When the sample's
// temperature is not stable the R2 keeps testing ("loop test", protocolR2.md status 7/8/9) and its display
// ends on a later, usually lower, value. Decaid still publishes every packet as a snapshot on
// `/ws/v1/sensors/{id}/snapshot` (sensors_handler.dart), so the skin listens there while the command runs
// and keeps the reading the R2 ends on. Without that stream it falls back to the first reading, as before.
import { getDecaidEndpoints } from '../../api/decaid/config.ts'
import { executeSensorCommand, sensorPathSegment } from './newCoffeeApi.ts'
import { parseTdsMeasurement } from './newCoffeeSensor.ts'

/**
 * Which value was stored (`extras.kaffee.tdsErgebnis`):
 * - `endwert`: the R2 reported the end of its test; the last reading before/after that is stored.
 * - `letzterwert`: later readings arrived but no confirmed end (stream went quiet, time cap, R2 error
 *   mid-test, or an average test whose mean only exists in package 3, which Decaid 0.8.6 drops).
 * - `erstwert`: only Decaid's first reading was seen - the pre-#1066 behaviour.
 */
export type TdsErgebnis = 'endwert' | 'letzterwert' | 'erstwert'

export interface TdsReading {
  tds: number
  ergebnis: TdsErgebnis
  /** What `execute measure` returned - kept so first/end pairs can be compared later. */
  erstwert: number
}

/** One Decaid sensor snapshot as sent on the WebSocket (`_snapshotForEvent` in difluid_r2_sensor.dart). */
export interface R2Snapshot {
  tds?: unknown
  status?: unknown
  measuring?: unknown
  error?: unknown
}

export interface R2Stream {
  close(): void
}

/** Opens the snapshot stream; resolves once packets are being delivered, or undefined when unavailable. */
export type OpenR2Stream = (sensorId: string, onSnapshot: (snapshot: R2Snapshot) => void) => Promise<R2Stream | undefined>

export interface R2ReadingOptions {
  openStream?: OpenR2Stream
  /** The first reading is in; the R2 may still be measuring (status line "misst noch …"). */
  onFirstReading?: (tds: number) => void
  /** False once the caller gave up; the wait ends at the next poll with what it has. */
  isActive?: () => boolean
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

/** Upper bound for the wait after the first reading (briefing: ~20 s, the R2 display needs about 10 s). */
export const R2_FOLLOW_UP_MAX_MS = 20000
/** No packet at all for this long: the R2 has stopped sending. */
export const R2_QUIET_MS = 4000
/** After an end status, how long a trailing result packet may take. */
export const R2_END_GRACE_MS = 1000
const POLL_MS = 200
/** Decaid replays its last snapshot on connect; everything in this window after `open` is dropped. */
const REPLAY_SETTLE_MS = 250
const OPEN_TIMEOUT_MS = 2000

// Decaid's status names for the R2's own "test ended" codes 0, 9 and 6 (`_statusCodes`).
const END_STATUSES = new Set(['finished', 'loop_finished', 'average_finished'])

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/**
 * Pure bookkeeping over the snapshot stream. Any status resets the end marker (a new test phase began);
 * only an R2 error packet (`measuring: false`) stops the wait - a malformed packet only counts as activity.
 */
export function createR2ReadingTracker(now: () => number) {
  let last: number | undefined
  let endAt: number | undefined
  let readingAfterEnd = false
  let average = false
  let failed = false
  let lastPacketAt = now()
  return {
    push(snapshot: R2Snapshot) {
      lastPacketAt = now()
      if (typeof snapshot.error === 'string' && snapshot.error) {
        if (snapshot.measuring === false) failed = true
        return
      }
      if (typeof snapshot.status === 'string') {
        if (snapshot.status.startsWith('average_')) average = true
        endAt = END_STATUSES.has(snapshot.status) ? now() : undefined
        readingAfterEnd = false
      }
      if (isFiniteNumber(snapshot.tds)) {
        last = snapshot.tds
        if (endAt !== undefined) readingAfterEnd = true
      }
    },
    /** The reading to store, or undefined while the R2 is still expected to send more. */
    outcome(first: number, followUpStartedAt: number): TdsReading | undefined {
      const t = now()
      const tds = last ?? first
      const unconfirmed: TdsReading = { tds, ergebnis: last === undefined ? 'erstwert' : 'letzterwert', erstwert: first }
      if (failed) return unconfirmed
      if (endAt !== undefined && (readingAfterEnd || t - endAt >= R2_END_GRACE_MS)) {
        return average ? unconfirmed : { tds, ergebnis: 'endwert', erstwert: first }
      }
      if (t - lastPacketAt >= R2_QUIET_MS || t - followUpStartedAt >= R2_FOLLOW_UP_MAX_MS) return unconfirmed
      return undefined
    },
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

/** Browser WebSocket on Decaid's sensor snapshot route; none under plain Node (unit tests, no `window`). */
export const openR2SnapshotStream: OpenR2Stream = (sensorId, onSnapshot) => {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return Promise.resolve(undefined)
  return new Promise((resolve) => {
    let socket: WebSocket
    try { socket = new WebSocket(`${getDecaidEndpoints().socketBase}/sensors/${sensorPathSegment(sensorId)}/snapshot`) }
    catch { resolve(undefined); return }
    let armed = false
    let settled = false
    const finish = (stream: R2Stream | undefined) => { if (!settled) { settled = true; resolve(stream) } }
    const giveUp = window.setTimeout(() => { socket.close(); finish(undefined) }, OPEN_TIMEOUT_MS)
    socket.addEventListener('message', (event) => {
      if (!armed) return
      try { onSnapshot(JSON.parse(String(event.data)) as R2Snapshot) } catch { /* not a snapshot */ }
    })
    socket.addEventListener('open', () => {
      window.setTimeout(() => {
        window.clearTimeout(giveUp)
        armed = true
        finish({ close: () => socket.close() })
      }, REPLAY_SETTLE_MS)
    })
    socket.addEventListener('error', () => { window.clearTimeout(giveUp); socket.close(); finish(undefined) })
    socket.addEventListener('close', () => { window.clearTimeout(giveUp); finish(undefined) })
  })
}

/**
 * One R2 measurement on `sensorId`: stream first, then `execute measure`, then wait until the R2 ends its
 * test. Errors of the command itself (timeout, R2 error packet, 404) propagate unchanged, so the existing
 * TDS-01…08 classification and automatic repeats keep working.
 */
export async function measureR2Reading(sensorId: string, options: R2ReadingOptions = {}): Promise<TdsReading> {
  const now = options.now ?? (() => Date.now())
  const sleep = options.sleep ?? defaultSleep
  const tracker = createR2ReadingTracker(now)
  const stream = await (options.openStream ?? openR2SnapshotStream)(sensorId, (snapshot) => tracker.push(snapshot)).catch(() => undefined)
  try {
    const response = await executeSensorCommand(sensorId, 'measure', { timeout: 30 })
    const first = parseTdsMeasurement(response.result)
    if (first === undefined) throw new Error('sensorNoTds')
    if (!stream) return { tds: first, ergebnis: 'erstwert', erstwert: first }
    const followUpStartedAt = now()
    let outcome = tracker.outcome(first, followUpStartedAt)
    if (!outcome) options.onFirstReading?.(first)
    while (!outcome) {
      if (options.isActive?.() === false) return { tds: first, ergebnis: 'erstwert', erstwert: first }
      await sleep(POLL_MS)
      outcome = tracker.outcome(first, followUpStartedAt)
    }
    return outcome
  } finally {
    stream?.close()
  }
}

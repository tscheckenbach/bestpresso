// "TDS messen" in the live pull window (Tobs 2026-09-18): once a pull has ended and Decaid has persisted
// it, the finished shot can be measured with the DiFluid R2 straight from the live screen, next to
// "Close". Reuses the wizard's R2 path (`measureTds()`: find sensor, `execute measure`, on "not found"
// one scan + one retry) and writes ONLY drinkTds/drinkEy (plus the measurement provenance the kaffee-sync
// plugin reads: `extras.kaffee.tdsGeraet`/`tdsAm`, and since #1066 `tdsErgebnis`/`tdsErstwert`) back onto
// exactly that shot - none of the wizard's own fields (rolle, vorhersage, geschmack, ...).
import type { ShotAnnotations, ShotRecord } from '../../api/decaid/types.ts'
import { storedTdsBeverageWeight, storedTdsDose, storedTdsExtractionYield, TDS_MIN_PERCENT } from '../../domain/storedTds.ts'
import { activeLanguage, t } from '../../i18n/index.ts'
import { getShotById, listSensors, NewCoffeeApiError, updateShot } from '../newCoffee/newCoffeeApi.ts'
import { measureTdsReading, SensorNotFoundError } from '../newCoffee/newCoffeeOrchestrator.ts'
import type { R2ReadingOptions, TdsReading } from '../newCoffee/r2FinalReading.ts'
import { findR2Sensor } from '../newCoffee/newCoffeeSensor.ts'
import { formatExtractionYield, formatTds, type SupportedLocale } from './brewingControlChart.ts'
import { LiveTdsAborted, type LiveTdsRetryCode, type LiveTdsRetryInfo, type LiveTdsRetryReason } from './liveTdsRetry.ts'

export { LiveTdsAborted } from './liveTdsRetry.ts'
export type { LiveTdsRetryInfo } from './liveTdsRetry.ts'
export type { TdsErgebnis, TdsReading as LiveTdsReading } from '../newCoffee/r2FinalReading.ts'

/** Dose: what was actually weighed in, else the workflow target the shot ran with. */
export const liveTdsDose = storedTdsDose

/** Beverage weight: Decaid's stored yield, else the final weight the live screen showed for this pull. */
export const liveTdsBeverageWeight = storedTdsBeverageWeight

/** EY in % for the shot, or undefined when dose or beverage weight is unknown (TDS is still stored). */
export function liveTdsExtractionYield(shot: Pick<ShotRecord, 'annotations' | 'workflow'>, tds: number, fallbackYield?: number) {
  return storedTdsExtractionYield(shot, tds, fallbackYield)
}

/**
 * `PUT /api/v1/shots/{id}` body: the complete, merged annotations (nested `extras` are not guaranteed to
 * merge server-side, same reasoning as the wizard's `buildShotUpdatePayload`), with only drinkTds/drinkEy
 * replaced. An unknown EY clears nothing: a previously stored drinkEy stays as it was. `reading` tags which
 * R2 value this is (#1066); without it a tag left over from an earlier measurement is removed.
 */
export function buildLiveTdsUpdate(
  shot: Pick<ShotRecord, 'annotations'>, tds: number, ey: number | undefined, measuredAt: Date, reading?: Pick<TdsReading, 'ergebnis' | 'erstwert'>,
): { annotations: ShotAnnotations } {
  const existing = shot.annotations ?? {}
  const existingExtras = existing.extras ?? {}
  const { tdsErgebnis: _staleErgebnis, tdsErstwert: _staleErstwert, ...existingKaffee } =
    existingExtras.kaffee && typeof existingExtras.kaffee === 'object' ? existingExtras.kaffee as Record<string, unknown> : {}
  const provenance = reading ? { tdsErgebnis: reading.ergebnis, tdsErstwert: reading.erstwert } : {}
  return {
    annotations: {
      actualDoseWeight: existing.actualDoseWeight ?? null,
      actualYield: existing.actualYield ?? null,
      drinkTds: tds,
      drinkEy: ey ?? existing.drinkEy ?? null,
      enjoyment: existing.enjoyment ?? null,
      espressoNotes: existing.espressoNotes ?? null,
      extras: { ...existingExtras, kaffee: { ...existingKaffee, tdsGeraet: 'difluid_r2', tdsAm: measuredAt.toISOString(), ...provenance } },
    },
  }
}

export type LiveTdsErrorCode =
  | 'sensorNotFound' | 'sensorDisconnected' | 'measureRejected' | 'measureTimeout'
  | 'sensorNoTds' | 'saveFailed' | 'shotMismatch' | 'unknown'

/**
 * The short id Tobs sees in the error line and can name when reporting a problem ("TDS-03"). Stable:
 * a code keeps its number, new ones get the next free one.
 */
export const LIVE_TDS_ERROR_IDS: Record<LiveTdsErrorCode, string> = {
  sensorNotFound: 'TDS-01',
  sensorDisconnected: 'TDS-02',
  measureRejected: 'TDS-03',
  measureTimeout: 'TDS-04',
  sensorNoTds: 'TDS-05',
  saveFailed: 'TDS-06',
  shotMismatch: 'TDS-07',
  unknown: 'TDS-08',
}

export class LiveTdsError extends Error {
  code: LiveTdsErrorCode
  detail?: string
  constructor(code: LiveTdsErrorCode, detail?: string) {
    super(code)
    this.name = 'LiveTdsError'
    this.code = code
    this.detail = detail
  }
}

/** Plausible reading range for espresso; outside of it the R2 measured something else (lens, air, water film). */
const TDS_MAX_PERCENT = 30

/** The device text is shown to Tobs, so it stays short; the diagnostic log keeps a longer excerpt. */
const DETAIL_LIMIT = 80
const LOG_BODY_LIMIT = 300

/** Dart's `Exception('no_liquid').toString()` is `Exception: no_liquid` - the wrapper says nothing. */
const stripExceptionPrefix = (text: string) => text.replace(/^(Exception|StateError|UnsupportedError):\s*/, '')

const shorten = (text: string | undefined, limit: number) => {
  if (!text) return undefined
  const clean = stripExceptionPrefix(text.replace(/\s+/g, ' ').trim())
  return clean.length <= limit ? clean : `${clean.slice(0, limit - 1)}…`
}

// Decaid 0.8.6 answers `POST /sensors/{id}/execute` with HTTP 500 and `{"status":"error","message":…}`;
// `NewCoffeeApiError.message` already carries that `message`. Device probe 2026-09-20:
//   timeout  -> "TimeoutException after 0:00:00.010000: Timed out waiting for R2 reading"
//   bad cmd  -> "Unsupported operation: Unsupported R2 command: kaputt"
//   404      -> {"error":"Sensor not found: F4:…"}
// Decaid's handler wraps ANY exception from the sensor driver as `message: e.toString()`
// (lib/src/services/webserver/sensors_handler.dart), so the driver's own texts show up verbatim:
//   TimeoutException('Timed out waiting for R2 reading', timeout)
//   UnsupportedError('Unsupported R2 command: <id>')
//   Exception('no_liquid' | 'beyond_range' | 'unknown_error' | 'unknown_error_<n>' | 'R2 measurement failed')
//     - the R2's own 0xFE error packet, `_errorCodes` in difluid_r2_protocol.dart
//   Exception('R2 disconnected')                      - BLE drop while a reading was pending
//   Exception('Expected service … not found. Discovered services: …') - reconnect found no R2 service
// (decentespresso/decaid v0.8.6, lib/src/models/device/impl/difluid/difluid_r2_sensor.dart)
const TIMEOUT_TEXT = /timeout|timed out|zeit(ü|ue)berschreitung|zeit überschritten/i
const DISCONNECT_TEXT = /disconnect|not connected|no connection|expected service .* not found|getrennt|verbindung/i

/** The R2's own error packet codes, so the message can name the real cause instead of `no_liquid`. */
export const LIVE_TDS_R2_ERROR_KEYS: Record<string, 'brew.liveTds.r2.noLiquid' | 'brew.liveTds.r2.beyondRange'> = {
  no_liquid: 'brew.liveTds.r2.noLiquid',
  beyond_range: 'brew.liveTds.r2.beyondRange',
}

/** HTTP status of the failed Decaid call, when the error carries one. */
export const liveTdsHttpStatus = (error: unknown) => error instanceof NewCoffeeApiError ? error.status : undefined

/** The Decaid body text of the failed call, when the error carries one. */
export const liveTdsBodyText = (error: unknown) => error instanceof NewCoffeeApiError || error instanceof Error ? error.message : undefined

/**
 * Pure classification of one failed measurement attempt. `sensorPresentAfter` is what `GET /sensors` said
 * right after the failure: `false` means the R2 vanished from the list (BLE drop, the 2026-09-20 case),
 * `undefined` means it could not be asked - then only the body text decides.
 */
export function classifyTdsError(error: unknown, sensorPresentAfter?: boolean): LiveTdsError {
  if (error instanceof LiveTdsError) return error
  if (error instanceof SensorNotFoundError) return new LiveTdsError('sensorNotFound')
  const status = liveTdsHttpStatus(error)
  if (status === 404) return new LiveTdsError('sensorNotFound')
  const text = liveTdsBodyText(error)
  if (error instanceof Error && error.message === 'sensorNoTds') return new LiveTdsError('sensorNoTds')
  if (status !== undefined && status >= 500) {
    if (TIMEOUT_TEXT.test(text ?? '')) return new LiveTdsError('measureTimeout', shorten(text, DETAIL_LIMIT))
    if (sensorPresentAfter === false || DISCONNECT_TEXT.test(text ?? '')) return new LiveTdsError('sensorDisconnected', shorten(text, DETAIL_LIMIT))
    return new LiveTdsError('measureRejected', shorten(text, DETAIL_LIMIT))
  }
  if (sensorPresentAfter === false) return new LiveTdsError('sensorDisconnected', shorten(text, DETAIL_LIMIT))
  return new LiveTdsError('unknown', shorten(text, DETAIL_LIMIT))
}

/** Kept for callers that have no sensor probe; identical to `classifyTdsError(error)`. */
export const liveTdsMeasureError = (error: unknown) => classifyTdsError(error)

/** A fresh attempt only helps when the R2 itself refused or dropped - not when it was never there. */
export const isRetryableTdsError = (code: LiveTdsErrorCode): code is LiveTdsRetryCode =>
  code === 'sensorDisconnected' || code === 'measureRejected' || code === 'measureTimeout'

const retryReason = (code: LiveTdsErrorCode): LiveTdsRetryReason => code === 'sensorDisconnected'
  ? 'disconnected' : code === 'measureTimeout' ? 'timeout' : 'rejected'

/** `GET /sensors`: is the R2 listed right now? `undefined` when Decaid could not be asked at all. */
async function probeR2Present(): Promise<boolean | undefined> {
  try {
    return findR2Sensor(await listSensors()) !== undefined
  } catch {
    return undefined
  }
}

export interface LiveTdsMeasureOptions {
  /** Total attempts including the first one (spec: one measurement plus up to two automatic repeats). */
  attempts?: number
  /** Announces the automatic repeat that is about to run, for the status line. */
  onRetry?: (info: LiveTdsRetryInfo) => void
  /** False once the window has closed: the run stops and writes nothing. */
  isActive?: () => boolean
  /** The R2 gave a first reading and is still measuring; the stored value is the one it ends on. */
  onFirstReading?: (tds: number) => void
  /** Snapshot stream override (tests); the default is Decaid's sensor WebSocket. */
  openStream?: R2ReadingOptions['openStream']
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  log?: (entry: LiveTdsDiagnostic) => void
}

export interface LiveTdsDiagnostic {
  code: LiveTdsErrorCode | 'ok'
  attempt: number
  ergebnis?: TdsReading['ergebnis']
  erstwert?: number
  httpStatus?: number
  bodyExcerpt?: string
  sensorPresent?: boolean
  durationMs: number
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

/** One second between polls, at most eight seconds of waiting - a BLE reconnect took ~1,5 s on 2026-09-20. */
const RECONNECT_POLL_MS = 1000
const RECONNECT_WAIT_MS = 8000

/**
 * Waits for the R2 to show up in `GET /sensors` again. The caller has already polled once (that poll is
 * what produced `sensorPresentAfter`), so this only adds the follow-up polls.
 */
async function waitForR2(options: Required<Pick<LiveTdsMeasureOptions, 'sleep' | 'now'>> & Pick<LiveTdsMeasureOptions, 'isActive'>) {
  const deadline = options.now() + RECONNECT_WAIT_MS
  while (options.now() < deadline) {
    await options.sleep(RECONNECT_POLL_MS)
    if (options.isActive?.() === false) throw new LiveTdsAborted()
    if (await probeR2Present() === true) return true
  }
  return false
}

/**
 * Step 1: one R2 measurement, with up to two automatic repeats after a device-side failure (TDS-02/03/04).
 * Between repeats it waits for the R2 to be listed again. Cancelling the run aborts at the next checkpoint;
 * nothing is written either way - a failed measurement leaves the shot untouched.
 */
export async function measureLiveTds(options: LiveTdsMeasureOptions = {}): Promise<TdsReading> {
  const attempts = options.attempts ?? 3
  const sleep = options.sleep ?? defaultSleep
  const now = options.now ?? (() => Date.now())
  const log = options.log ?? ((entry: LiveTdsDiagnostic) => { console.info('[liveTds]', JSON.stringify(entry)) })
  let last: LiveTdsError = new LiveTdsError('unknown')
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (options.isActive?.() === false) throw new LiveTdsAborted()
    const startedAt = now()
    try {
      const reading = await measureTdsReading({
        openStream: options.openStream, onFirstReading: options.onFirstReading, isActive: options.isActive, sleep, now,
      })
      if (options.isActive?.() === false) throw new LiveTdsAborted()
      const { tds } = reading
      if (!Number.isFinite(tds) || tds < TDS_MIN_PERCENT || tds > TDS_MAX_PERCENT) throw new LiveTdsError('sensorNoTds', `${tds}`)
      log({ code: 'ok', attempt, ergebnis: reading.ergebnis, erstwert: reading.erstwert, durationMs: now() - startedAt })
      return reading
    } catch (error) {
      if (error instanceof LiveTdsAborted || options.isActive?.() === false) throw new LiveTdsAborted()
      const sensorPresent = await probeR2Present()
      if (options.isActive?.() === false) throw new LiveTdsAborted()
      last = classifyTdsError(error, sensorPresent)
      log({
        code: last.code,
        attempt,
        httpStatus: liveTdsHttpStatus(error),
        bodyExcerpt: shorten(liveTdsBodyText(error), LOG_BODY_LIMIT),
        sensorPresent,
        durationMs: now() - startedAt,
      })
      if (!isRetryableTdsError(last.code) || attempt === attempts) break
      if (options.isActive?.() === false) throw new LiveTdsAborted()
      const retryCode = last.code
      options.onRetry?.({ attempt: attempt + 1, attempts, reason: retryReason(retryCode), code: retryCode, detail: last.detail })
      // The R2 not coming back within the wait ends the run on the code we already have (TDS-02); a
      // further attempt would only turn a lost connection into the misleading "no R2 at all" (TDS-01).
      if (sensorPresent !== true && !await waitForR2({ sleep, now, isActive: options.isActive })) break
    }
  }
  throw last
}

/**
 * Step 2: store the measured TDS on exactly `shotId` - re-read right before the write so a concurrent
 * edit (e.g. a note from the history screen) is merged, never overwritten. Retrying after a failed save
 * calls only this again with the same reading; the R2 is not asked twice. A bare number carries no
 * provenance tag.
 */
export async function saveLiveTds(shotId: string, measured: number | TdsReading, fallbackYield: number | undefined, now: () => Date = () => new Date()) {
  const reading = typeof measured === 'number' ? undefined : measured
  const tds = typeof measured === 'number' ? measured : measured.tds
  let shot: ShotRecord
  try {
    shot = await getShotById(shotId)
  } catch (error) {
    throw new LiveTdsError('saveFailed', error instanceof Error ? error.message : undefined)
  }
  if (shot.id !== undefined && shot.id !== shotId) throw new LiveTdsError('shotMismatch')
  const ey = liveTdsExtractionYield(shot, tds, fallbackYield)
  try {
    await updateShot(shotId, buildLiveTdsUpdate(shot, tds, ey, now(), reading))
  } catch (error) {
    throw new LiveTdsError('saveFailed', error instanceof Error ? error.message : undefined)
  }
  return { tds, ey }
}

/** Compact BCC result line; EXT stays unavailable when dose or beverage weight was unknown. */
export const liveTdsResultText = (tds: number, ey: number | undefined) => {
  const locale: SupportedLocale = activeLanguage() === 'de' ? 'de-DE' : 'en-US'
  return t('brew.bcc.currentReadout', {
    ext: ey === undefined ? '—' : formatExtractionYield(ey, locale) ?? '—',
    tds: formatTds(tds, locale) ?? '—',
  })
}

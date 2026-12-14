// V5 (Tobs 2026-10-02): after a correction advice ("Stellrat") the NEXT pull of the same coffee is the
// one that tells whether the advice worked, so the skin offers a rating right after that pull. This file
// holds only the decision - pure functions, no Decaid calls - so every "offer / do not offer" case can be
// tested without a device. The rule mirrors the learning run (`_shared/ml/kaffee`, report
// REPORT-2026-10-02-kaffee-lernlauf-spinoff.md): cleaning and aborted pulls are not attempts, `halten`
// is not a correction, and "followed" for the grinder is the sign of the change at the ring.
import type { ShotRecord } from '../../api/decaid/types.ts'
import type { ShotIdentity } from '../brew/brewingControlChartHistory.ts'

/** The advice record the kaffee-sync plugin stores under `kaffee/rat:<shotId>` (engine field names). */
export interface StoredAdvice {
  rat_id?: number
  regel?: string
  stellwert?: string
  richtung?: string
  text_kurz?: string
}

export type AdviceFollowed = 'ja' | 'nein' | 'unbekannt'

/** What changed between the advised pull and this one, for the hint "(Mahlgrad 0,9 → 0,8)". */
export interface AdviceChange {
  control: 'mahlgrad' | 'ertrag' | 'dosis'
  from: number
  to: number
}

export type AdviceRatingSkip =
  | 'noCurrent' | 'currentCleaning' | 'currentAborted' | 'alreadyRated' | 'dismissed'
  | 'noPrevious' | 'noAdvice' | 'hold'

export type AdviceRatingDecision =
  | { offer: true; previousShotId: string; adviceText: string; ratId?: number; followed: AdviceFollowed; change?: AdviceChange }
  | { offer: false; reason: AdviceRatingSkip }

const HOLD = 'halten'
/** Stop reasons the engine treats as a real abort (`regelwerk.ABBRUCH_STOPGRUENDE`). */
const ABORT_STOP_REASONS = new Set(['noscale', 'error', 'disconnected'])
/** `abbruch_dauer_min_s` / `abbruch_ertrag_anteil` engine defaults (regelwerk.py VORGABEN). */
const ABORT_MIN_DURATION_S = 13
const ABORT_MIN_YIELD_SHARE = 0.1
/** Learning run: a yield/dose change counts from 0.5 g in the advised direction. */
const WEIGHT_STEP_G = 0.5

const finite = (value: unknown): number | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim().replace(',', '.'))
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

const stopReason = (shot: ShotRecord) => (shot.stopReason ?? '').trim().toLowerCase().replace(/-/g, '_')

const kaffeeExtras = (shot: ShotRecord): Record<string, unknown> => {
  const kaffee = shot.annotations?.extras?.kaffee
  return kaffee && typeof kaffee === 'object' && !Array.isArray(kaffee) ? kaffee as Record<string, unknown> : {}
}

/** Cleaning runs carry `beverage_type: cleaning` in the workflow profile, or the wizard role `reinigung`. */
export function isCleaningShot(shot: ShotRecord) {
  return shot.workflow?.profile?.beverage_type === 'cleaning' || kaffeeExtras(shot).rolle === 'reinigung'
}

/** Pull duration from the stored telemetry, or undefined when the record carries none (list rows). */
export function shotDurationS(shot: ShotRecord) {
  const stamps = (shot.measurements ?? [])
    .map((point) => point.machine?.timestamp ? Date.parse(point.machine.timestamp) : Number.NaN)
    .filter(Number.isFinite)
  if (stamps.length < 2) return undefined
  return (Math.max(...stamps) - Math.min(...stamps)) / 1000
}

/**
 * Same abort test as the engine's `_abbruch_grund`, limited to what the skin can see: an abort stop
 * reason, a run shorter than the preinfusion, or a yield below 10 % of the dose. A missing yield is NOT
 * an abort - the engine still advises on such pulls (e.g. `machineEnded` without a scale reading).
 */
export function isAbortedShot(shot: ShotRecord) {
  if (ABORT_STOP_REASONS.has(stopReason(shot))) return true
  const duration = shotDurationS(shot)
  if (duration !== undefined && duration < ABORT_MIN_DURATION_S) return true
  const yieldG = finite(shot.annotations?.actualYield)
  const doseActual = finite(shot.annotations?.actualDoseWeight)
  const dose = doseActual !== undefined && doseActual > 0 ? doseActual : finite(shot.workflow?.context?.targetDoseWeight)
  return yieldG !== undefined && dose !== undefined && dose > 0 && yieldG / dose < ABORT_MIN_YIELD_SHARE
}

/** Bean id when the batch resolved, the roaster/name pair otherwise; unknown never matches anything. */
export function sameSort(left: ShotIdentity, right: ShotIdentity) {
  if (left.kind === 'bean' && right.kind === 'bean') return left.beanId === right.beanId
  if (left.kind === 'name' && right.kind === 'name') return left.roaster === right.roaster && left.name === right.name
  return false
}

const shotTime = (shot: ShotRecord) => {
  const time = shot.timestamp ? Date.parse(shot.timestamp) : Number.NaN
  return Number.isFinite(time) ? time : undefined
}

/**
 * The newest earlier pull of the same coffee, skipping cleaning runs and aborted pulls (they are not an
 * attempt at the advice). `identityOf` returns the precomputed identity per shot id.
 */
export function previousSameSortShot(
  current: ShotRecord, history: readonly ShotRecord[], identityOf: (shot: ShotRecord) => ShotIdentity,
): ShotRecord | undefined {
  const currentTime = shotTime(current)
  const currentIdentity = identityOf(current)
  if (currentIdentity.kind === 'unknown' || currentTime === undefined) return undefined
  return history
    .filter((shot) => shot.id && shot.id !== current.id)
    .filter((shot) => { const time = shotTime(shot); return time !== undefined && time < currentTime })
    .sort((left, right) => (shotTime(right) ?? 0) - (shotTime(left) ?? 0))
    .find((shot) => !isCleaningShot(shot) && !isAbortedShot(shot) && sameSort(currentIdentity, identityOf(shot)))
}

/** A rating the skin already wrote onto this shot (`extras.kaffee.bewertung`). */
export function hasSkinRating(shot: ShotRecord) {
  const rating = kaffeeExtras(shot).bewertung
  return Boolean(rating && typeof rating === 'object' && finite((rating as Record<string, unknown>).note_1_10) !== undefined)
}

export function adviceIsCorrection(advice: StoredAdvice | undefined): advice is StoredAdvice {
  if (!advice || typeof advice.text_kurz !== 'string' || !advice.text_kurz.trim()) return false
  const control = (advice.stellwert ?? '').trim()
  const direction = (advice.richtung ?? '').trim()
  return control !== '' && control !== HOLD && direction !== HOLD
}

const directionSign = (direction: string) => {
  switch (direction.normalize('NFC').toLowerCase()) {
    case 'feiner': case 'weniger': return -1
    case 'groeber': case 'gröber': case 'mehr': return 1
    default: return 0
  }
}

/**
 * Whether the advice was followed, by the learning-run rule: grinder = sign of the tick change at the
 * ring (finer = smaller ring value), yield/dose = change of at least 0.5 g in the advised direction.
 * Temperature and every other control cannot be read reliably from the shot record: `unbekannt`.
 */
export function adviceFollowed(advice: StoredAdvice, previous: ShotRecord, current: ShotRecord): { followed: AdviceFollowed; change?: AdviceChange } {
  const control = (advice.stellwert ?? '').trim()
  const sign = directionSign(advice.richtung ?? '')
  const read = (shot: ShotRecord) => {
    const context = shot.workflow?.context
    if (control === 'mahlgrad') return finite(context?.grinderSetting)
    if (control === 'ertrag') return finite(context?.targetYield)
    if (control === 'dosis') return finite(context?.targetDoseWeight)
    return undefined
  }
  if (control !== 'mahlgrad' && control !== 'ertrag' && control !== 'dosis') return { followed: 'unbekannt' }
  const from = read(previous)
  const to = read(current)
  if (from === undefined || to === undefined || sign === 0) return { followed: 'unbekannt' }
  const change: AdviceChange = { control, from, to }
  if (control === 'mahlgrad') {
    const ticks = Math.round((to - from) * 10)
    return { followed: ticks !== 0 && Math.sign(ticks) === sign ? 'ja' : 'nein', change }
  }
  return { followed: (to - from) * sign >= WEIGHT_STEP_G ? 'ja' : 'nein', change }
}

export interface AdviceRatingInput {
  /** The finished pull, read fresh from Decaid (with telemetry when available). */
  current: ShotRecord | undefined
  /** The previous same-coffee pull, from `previousSameSortShot`. */
  previous: ShotRecord | undefined
  /** The advice the plugin stored for `previous`. */
  advice: StoredAdvice | undefined
  /** Tobs already closed the offer for this pull. */
  dismissed: boolean
}

/** Offer the rating only when every condition holds; the first failing one is named for the tests. */
export function adviceRatingDecision({ current, previous, advice, dismissed }: AdviceRatingInput): AdviceRatingDecision {
  if (!current?.id) return { offer: false, reason: 'noCurrent' }
  if (isCleaningShot(current)) return { offer: false, reason: 'currentCleaning' }
  if (isAbortedShot(current)) return { offer: false, reason: 'currentAborted' }
  if (hasSkinRating(current)) return { offer: false, reason: 'alreadyRated' }
  if (dismissed) return { offer: false, reason: 'dismissed' }
  if (!previous?.id) return { offer: false, reason: 'noPrevious' }
  if (!advice || typeof advice.text_kurz !== 'string' || !advice.text_kurz.trim()) return { offer: false, reason: 'noAdvice' }
  if (!adviceIsCorrection(advice)) return { offer: false, reason: 'hold' }
  const { followed, change } = adviceFollowed(advice, previous, current)
  return {
    offer: true,
    previousShotId: previous.id,
    adviceText: advice.text_kurz.trim(),
    ...(typeof advice.rat_id === 'number' ? { ratId: advice.rat_id } : {}),
    followed,
    ...(change ? { change } : {}),
  }
}

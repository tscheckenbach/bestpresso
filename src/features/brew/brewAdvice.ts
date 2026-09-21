import { getKaffeeStoreValue } from '../newCoffee/newCoffeeApi.ts'

/**
 * One piece of advice per pull, produced by the rule engine on the VM. The skin never calls the
 * engine itself (decision E1, 21.09.2026): the kaffee-sync plugin fetches it and drops it into the
 * Decaid key-value store, the skin only reads. That keeps the skin free of any network dependency
 * of its own and leaves exactly one source of truth for corrections.
 */
export interface BrewAdvice {
  /** Rule that fired, e.g. `fluss-korrektur`; shown small as the reason behind the sentence. */
  rule: string
  /** Which knob to turn, e.g. `mahlgrad`. `halten` means: change nothing. */
  control: string
  /** Direction of the correction, e.g. `feiner`/`groeber`/`halten`. */
  direction: string
  /** Size of the correction in the unit of `control`, or undefined when nothing changes. */
  amount?: number
  /** Resulting absolute setting (grinder ring notation), or undefined when nothing changes. */
  newValue?: number
  /** Engine confidence, 0…1. */
  confidence?: number
  /** The ready-made action sentence - this is what Tobs reads first. */
  text: string
  /** At most two observations that led to the advice. */
  observations: string[]
}

/** Key the plugin writes to, one record per Decaid shot id. */
export const brewAdviceStoreKey = (shotId: string) => `rat:${shotId}`

const HOLD = 'halten'

const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined

/**
 * Turns whatever sits in the store into an advice the card can render, or `undefined`. A record
 * without an action sentence is useless to a reader, so it counts as absent rather than as an
 * empty card. Field names stay German because they are the engine's contract, not ours.
 */
export function normalizeBrewAdvice(raw: unknown): BrewAdvice | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const record = raw as Record<string, unknown>
  const sentence = text(record.text_kurz)
  if (!sentence) return undefined
  const confidence = finite(record.konfidenz)
  const observations = Array.isArray(record.beobachtungen)
    ? record.beobachtungen.map(text).filter((value): value is string => value !== undefined).slice(0, 2)
    : []
  return {
    rule: text(record.regel) ?? '',
    control: text(record.stellwert) ?? '',
    direction: text(record.richtung) ?? '',
    amount: finite(record.betrag),
    newValue: finite(record.neuer_wert),
    confidence: confidence === undefined ? undefined : Math.min(1, Math.max(0, confidence)),
    text: sentence,
    observations,
  }
}

/** `halten` is a real answer ("leave it as it is"), not a missing one - it just has no new value. */
export function brewAdviceIsHold(advice: BrewAdvice) {
  return advice.direction === HOLD || advice.control === HOLD
}

/**
 * The change line under the sentence: control, signed amount and the resulting setting. Returns
 * `undefined` whenever there is nothing to turn, so the card can leave the line out entirely
 * instead of printing a row of dashes.
 */
export function brewAdviceChange(advice: BrewAdvice) {
  if (brewAdviceIsHold(advice) || advice.amount === undefined && advice.newValue === undefined) return undefined
  return { control: advice.control, direction: advice.direction, amount: advice.amount, newValue: advice.newValue }
}

/** Confidence as whole percent, for the small line next to the rule. */
export function brewAdviceConfidencePercent(advice: BrewAdvice) {
  return advice.confidence === undefined ? undefined : Math.round(advice.confidence * 100)
}

/**
 * Reads the advice the plugin stored for this pull. Every failure - no plugin, no record yet, VM
 * unreachable when the plugin last ran, malformed JSON - ends as `undefined`: the result surface
 * stays exactly as it is today and simply shows no card.
 */
export async function loadBrewAdvice(shotId: string): Promise<BrewAdvice | undefined> {
  if (!shotId) return undefined
  try {
    return normalizeBrewAdvice(await getKaffeeStoreValue(brewAdviceStoreKey(shotId)))
  } catch {
    return undefined
  }
}

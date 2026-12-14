// Weber EG-1 scale helpers. The ring on Tobs' EG-1 is not zeroed at burr lock, so the
// skin shows the Weber value from burr lock (ring + offset) and keeps storing the ring value
// in `workflow.context.grinderSetting` for compatibility with earlier shots ("1.0").

/** Ring reading at which the burrs touch is -5.0, so Weber-from-lock = ring + 5.0. */
export const DEFAULT_GRINDER_OFFSET = 5
export const GRINDER_OFFSET_MIN = -20
export const GRINDER_OFFSET_MAX = 20
/** One tick (Strich) on the EG-1 ring = 0.1 = 5 µm. */
export const GRINDER_TICK = 0.1
export const MICRONS_PER_TICK = 5

const roundToTick = (value: number) => Math.round(value * 10) / 10

export function normalizeGrinderOffset(value: unknown) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return DEFAULT_GRINDER_OFFSET
  return roundToTick(Math.max(GRINDER_OFFSET_MIN, Math.min(GRINDER_OFFSET_MAX, number)))
}

export const ringToWeber = (ring: number, offset = DEFAULT_GRINDER_OFFSET) => roundToTick(ring + offset)
export const weberToRing = (weber: number, offset = DEFAULT_GRINDER_OFFSET) => roundToTick(weber - offset)
export const ticksToValue = (ticks: number) => roundToTick(ticks * GRINDER_TICK)
export const valueToTicks = (value: number) => Math.round(value / GRINDER_TICK)

export function parseGrinderSetting(value: unknown) {
  if (value === null || value === undefined) return undefined
  const text = typeof value === 'string' ? value.trim().replace(',', '.') : value
  if (text === '') return undefined
  const number = Number(text)
  return Number.isFinite(number) ? number : undefined
}

/**
 * Canonical text for `grinderSetting`: one decimal for tick values ("1" -> "1.0"), other
 * precisions unchanged. Keeps Tobs' "1.0" stable when a profile is selected again.
 */
export function formatGrinderSetting(value: number) {
  const rounded = roundToTick(value)
  return Math.abs(rounded - value) < 1e-9 ? rounded.toFixed(1) : String(value)
}

export interface GrinderDisplay {
  /** Weber value from burr lock, dot-based text ("6.0"); undefined when the ring value is not numeric. */
  weber?: string
  /** Ring value as stored, dot-based text ("1.0"), or the raw text when it is not numeric. */
  ring: string
}

export function grinderDisplay(ringSetting: unknown, offset = DEFAULT_GRINDER_OFFSET): GrinderDisplay {
  const ring = parseGrinderSetting(ringSetting)
  if (ring === undefined) return { ring: typeof ringSetting === 'string' && ringSetting.trim() ? ringSetting : '—' }
  return { weber: formatGrinderSetting(ringToWeber(ring, offset)), ring: formatGrinderSetting(ring) }
}

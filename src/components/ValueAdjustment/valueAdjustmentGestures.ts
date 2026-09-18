import type { ValueAdjustmentKey, ValueAdjustmentMode } from '../../domain/valueAdjustments'

export function normalizedAdjustmentValue(value: number, request: { min: number; max: number; step: number; mode?: ValueAdjustmentMode }) {
  const steps = Math.round((Math.min(request.max, Math.max(request.min, value)) - request.min) / request.step)
  const stepped = Number((request.min + steps * request.step).toFixed(request.mode === 'decimal' ? 1 : 0))
  // Converted Fahrenheit bounds do not always fall on a whole step. Clamp
  // after rounding too, so an End key, drag, or preset can never exceed max.
  return Math.min(request.max, Math.max(request.min, stepped))
}

export function gestureIncrement(mode: ValueAdjustmentMode, pointerCount: number, allowThreeFinger: boolean) {
  if (pointerCount === 1) return mode === 'decimal' ? 0.1 : 1
  if (pointerCount === 2) return 10
  if (pointerCount === 3 && allowThreeFinger) return 100
  return null
}

export function maximumGesturePointers(allowThreeFinger: boolean) {
  return allowThreeFinger ? 3 : 2
}

/** Suggestion keys whose ruler always keeps one decimal, even on a whole number ("6" -> "6.0"): both the
 * Weber and the Ring variant of the EG-1 grind metric share the single `grindSetting` suggestion key. */
const ALWAYS_DECIMAL_SUGGESTION_KEYS: ReadonlySet<ValueAdjustmentKey> = new Set(['grindSetting'])

/**
 * Preset/fixed-suggestion text for the value-adjustment ruler (device test finding 10): whole-number
 * presets normally drop the decimal ("18" for dose), but the grind metric always keeps one so "6" never
 * reads as a different, coarser scale than the "6.0" shown everywhere else for the same setting.
 */
export function formatSuggestion(value: number, mode: ValueAdjustmentMode, suggestionKey?: ValueAdjustmentKey) {
  if (mode !== 'decimal') return String(value)
  if (!Number.isInteger(value) || (suggestionKey !== undefined && ALWAYS_DECIMAL_SUGGESTION_KEYS.has(suggestionKey))) return value.toFixed(1)
  return String(value)
}

export function normalizedNumericDraft(value: string) {
  return value.replace(',', '.')
}

export function numericDraftRangeIssue(value: string, min: number, max: number): 'required' | 'below' | 'above' | null {
  const normalized = normalizedNumericDraft(value)
  if (!normalized || normalized === '.') return 'required'
  const parsed = Number(normalized)
  if (!Number.isFinite(parsed)) return 'required'
  if (parsed < min) return 'below'
  if (parsed > max) return 'above'
  return null
}

export function appendNumericKey(value: string, key: string, replaceExisting = false) {
  if (!/^\d$/.test(key) && key !== '.') return value
  if (key === '.') {
    if (!replaceExisting && value.includes('.')) return value
    return replaceExisting || value === '' ? '0.' : `${value}.`
  }

  if (replaceExisting) return key
  if (value === '0') return key
  return `${value}${key}`
}

export function removeNumericKey(value: string) {
  return value.slice(0, -1)
}

/**
 * Carries a value across two linked variants of the same ruler (e.g. EG-1 Weber <-> Ring):
 * `next = current - fromOffset + toOffset`, so the same physical grind stays selected when the
 * tab switches scale instead of restoring whatever was last edited on the target tab.
 */
export function linkedVariantValue(currentValue: number, fromOffset: number, toOffset: number) {
  return currentValue - fromOffset + toOffset
}

import type { ShotRecord } from '../api/decaid/types.ts'
import { extractionYield } from './newCoffeeFormula.ts'

const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined

/** Conservative floor: real espresso is normally around 4% TDS or higher; lower readings are not coffee. */
export const TDS_MIN_PERCENT = 1

/** One acceptance rule for fresh measurements and persisted Decaid annotations. */
export const validStoredTdsPercent = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= TDS_MIN_PERCENT ? value : undefined

/** Dose actually weighed for the shot, falling back to the dose target saved with its workflow. */
export const storedTdsDose = (shot: Pick<ShotRecord, 'annotations' | 'workflow'>) =>
  positive(shot.annotations?.actualDoseWeight) ?? positive(shot.workflow?.context?.targetDoseWeight)

/** Beverage weight persisted by Decaid, falling back to the caller's final live-screen weight. */
export const storedTdsBeverageWeight = (shot: Pick<ShotRecord, 'annotations'>, fallbackYield?: number) =>
  positive(shot.annotations?.actualYield) ?? positive(fallbackYield)

/** EY in percent from this shot's weights. Missing weights stay missing rather than becoming zero. */
export function storedTdsExtractionYield(shot: Pick<ShotRecord, 'annotations' | 'workflow'>, tds: number, fallbackYield?: number) {
  const dose = storedTdsDose(shot)
  const beverage = storedTdsBeverageWeight(shot, fallbackYield)
  return dose !== undefined && beverage !== undefined ? extractionYield(tds, beverage, dose) : undefined
}

/**
 * Turns a stored Decaid TDS annotation into the current BCC point. Recomputed EY is preferred because
 * dose/yield are the source values; drinkEy remains the compatibility fallback for older shots.
 */
export function storedTdsResult(shot: Pick<ShotRecord, 'annotations' | 'workflow'>, fallbackYield?: number) {
  const tds = validStoredTdsPercent(shot.annotations?.drinkTds)
  if (tds === undefined) return undefined
  const ey = storedTdsExtractionYield(shot, tds, fallbackYield) ?? positive(shot.annotations?.drinkEy)
  return { tds, ey }
}

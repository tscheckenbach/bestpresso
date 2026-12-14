import type { BrewingControlPoint } from '../brew/brewingControlChart.ts'
import { extractionYield } from '../../domain/newCoffeeFormula.ts'
import type { MeasurementDraft } from './newCoffeeState.ts'

const positive = (value: number | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined

interface MeasurementFallbacks {
  doseG?: number
  beverageG?: number
}

/** Computes the draft EY once, preferring the loaded shot's actual weights over workflow targets. */
export function measurementExtractionYield(
  draft: Pick<MeasurementDraft, 'tds' | 'doseGrams' | 'yieldGrams'>,
  fallback: MeasurementFallbacks = {},
) {
  if (draft.tds === undefined) return undefined
  const dose = positive(draft.doseGrams) ?? positive(fallback.doseG)
  const beverage = positive(draft.yieldGrams) ?? positive(fallback.beverageG)
  return dose !== undefined && beverage !== undefined ? extractionYield(draft.tds, beverage, dose) : undefined
}

/** Adapts the already-derived draft values to BCC-1 without recalculating EY. */
export function measurementChartPoint(
  draft: Pick<MeasurementDraft, 'shotId' | 'tds' | 'ey'>,
): BrewingControlPoint | undefined {
  const tds = positive(draft.tds)
  const ey = positive(draft.ey)
  if (tds === undefined || ey === undefined) return undefined
  return { id: draft.shotId ?? 'new-coffee-measurement', tdsPercent: tds, eyPercent: ey, current: true }
}

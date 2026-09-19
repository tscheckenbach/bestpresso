// "TDS messen" in the live pull window (Tobs 2026-09-18): once a pull has ended and Decaid has persisted
// it, the finished shot can be measured with the DiFluid R2 straight from the live screen, next to
// "Close". Reuses the wizard's R2 path (`measureTds()`: find sensor, `execute measure`, on "not found"
// one scan + one retry) and writes ONLY drinkTds/drinkEy (plus the measurement provenance the kaffee-sync
// plugin reads: `extras.kaffee.tdsGeraet`/`tdsAm`) back onto exactly that shot - none of the wizard's own
// fields (rolle, vorhersage, geschmack, ...).
import type { ShotAnnotations, ShotRecord } from '../../api/decaid/types.ts'
import { extractionYield } from '../../domain/newCoffeeFormula.ts'
import { activeLanguage, t } from '../../i18n/index.ts'
import { getShotById, NewCoffeeApiError, updateShot } from '../newCoffee/newCoffeeApi.ts'
import { measureTds, SensorNotFoundError } from '../newCoffee/newCoffeeOrchestrator.ts'
import { formatExtractionYield, formatTds, type SupportedLocale } from './brewingControlChart.ts'

const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined

/** Dose: what was actually weighed in, else the workflow target the shot ran with. */
export const liveTdsDose = (shot: Pick<ShotRecord, 'annotations' | 'workflow'>) =>
  positive(shot.annotations?.actualDoseWeight) ?? positive(shot.workflow?.context?.targetDoseWeight)

/** Beverage weight: Decaid's stored yield, else the final weight the live screen showed for this pull. */
export const liveTdsBeverageWeight = (shot: Pick<ShotRecord, 'annotations'>, fallbackYield: number | undefined) =>
  positive(shot.annotations?.actualYield) ?? positive(fallbackYield)

/** EY in % for the shot, or undefined when dose or beverage weight is unknown (TDS is still stored). */
export function liveTdsExtractionYield(shot: Pick<ShotRecord, 'annotations' | 'workflow'>, tds: number, fallbackYield?: number) {
  const dose = liveTdsDose(shot)
  const beverage = liveTdsBeverageWeight(shot, fallbackYield)
  return dose !== undefined && beverage !== undefined ? extractionYield(tds, beverage, dose) : undefined
}

/**
 * `PUT /api/v1/shots/{id}` body: the complete, merged annotations (nested `extras` are not guaranteed to
 * merge server-side, same reasoning as the wizard's `buildShotUpdatePayload`), with only drinkTds/drinkEy
 * replaced. An unknown EY clears nothing: a previously stored drinkEy stays as it was.
 */
export function buildLiveTdsUpdate(shot: Pick<ShotRecord, 'annotations'>, tds: number, ey: number | undefined, measuredAt: Date): { annotations: ShotAnnotations } {
  const existing = shot.annotations ?? {}
  const existingExtras = existing.extras ?? {}
  const existingKaffee = existingExtras.kaffee && typeof existingExtras.kaffee === 'object' ? existingExtras.kaffee as Record<string, unknown> : {}
  return {
    annotations: {
      actualDoseWeight: existing.actualDoseWeight ?? null,
      actualYield: existing.actualYield ?? null,
      drinkTds: tds,
      drinkEy: ey ?? existing.drinkEy ?? null,
      enjoyment: existing.enjoyment ?? null,
      espressoNotes: existing.espressoNotes ?? null,
      extras: { ...existingExtras, kaffee: { ...existingKaffee, tdsGeraet: 'difluid_r2', tdsAm: measuredAt.toISOString() } },
    },
  }
}

export type LiveTdsErrorCode = 'sensorNotFound' | 'sensorNoTds' | 'measureFailed' | 'shotMismatch' | 'saveFailed'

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

/** Maps whatever `measureTds()` threw onto one of the live screen's error codes. */
export function liveTdsMeasureError(error: unknown): LiveTdsError {
  if (error instanceof LiveTdsError) return error
  if (error instanceof SensorNotFoundError || (error instanceof NewCoffeeApiError && error.status === 404)) return new LiveTdsError('sensorNotFound')
  if (error instanceof Error && error.message === 'sensorNoTds') return new LiveTdsError('sensorNoTds')
  return new LiveTdsError('measureFailed', error instanceof Error ? error.message : undefined)
}

/** Step 1: one R2 measurement. */
export async function measureLiveTds(): Promise<number> {
  try {
    return await measureTds()
  } catch (error) {
    throw liveTdsMeasureError(error)
  }
}

/**
 * Step 2: store the measured TDS on exactly `shotId` - re-read right before the write so a concurrent
 * edit (e.g. a note from the history screen) is merged, never overwritten. Retrying after a failed save
 * calls only this again with the same TDS; the R2 is not asked twice.
 */
export async function saveLiveTds(shotId: string, tds: number, fallbackYield: number | undefined, now: () => Date = () => new Date()) {
  let shot: ShotRecord
  try {
    shot = await getShotById(shotId)
  } catch (error) {
    throw new LiveTdsError('saveFailed', error instanceof Error ? error.message : undefined)
  }
  if (shot.id !== undefined && shot.id !== shotId) throw new LiveTdsError('shotMismatch')
  const ey = liveTdsExtractionYield(shot, tds, fallbackYield)
  try {
    await updateShot(shotId, buildLiveTdsUpdate(shot, tds, ey, now()))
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

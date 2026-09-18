// Shot-side pure logic for the "New Coffee" wizard (spec §4.1 step 5, 6): turning a Decaid `ShotRecord`
// into flow samples for `plateauFlow()`, detecting a freshly persisted shot from the `/machine/shotState`
// socket feed, and building the partial `PUT /api/v1/shots/{id}` payload.
//
// Bean/batch/grinder linkage travels on `shot.workflow.context` automatically (Decaid snapshots the
// workflow that was active for the pull) once step 4/6 set it via `setWorkflow()` — no separate id fields
// needed here. `annotations.extras.kaffee` additionally carries the fields from the kaffee metadata
// contract (coordinator note 2026-09-18) for the future VM-mirror plugin.
import type { ShotAnnotations, ShotMeasurement, ShotRecord, ShotStateEvent } from '../../api/decaid/types.ts'
import type { FlowSample, Taste } from '../../domain/newCoffeeFormula.ts'
import { EG1_MOTOR_RPM } from './newCoffeeGrinder.ts'

export const flowSamplesFromShot = (shot: Pick<ShotRecord, 'measurements'>): FlowSample[] =>
  (shot.measurements ?? [])
    .map((measurement: ShotMeasurement) => ({ pressure: measurement.machine?.pressure, flow: measurement.machine?.flow }))
    .filter((sample): sample is FlowSample => Number.isFinite(sample.pressure) && Number.isFinite(sample.flow))

export function beverageWeightFromShot(shot: Pick<ShotRecord, 'annotations'>): number | undefined {
  const value = shot.annotations?.actualYield
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

export function shotDurationSeconds(shot: Pick<ShotRecord, 'measurements'>): number | undefined {
  const timestamps = (shot.measurements ?? [])
    .map((measurement) => measurement.machine?.timestamp ? Date.parse(measurement.machine.timestamp) : Number.NaN)
    .filter((value) => Number.isFinite(value))
  if (timestamps.length < 2) return undefined
  return Math.max(0, (Math.max(...timestamps) - Math.min(...timestamps)) / 1000)
}

/** `event.shotId` only names a persisted shot once its timestamp is set (mirrors useBrewingData.ts). */
export function shotIdFromStateEvent(event: Pick<ShotStateEvent, 'shotId' | 'timestamp'>): string | undefined {
  return event.shotId && Number.isFinite(Date.parse(event.timestamp ?? '')) ? event.shotId : undefined
}

/**
 * Ring-scale ticks (kaffee metadata contract: number*10+tick, "1.0" -> 10, "0.8" -> 8), computed locally
 * so this file does not touch `domain/newCoffeeFormula.ts`. The coordinator will swap this for the
 * `ringTicks` export that lands there with the formula's `learned` term (branch `neue-sorte`, f8f2142)
 * when merging; the arithmetic is identical.
 */
export const kaffeeRingTicks = (ring: number) => Math.round(ring * 10)

export type KaffeeRolle = 'start' | 'korrektur' | 'routine' | 'test'
export type KaffeeGeschmack = 'sauer' | 'bitter' | 'sauer_und_bitter' | 'ausgewogen' | 'flach' | 'adstringierend'

const EXTRA_TASTE_NOTES: Partial<Record<Taste, string>> = { separated: 'getrennt', full: 'Koerper voll', nutty: 'Nuss deutlich', fruity: 'Frucht deutlich' }

/** Spec taste options -> the constrained kaffee vocabulary (sour+bitter together collapse to one value). */
export function mapTastesToGeschmack(tastes: readonly Taste[]): KaffeeGeschmack[] {
  const set = new Set(tastes)
  const out: KaffeeGeschmack[] = []
  if (set.has('sour') && set.has('bitter')) out.push('sauer_und_bitter')
  else if (set.has('sour')) out.push('sauer')
  else if (set.has('bitter')) out.push('bitter')
  if (set.has('round')) out.push('ausgewogen')
  if (set.has('thin')) out.push('flach')
  return out
}

/** Taste options with no slot in the constrained vocabulary go into free text instead (coordinator note). */
export function tasteNoteText(tastes: readonly Taste[]): string | undefined {
  const notes = tastes.map((taste) => EXTRA_TASTE_NOTES[taste]).filter((note): note is string => Boolean(note))
  return notes.length ? notes.join(', ') : undefined
}

export interface ShotMeasurementPatch {
  drinkTds?: number
  drinkEy?: number
  tastes: readonly Taste[]
  /** First assistant-guided pull for this coffee is 'start', every later one is 'korrektur'. */
  rolle: KaffeeRolle
  /** Ticks predicted by `startEstimate`/`correctionStep` before this pull, for the plugin's hit-rate learning. */
  predictedTicks?: number
  plateauFlow?: number
  frozen?: boolean
  /** Ring text ("1.0"); only used when the shot's own `workflow.context.grinderSetting` is missing. */
  grinderSettingFallback?: string
}

export interface ShotUpdateRequestLike {
  annotations: ShotAnnotations
}

/**
 * Builds the `PUT /api/v1/shots/{id}` body for step 5/6. Carries every existing annotation field
 * forward unchanged (nested objects like `extras` are not guaranteed to merge field-by-field on the
 * server), so this always sends the complete merged annotations, not just the delta — "Teil-Update,
 * nichts anderes ueberschreiben" (spec §4.1 step 5).
 */
export function buildShotUpdatePayload(shot: Pick<ShotRecord, 'annotations' | 'workflow'>, patch: ShotMeasurementPatch): ShotUpdateRequestLike {
  const existing = shot.annotations ?? {}
  const existingExtras = existing.extras ?? {}
  const existingKaffee = existingExtras.kaffee && typeof existingExtras.kaffee === 'object' ? existingExtras.kaffee as Record<string, unknown> : {}
  const grinderSetting = shot.workflow?.context?.grinderSetting ?? patch.grinderSettingFallback
  const geschmack = mapTastesToGeschmack(patch.tastes)
  const note = tasteNoteText(patch.tastes)

  const kaffee: Record<string, unknown> = { ...existingKaffee, rolle: patch.rolle, rpm: EG1_MOTOR_RPM, zufuhr: 'auf_einmal', korb: 'Decent 18 g' }
  if (patch.predictedTicks !== undefined) kaffee.vorhersage_striche = patch.predictedTicks
  if (grinderSetting) {
    kaffee.mahlgrad_roh = grinderSetting
    const ring = Number(grinderSetting)
    if (Number.isFinite(ring)) kaffee.mahlgrad_striche = kaffeeRingTicks(ring)
  }
  if (patch.plateauFlow !== undefined) kaffee.plateau_fluss_ml_s = patch.plateauFlow
  if (geschmack.length) kaffee.geschmack = geschmack
  if (typeof patch.frozen === 'boolean') kaffee.bohnen_temp = patch.frozen ? 'gefroren' : 'raum'
  if (note) kaffee.notiz = note

  return {
    annotations: {
      actualDoseWeight: existing.actualDoseWeight ?? null,
      actualYield: existing.actualYield ?? null,
      drinkTds: patch.drinkTds ?? existing.drinkTds ?? null,
      drinkEy: patch.drinkEy ?? existing.drinkEy ?? null,
      enjoyment: existing.enjoyment ?? null,
      espressoNotes: existing.espressoNotes ?? null,
      extras: { ...existingExtras, kaffee },
    },
  }
}

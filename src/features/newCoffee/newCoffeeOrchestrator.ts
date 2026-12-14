// Async wiring for the "New Coffee" wizard: combines `newCoffeeApi.ts` (Decaid REST) with the pure
// builders in this folder. Every exported function here corresponds to one explicit button press in
// `NewCoffeeWizard.tsx` (spec §4.1: "Alle Writes nur auf ausdruecklichen Knopfdruck") — none of them run
// on their own, so simply not calling a function is how the wizard satisfies "no write before the
// button press" (the orchestrator has no autosave path).
import { t } from '../../i18n/index.ts'
import { meldeNeueSorte } from '../kaffeeKachel/kaffeeHaken.ts'
import { SEED_TRIAGE_FACTORS, triageFactorsFromStore, type TriageFactors } from '../../domain/newCoffeeFormula.ts'
import type { DecaidProfileRecord } from '../../api/decaid/types.ts'
import {
  createBean, createBeanBatch, createGrinder, createProfile, deleteKaffeeStoreValue,
  getKaffeeStoreValue, getLatestShot, getShotById, listGrinders, listProfiles, listSensors, NewCoffeeApiError,
  scanForDevices, setKaffeeStoreValue, setWorkflow, updateBeanBatch, updateShot,
} from './newCoffeeApi.ts'
import { batchCreatePayload, batchOmniExtras, beanCreatePayload } from './newCoffeeBean.ts'
import { eg1GrinderPayload, findEg1Grinder } from './newCoffeeGrinder.ts'
import { findR2Sensor, sensorId } from './newCoffeeSensor.ts'
import { measureR2Reading, type R2ReadingOptions, type TdsReading } from './r2FinalReading.ts'
import { buildShotUpdatePayload, type ShotMeasurementPatch } from './newCoffeeShot.ts'
import { parseWizardState, serializeWizardState, type BeanDraft, type OmniDraft, type WizardState } from './newCoffeeState.ts'
import type { Grinder } from './newCoffeeTypes.ts'
import { buildGrindWorkflowPatch, buildNewProfilePayload, type GrindWorkflowParams } from './newCoffeeWorkflow.ts'

// -- Resume / factors (opened before step 1) -----------------------------------------------------

export async function loadTriageFactors(): Promise<{ factors: TriageFactors; source: 'seed' | 'kv' }> {
  try {
    const raw = await getKaffeeStoreValue('triage')
    if (raw === undefined) return { factors: SEED_TRIAGE_FACTORS, source: 'seed' }
    return { factors: triageFactorsFromStore(raw), source: 'kv' }
  } catch {
    return { factors: SEED_TRIAGE_FACTORS, source: 'seed' }
  }
}

export async function loadWizardResumeState(): Promise<WizardState | undefined> {
  try {
    const raw = await getKaffeeStoreValue('wizard')
    return raw === undefined ? undefined : parseWizardState(raw)
  } catch {
    return undefined
  }
}

export const saveWizardResumeState = (state: WizardState) => setKaffeeStoreValue('wizard', serializeWizardState(state))
export const discardWizardResumeState = () => deleteKaffeeStoreValue('wizard')

// -- Step 1/2: bean, batch, Omni -------------------------------------------------------------------

export async function saveBeanAndBatch(bean: BeanDraft): Promise<{ beanId: string; batchId: string; batchExtras: Record<string, unknown> | null | undefined }> {
  const createdBean = await createBean(beanCreatePayload(bean))
  if (!createdBean.id) throw new Error('Decaid did not return a bean id.')
  const createdBatch = await createBeanBatch(createdBean.id, batchCreatePayload(bean))
  if (!createdBatch.id) throw new Error('Decaid did not return a batch id.')
  return { beanId: createdBean.id, batchId: createdBatch.id, batchExtras: createdBatch.extras }
}

export const saveOmniToBatch = (batchId: string, omni: OmniDraft, existingExtras: Record<string, unknown> | null | undefined) =>
  updateBeanBatch(batchId, { extras: batchOmniExtras(existingExtras, omni) })

// -- Step 4: EG-1 grinder, once -------------------------------------------------------------------

export async function ensureEg1Grinder(offset: number): Promise<{ grinder: Grinder; created: boolean }> {
  const grinders = await listGrinders()
  const existing = findEg1Grinder(grinders)
  if (existing) return { grinder: existing, created: false }
  return { grinder: await createGrinder(eg1GrinderPayload(offset)), created: true }
}

// -- Step 4 / 6: apply a grind value to the live workflow (button press only) ----------------------

/** Never writes the base profile's own metadata (Go Nuts stays untouched) — only the live workflow. */
export const applyGrindToWorkflow = (record: DecaidProfileRecord, params: GrindWorkflowParams) => setWorkflow(buildGrindWorkflowPatch(record, params))

// -- Step 5: measurement --------------------------------------------------------------------------

export const loadLatestShotMeasurement = () => getLatestShot()
export const loadShotMeasurement = (shotId: string) => getShotById(shotId)

export class SensorNotFoundError extends Error {
  constructor() { super('sensorNotFound') }
}

async function runR2Measurement(options: R2ReadingOptions): Promise<TdsReading> {
  const sensors = await listSensors()
  const sensor = findR2Sensor(sensors)
  const id = sensor && sensorId(sensor)
  if (!id) throw new SensorNotFoundError()
  return await measureR2Reading(id, options)
}

/**
 * TDS via the DiFluid R2 (spec §4.1 step 5, §5): "Sensor not found" (no R2 in the list, or a 404 from
 * execute) triggers one device scan and exactly one retry; a second failure propagates so the wizard
 * falls back to manual TDS entry. Waits for the value the R2 ends on, not its first reading (#1066).
 */
export async function measureTdsReading(options: R2ReadingOptions = {}): Promise<TdsReading> {
  try {
    return await runR2Measurement(options)
  } catch (error) {
    const notFound = error instanceof SensorNotFoundError || (error instanceof NewCoffeeApiError && error.status === 404)
    if (!notFound) throw error
    await scanForDevices()
    return await runR2Measurement(options)
  }
}

export const measureTds = async (): Promise<number> => (await measureTdsReading()).tds

export async function saveMeasurementToShot(shotId: string, patch: ShotMeasurementPatch) {
  const shot = await getShotById(shotId)
  return updateShot(shotId, buildShotUpdatePayload(shot, patch))
}

// -- Step 7: save as a new profile ------------------------------------------------------------------

export interface SaveNewProfileResult {
  /** False when Decaid's content-hash dedup returned an EXISTING profile instead of minting a new one
   * (device test finding 1b) - the caller must then not write the workflow, not write a favourite slot,
   * and not report success, since no profile of this wizard's own was actually created. */
  created: boolean
  record: DecaidProfileRecord
}

/**
 * `POST /profiles` is content-addressed: an unchanged copy of the base profile (or a coincidental match
 * with some other existing profile) makes Decaid return the EXISTING record instead of a new one, with
 * no error - the response is a normal 201. The only way to tell is to compare against the profile ids
 * that existed right before this call, and the returned title against the one we asked for. Fetching
 * that list has to happen BEFORE the POST (device test finding 1b), or a genuinely new id created by
 * this exact call would already be "existing" by the time we check.
 */
export async function saveNewProfile(baseRecord: DecaidProfileRecord, name: string, params: GrindWorkflowParams): Promise<SaveNewProfileResult> {
  const { profile, metadata } = buildNewProfilePayload(baseRecord, name, params)
  const existingIds = new Set((await listProfiles()).map((record) => record.id).filter((id): id is string => Boolean(id)))
  const record = await createProfile(profile, baseRecord.id, metadata)
  const created = record.id !== undefined && !existingIds.has(record.id) && record.profile?.title === profile.title
  return { created, record }
}

/** Shared save continuation: a created profile must be reported even if applying it fails. */
export async function saveWizardProfile(
  baseRecord: DecaidProfileRecord, name: string, params: GrindWorkflowParams, beanId: string | undefined,
): Promise<DecaidProfileRecord> {
  const result = await saveNewProfile(baseRecord, name, params)
  if (!result.created) throw new Error(t('newCoffee.save.duplicate', { name: result.record.profile?.title ?? name }))
  const created = result.record
  meldeNeueSorte({ beanId, created, baseRecord, dose: params.dose, targetYield: params.targetYield })
  await applyGrindToWorkflow(created, params)
  return created
}

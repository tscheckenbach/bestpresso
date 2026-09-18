// Pure workflow/profile payload builders for step 4 ("Uebernehmen"), step 6 ("Noch ein Bezug") and
// step 7 (save as new profile). Reuses `workflowValuesForProfile` (api/decaid/profileWorkflow.ts) so the
// dose/target/grinderSetting metadata this wizard writes matches what the rest of the skin writes —
// then layers the bean/grinder linkage fields on top (`context.grinderId`, `beanBatchId`, ...).
import { workflowValuesForProfile } from '../../api/decaid/profileWorkflow.ts'
import type { BrewProfile } from '../../domain/brewing.ts'
import { formatGrinderSetting } from '../../domain/grinder.ts'
import { GO_NUTS_REFERENCE } from '../../domain/newCoffeeFormula.ts'
import type { DecaidProfile, DecaidProfileRecord, DecaidWorkflowContext, DecaidWorkflowPatch } from '../../api/decaid/types.ts'

/**
 * Step 3's default base profile (spec: "Extractamundo Dos!" preselected when it exists, still changeable)
 * - the same title lookup the "Vorschlag: {name}" hint already used, now also driving the preselection
 * itself instead of only labelling it (device test finding 7).
 */
export function suggestedBaseProfile(allProfiles: readonly BrewProfile[], referenceName: string = GO_NUTS_REFERENCE.profileName): BrewProfile | undefined {
  return allProfiles.find((profile) => profile.name === referenceName)
}

/** Forces `workflowValuesForProfile`'s temperature fallback (the wizard never changes profile temperature). */
const TEMPERATURE_UNSET = 'unset'

export interface GrindWorkflowParams {
  ring: number
  dose: number
  targetYield: number
  grinderId?: string
  grinderModel?: string
  beanBatchId?: string
  coffeeName?: string
  coffeeRoaster?: string
  /** Step 7 only (device test finding 1a): the temperature to save the new profile with, in °C. Ignored
   * by `buildGrindWorkflowPatch`, which always keeps the target record's own temperature untouched. */
  temperature?: number
}

/** Builds the `PUT /api/v1/workflow` patch for applying a grind value to `record`'s profile. */
export function buildGrindWorkflowPatch(record: DecaidProfileRecord, params: GrindWorkflowParams): DecaidWorkflowPatch {
  const syntheticProfile: BrewProfile = {
    id: record.id ?? '',
    name: record.profile?.title ?? '',
    temperature: TEMPERATURE_UNSET,
    grindSetting: formatGrinderSetting(params.ring),
    dose: String(params.dose),
    targetYield: String(params.targetYield),
  }
  const { patch } = workflowValuesForProfile(record, syntheticProfile)
  const context: DecaidWorkflowContext = {
    ...patch.context,
    grinderId: params.grinderId ?? null,
    grinderModel: params.grinderModel ?? null,
    beanBatchId: params.beanBatchId ?? null,
    coffeeName: params.coffeeName ?? null,
    coffeeRoaster: params.coffeeRoaster ?? null,
  }
  return { ...patch, context }
}

/**
 * Builds the `profile`/`metadata` payload for `POST /api/v1/profiles` (step 7: copy the base profile).
 *
 * Decaid content-hashes a profile's execution-relevant fields (`beverage_type`, `steps`, `tank_temperature`,
 * `target_weight`, `target_volume`, `target_volume_count_start`, `legacy_profile_type`, `type`, `version`)
 * for its id - title/author/notes never count. An untouched copy of the base profile therefore hashes to
 * the SAME id and Decaid returns the EXISTING record instead of creating one (device test finding 1a: a
 * "TEST ..." copy of Extractamundo Dos! came back as Extractamundo Dos! itself). This now carries the
 * chosen target yield into `target_weight` (the same field `workflowValuesForProfile` sets for the live
 * workflow) and, when given, the chosen temperature into every step - both real, user-visible differences
 * from the base profile, not just cosmetic ones. `saveNewProfile()` in the orchestrator still verifies the
 * result actually got a new id; this only makes the common case (a different target/temperature) hash
 * differently in the first place.
 */
export function buildNewProfilePayload(baseRecord: DecaidProfileRecord, name: string, params: GrindWorkflowParams) {
  const trimmedName = name.trim()
  const syntheticProfile: BrewProfile = {
    id: '',
    name: trimmedName,
    temperature: params.temperature !== undefined ? String(params.temperature) : TEMPERATURE_UNSET,
    grindSetting: formatGrinderSetting(params.ring),
    dose: String(params.dose),
    targetYield: String(params.targetYield),
  }
  const { patch, metadata } = workflowValuesForProfile(baseRecord, syntheticProfile)
  const profile: DecaidProfile = { ...baseRecord.profile, ...patch.profile, title: trimmedName }
  return { profile, metadata }
}

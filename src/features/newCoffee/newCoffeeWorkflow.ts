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

/** Builds the `profile`/`metadata` payload for `POST /api/v1/profiles` (step 7: copy the base profile). */
export function buildNewProfilePayload(baseRecord: DecaidProfileRecord, name: string, params: GrindWorkflowParams) {
  const trimmedName = name.trim()
  const profile: DecaidProfile = { ...baseRecord.profile, title: trimmedName }
  const syntheticProfile: BrewProfile = {
    id: '',
    name: trimmedName,
    temperature: TEMPERATURE_UNSET,
    grindSetting: formatGrinderSetting(params.ring),
    dose: String(params.dose),
    targetYield: String(params.targetYield),
  }
  const { metadata } = workflowValuesForProfile(baseRecord, syntheticProfile)
  return { profile, metadata }
}

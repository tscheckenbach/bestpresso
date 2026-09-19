import type { BrewProfile } from '../../domain/brewing.ts'
import { formatGrinderSetting, parseGrinderSetting } from '../../domain/grinder.ts'
import { VALUE_ADJUSTMENTS } from '../../domain/valueAdjustments.ts'
import type { DecaidProfile, DecaidProfileRecord, DecaidWorkflowPatch } from './types.ts'

export const BESTPRESSO_TARGET_YIELD_OVERRIDE_KEY = 'bestpressoTargetYield'

export const profileUsesStopAtWeight = (profile?: DecaidProfile) => {
  const targetWeight = Number(profile?.target_weight)
  return Number.isFinite(targetWeight) && targetWeight > 0
}

export const profileTargetYield = (profile?: DecaidProfile, configuredTarget: unknown = profile?.target_weight) => {
  const targetYield = Number(configuredTarget)
  return profileUsesStopAtWeight(profile) && Number.isFinite(targetYield) ? targetYield : undefined
}

const positiveTargetYield = (value: unknown) => {
  const targetYield = Number(value)
  return Number.isFinite(targetYield) && targetYield > 0 ? targetYield : undefined
}

const nonNegativeTargetYield = (value: unknown) => {
  const targetYield = Number(value)
  return Number.isFinite(targetYield) && targetYield >= 0 ? targetYield : undefined
}

export const profileUserTargetYield = (metadata?: Record<string, unknown> | null) => (
  Object.prototype.hasOwnProperty.call(metadata ?? {}, BESTPRESSO_TARGET_YIELD_OVERRIDE_KEY)
    ? nonNegativeTargetYield(metadata?.[BESTPRESSO_TARGET_YIELD_OVERRIDE_KEY])
    : undefined
)

export const profileUserTargetNeedsWorkflowSync = (metadata: Record<string, unknown> | null | undefined, workflowTarget: unknown) => {
  const userTarget = profileUserTargetYield(metadata)
  if (userTarget === undefined) return false
  return (positiveTargetYield(workflowTarget) ?? 0) !== userTarget
}

export const profileConfiguredTargetYield = (profile?: DecaidProfile, metadata?: Record<string, unknown> | null, activeTarget?: unknown) => {
  if (activeTarget !== undefined) return positiveTargetYield(activeTarget)
  const sourceTarget = profileUsesStopAtWeight(profile) ? positiveTargetYield(profile?.target_weight) : undefined
  const userTarget = profileUserTargetYield(metadata)
  if (userTarget === 0) return undefined
  if (sourceTarget === undefined && userTarget === undefined) return undefined

  const configuredTarget = positiveTargetYield(sourceTarget === undefined ? userTarget : metadata?.targetYield)
  return configuredTarget ?? userTarget ?? sourceTarget
}

export const profileTargetNeedsWorkflowSync = (profile: DecaidProfile | undefined, metadata: Record<string, unknown> | null | undefined, workflowTarget: unknown) => (
  (profileConfiguredTargetYield(profile, metadata) ?? 0) !== (positiveTargetYield(workflowTarget) ?? 0)
)

export const workflowValuesForProfile = (record: DecaidProfileRecord, profile: BrewProfile) => {
  const profileTemperature = Number(profile.temperature)
  const profileDose = Number(profile.dose)
  const profileYield = Number(profile.targetYield)
  const profileGrindSetting = parseGrinderSetting(profile.grindSetting)
  const temperature = Number.isFinite(profileTemperature) ? profileTemperature : Number(record.profile?.steps?.[0]?.temperature) || 92
  const dose = Number.isFinite(profileDose) ? profileDose : VALUE_ADJUSTMENTS.dose.defaultValue
  // Canonical one-decimal text ("1" -> "1.0") so re-selecting a profile or saving from the ruler
  // ("1" via `String(value)`) always round-trips back to the stored grind setting exactly.
  const grinderSetting = formatGrinderSetting(profileGrindSetting !== undefined ? profileGrindSetting : VALUE_ADJUSTMENTS.grindSetting.defaultValue)
  const usesStopAtWeight = profileUsesStopAtWeight(record.profile)
  const savedUserTarget = profileUserTargetYield(record.metadata)
  const targetYield = Number.isFinite(profileYield)
    ? Math.max(0, profileYield)
    : savedUserTarget ?? profileTargetYield(record.profile) ?? 0
  // Keep per-step temperatures: shift every step by the offset between the chosen temperature and step 0.
  const baseTemperature = Number(record.profile?.steps?.[0]?.temperature)
  const temperatureOffset = Number.isFinite(baseTemperature) ? temperature - baseTemperature : 0
  const workflowProfile = {
    ...record.profile,
    // Decaid >= 0.8.6 rejects explicit nulls here; 0 disables stop-at-weight.
    // Decaid >= 0.8.6 rejects explicit nulls here; 0 disables stop-at-weight.
    target_weight: targetYield,
    steps: record.profile?.steps?.map((step) => {
      const stepTemperature = Number(step.temperature)
      return { ...step, temperature: Number.isFinite(stepTemperature) ? Math.round((stepTemperature + temperatureOffset) * 10) / 10 : temperature }
    }) ?? [],
  }
  const patch: DecaidWorkflowPatch = {
    profile: workflowProfile,
    context: { grinderSetting, targetDoseWeight: dose, targetYield },
  }
  const metadata: Record<string, unknown> = {
    ...(record.metadata ?? {}),
    temperature,
    grinderSetting,
    targetDoseWeight: dose,
    targetYield,
  }
  if (Number.isFinite(profileYield)) {
    if (profileYield <= 0) metadata[BESTPRESSO_TARGET_YIELD_OVERRIDE_KEY] = 0
    else if (usesStopAtWeight) delete metadata[BESTPRESSO_TARGET_YIELD_OVERRIDE_KEY]
    else metadata[BESTPRESSO_TARGET_YIELD_OVERRIDE_KEY] = targetYield
  } else if (savedUserTarget !== undefined) {
    metadata[BESTPRESSO_TARGET_YIELD_OVERRIDE_KEY] = savedUserTarget
  } else if (usesStopAtWeight) {
    delete metadata[BESTPRESSO_TARGET_YIELD_OVERRIDE_KEY]
  }

  return {
    patch,
    metadata,
  }
}

export const workflowPatchForSavedActiveProfile = (
  record: DecaidProfileRecord,
  profile: BrewProfile,
  sourceProfileId: string | undefined,
  activeProfileId: string | undefined,
  overwriteSource: boolean,
) => overwriteSource && sourceProfileId !== undefined && sourceProfileId === activeProfileId
  ? workflowValuesForProfile(record, profile).patch
  : null

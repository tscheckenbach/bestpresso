import type { BrewProfile } from '../../domain/brewing.ts'
import { parseProfileTitle } from './adapters.ts'
import { profileStepsToTargetPoints } from './profileTargetPoints.ts'
import { profileConfiguredTargetYield } from './profileWorkflow.ts'
import type { DecaidProfileRecord, DecaidWorkflow, FavoriteAssignments } from './types.ts'

export type WorkflowProfileResolution =
  | { kind: 'library'; profile: BrewProfile }
  | { kind: 'workflowOnly'; profile: BrewProfile }
  | { kind: 'none' }

const textValue = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined
const numberString = (value: unknown, fallback: string) => value === null || value === undefined || value === '' || Number.isNaN(Number(value)) ? fallback : String(value)

export const isWorkflowOnlyProfileId = (profileId: string | undefined) => profileId?.startsWith('workflow:') ?? false

export function resolveWorkflowProfile(
  profiles: BrewProfile[],
  records: DecaidProfileRecord[],
  workflow: DecaidWorkflow,
): WorkflowProfileResolution {
  const workflowProfile = workflow.profile
  const title = workflowProfile?.title?.trim()
  if (!workflowProfile || !title) return { kind: 'none' }

  const activeRecord = records.find((record) => record.profile?.title === workflow.profile?.title)
  if (activeRecord?.id) {
    const profile = profiles.find((candidate) => candidate.id === activeRecord.id)
    if (profile) return { kind: 'library', profile }
  }

  const parsedTitle = parseProfileTitle(title)
  const profile = profiles.find((candidate) => candidate.name === parsedTitle.name && candidate.category === parsedTitle.category)
  if (profile) return { kind: 'library', profile }

  const steps = workflowProfile.steps
  return {
    kind: 'workflowOnly',
    profile: {
      id: `workflow:${title}`,
      name: parsedTitle.name,
      category: parsedTitle.category ?? textValue(workflowProfile.category),
      author: textValue(workflowProfile.author),
      version: workflowProfile.version === null || workflowProfile.version === undefined ? undefined : String(workflowProfile.version),
      beverageType: workflowProfile.beverage_type,
      description: textValue(workflowProfile.description) ?? textValue(workflowProfile.notes) ?? textValue(workflowProfile.profile_notes),
      temperature: numberString(steps?.[0]?.temperature, '—'),
      grindSetting: numberString(workflow.context?.grinderSetting, '—'),
      dose: numberString(workflow.context?.targetDoseWeight ?? workflowProfile.dose_weight, '18'),
      targetYield: numberString(profileConfiguredTargetYield(workflowProfile, undefined, workflow.context?.targetYield ?? workflowProfile.target_weight), '—'),
      targetPoints: profileStepsToTargetPoints(steps),
      stepNames: steps?.map((step) => textValue(step.name) ?? ''),
      profileSteps: steps,
    },
  }
}

type CarouselProfiles = (
  profiles: BrewProfile[],
  assignments: FavoriteAssignments | null,
  activeProfileId?: string,
  retainedAdHocProfileId?: string | null,
) => BrewProfile[]

export function workflowProfileView(
  libraryProfiles: BrewProfile[],
  records: DecaidProfileRecord[],
  workflow: DecaidWorkflow,
  assignments: FavoriteAssignments | null,
  retainedAdHocProfileId: string | null | undefined,
  carouselProfiles: CarouselProfiles,
) {
  const resolution = resolveWorkflowProfile(libraryProfiles, records, workflow)
  const active = resolution.kind === 'none' ? undefined : resolution.profile
  const allProfiles = resolution.kind === 'workflowOnly' ? [resolution.profile, ...libraryProfiles] : libraryProfiles
  return {
    active,
    profiles: carouselProfiles(allProfiles, assignments, active?.id, resolution.kind === 'workflowOnly' ? resolution.profile.id : retainedAdHocProfileId),
  }
}

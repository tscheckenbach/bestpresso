import assert from 'node:assert/strict'
import test from 'node:test'
import { applyWorkflow } from '../src/api/decaid/adapters.ts'
import { resolveWorkflowProfile } from '../src/api/decaid/workflowProfileFallback.ts'
import type { BrewProfile, BrewingScreenModel } from '../src/domain/brewing.ts'

const libraryProfiles: BrewProfile[] = [
  { id: 'adaptive', name: 'Adaptive V2', category: 'Modern', temperature: '93', grindSetting: '1.0', dose: '18', targetYield: '36' },
  { id: 'bloom', name: 'Bloom', category: 'Experimental', temperature: '92', grindSetting: '1.1', dose: '18', targetYield: '40' },
]

const model: BrewingScreenModel = {
  readiness: 'ready',
  profiles: libraryProfiles,
  activeProfileId: 'adaptive',
  utilities: [],
  previousShot: null,
}

test('resolves a library profile by exact record title', () => {
  const resolution = resolveWorkflowProfile(libraryProfiles, [{ id: 'adaptive', profile: { title: 'Modern / Adaptive V2' } }], {
    profile: { title: 'Modern / Adaptive V2' },
  })
  assert.equal(resolution.kind, 'library')
  if (resolution.kind === 'library') assert.equal(resolution.profile.id, 'adaptive')
})

test('resolves a library profile by parsed name and category', () => {
  const resolution = resolveWorkflowProfile(libraryProfiles, [], { profile: { title: 'Experimental / Bloom' } })
  assert.equal(resolution.kind, 'library')
  if (resolution.kind === 'library') assert.equal(resolution.profile.id, 'bloom')
})

test('builds a stable workflow-only profile with title and stage data for a miss', () => {
  const workflow = {
    profile: {
      title: 'Other Skin / Lever Shot',
      beverage_type: 'espresso',
      target_weight: 42,
      steps: [{ name: 'Wet', temperature: 91, seconds: 5, pump: { target: 'flow', flow: 3 } }],
    },
    context: { grinderSetting: '1.4', targetDoseWeight: 19, targetYield: 42 },
  }
  const first = resolveWorkflowProfile(libraryProfiles, [], workflow)
  const second = resolveWorkflowProfile(libraryProfiles, [], workflow)

  assert.equal(first.kind, 'workflowOnly')
  assert.equal(second.kind, 'workflowOnly')
  if (first.kind !== 'workflowOnly' || second.kind !== 'workflowOnly') return
  assert.equal(first.profile.id, 'workflow:Other Skin / Lever Shot')
  assert.equal(second.profile.id, first.profile.id)
  assert.equal(first.profile.name, 'Lever Shot')
  assert.equal(first.profile.category, 'Other Skin')
  assert.equal(first.profile.temperature, '91')
  assert.equal(first.profile.grindSetting, '1.4')
  assert.equal(first.profile.dose, '19')
  assert.equal(first.profile.targetYield, '42')
  assert.deepEqual(first.profile.stepNames, ['Wet'])
  assert.ok((first.profile.targetPoints?.length ?? 0) >= 3)
})

test('returns none without a workflow profile and preserves the first-profile fallback', () => {
  assert.deepEqual(resolveWorkflowProfile(libraryProfiles, [], {}), { kind: 'none' })
  const applied = applyWorkflow(model, {}, [])
  assert.equal(applied.activeProfileId, 'adaptive')
  assert.equal(applied.profiles[0].id, 'adaptive')
})

test('applyWorkflow makes a workflow-only profile visible and active instead of profiles[0]', () => {
  const applied = applyWorkflow(model, {
    profile: {
      title: 'Remote / Pressure Wave',
      beverage_type: 'espresso',
      steps: [{ name: 'Rise', temperature: 94, seconds: 8, pressure: 8 }],
    },
    context: { targetDoseWeight: 17, targetYield: 34, grinderSetting: '0.9' },
  }, [], { 0: 'adaptive' })

  assert.equal(applied.activeProfileId, 'workflow:Remote / Pressure Wave')
  assert.equal(applied.profiles.find((profile) => profile.id === applied.activeProfileId)?.name, 'Pressure Wave')
  assert.notEqual(applied.activeProfileId, 'adaptive')
})

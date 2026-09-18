import assert from 'node:assert/strict'
import test from 'node:test'
import type { DecaidProfileRecord } from '../src/api/decaid/types.ts'
import type { BrewProfile } from '../src/domain/brewing.ts'
import { buildGrindWorkflowPatch, buildNewProfilePayload, suggestedBaseProfile } from '../src/features/newCoffee/newCoffeeWorkflow.ts'

const baseRecord: DecaidProfileRecord = {
  id: 'extractamundo-dos',
  profile: { title: 'Extractamundo Dos!', steps: [{ name: 'Pour', temperature: 92, flow: 3 }] },
  metadata: { some: 'thing' },
}

test('the grind workflow patch carries dose/target/ring and the entity links, but leaves temperature unchanged', () => {
  const patch = buildGrindWorkflowPatch(baseRecord, { ring: 0.8, dose: 18, targetYield: 36, grinderId: 'g1', grinderModel: 'Weber EG-1 v3', beanBatchId: 'batch-1', coffeeName: 'Red Brick', coffeeRoaster: 'Square Mile' })
  assert.equal(patch.context?.grinderSetting, '0.8')
  assert.equal(patch.context?.targetDoseWeight, 18)
  assert.equal(patch.context?.targetYield, 36)
  assert.equal(patch.context?.grinderId, 'g1')
  assert.equal(patch.context?.grinderModel, 'Weber EG-1 v3')
  assert.equal(patch.context?.beanBatchId, 'batch-1')
  assert.equal(patch.context?.coffeeName, 'Red Brick')
  assert.equal(patch.context?.coffeeRoaster, 'Square Mile')
  assert.equal(patch.profile?.steps?.[0].temperature, 92, 'the wizard never shifts the profile temperature')
})

test('omitted entity links clear their workflow field instead of leaving a stale one behind', () => {
  const patch = buildGrindWorkflowPatch(baseRecord, { ring: 1.0, dose: 18, targetYield: 36 })
  assert.equal(patch.context?.grinderId, null)
  assert.equal(patch.context?.beanBatchId, null)
})

test('the new-profile payload copies the base profile under the new title with the chosen dose/target/grind', () => {
  const { profile, metadata } = buildNewProfilePayload(baseRecord, '  Red Brick  ', { ring: 0.8, dose: 18, targetYield: 36 })
  assert.equal(profile.title, 'Red Brick')
  assert.deepEqual(profile.steps, baseRecord.profile!.steps)
  assert.equal(metadata.grinderSetting, '0.8')
  assert.equal(metadata.targetDoseWeight, 18)
  assert.equal(metadata.targetYield, 36)
  assert.equal(metadata.temperature, 92, 'metadata keeps the base profile temperature')
})

test('the new-profile payload carries the chosen target yield into target_weight, a real content difference from the base profile (device test finding 1a)', () => {
  const { profile } = buildNewProfilePayload(baseRecord, 'Red Brick', { ring: 0.8, dose: 18, targetYield: 40 })
  assert.equal(profile.target_weight, 40, 'not just a copy of whatever the base profile had (or nothing at all)')
})

test('a chosen temperature (step 7, editable) shifts every step, like applying a temperature on any other profile does', () => {
  const withTemperature: DecaidProfileRecord = { id: 'extractamundo-dos', profile: { title: 'Extractamundo Dos!', steps: [{ name: 'Pour', temperature: 92, flow: 3 }, { name: 'Hold', temperature: 92 }] } }
  const { profile } = buildNewProfilePayload(withTemperature, 'Red Brick', { ring: 0.8, dose: 18, targetYield: 36, temperature: 94 })
  assert.equal(profile.steps?.[0].temperature, 94)
  assert.equal(profile.steps?.[1].temperature, 94)
})

test('omitting the temperature keeps the base profile\'s own steps untouched, same as applying to the workflow', () => {
  const { profile } = buildNewProfilePayload(baseRecord, 'Red Brick', { ring: 0.8, dose: 18, targetYield: 36 })
  assert.equal(profile.steps?.[0].temperature, 92)
})

const brewProfile = (id: string, name: string): BrewProfile => ({ id, name, temperature: '92', grindSetting: '1.0', dose: '18', targetYield: '36' })

test('step 3 suggests "Extractamundo Dos!" by title when it exists (device test finding 7)', () => {
  const profiles = [brewProfile('p1', 'Some Other Profile'), brewProfile('p2', 'Extractamundo Dos!')]
  assert.equal(suggestedBaseProfile(profiles)?.id, 'p2')
  assert.equal(suggestedBaseProfile([brewProfile('p1', 'Some Other Profile')]), undefined)
})

test('suggestedBaseProfile accepts a different reference title', () => {
  const profiles = [brewProfile('p1', 'Go Nuts')]
  assert.equal(suggestedBaseProfile(profiles, 'Go Nuts')?.id, 'p1')
  assert.equal(suggestedBaseProfile(profiles), undefined, 'the default reference title does not match "Go Nuts"')
})

import assert from 'node:assert/strict'
import test from 'node:test'
import type { DecaidProfileRecord } from '../src/api/decaid/types.ts'
import { buildGrindWorkflowPatch, buildNewProfilePayload } from '../src/features/newCoffee/newCoffeeWorkflow.ts'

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

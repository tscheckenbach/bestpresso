import assert from 'node:assert/strict'
import test from 'node:test'
import { batchCreatePayload, batchOmniExtras, beanCreatePayload, beanDraftIsComplete } from '../src/features/newCoffee/newCoffeeBean.ts'
import { initialBeanDraft } from '../src/features/newCoffee/newCoffeeState.ts'

const bean = { ...initialBeanDraft, roaster: 'Square Mile', name: 'Red Brick', kind: 'singleOrigin' as const, country: 'Ethiopia', region: 'Yirgacheffe', processing: 'washed' as const, roastGrade: 'mediumLight' as const, roastDate: '2026-09-04', roastDateUnknown: false }

test('a bean draft is complete once roaster and name are filled in', () => {
  assert.equal(beanDraftIsComplete(initialBeanDraft), false)
  assert.equal(beanDraftIsComplete({ ...initialBeanDraft, roaster: 'Square Mile' }), false)
  assert.equal(beanDraftIsComplete({ ...initialBeanDraft, roaster: ' ', name: 'Red Brick' }), false)
  assert.equal(beanDraftIsComplete(bean), true)
})

test('the bean payload uses native fields plus a kaffee extras block for what Decaid has no field for', () => {
  const payload = beanCreatePayload(bean)
  assert.equal(payload.roaster, 'Square Mile')
  assert.equal(payload.name, 'Red Brick')
  assert.equal(payload.country, 'Ethiopia')
  assert.equal(payload.processing, 'washed')
  const kaffee = (payload.extras as { kaffee: Record<string, unknown> }).kaffee
  assert.equal(kaffee.art, 'single_origin')
  assert.deepEqual(kaffee.herkunft, ['Ethiopia', 'Yirgacheffe'])
  assert.equal(kaffee.aufbereitung, 'washed')
  assert.equal(kaffee.roestgrad, 'mittelhell')
  const blendKaffee = (beanCreatePayload({ ...bean, kind: 'blend' }).extras as { kaffee: Record<string, unknown> }).kaffee
  assert.equal(blendKaffee.art, 'blend')
})

test('the batch payload carries the roast date (or null when unknown) and the native roast level', () => {
  const payload = batchCreatePayload(bean)
  assert.equal(payload.roastDate, '2026-09-04T00:00:00Z')
  assert.equal(payload.roastLevel, 'medium-light')
  assert.equal(batchCreatePayload({ ...bean, roastDateUnknown: true }).roastDate, null)
  assert.equal(batchCreatePayload({ ...bean, roastDate: '' }).roastDate, null)
  assert.equal(batchCreatePayload({ ...bean, roastGrade: '' }).roastLevel, null)
})

test('Omni extras merge onto whatever the freshly created batch already carries', () => {
  const extras = batchOmniExtras(undefined, { agtronBean: 92.1, agtronGround: 88.55 })
  const kaffee = extras.kaffee as Record<string, unknown>
  assert.equal(kaffee.agtron_bohne, 92.1)
  assert.equal(kaffee.agtron_pulver, 88.55)
  assert.equal(kaffee.agtron_skala, 'SCA')
  const merged = batchOmniExtras({ somethingElse: true }, { agtronGround: 88.55 })
  assert.equal(merged.somethingElse, true)
  assert.equal((merged.kaffee as Record<string, unknown>).agtron_pulver, 88.55)
  assert.equal((merged.kaffee as Record<string, unknown>).agtron_bohne, undefined)
})

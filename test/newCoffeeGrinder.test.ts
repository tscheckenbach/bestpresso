import assert from 'node:assert/strict'
import test from 'node:test'
import { eg1GrinderPayload, findEg1Grinder, isEg1Grinder } from '../src/features/newCoffee/newCoffeeGrinder.ts'
import type { Grinder } from '../src/features/newCoffee/newCoffeeTypes.ts'

test('EG-1 grinders are found by model name, case-insensitively, among unrelated grinders', () => {
  const niche: Grinder = { id: 'g1', model: 'Niche Zero' }
  const eg1: Grinder = { id: 'g2', model: 'weber eg-1 v3' }
  assert.equal(isEg1Grinder(niche), false)
  assert.equal(isEg1Grinder(eg1), true)
  assert.equal(findEg1Grinder([niche, eg1]), eg1)
  assert.equal(findEg1Grinder([niche]), undefined)
  assert.equal(findEg1Grinder([]), undefined)
})

test('the EG-1 create payload carries the fixed hardware facts and the current offset', () => {
  const payload = eg1GrinderPayload(5)
  assert.equal(payload.model, 'Weber EG-1 v3')
  assert.equal(payload.settingType, 'numeric')
  assert.equal(payload.settingSmallStep, 0.1)
  assert.equal(payload.settingBigStep, 1.0)
  assert.match(payload.notes ?? '', /760 U\/min/)
  const kaffee = (payload.extras as { kaffee: Record<string, unknown> }).kaffee
  assert.equal(kaffee.modell, 'Weber EG-1')
  assert.equal(kaffee.version, 'v3')
  assert.equal(kaffee.um_pro_strich, 5)
  assert.equal(kaffee.striche_pro_zahl, 10)
  assert.match(String(kaffee.nullpunkt_notiz), /Versatz \(5\)/)

  const shiftedOffset = eg1GrinderPayload(4.5)
  assert.match(String((shiftedOffset.extras as { kaffee: Record<string, unknown> }).kaffee.nullpunkt_notiz), /Versatz \(4\.5\)/)
})

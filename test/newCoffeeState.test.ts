import assert from 'node:assert/strict'
import test from 'node:test'
import {
  initialWizardState, newCoffeeReducer, parseWizardState, roastAgeInputFromBean, serializeWizardState, type WizardState,
} from '../src/features/newCoffee/newCoffeeState.ts'

test('patch actions merge into their slice without touching the rest of the state', () => {
  let state = initialWizardState
  state = newCoffeeReducer(state, { type: 'patchBean', patch: { roaster: 'Square Mile', name: 'Red Brick' } })
  assert.equal(state.bean.roaster, 'Square Mile')
  assert.equal(state.bean.name, 'Red Brick')
  assert.equal(state.bean.kind, 'singleOrigin')
  state = newCoffeeReducer(state, { type: 'patchBase', patch: { dose: 19 } })
  assert.equal(state.base.dose, 19)
  assert.equal(state.base.targetYield, 36)
  assert.equal(state.bean.roaster, 'Square Mile', 'earlier slices are unaffected')
})

test('setStep, setEntities and setAppliedWeber replace only their own field', () => {
  let state = initialWizardState
  state = newCoffeeReducer(state, { type: 'setStep', step: 'base' })
  state = newCoffeeReducer(state, { type: 'setEntities', patch: { beanId: 'b1', batchId: 'c1' } })
  state = newCoffeeReducer(state, { type: 'setAppliedWeber', weber: 6.0 })
  assert.equal(state.step, 'base')
  assert.deepEqual(state.entities, { beanId: 'b1', batchId: 'c1' })
  assert.equal(state.appliedWeber, 6.0)
})

test('patchMeasurement carries the loaded shot actual dose without changing taste or save state', () => {
  const state = newCoffeeReducer(initialWizardState, { type: 'patchMeasurement', patch: { shotId: 'shot-1', doseGrams: 18.2 } })
  assert.equal(state.measurement.shotId, 'shot-1')
  assert.equal(state.measurement.doseGrams, 18.2)
  assert.deepEqual(state.measurement.tastes, [])
  assert.equal(state.measurement.saved, false)
})

test('recordCorrectionRound clears the measurement draft, counts the round and returns to step 5', () => {
  let state = initialWizardState
  state = newCoffeeReducer(state, { type: 'patchMeasurement', patch: { tds: 9.2, saved: true } })
  state = newCoffeeReducer(state, { type: 'recordCorrectionRound' })
  assert.equal(state.correctionRounds, 1)
  assert.equal(state.step, 'measure')
  assert.deepEqual(state.measurement, initialWizardState.measurement)
})

test('toggleTaste adds and removes tastes, and two toggles dispatched back-to-back both land (device test finding 9)', () => {
  let state = initialWizardState
  state = newCoffeeReducer(state, { type: 'toggleTaste', taste: 'sour' })
  assert.deepEqual(state.measurement.tastes, ['sour'])
  // Both actions are dispatched against the SAME starting `state` binding here, the way two clicks fired
  // before React re-renders would: the reducer must still fold both in, not have the second overwrite
  // the first the way computing the next array from a captured `state.measurement.tastes` closure would.
  const beforeBothToggles = state
  const afterFirst = newCoffeeReducer(beforeBothToggles, { type: 'toggleTaste', taste: 'nutty' })
  const afterSecond = newCoffeeReducer(afterFirst, { type: 'toggleTaste', taste: 'bitter' })
  assert.deepEqual(afterSecond.measurement.tastes, ['sour', 'nutty', 'bitter'])
  const removed = newCoffeeReducer(afterSecond, { type: 'toggleTaste', taste: 'sour' })
  assert.deepEqual(removed.measurement.tastes, ['nutty', 'bitter'])
})

test('reset returns the exact initial state', () => {
  let state = newCoffeeReducer(initialWizardState, { type: 'patchBean', patch: { roaster: 'X' } })
  state = newCoffeeReducer(state, { type: 'reset' })
  assert.deepEqual(state, initialWizardState)
})

test('serialize/parse round-trips a wizard state through the KV mirror', () => {
  const withProgress: WizardState = newCoffeeReducer(initialWizardState, { type: 'patchBean', patch: { roaster: 'Square Mile', name: 'Red Brick' } })
  const restored = parseWizardState(serializeWizardState(withProgress))
  assert.deepEqual(restored, withProgress)
})

test('parsing rejects an unknown schema version, a bad step or a malformed shape, so the wizard restarts fresh', () => {
  assert.equal(parseWizardState({ schemaVersion: 99, step: 'bean' }), undefined)
  assert.equal(parseWizardState({ schemaVersion: 1, step: 'not-a-step' }), undefined)
  assert.equal(parseWizardState({ schemaVersion: 1, step: 'bean' }), undefined)
  assert.equal(parseWizardState(null), undefined)
  assert.equal(parseWizardState('bean'), undefined)
})

test('parsing fills missing fields from the current defaults (older KV shape) instead of failing', () => {
  const raw = { schemaVersion: 1, step: 'omni', bean: { roaster: 'Square Mile' }, omni: {}, base: {}, entities: {}, measurement: {}, save: {} }
  const restored = parseWizardState(raw)!
  assert.equal(restored.bean.roaster, 'Square Mile')
  assert.equal(restored.bean.name, '')
  assert.equal(restored.base.dose, 18)
  assert.deepEqual(restored.measurement.tastes, [])
})

test('roast-age input is null when the date is unset or explicitly marked unknown', () => {
  assert.equal(roastAgeInputFromBean({ roastDate: '', roastDateUnknown: false }), null)
  assert.equal(roastAgeInputFromBean({ roastDate: '2026-09-04', roastDateUnknown: true }), null)
  assert.equal(roastAgeInputFromBean({ roastDate: '2026-09-04', roastDateUnknown: false }), '2026-09-04')
})

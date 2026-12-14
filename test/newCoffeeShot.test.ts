import assert from 'node:assert/strict'
import test from 'node:test'
import type { ShotRecord } from '../src/api/decaid/types.ts'
import {
  beverageWeightFromShot, buildShotUpdatePayload, doseWeightFromShot, flowSamplesFromShot, kaffeeRingTicks,
  mapTastesToGeschmack, shotDurationSeconds, shotGrinderRing, shotGrinderRingMismatch, shotIdFromStateEvent,
  shotIsBeforeStart, shotRanDifferentProfile, tasteNoteText,
} from '../src/features/newCoffee/newCoffeeShot.ts'

test('flow samples keep only measurements with finite pressure and flow', () => {
  const shot: Pick<ShotRecord, 'measurements'> = {
    measurements: [
      { machine: { pressure: 6, flow: 1.1 } },
      { machine: { pressure: Number.NaN, flow: 1 } },
      { machine: { flow: 1 } },
      { scale: { weight: 10 } },
    ],
  }
  assert.deepEqual(flowSamplesFromShot(shot), [{ pressure: 6, flow: 1.1 }])
  assert.deepEqual(flowSamplesFromShot({}), [])
})

test('beverage weight only comes from a positive actualYield', () => {
  assert.equal(beverageWeightFromShot({ annotations: { actualYield: 36 } }), 36)
  assert.equal(beverageWeightFromShot({ annotations: { actualYield: 0 } }), undefined)
  assert.equal(beverageWeightFromShot({ annotations: null }), undefined)
  assert.equal(beverageWeightFromShot({}), undefined)
})

test('dose weight only comes from a positive actualDoseWeight', () => {
  assert.equal(doseWeightFromShot({ annotations: { actualDoseWeight: 18 } }), 18)
  assert.equal(doseWeightFromShot({ annotations: { actualDoseWeight: 0 } }), undefined)
  assert.equal(doseWeightFromShot({ annotations: null }), undefined)
})

test('shot duration spans the first to the last measurement timestamp', () => {
  const shot: Pick<ShotRecord, 'measurements'> = {
    measurements: [{ machine: { timestamp: '2026-09-18T10:00:00Z' } }, { machine: { timestamp: '2026-09-18T10:00:29Z' } }],
  }
  assert.equal(shotDurationSeconds(shot), 29)
  assert.equal(shotDurationSeconds({ measurements: [{ machine: { timestamp: '2026-09-18T10:00:00Z' } }] }), undefined)
})

test('a shot-state event only names a persisted shot once it carries a valid timestamp', () => {
  assert.equal(shotIdFromStateEvent({ shotId: 'shot-1', timestamp: '2026-09-18T10:00:00Z' }), 'shot-1')
  assert.equal(shotIdFromStateEvent({ shotId: 'shot-1', timestamp: undefined }), undefined)
  assert.equal(shotIdFromStateEvent({ shotId: null, timestamp: '2026-09-18T10:00:00Z' }), undefined)
})

test('ring ticks are the number*10+tick reading ("1.0" -> 10, "0.8" -> 8)', () => {
  assert.equal(kaffeeRingTicks(1.0), 10)
  assert.equal(kaffeeRingTicks(0.8), 8)
  assert.equal(kaffeeRingTicks(-0.3), -3)
})

test('taste selections map onto the constrained kaffee vocabulary, sour+bitter collapse to one value', () => {
  assert.deepEqual(mapTastesToGeschmack(['sour']), ['sauer'])
  assert.deepEqual(mapTastesToGeschmack(['bitter']), ['bitter'])
  assert.deepEqual(mapTastesToGeschmack(['sour', 'bitter']), ['sauer_und_bitter'])
  assert.deepEqual(mapTastesToGeschmack(['round']), ['ausgewogen'])
  assert.deepEqual(mapTastesToGeschmack(['thin']), ['flach'])
  assert.deepEqual(mapTastesToGeschmack(['separated', 'full', 'nutty', 'fruity']), [])
  assert.deepEqual(mapTastesToGeschmack([]), [])
})

test('tastes without a vocabulary slot become readable free text instead', () => {
  assert.equal(tasteNoteText(['separated', 'nutty']), 'getrennt, Nuss deutlich')
  assert.equal(tasteNoteText(['sour']), undefined)
  assert.equal(tasteNoteText([]), undefined)
})

test('the shot update payload keeps every existing annotation field and merges the kaffee extras', () => {
  const shot: Pick<ShotRecord, 'annotations' | 'workflow'> = {
    annotations: { actualDoseWeight: 18, actualYield: 36, espressoNotes: 'kept', extras: { other: 'kept-too', kaffee: { rolle: 'start', notiz: 'old' } } },
    workflow: { context: { grinderSetting: '0.8' } },
  }
  const payload = buildShotUpdatePayload(shot, { drinkTds: 9.2, drinkEy: 18.4, tastes: ['sour'], rolle: 'korrektur', predictedTicks: 61, plateauFlow: 0.9, frozen: false })
  assert.equal(payload.annotations.actualDoseWeight, 18)
  assert.equal(payload.annotations.actualYield, 36)
  assert.equal(payload.annotations.espressoNotes, 'kept')
  assert.equal(payload.annotations.drinkTds, 9.2)
  assert.equal(payload.annotations.drinkEy, 18.4)
  const extras = payload.annotations.extras as Record<string, unknown>
  assert.equal(extras.other, 'kept-too')
  const kaffee = extras.kaffee as Record<string, unknown>
  assert.equal(kaffee.rolle, 'korrektur')
  assert.equal(kaffee.vorhersage_striche, 61)
  assert.equal(kaffee.mahlgrad_roh, '0.8')
  assert.equal(kaffee.mahlgrad_striche, 8)
  assert.equal(kaffee.plateau_fluss_ml_s, 0.9)
  assert.equal(kaffee.bohnen_temp, 'raum')
  assert.deepEqual(kaffee.geschmack, ['sauer'])
  assert.equal(kaffee.rpm, 760)
  assert.equal(kaffee.zufuhr, 'auf_einmal')

  // Omitted drinkTds/drinkEy on the next call preserve the values just saved, not null.
  const second = buildShotUpdatePayload({ annotations: payload.annotations }, { tastes: [], rolle: 'korrektur' })
  assert.equal(second.annotations.drinkTds, 9.2)
  assert.equal(second.annotations.drinkEy, 18.4)
})

test('shotGrinderRing reads the ring the shot actually pulled with (device test finding 8)', () => {
  assert.equal(shotGrinderRing({ workflow: { context: { grinderSetting: '0.8' } } }), 0.8)
  assert.equal(shotGrinderRing({ workflow: { context: {} } }), undefined)
  assert.equal(shotGrinderRing({}), undefined)
})

test('a ring mismatch only fires once the difference is at least half a tick, not on float noise', () => {
  assert.equal(shotGrinderRingMismatch(1.0, 0.8), true)
  assert.equal(shotGrinderRingMismatch(0.8, 0.8), false)
  assert.equal(shotGrinderRingMismatch(0.8000001, 0.8), false)
  assert.equal(shotGrinderRingMismatch(undefined, 0.8), false)
  assert.equal(shotGrinderRingMismatch(0.8, undefined), false)
})

test('a shot is flagged stale only when it predates the assistant start', () => {
  const startedAt = '2026-09-18T12:00:00Z'
  assert.equal(shotIsBeforeStart('2026-09-18T11:59:00Z', startedAt), true)
  assert.equal(shotIsBeforeStart('2026-09-18T12:00:01Z', startedAt), false)
  assert.equal(shotIsBeforeStart(undefined, startedAt), false)
  assert.equal(shotIsBeforeStart('not-a-date', startedAt), false)
})

test('a profile mismatch only fires when both titles are known and differ', () => {
  assert.equal(shotRanDifferentProfile('Go Nuts', 'Extractamundo Dos!'), true)
  assert.equal(shotRanDifferentProfile('Extractamundo Dos!', 'Extractamundo Dos!'), false)
  assert.equal(shotRanDifferentProfile(undefined, 'Extractamundo Dos!'), false)
  assert.equal(shotRanDifferentProfile('Go Nuts', undefined), false)
})

test('a shot with no recorded grinder setting falls back to the explicit fallback text', () => {
  const payload = buildShotUpdatePayload({ annotations: null, workflow: {} }, { tastes: [], rolle: 'start', grinderSettingFallback: '1.0' })
  const kaffee = (payload.annotations.extras as Record<string, unknown>).kaffee as Record<string, unknown>
  assert.equal(kaffee.mahlgrad_roh, '1.0')
  assert.equal(kaffee.mahlgrad_striche, 10)
})

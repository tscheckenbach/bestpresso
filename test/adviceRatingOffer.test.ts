import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ShotRecord } from '../src/api/decaid/types.ts'
import type { ShotIdentity } from '../src/features/brew/brewingControlChartHistory.ts'
import {
  adviceFollowed, adviceRatingDecision, isAbortedShot, isCleaningShot, previousSameSortShot, type StoredAdvice,
} from '../src/features/adviceRating/adviceRatingOffer.ts'

/** Shaped like the Decaid shot records read from the tablet on 2026-10-02 (Go Nuts, ring 0.9, 18 g). */
const shot = (id: string, timestamp: string, overrides: {
  grinder?: string; targetYield?: number; dose?: number; yieldG?: number | null; stopReason?: string; beverage?: string
  coffee?: string; kaffee?: Record<string, unknown>
} = {}): ShotRecord => ({
  id,
  timestamp,
  stopReason: overrides.stopReason ?? 'targetWeight',
  workflow: {
    profile: { title: 'Go Nuts', beverage_type: overrides.beverage ?? 'espresso' },
    context: {
      grinderSetting: overrides.grinder ?? '0.9', targetYield: overrides.targetYield ?? 36, targetDoseWeight: overrides.dose ?? 18,
      coffeeName: overrides.coffee ?? 'Go Nuts', coffeeRoaster: 'Röster',
    },
  },
  annotations: {
    actualDoseWeight: 18,
    actualYield: overrides.yieldG === undefined ? 36 : overrides.yieldG,
    ...(overrides.kaffee ? { extras: { kaffee: overrides.kaffee } } : {}),
  },
})

const byName = (record: ShotRecord): ShotIdentity => {
  const name = record.workflow?.context?.coffeeName
  return name ? { kind: 'name', roaster: 'röster', name: name.toLowerCase(), heuristic: true } : { kind: 'unknown', heuristic: false }
}

const coarser: StoredAdvice = { rat_id: 241, regel: 'ey-zu-hoch', stellwert: 'mahlgrad', richtung: 'groeber', text_kurz: 'Mahlgrad um 1 Strich gröber stellen.' }
const hold: StoredAdvice = { rat_id: 236, regel: 'halten', stellwert: 'halten', richtung: 'halten', text_kurz: 'Mahlgrad 0,9 behalten.' }

const previous = shot('prev', '2026-10-02T10:33:00')
const current = shot('cur', '2026-10-02T10:36:00', { grinder: '1.0' })

test('offers the rating after a correction advice for the previous pull of the same coffee', () => {
  const decision = adviceRatingDecision({ current, previous, advice: coarser, dismissed: false })
  assert.deepEqual(decision, {
    offer: true, previousShotId: 'prev', adviceText: 'Mahlgrad um 1 Strich gröber stellen.', ratId: 241, followed: 'ja',
    change: { control: 'mahlgrad', from: 0.9, to: 1.0 },
  })
})

test('offers it too when the advice was not followed - the pair is still worth a rating', () => {
  const unchanged = shot('cur', '2026-10-02T10:36:00')
  const decision = adviceRatingDecision({ current: unchanged, previous, advice: coarser, dismissed: false })
  assert.equal(decision.offer, true)
  assert.equal(decision.offer && decision.followed, 'nein')
})

test('no offer after `halten`', () => {
  assert.deepEqual(adviceRatingDecision({ current, previous, advice: hold, dismissed: false }), { offer: false, reason: 'hold' })
  assert.deepEqual(adviceRatingDecision({ current, previous, advice: { ...coarser, richtung: 'halten' }, dismissed: false }), { offer: false, reason: 'hold' })
})

test('no offer without an advice record or without an action sentence', () => {
  assert.deepEqual(adviceRatingDecision({ current, previous, advice: undefined, dismissed: false }), { offer: false, reason: 'noAdvice' })
  assert.deepEqual(adviceRatingDecision({ current, previous, advice: { ...coarser, text_kurz: '  ' }, dismissed: false }), { offer: false, reason: 'noAdvice' })
})

test('no offer for a cleaning run or an aborted pull as the current shot', () => {
  const cleaning = shot('cur', '2026-10-02T10:36:00', { beverage: 'cleaning' })
  assert.deepEqual(adviceRatingDecision({ current: cleaning, previous, advice: coarser, dismissed: false }), { offer: false, reason: 'currentCleaning' })
  const role = shot('cur', '2026-10-02T10:36:00', { kaffee: { rolle: 'reinigung' } })
  assert.deepEqual(adviceRatingDecision({ current: role, previous, advice: coarser, dismissed: false }), { offer: false, reason: 'currentCleaning' })
  const aborted = shot('cur', '2026-10-02T10:36:00', { stopReason: 'disconnected' })
  assert.deepEqual(adviceRatingDecision({ current: aborted, previous, advice: coarser, dismissed: false }), { offer: false, reason: 'currentAborted' })
})

test('no offer when the pull is already rated or the offer was closed', () => {
  const rated = shot('cur', '2026-10-02T10:36:00', { kaffee: { bewertung: { note_1_10: 7, begriffe: [] } } })
  assert.deepEqual(adviceRatingDecision({ current: rated, previous, advice: coarser, dismissed: false }), { offer: false, reason: 'alreadyRated' })
  assert.deepEqual(adviceRatingDecision({ current, previous, advice: coarser, dismissed: true }), { offer: false, reason: 'dismissed' })
})

test('no offer without a previous pull of the same coffee', () => {
  assert.deepEqual(adviceRatingDecision({ current, previous: undefined, advice: coarser, dismissed: false }), { offer: false, reason: 'noPrevious' })
})

test('previous pull: newest earlier pull of the same coffee, skipping other coffees, cleaning and aborts', () => {
  const history = [
    shot('later', '2026-10-02T11:00:00'),
    shot('other', '2026-10-02T10:35:00', { coffee: 'Andere Sorte' }),
    shot('clean', '2026-10-02T10:34:30', { beverage: 'cleaning' }),
    shot('abort', '2026-10-02T10:34:00', { yieldG: 1.2 }),
    shot('prev', '2026-10-02T10:33:00'),
    shot('older', '2026-10-02T07:43:00'),
  ]
  assert.equal(previousSameSortShot(current, history, byName)?.id, 'prev')
})

test('another coffee as the only earlier pull: no previous, hence no offer', () => {
  const history = [shot('other', '2026-10-02T10:33:00', { coffee: 'Andere Sorte' })]
  const found = previousSameSortShot(current, history, byName)
  assert.equal(found, undefined)
  assert.deepEqual(adviceRatingDecision({ current, previous: found, advice: coarser, dismissed: false }), { offer: false, reason: 'noPrevious' })
})

test('unknown coffee identity never matches', () => {
  const anonymous = shot('cur', '2026-10-02T10:36:00', { coffee: '' })
  assert.equal(previousSameSortShot(anonymous, [shot('prev', '2026-10-02T10:33:00', { coffee: '' })], byName), undefined)
})

test('abort rule mirrors the engine: stop reason, short run, yield under 10 % of the dose - not a missing yield', () => {
  assert.equal(isAbortedShot(shot('a', '2026-10-02T10:00:00', { stopReason: 'noscale' })), true)
  assert.equal(isAbortedShot(shot('a', '2026-10-02T10:00:00', { yieldG: 1.5 })), true)
  assert.equal(isAbortedShot(shot('a', '2026-10-02T10:00:00', { yieldG: null, stopReason: 'machineEnded' })), false)
  const short: ShotRecord = { ...shot('a', '2026-10-02T10:00:00'), measurements: [
    { machine: { timestamp: '2026-10-02T10:00:00.000' } }, { machine: { timestamp: '2026-10-02T10:00:09.000' } },
  ] }
  assert.equal(isAbortedShot(short), true)
  const full: ShotRecord = { ...short, measurements: [...short.measurements!, { machine: { timestamp: '2026-10-02T10:00:30.000' } }] }
  assert.equal(isAbortedShot(full), false)
  assert.equal(isCleaningShot(shot('a', '2026-10-02T10:00:00')), false)
})

test('followed: grinder by sign of the ring change, finer = smaller value', () => {
  const finer: StoredAdvice = { ...coarser, richtung: 'feiner' }
  assert.equal(adviceFollowed(finer, previous, shot('c', '2026-10-02T10:36:00', { grinder: '0,8' })).followed, 'ja')
  assert.equal(adviceFollowed(finer, previous, shot('c', '2026-10-02T10:36:00', { grinder: '1.1' })).followed, 'nein')
  assert.equal(adviceFollowed(coarser, previous, shot('c', '2026-10-02T10:36:00', { grinder: 'grob' })).followed, 'unbekannt')
})

test('followed: yield/dose need 0.5 g in the advised direction; temperature stays unknown', () => {
  const less: StoredAdvice = { stellwert: 'ertrag', richtung: 'weniger', text_kurz: 'Ertrag 2 g weniger.' }
  const lessYield = shot('p', '2026-10-02T10:00:00', { targetYield: 36 })
  assert.deepEqual(adviceFollowed(less, lessYield, shot('c', '2026-10-02T10:05:00', { targetYield: 34 })), {
    followed: 'ja', change: { control: 'ertrag', from: 36, to: 34 },
  })
  assert.equal(adviceFollowed(less, lessYield, shot('c', '2026-10-02T10:05:00', { targetYield: 38 })).followed, 'nein')
  const more: StoredAdvice = { stellwert: 'dosis', richtung: 'mehr', text_kurz: 'Dosis +0,5 g.' }
  assert.equal(adviceFollowed(more, lessYield, shot('c', '2026-10-02T10:05:00', { dose: 18.5 })).followed, 'ja')
  const warmer: StoredAdvice = { stellwert: 'temperatur', richtung: 'waermer', text_kurz: 'Temperatur auf 88–92 °C.' }
  assert.deepEqual(adviceFollowed(warmer, lessYield, current), { followed: 'unbekannt' })
})

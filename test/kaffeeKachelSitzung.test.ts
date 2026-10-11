import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { sitzungFuerTest } from '../src/features/kaffeeKachel/kaffeeKachelSitzung.ts'
import { oeffnenMeldung } from '../src/features/kaffeeKachel/kaffeeKachelActions.ts'
import { oeffnenGesperrt } from '../src/features/kaffeeKachel/bereit.ts'
import type { BereitZeile } from '../src/features/kaffeeKachel/bereit.ts'
import type { KachelZeile } from '../src/features/kaffeeKachel/kaffeeKachelData.ts'
import type { SyncErgebnis } from '../src/features/kaffeeKachel/kaffeeSyncApi.ts'

const zeile: BereitZeile = { decaidBatchId: 'batch', decaidBeanId: 'bean', kaffee: 'Coffee', roester: '', roestDatum: null, tageSeitRoestung: null }
const ok = (daten: Record<string, unknown>, status = 200): SyncErgebnis => ({ ok: true, status, eingereiht: false, daten })
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const spiegel = { kaffees: { bean: { default: { decaid_profil_id: 'profile' } } } }

test('S-1: unsubscribe/remount during opening preserves polling, snapshot and disabled button', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  let status = 'laufend'
  let polls = 0
  let starts = 0
  const session = sitzungFuerTest({
    chargeOeffnen: async () => { starts++; return ok({ charge_id: 42 }, 202) },
    oeffnenStatus: async () => { polls++; return ok({ status }) },
  }, async () => spiegel)
  let renders = 0
  const unmount = session.abonnieren(() => { renders++ })
  const initial = session.schnappschuss()
  assert.equal(initial, session.schnappschuss(), 'snapshot identity must stay stable between writes')
  assert.equal(session.oeffnenStarten(zeile), true)
  unmount()
  const before = renders
  await flush()
  t.mock.timers.tick(3000); await flush()
  assert.equal(polls, 1, 'query must keep polling without a mounted subscriber')
  assert.equal(renders, before)
  const remount = session.abonnieren(() => { renders++ })
  const running = session.schnappschuss()
  assert.notEqual(initial, running)
  assert.equal(initial.staende.size, 0, 'earlier snapshots must stay unchanged')
  assert.equal(running.staende.get('batch')?.zustand, 'berechnet')
  assert.equal(oeffnenGesperrt(running.staende.get('batch'), running.laeuft), true)
  assert.equal(session.oeffnenStarten(zeile), false)
  status = 'fertig'
  t.mock.timers.tick(3000); await flush()
  assert.equal(session.schnappschuss().staende.get('batch')?.zustand, 'fertig')
  assert.equal(session.schnappschuss().laeuft, false)
  assert.equal(session.endmeldungAbholen()?.zustand, 'fertig')
  session.endmeldungGesehen(session.schnappschuss().offeneEndmeldung!)
  assert.equal(session.endmeldungAbholen(), null, 'seen completion is acknowledged')
  assert.equal(starts, 1)
  assert.equal(session.oeffnenStarten(zeile), false, 'accepted batch remains locked')
  remount()
})

test('S-1: completion while unmounted is retained until seen on remount, including a delayed opening response', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  let resolve!: (value: SyncErgebnis) => void
  const pending = new Promise<SyncErgebnis>((r) => { resolve = r })
  const session = sitzungFuerTest({ chargeOeffnen: () => pending, oeffnenStatus: async () => ok({ status: 'fertig' }) }, async () => spiegel)
  const unmount = session.abonnieren(() => {})
  session.oeffnenStarten(zeile)
  unmount()
  assert.equal(session.schnappschuss().laeuft, true)
  assert.equal(session.oeffnenStarten(zeile), false)
  resolve(ok({ charge_id: '42' }, 202)); await flush()
  t.mock.timers.tick(3000); await flush()
  const remount = session.abonnieren(() => {})
  assert.equal(session.schnappschuss().offeneEndmeldung?.zustand, 'fertig')
  const snapshot = session.schnappschuss()
  assert.equal(session.endmeldungAbholen(), snapshot.offeneEndmeldung)
  assert.equal(session.schnappschuss().offeneEndmeldung, snapshot.offeneEndmeldung)
  session.endmeldungGesehen(snapshot.offeneEndmeldung!)
  assert.equal(session.schnappschuss().offeneEndmeldung, null)
  assert.equal(snapshot.offeneEndmeldung?.zustand, 'fertig')
  remount()
})

test('T17-B6: hidden analysis survives unsubscribe/remount and is cleared only after a new mirror', () => {
  const api = { chargeOeffnen: async () => ok({}), oeffnenStatus: async () => ok({}) }
  const session = sitzungFuerTest(api, async () => undefined)
  const independent = sitzungFuerTest(api, async () => undefined)
  const old = session.schnappschuss()
  const unmount = session.abonnieren(() => {})
  session.ausblenden('77')
  unmount()
  const remount = session.abonnieren(() => {})
  assert.equal(session.schnappschuss().ausgeblendet.has('77'), true)
  assert.equal(old.ausgeblendet.size, 0)
  assert.equal(independent.schnappschuss().ausgeblendet.size, 0)
  const row: KachelZeile = { ...zeile, geoeffnetAm: new Date(), default: null, alternativen: [], optionen: { analyseId: 77, erstelltAt: null, optionen: [] } }
  const snapshot = session.schnappschuss()
  session.ausblendenBereinigen([row])
  assert.equal(session.schnappschuss(), snapshot, 'unchanged cleanup must not notify')
  session.ausblendenBereinigen([{ ...row, optionen: null }])
  assert.equal(session.schnappschuss().ausgeblendet.size, 0)
  remount()
})

test('S-1 wiring: useSyncExternalStore owns subscription; component cleanup never stops opening', () => {
  const src = readFileSync(new URL('../src/features/kaffeeKachel/KaffeeKachel.tsx', import.meta.url), 'utf8')
  assert.match(src, /useSyncExternalStore\(abonnieren, schnappschuss\)/)
  assert.doesNotMatch(src, /new OeffnenAbfrage|\.stop\(\)/)
  assert.match(src, /endmeldungGesehen\(offeneEndmeldung\)/)
  assert.match(src, /ausblenden\(analyse\)[\s\S]*?if \(!gemountet\.current\) return/)
})

test('I1/S-1: unseen completion survives repeated mounts, including unmount before any visible render', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const session = sitzungFuerTest({ chargeOeffnen: async () => ok({ charge_id: 42 }), oeffnenStatus: async () => ok({ status: 'fertig' }) }, async () => spiegel)
  const unmount = session.abonnieren(() => {})
  session.oeffnenStarten(zeile)
  unmount()
  await flush()
  t.mock.timers.tick(3000); await flush()
  const completion = session.schnappschuss().offeneEndmeldung!
  for (let i = 0; i < 3; i++) {
    const remount = session.abonnieren(() => {})
    assert.equal(session.endmeldungAbholen(), completion)
    remount()
    assert.equal(session.schnappschuss().offeneEndmeldung, completion, 'reading is not seeing')
  }
  const remount = session.abonnieren(() => {})
  assert.equal(oeffnenMeldung(session.endmeldungAbholen()!)?.key, 'kaffeeKachel.bereit.fertig')
  session.endmeldungGesehen(completion)
  assert.equal(session.endmeldungAbholen(), null)
  const seen = session.schnappschuss()
  session.endmeldungGesehen(completion)
  assert.equal(session.schnappschuss(), seen, 'duplicate acknowledgement is a no-op')
  remount()
})

test('I1: stale acknowledgement cannot remove a newer completion', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const session = sitzungFuerTest({ chargeOeffnen: async () => ok({ charge_id: 42 }), oeffnenStatus: async () => ok({ status: 'fertig' }) }, async () => spiegel)
  session.oeffnenStarten(zeile); await flush()
  t.mock.timers.tick(3000); await flush()
  const old = session.schnappschuss().offeneEndmeldung!
  session.endmeldungGesehen(old)
  session.oeffnenStarten({ ...zeile, decaidBatchId: 'batch-2' }); await flush()
  t.mock.timers.tick(3000); await flush()
  const current = session.schnappschuss().offeneEndmeldung!
  assert.notEqual(current, old)
  const snapshot = session.schnappschuss()
  session.endmeldungGesehen(old)
  assert.equal(session.schnappschuss(), snapshot, 'stale acknowledgement is a no-op')
  assert.equal(session.schnappschuss().offeneEndmeldung, current)
  session.endmeldungGesehen(current)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { kachelAnmelden, nachSichtbarerAnzeige } from '../src/features/kaffeeKachel/kaffeeKachelLebenszyklus.ts'
import type { AnzeigeUmgebung } from '../src/features/kaffeeKachel/kaffeeKachelLebenszyklus.ts'
import { sitzungFuerTest } from '../src/features/kaffeeKachel/kaffeeKachelSitzung.ts'
import { kachelLaden } from '../src/features/kaffeeKachel/kaffeeKachelActions.ts'
import type { BereitZeile } from '../src/features/kaffeeKachel/bereit.ts'

const row: BereitZeile = { decaidBatchId: 'batch', decaidBeanId: 'bean', kaffee: 'Coffee', roester: '', roestDatum: null, tageSeitRoestung: null }
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const sessionForTest = () => sitzungFuerTest({
  chargeOeffnen: async () => ({ ok: true, status: 202, eingereiht: false, daten: { charge_id: 42 } }),
  oeffnenStatus: async () => ({ ok: true, status: 200, eingereiht: false, daten: { status: 'fertig' } }),
}, async () => ({ kaffees: { bean: { default: { decaid_profil_id: 'profile' } } } }))

function display() {
  let visible = false
  let next = 0
  const frames = new Map<number, () => void>()
  const listeners = new Set<() => void>()
  const environment: AnzeigeUmgebung = {
    frame: fn => { frames.set(++next, fn); return next },
    frameAbbrechen: id => { frames.delete(id) },
    sichtbar: () => visible,
    beiSichtbarkeit: fn => { listeners.add(fn); return () => { listeners.delete(fn) } },
  }
  return { environment, frames, listeners,
    show(value: boolean) { visible = value; for (const fn of listeners) fn() },
    paint() { const pending = [...frames.values()]; frames.clear(); for (const fn of pending) fn() },
  }
}

test('M1: remount with pending completion reads batches, beans and mirror exactly once each', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const session = sessionForTest()
  session.oeffnenStarten(row); await flush()
  t.mock.timers.tick(3000); await flush()
  assert.equal(session.schnappschuss().offeneEndmeldung?.zustand, 'fertig')
  const calls = { batches: 0, beans: 0, mirror: 0 }
  const load = async () => { await kachelLaden({
    listBeanBatches: async () => { calls.batches++; return [] },
    listBeans: async () => { calls.beans++; return [] },
    leseSpiegel: async () => { calls.mirror++; return undefined },
  }, new Date()) }
  const unmount = kachelAnmelden(session, load)
  await flush()
  assert.deepEqual(calls, { batches: 1, beans: 1, mirror: 1 })
  session.ausblenden('analysis')
  session.endmeldungGesehen(session.endmeldungAbholen()!)
  await flush()
  assert.deepEqual(calls, { batches: 1, beans: 1, mirror: 1 }, 'other snapshot updates do not reload')
  unmount()
})

test('M1: a fresh mounted completion reloads once; unsubscribed mounts never reload', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const session = sessionForTest()
  let calls = 0
  const unmount = kachelAnmelden(session, () => { calls++ })
  assert.equal(calls, 1)
  session.oeffnenStarten(row); await flush()
  t.mock.timers.tick(3000); await flush()
  assert.equal(calls, 2)
  unmount()
  session.oeffnenStarten({ ...row, decaidBatchId: 'batch-2' }); await flush()
  t.mock.timers.tick(3000); await flush()
  assert.equal(calls, 2)
  const remount = kachelAnmelden(session, () => { calls++ })
  assert.equal(calls, 3, 'mount already covers the completion reload')
  remount()
})

test('I1: completion survives mount/unmount before paint and is acknowledged only after visible paint', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const session = sessionForTest()
  const unmount = kachelAnmelden(session, () => {})
  session.oeffnenStarten(row); unmount(); await flush()
  t.mock.timers.tick(3000); await flush()
  const end = session.endmeldungAbholen()!
  const view = display()
  for (let i = 0; i < 2; i++) {
    const stop = kachelAnmelden(session, () => {})
    const cancel = nachSichtbarerAnzeige(() => session.endmeldungGesehen(end), view.environment)
    view.show(true)
    if (i === 1) view.paint() // Unmount even between the two frames must retain the completion.
    cancel(); stop()
    view.paint(); view.paint()
    assert.equal(session.endmeldungAbholen(), end)
    assert.equal(view.frames.size, 0)
    assert.equal(view.listeners.size, 0)
  }
  const stop = kachelAnmelden(session, () => {})
  const cancel = nachSichtbarerAnzeige(() => session.endmeldungGesehen(end), view.environment)
  view.paint()
  assert.equal(session.endmeldungAbholen(), end)
  view.paint()
  assert.equal(session.endmeldungAbholen(), null)
  assert.equal(view.listeners.size, 0)
  cancel(); stop()
})

test('I1: hidden or detached feedback is never acknowledged; becoming visible starts a new paint', () => {
  const view = display()
  let seen = 0
  const cancel = nachSichtbarerAnzeige(() => { seen++ }, view.environment)
  view.paint(); view.paint()
  assert.equal(seen, 0)
  view.show(true); view.paint()
  view.show(false); view.paint()
  assert.equal(seen, 0, 'visibility must also hold after the paint')
  view.show(true); view.paint(); view.paint()
  assert.equal(seen, 1)
  view.show(true); view.paint(); view.paint()
  assert.equal(seen, 1)
  cancel()
})

test('lifecycle wiring: the actual component mounts the tested loader and acknowledges rendered feedback', () => {
  const component = readFileSync(new URL('../src/features/kaffeeKachel/KaffeeKachel.tsx', import.meta.url), 'utf8')
  assert.match(component, /kachelAnmelden\(sitzung\(\), laden\)/)
  assert.match(component, /nachSichtbarerAnzeige\(/)
  assert.match(component, /ref=\{meldungsElement\}/)
  assert.match(component, /endmeldungGesehen\(offeneEndmeldung\)/)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { kachelAnmelden, nachSichtbarerAnzeige } from '../src/features/kaffeeKachel/kaffeeKachelLebenszyklus.ts'
import { oeffnenMeldung } from '../src/features/kaffeeKachel/kaffeeKachelActions.ts'
import type { AnzeigeUmgebung } from '../src/features/kaffeeKachel/kaffeeKachelLebenszyklus.ts'
import { sitzungFuerTest } from '../src/features/kaffeeKachel/kaffeeKachelSitzung.ts'
import { kachelLaden } from '../src/features/kaffeeKachel/kaffeeKachelActions.ts'
import { oeffnenGesperrt, sichtbareBereitZeilen } from '../src/features/kaffeeKachel/bereit.ts'
import type { BereitZeile, OeffnenStand } from '../src/features/kaffeeKachel/bereit.ts'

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

test('I1/S-1: two unseen completions survive remounts and are displayed oldest first', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const session = sessionForTest()
  const secondRow = { ...row, decaidBatchId: 'batch-2', kaffee: 'Second Coffee' }
  let loads = 0
  const mount = () => kachelAnmelden(session, () => { loads++ })
  const unmount = mount()
  assert.equal(session.oeffnenStarten(row), true)
  unmount(); await flush()
  t.mock.timers.tick(3000); await flush()
  const first = session.endmeldungAbholen()!
  const firstSnapshot = session.schnappschuss()

  const hiddenMount = mount()
  const hiddenView = display()
  const cancelHidden = nachSichtbarerAnzeige(() => session.endmeldungGesehen(first), hiddenView.environment)
  hiddenView.paint(); hiddenView.paint()
  assert.equal(session.endmeldungAbholen(), first)
  assert.equal(oeffnenGesperrt(session.schnappschuss().staende.get(secondRow.decaidBatchId), session.schnappschuss().laeuft), false)
  assert.equal(session.oeffnenStarten(secondRow), true)
  cancelHidden(); hiddenMount(); await flush()
  t.mock.timers.tick(3000); await flush()
  const second = session.schnappschuss().staende.get(secondRow.decaidBatchId)!
  assert.equal(second.zustand, 'fertig')
  assert.deepEqual(sichtbareBereitZeilen([row, secondRow], session.schnappschuss().staende, new Set()), [], 'finished rows cannot replace the missing feedback')

  const remount = mount()
  assert.equal(loads, 3, 'each mount loads once despite pending feedback')
  assert.equal(session.endmeldungAbholen(), first, 'the second completion must not overwrite the unseen first')
  const bothPending = session.schnappschuss()
  session.endmeldungGesehen(second)
  assert.equal(session.schnappschuss(), bothPending, 'an unshown later completion cannot be acknowledged')
  const shown: string[] = []
  const view = display()
  const showCompletion = (end: OeffnenStand) => nachSichtbarerAnzeige(() => {
    assert.equal(oeffnenMeldung(end)?.key, 'kaffeeKachel.bereit.fertig')
    shown.push(end.zeile.decaidBatchId)
    session.endmeldungGesehen(end)
  }, view.environment)
  const cancelFirst = showCompletion(first)
  view.show(true); view.paint()
  assert.equal(session.endmeldungAbholen(), first, 'a single frame is insufficient')
  view.paint(); cancelFirst()
  assert.deepEqual(shown, ['batch'])
  assert.equal(session.endmeldungAbholen(), second)
  assert.equal(loads, 3, 'advancing feedback does not reload completed data')
  const secondPending = session.schnappschuss()
  session.endmeldungGesehen(first)
  assert.equal(session.schnappschuss(), secondPending, 'a duplicate old acknowledgement preserves the next item')
  view.show(false)
  const cancelSecond = showCompletion(second)
  view.paint(); view.paint()
  cancelSecond(); remount()
  assert.equal(session.endmeldungAbholen(), second, 'the second item also survives an invisible remount')
  const finalMount = mount()
  const finalDisplay = showCompletion(session.endmeldungAbholen()!)
  view.show(true); view.paint(); view.paint()
  assert.deepEqual(shown, ['batch', 'batch-2'])
  assert.equal(session.endmeldungAbholen(), null)
  assert.equal(firstSnapshot.offeneEndmeldung, first, 'earlier snapshots remain unchanged')
  assert.equal(bothPending.offeneEndmeldung, first)
  assert.equal(view.frames.size, 0)
  assert.equal(view.listeners.size, 0)
  finalDisplay(); finalMount()
})

test('M1/I1: each mounted completion reloads while older feedback waits; acknowledgements never reload', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const session = sessionForTest()
  let loads = 0
  const unmount = kachelAnmelden(session, () => { loads++ })
  session.oeffnenStarten(row); await flush()
  t.mock.timers.tick(3000); await flush()
  const first = session.endmeldungAbholen()!
  assert.equal(loads, 2)
  session.oeffnenStarten({ ...row, decaidBatchId: 'batch-2' }); await flush()
  t.mock.timers.tick(3000); await flush()
  assert.equal(loads, 3, 'the second completion reloads even while the first is unseen')
  assert.equal(session.endmeldungAbholen(), first)
  session.ausblenden('analysis')
  session.endmeldungGesehen(first)
  const second = session.endmeldungAbholen()!
  assert.equal(second.zeile.decaidBatchId, 'batch-2')
  session.endmeldungGesehen(second)
  assert.equal(session.endmeldungAbholen(), null)
  assert.equal(loads, 3, 'other snapshot changes and FIFO advancement do not reload')
  unmount()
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

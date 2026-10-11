import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { bereiteChargen, oeffnenZustand, OeffnenAbfrage, oeffnenFehlerKey, OEFFNEN_TAKT_MS, OEFFNEN_GRENZE_MS } from '../src/features/kaffeeKachel/bereit.ts'
import type { BereitZeile, OeffnenStand } from '../src/features/kaffeeKachel/bereit.ts'
import type { SyncErgebnis } from '../src/features/kaffeeKachel/kaffeeSyncApi.ts'
import { chargeOeffnen, oeffnenStatus } from '../src/features/kaffeeKachel/kaffeeSyncApi.ts'
import { kachelLaden } from '../src/features/kaffeeKachel/kaffeeKachelActions.ts'
import type { Bean, BeanBatch } from '../src/features/newCoffee/newCoffeeTypes.ts'
import { de } from '../src/i18n/de/index.ts'
import { en } from '../src/i18n/en/index.ts'

const jetzt = new Date('2026-10-11T12:00:00Z')
const beans: Bean[] = [{ id: 'bean', name: 'Kaffee A', roaster: 'Röster A' }, { id: 'archiv', name: 'Alt', roaster: 'R', archived: true }]
const batch = (id: string, extra: Partial<BeanBatch> = {}): BeanBatch => ({ id, beanId: 'bean', roastDate: '2026-10-01', ...extra })
const zeile: BereitZeile = { decaidBatchId: 'batch', decaidBeanId: 'bean', kaffee: 'Kaffee A', roester: 'Röster A', roestDatum: new Date('2026-10-01'), tageSeitRoestung: 10 }
const spiegel = (id: unknown = 'profil') => ({ kaffees: { bean: { default: { decaid_profil_id: id } } } })
const ok = (daten: Record<string, unknown>, status = 200): SyncErgebnis => ({ ok: true, status, eingereiht: false, daten })
const fehler = (status: number | null, text: string): SyncErgebnis => ({ ok: false, status, fehler: text })
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
function harness(extra: {
  start?: () => Promise<SyncErgebnis>
  status?: () => Promise<SyncErgebnis>
  spiegel?: () => Promise<unknown>
} = {}) {
  const starts: string[] = []
  const polls: (number | string)[] = []
  const staende: OeffnenStand[] = []
  const ende: OeffnenStand[] = []
  let gelesen = 0
  const abfrage = new OeffnenAbfrage({
    chargeOeffnen: async (id) => { starts.push(id); return extra.start ? extra.start() : ok({ charge_id: 42, analyse_lauf: 'lauf-7' }, 202) },
    oeffnenStatus: async (id) => { polls.push(id); return extra.status ? extra.status() : ok({ lauf_id: 'lauf-7', status: 'laufend' }) },
  }, async () => { gelesen++; return extra.spiegel ? extra.spiegel() : undefined }, (s) => staende.push(s), (s) => ende.push(s))
  return { abfrage, starts, polls, staende, ende, gelesen: () => gelesen }
}

test('zeigt nur ungeöffnete, nicht eingefrorene Batches; frozen fehlt ist erlaubt', () => {
  const result = bereiteChargen([
    batch('a'), batch('b', { openDate: null }), batch('c', { openDate: '' }),
    batch('offen', { openDate: '2026-10-01' }), batch('zukunft', { openDate: '2027-01-01' }),
    batch('kaputt', { openDate: 'invalid' }), batch('frost', { frozen: true }), batch('archiv', { archived: true }),
    batch('alte-bohne', { beanId: 'archiv' }), batch('waise', { beanId: 'unbekannt' }), { beanId: 'bean' },
  ], beans, jetzt)
  assert.deepEqual(result.map((s) => s.decaidBatchId), ['a', 'b', 'c'])
  assert.deepEqual(result[0], { ...zeile, decaidBatchId: 'a' })
})

test('aufgetauter Batch (unfreezeDate gesetzt, frozen false) erscheint', () => {
  assert.equal(bereiteChargen([batch('aufgetaut', { frozen: false, freezeDate: '2026-10-02', unfreezeDate: '2026-10-10' })], beans, jetzt).length, 1)
})

test('sortiert älteste Röstung zuerst; fehlendes/ungültiges Datum zuletzt; Eingaben bleiben unverändert', () => {
  const batches = [batch('neu', { roastDate: '2026-10-05' }), batch('ohne', { roastDate: null }), batch('alt'), batch('ungültig', { roastDate: 'kaputt' })]
  const copy = JSON.stringify(batches)
  const result = bereiteChargen(batches, beans, jetzt)
  assert.deepEqual(result.map((s) => s.decaidBatchId), ['alt', 'neu', 'ohne', 'ungültig'])
  assert.equal(result[2].roestDatum, null)
  assert.equal(result[2].tageSeitRoestung, null)
  assert.equal(JSON.stringify(batches), copy)
  assert.deepEqual(bereiteChargen([], [], jetzt), [])
  assert.deepEqual(bereiteChargen([batch('a')], [], jetzt), [])
})

test('Röstalter zählt Berliner Kalendertage über Mitternacht und Zeitumstellung; Zukunft bleibt 0', () => {
  assert.equal(bereiteChargen([batch('a')], beans, new Date('2026-10-01T22:01:00Z'))[0].tageSeitRoestung, 1)
  assert.equal(bereiteChargen([batch('a', { roastDate: '2026-10-24' })], beans, new Date('2026-10-25T23:00:00Z'))[0].tageSeitRoestung, 2)
  assert.equal(bereiteChargen([batch('a', { roastDate: '2027-01-01' })], beans, jetzt)[0].tageSeitRoestung, 0)
  assert.equal(bereiteChargen([batch('a', { roastDate: '2026-02-30' })], beans, jetzt)[0].roestDatum, null)
})

test('R-S10 vollständige Zustandstabelle und verzögerter Spiegel (T2-E20)', () => {
  assert.equal(oeffnenZustand(undefined, undefined, 'bean'), 'bereit')
  assert.equal(oeffnenZustand(undefined, undefined, 'bean', false, true), 'berechnet')
  assert.equal(oeffnenZustand({ status: 'laufend' }, spiegel(), 'bean'), 'berechnet')
  assert.equal(oeffnenZustand({ status: 'fertig' }, spiegel(), 'bean'), 'fertig')
  for (const mirror of [undefined, {}, { kaffees: null }, { kaffees: { bean: null } }, spiegel(null), spiegel(''), spiegel('  '), spiegel(7), { kaffees: { other: { default: { decaid_profil_id: 'p' } } } }]) {
    assert.equal(oeffnenZustand({ status: 'fertig' }, mirror, 'bean'), 'berechnet')
    assert.equal(oeffnenZustand({ status: 'fertig' }, mirror, 'bean', true), 'kein_profil')
  }
  for (const status of ['pausiert', 'fehler']) {
    assert.equal(oeffnenZustand({ status }, spiegel(), 'bean'), 'kein_profil')
  }
  assert.equal(oeffnenZustand({ status: 'laufend' }, spiegel(), 'bean', true), 'fehler')
  assert.equal(oeffnenZustand(undefined, undefined, 'bean', true, true), 'fehler')
  assert.equal(oeffnenZustand({ status: 'unbekannt' }, spiegel(), 'bean', true, true), 'fehler')
  assert.equal(oeffnenZustand({ status: 'fertig' }, spiegel(), 'bean', true), 'fertig')
})

test('charge-oeffnen und oeffnen-status senden POST mit exakten Bodies, optionalem Datum und charge_id (R-S9)', async (t) => {
  const calls: { url: string; method: string | undefined; body: unknown }[] = []
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method, body: JSON.parse(String(init?.body)) })
    return new Response(JSON.stringify({ charge_id: 42, analyse_lauf: 'lauf-7' }), { status: 202 })
  })
  assert.equal((await chargeOeffnen('batch')).status, 202)
  await chargeOeffnen('batch', '2026-10-11')
  await oeffnenStatus(42)
  assert.deepEqual(calls.map((c) => [c.url.split('/').pop(), c.method, c.body]), [
    ['charge-oeffnen', 'POST', { decaid_batch_id: 'batch' }],
    ['charge-oeffnen', 'POST', { decaid_batch_id: 'batch', datum: '2026-10-11' }],
    ['oeffnen-status', 'POST', { charge_id: 42 }],
  ])
})

test('Pluginfehler/Netz/kein JSON werfen nie; Hinweise de/en enthalten keine rohen Codes', async (t) => {
  const codes: [number, string, string][] = [[404, 'charge unbekannt', 'chargeUnbekannt'], [409, 'schon geoeffnet', 'schonGeoeffnet'], [503, 'dienst nicht erreichbar', 'dienstNichtErreichbar']]
  for (const [status, code, key] of codes) {
    const mock = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ fehler: code }), { status }))
    const result = await chargeOeffnen('batch')
    assert.equal(result.ok, false)
    assert.equal(!result.ok && result.fehler, code)
    const hint = oeffnenFehlerKey(result)
    assert.equal(hint, `kaffeeKachel.bereit.${key}`)
    assert.ok(de[hint]); assert.ok(en[hint])
    assert.notEqual(de[hint], code); assert.doesNotMatch(en[hint], /404|409|503/)
    mock.mock.restore()
  }
  const net = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('offline') })
  assert.equal(oeffnenFehlerKey(await chargeOeffnen('batch')), 'kaffeeKachel.bereit.netz')
  net.mock.restore()
  t.mock.method(globalThis, 'fetch', async () => new Response('html', { status: 500 }))
  assert.equal(oeffnenFehlerKey(await oeffnenStatus('42')), 'kaffeeKachel.bereit.fehler')
})

test('3 s Takt, höchstens 3 min, Doppeltipp blockiert; laufend endet mit fehler', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  const h = harness()
  assert.equal(OEFFNEN_TAKT_MS, 3000); assert.equal(OEFFNEN_GRENZE_MS, 180000)
  assert.equal(h.abfrage.start(zeile), true)
  assert.equal(h.abfrage.start(zeile), false)
  await flush()
  t.mock.timers.tick(2999); await flush(); assert.equal(h.polls.length, 0)
  t.mock.timers.tick(1); await flush(); assert.deepEqual(h.polls, [42])
  for (let i = 0; i < 58; i++) { t.mock.timers.tick(3000); await flush() }
  assert.equal(h.staende[h.staende.length - 1].zustand, 'berechnet')
  t.mock.timers.tick(3000); await flush()
  assert.equal(h.staende[h.staende.length - 1].zustand, 'fehler')
  assert.equal(h.staende[h.staende.length - 1].hinweis, 'kaffeeKachel.bereit.zeitAbgelaufen')
  assert.equal(h.ende.length, 1)
  const count = h.polls.length
  t.mock.timers.tick(6000); await flush(); assert.equal(h.polls.length, count)
  assert.deepEqual(h.starts, ['batch'])
  assert.equal(h.abfrage.start(zeile), false, 'accepted opening must not be sent twice')
})

test('verzögerter Spiegel: fertig bleibt berechnet, Spiegel wird erneut gelesen, dann Ende und Reload', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  let mirror: unknown = undefined
  const h = harness({ status: async () => ok({ status: 'fertig' }), spiegel: async () => mirror })
  h.abfrage.start(zeile); await flush()
  t.mock.timers.tick(3000); await flush()
  assert.equal(h.staende[h.staende.length - 1].zustand, 'berechnet'); assert.equal(h.ende.length, 0)
  mirror = spiegel('')
  t.mock.timers.tick(3000); await flush(); assert.equal(h.ende.length, 0)
  mirror = spiegel()
  t.mock.timers.tick(3000); await flush()
  assert.equal(h.staende[h.staende.length - 1].zustand, 'fertig'); assert.equal(h.ende.length, 1)
  assert.equal(h.gelesen(), 3)
  t.mock.timers.tick(180000); await flush(); assert.equal(h.polls.length, 3); assert.equal(h.ende.length, 1)
})

test('fertig ohne Default endet erst an 3-min-Grenze mit kein_profil; fehlender Status mit fehler', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  const h = harness({ status: async () => ok({ status: 'fertig' }), spiegel: async () => { throw new Error('store offline') } })
  h.abfrage.start(zeile); await flush()
  for (let i = 0; i < 59; i++) { t.mock.timers.tick(3000); await flush() }
  assert.equal(h.ende.length, 0)
  t.mock.timers.tick(3000); await flush()
  assert.equal(h.ende[0].zustand, 'kein_profil')
  const noStatus = harness({ status: async () => fehler(404, 'kein lauf') })
  noStatus.abfrage.start(zeile); await flush()
  t.mock.timers.tick(180000); await flush()
  assert.equal(noStatus.ende[0].zustand, 'fehler')
})

test('pausiert und Dienst-fehler/verwaist beenden sofort mit kein_profil', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  for (const status of ['pausiert', 'fehler']) {
    const h = harness({ status: async () => ok({ status, grund: 'verwaist' }) })
    h.abfrage.start(zeile); await flush(); t.mock.timers.tick(3000); await flush()
    assert.equal(h.ende[0].zustand, 'kein_profil')
    const count = h.polls.length
    t.mock.timers.tick(6000); await flush(); assert.equal(h.polls.length, count)
  }
})

test('503 speicher noch nicht gelesen, Netzfehler und kaputte Statusantwort sind vorübergehend', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  let nr = 0
  const answers = [fehler(503, 'speicher noch nicht gelesen'), fehler(null, 'netzfehler'), ok({ status: 'kaputt' }), ok({ status: 'fertig' })]
  const h = harness({ status: async () => answers[nr++], spiegel: async () => spiegel() })
  h.abfrage.start(zeile); await flush()
  for (let i = 0; i < 3; i++) { t.mock.timers.tick(3000); await flush(); assert.equal(h.ende.length, 0) }
  t.mock.timers.tick(3000); await flush(); assert.equal(h.ende[0].zustand, 'fertig')
})

test('Öffnen-Fehler geben Hinweis, fragen keinen Status ab und erlauben erneuten Versuch', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  for (const answer of [fehler(404, 'charge unbekannt'), fehler(409, 'schon geoeffnet'), fehler(503, 'dienst nicht erreichbar'), fehler(null, 'netzfehler'), ok({}), ok({ charge_id: '' }, 202)]) {
    const h = harness({ start: async () => answer })
    h.abfrage.start(zeile); await flush()
    assert.equal(h.staende[h.staende.length - 1].zustand, 'fehler')
    assert.ok(h.staende[h.staende.length - 1].hinweis)
    t.mock.timers.tick(180000); await flush(); assert.equal(h.polls.length, 0)
    assert.equal(h.abfrage.start(zeile), true)
    h.abfrage.stop(); await flush()
  }
})

test('Unmount räumt Intervalle/Deadline auf und ignoriert späte Öffnungs-/Status-/Spiegelantworten', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  for (const phase of ['start', 'status', 'spiegel']) {
    let resolve: ((v: SyncErgebnis) => void) | undefined
    const pending = new Promise<SyncErgebnis>((r) => { resolve = r })
    const h = harness({
      start: phase === 'start' ? () => pending : undefined,
      status: phase === 'status' ? () => pending : async () => ok({ status: 'fertig' }),
      spiegel: phase === 'spiegel' ? () => pending : async () => spiegel(),
    })
    h.abfrage.start(zeile); await flush(); t.mock.timers.tick(3000); await flush()
    h.abfrage.stop()
    const count = h.staende.length; const polls = h.polls.length
    resolve?.(ok({ charge_id: 42, status: 'fertig' }, 202)); await flush()
    t.mock.timers.tick(180000); await flush()
    assert.equal(h.staende.length, count); assert.equal(h.polls.length, polls); assert.equal(h.ende.length, 0)
    assert.equal(h.abfrage.start(zeile), false)
  }
})

test('langsame Statusabfrage überlappt nicht; unabhängige Deadline beendet hängende Antworten', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  const h = harness({ status: () => new Promise(() => {}) })
  h.abfrage.start(zeile); await flush()
  t.mock.timers.tick(3000); await flush()
  t.mock.timers.tick(9000); await flush(); assert.equal(h.polls.length, 1)
  t.mock.timers.tick(168000); await flush()
  assert.equal(h.ende[0].zustand, 'fehler')
})

test('langsame Öffnungsantwort bleibt auf höchstens drei Minuten begrenzt', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  let resolve: ((v: SyncErgebnis) => void) | undefined
  const h = harness({ start: () => new Promise((r) => { resolve = r }) })
  h.abfrage.start(zeile); await flush(); t.mock.timers.tick(180000); await flush()
  assert.equal(h.ende[0].zustand, 'fehler')
  resolve?.(ok({ charge_id: 42 }, 202)); await flush()
  assert.equal(h.ende.length, 1); assert.equal(h.polls.length, 0)
})

test('Kacheldaten liefern bereit aus genau einem Bohnen-/Batchabruf', async () => {
  const calls: string[] = []
  const result = await kachelLaden({
    listBeans: async () => { calls.push('beans'); return beans },
    listBeanBatches: async () => { calls.push('batches'); return [batch('ungeöffnet'), batch('offen', { openDate: '2026-10-02' })] },
    leseSpiegel: async (key) => { calls.push(key); return spiegel() },
  }, jetzt)
  assert.deepEqual(calls.sort(), ['batches', 'beans', 'profile'])
  assert.equal(result.bereit[0].decaidBatchId, 'ungeöffnet'); assert.equal(result.zeilen[0].decaidBatchId, 'offen')
})

test('BereitListe nutzt Produktionsabfrage, räumt bei Unmount auf, erhält Daten/Reload vom Elternteil', () => {
  const src = readFileSync(new URL('../src/features/kaffeeKachel/BereitListe.tsx', import.meta.url), 'utf8')
  const parent = readFileSync(new URL('../src/features/kaffeeKachel/KaffeeKachel.tsx', import.meta.url), 'utf8')
  assert.match(src, /new OeffnenAbfrage\(/); assert.match(src, /\.start\(zeile\)/); assert.match(src, /\.stop\(\)/)
  assert.match(src, /kaffeeKachel.bereit.oeffnen/); assert.match(src, /disabled=/); assert.match(src, /onEnde/)
  assert.doesNotMatch(src, /listBeans|listBeanBatches|setWorkflow|createProfile|updateProfile|grinderSetting|structuredClone|\.at\(/)
  assert.match(parent, /<BereitListe/); assert.match(parent, /stand\.bereit/); assert.match(parent, /onEnde=\{laden\}/)
  assert.equal(de['kaffeeKachel.bereit.berechnet'], 'Profil wird berechnet …')
  assert.equal(de['kaffeeKachel.bereit.keinProfil'], 'kein Profil – Alternative wählen')
})

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { bereiteChargen, oeffnenZustand, OeffnenAbfrage, oeffnenFehlerKey, OEFFNEN_TAKT_MS, OEFFNEN_GRENZE_MS } from '../src/features/kaffeeKachel/bereit.ts'
import * as bereit from '../src/features/kaffeeKachel/bereit.ts'
import { plural, setActiveLanguage, t as uebersetzen } from '../src/i18n/index.ts'
import * as aktionen from '../src/features/kaffeeKachel/kaffeeKachelActions.ts'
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

test('Öffnen-Fehler geben Hinweis und erlauben Wiederholung außer bei bereits geöffneter Charge', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  for (const answer of [fehler(404, 'charge unbekannt'), fehler(409, 'schon geoeffnet'), fehler(503, 'dienst nicht erreichbar'), fehler(null, 'netzfehler'), ok({}), ok({ charge_id: '' }, 202)]) {
    const h = harness({ start: async () => answer })
    h.abfrage.start(zeile); await flush()
    assert.equal(h.staende[h.staende.length - 1].zustand, 'fehler')
    assert.ok(h.staende[h.staende.length - 1].hinweis)
    t.mock.timers.tick(180000); await flush(); assert.equal(h.polls.length, 0)
    assert.equal(h.abfrage.start(zeile), answer.ok || answer.fehler !== 'schon geoeffnet')
    h.abfrage.stop(); await flush()
  }
})

test('Explizites Stoppen räumt Intervalle/Deadline auf und ignoriert späte Öffnungs-/Status-/Spiegelantworten', async (t) => {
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

const standFuer = (zustand: OeffnenStand['zustand'], extra: Partial<OeffnenStand> = {}): OeffnenStand => ({
  zeile, zustand, angenommen: false, ...extra,
})

test('B1: Panel zu/auf lässt Abfrage und Batchsperre bestehen; Abschluss bleibt danach verfügbar', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  let status = 'laufend'
  const h = harness({ status: async () => ok({ status }), spiegel: async () => spiegel() })
  h.abfrage.start(zeile); await flush()
  // Unmounting the view drops only its snapshot, not the tile-owned query.
  const panelSnapshot = () => new Map(h.staende.map((s) => [s.zeile.decaidBatchId, s]))
  t.mock.timers.tick(3000); await flush()
  const nachOeffnen = panelSnapshot().get('batch')
  assert.equal(nachOeffnen?.zustand, 'berechnet')
  assert.equal(bereit.oeffnenGesperrt(nachOeffnen, false), true)
  assert.equal(h.abfrage.start(zeile), false)
  status = 'fertig'
  t.mock.timers.tick(3000); await flush()
  assert.equal(panelSnapshot().get('batch')?.zustand, 'fertig')
  assert.equal(h.ende.length, 1)
  assert.deepEqual(h.starts, ['batch'])
})

test('B2: nur berechnet hält eine Zeile fest; Endzustände erscheinen nicht zusätzlich unter bereit', () => {
  const andere = { ...zeile, decaidBatchId: 'andere' }
  for (const zustand of ['berechnet', 'fertig', 'kein_profil', 'fehler'] as const) {
    const staende = new Map([['batch', standFuer(zustand, { angenommen: true })]])
    const erwartet = zustand === 'berechnet' ? ['andere', 'batch'] : ['andere']
    assert.deepEqual(bereit.sichtbareBereitZeilen([andere], staende, new Set(['batch'])).map((z) => z.decaidBatchId), erwartet)
    assert.equal(staende.size, 1)
  }
  for (const zustand of ['fertig', 'kein_profil'] as const) {
    assert.deepEqual(bereit.sichtbareBereitZeilen([zeile], new Map([['batch', standFuer(zustand, { angenommen: true })]]), new Set()), [])
  }
  assert.deepEqual(bereit.sichtbareBereitZeilen([zeile], new Map(), new Set(['batch'])), [])
})

test('B2/B3: Abschluss lädt Kacheldaten neu, Charge wandert zu geöffnet und Meldung nennt Kaffee', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  await setActiveLanguage('de', ['de-DE'])
  for (const status of ['fertig', 'pausiert']) {
    const h = harness({ status: async () => ok({ status }), spiegel: async () => spiegel() })
    h.abfrage.start(zeile); await flush(); t.mock.timers.tick(3000); await flush()
    const ende = h.ende[0]
    assert.equal(bereit.nachladen(ende), true)
    const neu = await kachelLaden({
      listBeans: async () => beans,
      listBeanBatches: async () => [batch('batch', { openDate: '2026-10-11' })],
      leseSpiegel: async () => status === 'fertig' ? spiegel() : undefined,
    }, jetzt)
    assert.deepEqual(neu.zeilen.map((z) => z.decaidBatchId), ['batch'])
    assert.deepEqual(bereit.sichtbareBereitZeilen(neu.bereit, new Map([['batch', ende]]), new Set(['batch'])), [])
    const meldung = aktionen.oeffnenMeldung(ende)
    assert.ok(meldung)
    assert.equal(aktionen.meldungText(meldung), `Kaffee A: ${status === 'fertig' ? 'Charge geöffnet, Profil bereit' : 'kein Profil – Alternative wählen'}`)
  }
  await setActiveLanguage('en')
})

test('B3/B4: Reload-Bedingung umfasst 409, unbekannte Charge und Zeitablauf, sonst keine unnötigen Abrufe', () => {
  for (const zustand of ['bereit', 'berechnet', 'fertig', 'kein_profil', 'fehler'] as const) {
    for (const angenommen of [false, true]) {
      assert.equal(bereit.nachladen(standFuer(zustand, { angenommen })), angenommen && (zustand === 'fertig' || zustand === 'kein_profil'))
    }
  }
  for (const hinweis of ['kaffeeKachel.bereit.schonGeoeffnet', 'kaffeeKachel.bereit.chargeUnbekannt', 'kaffeeKachel.bereit.zeitAbgelaufen'] as const) {
    assert.equal(bereit.nachladen(standFuer('fehler', { hinweis })), true)
  }
  for (const hinweis of ['kaffeeKachel.bereit.netz', 'kaffeeKachel.bereit.fehler', 'kaffeeKachel.bereit.dienstNichtErreichbar'] as const) {
    assert.equal(bereit.nachladen(standFuer('fehler', { hinweis })), false)
  }
})

test('B3: veraltete Chargen und Deadline fordern keinen fehlenden Reload-Knopf', async () => {
  for (const language of ['de', 'en'] as const) {
    await setActiveLanguage(language)
    for (const key of ['kaffeeKachel.bereit.chargeUnbekannt', 'kaffeeKachel.bereit.schonGeoeffnet', 'kaffeeKachel.bereit.zeitAbgelaufen'] as const) {
      const text = uebersetzen(key)
      assert.doesNotMatch(text, /neu laden|reload coffees/i)
      assert.match(text, language === 'de' ? /Liste wird aktualisiert/ : /list is being refreshed/i)
    }
  }
})

test('B3: auch echte Fehlerabschlüsse lösen Reload aus; 409 bleibt gegen Doppeltipp gesperrt', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 })
  for (const code of ['charge unbekannt', 'schon geoeffnet', 'zeitAbgelaufen']) {
    const h = harness(code === 'zeitAbgelaufen' ? {} : { start: async () => fehler(code === 'charge unbekannt' ? 404 : 409, code) })
    h.abfrage.start(zeile); await flush()
    if (code === 'zeitAbgelaufen') { t.mock.timers.tick(180000); await flush() }
    assert.equal(h.ende.length, 1)
    assert.equal(bereit.nachladen(h.ende[0]), true)
    if (code === 'schon geoeffnet') {
      assert.equal(bereit.oeffnenGesperrt(h.ende[0], false), true)
      assert.equal(h.abfrage.start(zeile), false)
    }
    h.abfrage.stop()
  }
})

test('B4: Hinweiskeys folgen Zustand, Fehlerhinweise haben Vorrang; Sperre deckt alle Zustände ab', () => {
  assert.equal(bereit.hinweisKey(undefined), null)
  const keys = { bereit: null, berechnet: 'kaffeeKachel.bereit.berechnet', fertig: 'kaffeeKachel.bereit.fertig', kein_profil: 'kaffeeKachel.bereit.keinProfil', fehler: null }
  for (const zustand of ['bereit', 'berechnet', 'fertig', 'kein_profil', 'fehler'] as const) {
    assert.equal(bereit.hinweisKey(standFuer(zustand)), keys[zustand])
    assert.equal(bereit.hinweisKey(standFuer(zustand, { hinweis: 'kaffeeKachel.bereit.netz' })), 'kaffeeKachel.bereit.netz')
    assert.equal(bereit.oeffnenGesperrt(standFuer(zustand), false), zustand === 'berechnet')
    assert.equal(bereit.oeffnenGesperrt(standFuer(zustand), true), true)
    assert.equal(bereit.oeffnenGesperrt(standFuer(zustand, { angenommen: true }), false), true)
  }
  assert.equal(bereit.oeffnenGesperrt(undefined, false), false)
  assert.equal(bereit.oeffnenGesperrt(undefined, true), true)
  assert.equal(bereit.oeffnenGesperrt(standFuer('fehler', { hinweis: 'kaffeeKachel.bereit.zeitAbgelaufen' }), false), true)
  assert.equal(bereit.oeffnenGesperrt(standFuer('fehler', { hinweis: 'kaffeeKachel.bereit.netz' }), false), false)
  assert.equal(aktionen.oeffnenMeldung(standFuer('bereit')), null)
})

test('B5: Röstage verwenden plural() mit Singular und Plural in de/en', async () => {
  for (const language of ['de', 'en'] as const) {
    await setActiveLanguage(language)
    for (const count of [0, 1, 2]) {
      assert.equal(plural('kaffeeKachel.bereit.tage', count), language === 'de'
        ? `${count} ${count === 1 ? 'Tag' : 'Tage'} seit Röstung`
        : `${count} ${count === 1 ? 'day' : 'days'} since roasting`)
    }
  }
})

test('B1: nur Öffnenmeldungen warten auf das Panel; Nachtrag-Meldungen laufen unverändert ab', () => {
  assert.equal(aktionen.meldungDarfAblaufen(null, true), false)
  for (const offen of [false, true]) {
    for (const key of ['kaffeeKachel.meldung.wiederholen', 'kaffeeKachel.meldung.netz'] as const) {
      assert.equal(aktionen.meldungDarfAblaufen({ ton: 'hinweis', key }, offen), true)
    }
    const meldung = aktionen.oeffnenMeldung(standFuer('fertig', { angenommen: true }))
    assert.ok(meldung)
    assert.equal(aktionen.meldungDarfAblaufen(meldung, offen), offen)
  }
})

test('Verdrahtung: Kachel liest Sitzung und Liste erhält Zustände und reine Helfer', () => {
  const src = readFileSync(new URL('../src/features/kaffeeKachel/BereitListe.tsx', import.meta.url), 'utf8')
  const parent = readFileSync(new URL('../src/features/kaffeeKachel/KaffeeKachel.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /OeffnenAbfrage|useEffect|useState/)
  assert.match(parent, /useSyncExternalStore\(abonnieren, schnappschuss\)/)
  assert.doesNotMatch(parent, /new OeffnenAbfrage|\.stop\(\)/)
  assert.ok(parent.includes('meldungDarfAblaufen(meldung, true) && !endmeldung'))
  assert.ok(parent.includes('[meldung, meldungLaeuftAb]'))
  assert.match(parent, /kachelAnmelden\(sitzung\(\), laden\)/)
  assert.match(parent, /nachSichtbarerAnzeige\(/)
  assert.ok(parent.includes('staende={oeffnenStaende}'))
  assert.ok(parent.includes('onOeffnen={oeffnen}'))
  for (const helfer of ['hinweisKey', 'sichtbareBereitZeilen', 'oeffnenGesperrt', 'plural']) assert.ok(src.includes(`${helfer}(`))
})

test('S-6: analyse laeuft is translated, reloads and locks this batch across remount', async (t) => {
  const { sitzungFuerTest } = await import('../src/features/kaffeeKachel/kaffeeKachelSitzung.ts')
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const session = sitzungFuerTest({ chargeOeffnen: async () => fehler(409, 'analyse laeuft'), oeffnenStatus: async () => ok({}) }, async () => undefined)
  const unmount = session.abonnieren(() => {})
  assert.equal(session.oeffnenStarten(zeile), true)
  unmount(); await flush()
  const remount = session.abonnieren(() => {})
  const stand = session.schnappschuss().staende.get('batch')!
  assert.equal(stand.hinweis, 'kaffeeKachel.bereit.analyseLaeuft')
  assert.equal(bereit.nachladen(stand), true)
  assert.equal(bereit.oeffnenGesperrt(stand, false), true)
  assert.equal(session.oeffnenStarten(zeile), false)
  for (const language of ['de', 'en'] as const) {
    await setActiveLanguage(language)
    const text = uebersetzen(stand.hinweis!)
    assert.match(text, language === 'de' ? /Berechnung.*Liste wird aktualisiert/ : /calculation.*list is being refreshed/)
  }
  remount()
})

test('S-7: every 2xx with a valid charge_id starts polling; malformed ids never do', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  for (let status = 200; status < 300; status++) {
    const id = status % 2 ? '42' : 42
    const h = harness({ start: async () => ok({ charge_id: id }, status), status: async () => ok({ status: 'fertig' }), spiegel: async () => spiegel() })
    h.abfrage.start(zeile); await flush()
    assert.equal(h.staende[h.staende.length - 1].zustand, 'berechnet', String(status))
    assert.equal(h.staende[h.staende.length - 1].angenommen, true)
    t.mock.timers.tick(3000); await flush()
    assert.deepEqual(h.polls, [id])
    assert.equal(h.ende[0].zustand, 'fertig')
  }
  for (const charge_id of [undefined, null, '', '  ', NaN, Infinity, {}, true]) {
    const h = harness({ start: async () => ok({ charge_id }, 201) })
    h.abfrage.start(zeile); await flush()
    assert.equal(h.ende[0].zustand, 'fehler')
    t.mock.timers.tick(3000); await flush()
    assert.equal(h.polls.length, 0)
  }
})

test('T2-13-N1: unaccepted errors stay in the row, never become a second tile alert, also after remount', async (t) => {
  const { sitzungFuerTest } = await import('../src/features/kaffeeKachel/kaffeeKachelSitzung.ts')
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  for (const answer of [fehler(null, 'netzfehler'), fehler(503, 'dienst nicht erreichbar'), fehler(409, 'analyse laeuft'), ok({})]) {
    const session = sitzungFuerTest({ chargeOeffnen: async () => answer, oeffnenStatus: async () => ok({}) }, async () => undefined)
    const unmount = session.abonnieren(() => {})
    session.oeffnenStarten(zeile)
    unmount(); await flush()
    const remount = session.abonnieren(() => {})
    const end = session.endmeldungAbholen()!
    assert.equal(end.zustand, 'fehler')
    assert.equal(end.angenommen, false)
    assert.ok(bereit.hinweisKey(end), 'row still owns the error feedback')
    assert.equal(aktionen.oeffnenMeldung(end), null)
    session.endmeldungGesehen(end)
    assert.equal(session.endmeldungAbholen(), null)
    remount()
  }
  assert.equal(aktionen.oeffnenMeldung(standFuer('fehler', { hinweis: 'kaffeeKachel.bereit.zeitAbgelaufen' })), null)
  assert.ok(aktionen.oeffnenMeldung(standFuer('fehler', { angenommen: true, hinweis: 'kaffeeKachel.bereit.zeitAbgelaufen' })), 'accepted opening timeout retains tile feedback')
  assert.ok(aktionen.oeffnenMeldung(standFuer('kein_profil', { angenommen: true })))
  assert.ok(aktionen.oeffnenMeldung(standFuer('fertig', { angenommen: true })))
})

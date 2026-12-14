import assert from 'node:assert/strict'
import test from 'node:test'
import { kachelZeilen, optionNr, spiegelNormalisieren, zahlOderNull, type ProfilSpiegel } from '../src/features/kaffeeKachel/kaffeeKachelData.ts'
import { kaffeeSyncApi, KAFFEE_SYNC_PLUGIN_ID, SYNC_FEHLER } from '../src/features/kaffeeKachel/kaffeeSyncApi.ts'
import type { Bean, BeanBatch } from '../src/features/newCoffee/newCoffeeTypes.ts'

const JETZT = new Date('2026-10-11T12:00:00Z')

const beans: Bean[] = [
  { id: 'bean-mex', roaster: 'Rösterei A', name: 'El Mexicano' },
  { id: 'bean-eth', roaster: 'Rösterei B', name: 'Yirgacheffe' },
  { id: 'bean-old', roaster: 'Rösterei C', name: 'Archiviert', archived: true },
]

const batch = (id: string, beanId: string, extra: Partial<BeanBatch> = {}): BeanBatch => ({ id, beanId, openDate: '2026-10-01T08:00:00Z', ...extra })

const spiegel = (): ProfilSpiegel => ({
  stand_at: '2026-10-11T11:55:00Z',
  claude: { pausiert: false, warnung: false },
  kaffees: {
    'bean-mex': {
      kaffee_id: 41,
      default: { profil_titel: 'El Mexicano Adaptive', decaid_profil_id: 'p-1', dosis_g: '18.0', ertrag_g: 36 },
      alternativen: [
        { profil_titel: 'LRv3', decaid_profil_id: 'p-2', dosis_g: 18, ertrag_g: '40.5' },
        { profil_titel: 'El Mexicano Adaptive', decaid_profil_id: 'p-1' },
      ],
      optionen: {
        analyse_id: 77,
        erstellt_at: '2026-10-11T11:00:00Z',
        optionen: [
          { art: 'profil_aenderung', titel_kurz: 'Temp +2 °C', konfidenz: 0.62, erwartung: { zeit_s: 31, geschmack: 'süßer', ey: 20.1 }, profil_titel: 'El Mexicano Adaptive' },
          { art: 'profilwechsel', titel_kurz: 'LRv3 testen', konfidenz: null, ziel_profil_titel: 'LRv3', profil_titel: 'El Mexicano Adaptive' },
        ],
      },
    },
  },
})

test('frozen, unopened, archived and future-opened batches drop out; rows need a known, active bean', () => {
  const zeilen = kachelZeilen([
    batch('b-open', 'bean-mex'),
    batch('b-frozen', 'bean-mex', { frozen: true, freezeDate: '2026-10-02T08:00:00Z' }),
    batch('b-unopened', 'bean-mex', { openDate: null }),
    batch('b-no-open-field', 'bean-mex', { openDate: undefined }),
    batch('b-archived', 'bean-eth', { archived: true }),
    batch('b-future', 'bean-eth', { openDate: '2026-10-12T08:00:00Z' }),
    batch('b-garbage-date', 'bean-eth', { openDate: 'kein datum' }),
    batch('b-old-bean', 'bean-old'),
    batch('b-unknown-bean', 'bean-nirgends'),
    { beanId: 'bean-eth', openDate: '2026-10-01T08:00:00Z' },
  ], beans, spiegel(), JETZT)
  assert.deepEqual(zeilen.map((zeile) => zeile.decaidBatchId), ['b-open'])
})

test('a thawed batch (frozen false, unfreezeDate set) is shown', () => {
  const zeilen = kachelZeilen([batch('b-thawed', 'bean-eth', { frozen: false, freezeDate: '2026-09-01T08:00:00Z', unfreezeDate: '2026-10-05T08:00:00Z' })], beans, spiegel(), JETZT)
  assert.deepEqual(zeilen.map((zeile) => zeile.decaidBatchId), ['b-thawed'])
})

test('rows are sorted by open date, most recently opened first', () => {
  const zeilen = kachelZeilen([
    batch('b-1', 'bean-mex', { openDate: '2026-10-01T08:00:00Z' }),
    batch('b-3', 'bean-eth', { openDate: '2026-10-09T08:00:00Z' }),
    batch('b-2', 'bean-mex', { openDate: '2026-10-05T08:00:00Z' }),
  ], beans, spiegel(), JETZT)
  assert.deepEqual(zeilen.map((zeile) => zeile.decaidBatchId), ['b-3', 'b-2', 'b-1'])
  assert.equal(zeilen[0].geoeffnetAm.toISOString(), '2026-10-09T08:00:00.000Z')
})

test('a row carries coffee, roaster, the mapped default and alternatives (R-S3)', () => {
  const [zeile] = kachelZeilen([batch('b-open', 'bean-mex')], beans, spiegel(), JETZT)
  assert.equal(zeile.decaidBeanId, 'bean-mex')
  assert.equal(zeile.kaffee, 'El Mexicano')
  assert.equal(zeile.roester, 'Rösterei A')
  assert.deepEqual(zeile.default, { titel: 'El Mexicano Adaptive', dosis_g: 18, ertrag_g: 36 })
  assert.deepEqual(zeile.alternativen, [{ titel: 'LRv3', dosis_g: 18, ertrag_g: 40.5 }], 'the default is not repeated as an alternative')
})

test('missing mirror -> rows without default; bean without mirror entry -> default null', () => {
  const ohneSpiegel = kachelZeilen([batch('b-open', 'bean-mex')], beans, undefined, JETZT)
  assert.equal(ohneSpiegel.length, 1)
  assert.equal(ohneSpiegel[0].default, null)
  assert.deepEqual(ohneSpiegel[0].alternativen, [])
  assert.equal(ohneSpiegel[0].optionen, null)
  const [ohneEintrag] = kachelZeilen([batch('b-eth', 'bean-eth')], beans, spiegel(), JETZT)
  assert.equal(ohneEintrag.default, null)
  assert.equal(ohneEintrag.optionen, null)
})

test('a broken mirror never crashes and degrades to no default', () => {
  const kaputt = [null, 'text', 42, {}, { kaffees: null }, { kaffees: { 'bean-mex': null } }, { kaffees: { 'bean-mex': { default: { dosis_g: 18 }, alternativen: 'x', optionen: { optionen: 'x' } } } }]
  for (const roh of kaputt) {
    const [zeile] = kachelZeilen([batch('b-open', 'bean-mex')], beans, roh as unknown as ProfilSpiegel, JETZT)
    assert.equal(zeile.default, null, JSON.stringify(roh))
    assert.deepEqual(zeile.alternativen, [])
    assert.equal(zeile.optionen, null)
  }
})

test('dose and yield parse numbers and numeric strings; anything else becomes null', () => {
  assert.equal(zahlOderNull(18), 18)
  assert.equal(zahlOderNull('18.50'), 18.5)
  assert.equal(zahlOderNull(' 36 '), 36)
  for (const wert of [null, undefined, '', 'abc', '18,5', Number.NaN, Number.POSITIVE_INFINITY, {}, true]) assert.equal(zahlOderNull(wert), null, String(wert))
  const roh = spiegel()
  roh.kaffees['bean-mex'].default = { profil_titel: 'X', dosis_g: null, ertrag_g: 'kaputt' }
  const [zeile] = kachelZeilen([batch('b-open', 'bean-mex')], beans, roh, JETZT)
  assert.deepEqual(zeile.default, { titel: 'X', dosis_g: null, ertrag_g: null })
})

test('options keep their 1-based position as option number, null confidence stays null (T1-E9, R-S8)', () => {
  const [zeile] = kachelZeilen([batch('b-open', 'bean-mex')], beans, spiegel(), JETZT)
  assert.ok(zeile.optionen)
  assert.equal(zeile.optionen.analyseId, 77)
  assert.deepEqual(zeile.optionen.optionen.map((option) => [option.nr, option.titelKurz, option.konfidenz]), [[1, 'Temp +2 °C', 0.62], [2, 'LRv3 testen', null]])
  assert.deepEqual(zeile.optionen.optionen[0].erwartung, { zeit_s: 31, geschmack: 'süßer', ey: 20.1 })
  assert.equal(zeile.optionen.optionen[1].erwartung, null)
  assert.equal(zeile.optionen.optionen[0].profilTitel, 'El Mexicano Adaptive')
})

test('option number: own nr wins, otherwise the position; unusable options are skipped without renumbering', () => {
  assert.equal(optionNr({ nr: 5 }, 0), 5)
  assert.equal(optionNr({ nr: 0 }, 0), null)
  assert.equal(optionNr({ nr: '2' }, 3), 2)
  assert.equal(optionNr({}, 2), 3)
  const roh = spiegel()
  roh.kaffees['bean-mex'].optionen = { analyse_id: 9, optionen: [null, { titel_kurz: '' }, { art: 'profil_aenderung', titel_kurz: 'Bloom kürzer', konfidenz: 1.7 }] } as never
  const [zeile] = kachelZeilen([batch('b-open', 'bean-mex')], beans, roh, JETZT)
  assert.deepEqual(zeile.optionen?.optionen.map((option) => [option.nr, option.titelKurz, option.konfidenz]), [[3, 'Bloom kürzer', null]])
})

test('options without analyse_id or without a usable option are no options', () => {
  const roh = spiegel()
  roh.kaffees['bean-mex'].optionen = { optionen: [{ titel_kurz: 'A' }] } as never
  assert.equal(kachelZeilen([batch('b-open', 'bean-mex')], beans, roh, JETZT)[0].optionen, null)
  roh.kaffees['bean-mex'].optionen = { analyse_id: 3, optionen: [] }
  assert.equal(kachelZeilen([batch('b-open', 'bean-mex')], beans, roh, JETZT)[0].optionen, null)
})

test('mirror normalisation keeps the Claude flags strictly boolean', () => {
  assert.equal(spiegelNormalisieren(undefined), undefined)
  assert.equal(spiegelNormalisieren('x'), undefined)
  assert.deepEqual(spiegelNormalisieren({ claude: { pausiert: 'ja', warnung: true } })?.claude, { pausiert: false, warnung: true })
  assert.deepEqual(spiegelNormalisieren({})?.kaffees, {})
})

// -- kaffeeSyncApi ------------------------------------------------------------------------------

type Aufruf = { url: string; method?: string; body: unknown }
const fetchMit = (antwort: () => Response | Promise<Response>) => {
  const aufrufe: Aufruf[] = []
  const fake = async (input: string | URL | Request, init?: RequestInit) => {
    aufrufe.push({ url: String(input), method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return antwort()
  }
  return { aufrufe, fake }
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

test('the plugin 404 "profil nicht gefunden" maps to {ok:false, fehler} instead of a throw', async (t) => {
  const { aufrufe, fake } = fetchMit(() => json(404, { fehler: 'profil nicht gefunden', profil_titel: 'LRv3' }))
  t.mock.method(globalThis, 'fetch', fake)
  const ergebnis = await kaffeeSyncApi.kachelWaehlen('b-open', 'LRv3')
  assert.equal(ergebnis.ok, false)
  assert.equal(ergebnis.ok === false && ergebnis.fehler, 'profil nicht gefunden')
  assert.equal(ergebnis.status, 404)
  assert.deepEqual(ergebnis.daten, { fehler: 'profil nicht gefunden', profil_titel: 'LRv3' })
  assert.equal(aufrufe.length, 1)
  assert.equal(aufrufe[0].method, 'POST')
  assert.match(aufrufe[0].url, new RegExp(`/plugins/${KAFFEE_SYNC_PLUGIN_ID.replace('.', '\\.')}/kachel-waehlen$`))
  assert.deepEqual(aufrufe[0].body, { decaid_batch_id: 'b-open', profil_titel: 'LRv3' })
})

test('kachel-waehlen without a title sends only the batch id; 200 is ok with the plugin data', async (t) => {
  const { aufrufe, fake } = fetchMit(() => json(200, { ok: true, profil_titel: 'El Mexicano Adaptive', decaid_profil_id: 'p-1' }))
  t.mock.method(globalThis, 'fetch', fake)
  const ergebnis = await kaffeeSyncApi.kachelWaehlen('b-open')
  assert.deepEqual(aufrufe[0].body, { decaid_batch_id: 'b-open' })
  assert.equal(ergebnis.ok, true)
  assert.equal(ergebnis.ok && ergebnis.eingereiht, false)
  assert.equal(ergebnis.daten?.profil_titel, 'El Mexicano Adaptive')
})

test('als-standard, option-anwenden, profil-gespeichert, neue-sorte post their contract bodies', async (t) => {
  const { aufrufe, fake } = fetchMit(() => json(202, { eingereiht: true, id: 'a-1' }))
  t.mock.method(globalThis, 'fetch', fake)
  const standard = await kaffeeSyncApi.alsStandard('bean-mex', 'LRv3', 'schmeckt')
  assert.equal(standard.ok && standard.eingereiht, true)
  await kaffeeSyncApi.alsStandard('bean-mex', 'LRv3')
  await kaffeeSyncApi.optionAnwenden(77, 2)
  await kaffeeSyncApi.profilGespeichert({ decaid_profil_id_alt: 'p-1', decaid_profil_id_neu: 'p-9', profil_vorher: { title: 'Alt' }, profil_nachher: { title: 'Neu' } })
  await kaffeeSyncApi.neueSorte({ decaid_bean_id: 'bean-mex', profil_titel: 'Neu', decaid_profil_id: 'p-9', dosis_g: 18, ertrag_g: 36, profil_nachher: { title: 'Neu' } })
  assert.deepEqual(aufrufe.map((aufruf) => aufruf.url.split('/').pop()), ['als-standard', 'als-standard', 'option-anwenden', 'profil-gespeichert', 'neue-sorte'])
  assert.deepEqual(aufrufe[0].body, { decaid_bean_id: 'bean-mex', profil_titel: 'LRv3', grund: 'schmeckt' })
  assert.deepEqual(aufrufe[1].body, { decaid_bean_id: 'bean-mex', profil_titel: 'LRv3' })
  assert.deepEqual(aufrufe[2].body, { analyse_id: 77, option_nr: 2 })
  assert.deepEqual(aufrufe[3].body, { decaid_profil_id_alt: 'p-1', decaid_profil_id_neu: 'p-9', profil_vorher: { title: 'Alt' }, profil_nachher: { title: 'Neu' } })
})

test('503 "ausgang voll" and 409 codes come back as fehler (T1-E23, T1-E12)', async (t) => {
  let antwort = json(503, { fehler: 'ausgang voll' })
  t.mock.method(globalThis, 'fetch', async () => antwort)
  const voll = await kaffeeSyncApi.alsStandard('bean-mex', 'LRv3')
  assert.equal(voll.ok === false && voll.fehler, SYNC_FEHLER.ausgangVoll)
  antwort = json(409, { fehler: 'option bereits angewandt' })
  const doppelt = await kaffeeSyncApi.optionAnwenden(77, 1)
  assert.equal(doppelt.ok === false && doppelt.fehler, SYNC_FEHLER.optionBereitsAngewandt)
})

test('network failure, non-JSON error bodies and errors without fehler never throw', async (t) => {
  const netz = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch') })
  const offline = await kaffeeSyncApi.kachelWaehlen('b-open')
  assert.deepEqual({ ok: offline.ok, status: offline.status, fehler: offline.ok === false && offline.fehler }, { ok: false, status: null, fehler: SYNC_FEHLER.netz })
  netz.mock.restore()
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>502</html>', { status: 502 }))
  const html = await kaffeeSyncApi.kachelWaehlen('b-open')
  assert.deepEqual({ ok: html.ok, status: html.status, fehler: html.ok === false && html.fehler }, { ok: false, status: 502, fehler: 'http 502' })
})

test('a 404 using message/error (Decaid itself, e.g. plugin not loaded) still yields a readable fehler', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => json(404, { message: 'Plugin not found' }))
  const ergebnis = await kaffeeSyncApi.kachelWaehlen('b-open')
  assert.equal(ergebnis.ok === false && ergebnis.fehler, 'Plugin not found')
})

test('a 2xx answer with an empty body is still a success (the tablet already acted)', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 200 }))
  const ergebnis = await kaffeeSyncApi.optionAnwenden(77, 1)
  assert.equal(ergebnis.ok, true)
  assert.deepEqual(ergebnis.daten, {})
})

test('S-4: only missing nr falls back to position; invalid explicit nr is omitted without shifting', () => {
  assert.equal(optionNr({ nr: undefined }, 4), 5)
  assert.equal(optionNr({ nr: ' 2 ' }, 0), 2)
  for (const nr of [null, 0, '0', -1, 1.5, '1.5', '', 'bad', true, NaN, Infinity]) {
    assert.equal(optionNr({ nr }, 3), null, String(nr))
  }
  const roh = spiegel()
  roh.kaffees['bean-mex'].optionen = { analyse_id: 9, optionen: [
    { nr: '3', art: 'workflow', titel_kurz: 'Own 3' },
    { nr: null, art: 'workflow', titel_kurz: 'Invalid' },
    { nr: 0, art: 'workflow', titel_kurz: 'Invalid zero' },
    { art: 'workflow', titel_kurz: 'Position 4' },
    { nr: '2', art: 'workflow', titel_kurz: 'Own 2' },
  ] } as unknown as NonNullable<typeof roh.kaffees[string]['optionen']>
  const [row] = kachelZeilen([batch('b-open', 'bean-mex')], beans, roh, JETZT)
  assert.deepEqual(row.optionen?.optionen.map((o) => [o.nr, o.titelKurz]), [[3, 'Own 3'], [4, 'Position 4'], [2, 'Own 2']])
})

test('S-6: only plugin-supported option kinds are offered; filtering preserves position, repeat needs no service title', () => {
  const roh = spiegel()
  roh.kaffees['bean-mex'].optionen = { analyse_id: 6, optionen: [
    { art: 'future_kind', titel_kurz: 'Unsupported' },
    { titel_kurz: 'No kind' },
    { art: 'profil_aenderung', titel_kurz: 'Change' },
    { art: 'profilwechsel', titel_kurz: 'Switch' },
    { art: 'workflow', titel_kurz: 'Workflow' },
    { art: 'wiederholen', aenderungen: [] },
    { art: 'workflow', titel_kurz: '' },
    { art: ['workflow'], titel_kurz: 'Array kind' },
    { art: { toString: 7 }, titel_kurz: 'Object kind' },
    { art: true, titel_kurz: 'Boolean kind' },
  ] } as unknown as NonNullable<typeof roh.kaffees[string]['optionen']>
  const [row] = kachelZeilen([batch('b-open', 'bean-mex')], beans, roh, JETZT)
  assert.deepEqual(row.optionen?.optionen.map((o) => [o.nr, o.art]), [[3, 'profil_aenderung'], [4, 'profilwechsel'], [5, 'workflow'], [6, 'wiederholen']])
})

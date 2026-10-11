import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import postcss from 'postcss'
import * as actions from '../src/features/kaffeeKachel/kaffeeKachelActions.ts'
import { kachelZeilen } from '../src/features/kaffeeKachel/kaffeeKachelData.ts'
import type { ProfilSpiegel } from '../src/features/kaffeeKachel/kaffeeKachelData.ts'
import { kaffeeSyncApi, SYNC_FEHLER } from '../src/features/kaffeeKachel/kaffeeSyncApi.ts'
import { loadLanguage, setActiveLanguage, t } from '../src/i18n/index.ts'

const row = (optionen: unknown[] = []) => kachelZeilen(
  [{ id: 'batch-7', beanId: 'bean-7', openDate: '2026-10-01T08:00:00Z' }],
  [{ id: 'bean-7', name: 'Coffee' }],
  { kaffees: { 'bean-7': {
    default: { profil_titel: 'Default' }, alternativen: [{ profil_titel: 'Alternative' }],
    optionen: { analyse_id: 'analysis-16', optionen },
  } } } as unknown as ProfilSpiegel,
  new Date('2026-10-11T12:00:00Z'),
)[0]
const repeat = { art: 'wiederholen', aenderungen: [], begruendung: 'Streuung bei gleichen Einstellungen', konfidenz: null }
const response = (status: number, daten: unknown) => new Response(JSON.stringify(daten), { status })

test('E16: mirror repeat has its own display key, full reason and no change list; unsupported kinds are omitted', async () => {
  const zeile = row([repeat, { art: 'workflow', titel_kurz: 'Supported advice' }, { art: 'future_kind', titel_kurz: 'Future advice' }, { art: 'future_kind' }, null])
  assert.equal(zeile.optionen?.optionen.length, 2)
  const option = zeile.optionen!.optionen[0]
  assert.equal(option.nr, 1)
  assert.equal(option.art, 'wiederholen')
  assert.equal(option.begruendung, repeat.begruendung)
  await loadLanguage('de')
  try {
    for (const language of ['de', 'en'] as const) {
      setActiveLanguage(language)
      const anzeige = actions.optionAnzeige(option)
      assert.equal(anzeige.titelKey, 'kaffeeKachel.option.wiederholen')
      assert.equal(anzeige.titel, language === 'de' ? 'Gleich lassen, Vorbereitung prüfen und wiederholen' : 'Keep settings, check puck prep and repeat')
      assert.equal(anzeige.begruendung, repeat.begruendung)
      assert.equal('aenderungen' in anzeige, false)
      assert.deepEqual(actions.optionDetails(option), [])
      assert.equal(actions.optionAnzeige(zeile.optionen!.optionen[1]).titel, 'Supported advice')
      assert.equal(zeile.optionen!.optionen[1].nr, 2)
    }
    assert.equal(actions.optionAnzeige(zeile.optionen!.optionen[1]).titelKey, null)
    assert.deepEqual(actions.optionDetails({ ...option, konfidenz: 0.7 }), ['70% confident'])
  } finally { setActiveLanguage('en') }
})

test('E16: repeat with own nr posts option-anwenden and hides analysis on 200 and 202', async (context) => {
  const zeile = row([{ ...repeat, nr: 8, titel_kurz: 'Service title' }])
  for (const status of [200, 202]) {
    const calls: { endpoint: string; body: unknown }[] = []
    const mock = context.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ endpoint: String(input).split('/').pop()!, body: JSON.parse(String(init?.body)) })
      return response(status, status === 202 ? { eingereiht: true } : { ok: true })
    })
    const result = await actions.optionWaehlen(kaffeeSyncApi, zeile, zeile.optionen!.optionen[0])
    assert.deepEqual(calls, [{ endpoint: 'option-anwenden', body: { analyse_id: 'analysis-16', option_nr: 8 } }])
    assert.equal(result.ausblenden, 'analysis-16')
    assert.equal(result.meldung.key, 'kaffeeKachel.meldung.wiederholen')
    assert.equal(actions.meldungText(result.meldung), 'Noted – repeat as is')
    assert.equal(actions.sichtbareOptionen(zeile, new Set([result.ausblenden!])), null)
    mock.mock.restore()
  }
})

test('B4: selecting default in profile menu omits profil_titel, alternatives send it', async (context) => {
  const calls: unknown[] = []
  context.mock.method(globalThis, 'fetch', async (_input: string | URL | Request, init?: RequestInit) => {
    calls.push(JSON.parse(String(init?.body)))
    return response(200, { ok: true })
  })
  const zeile = row()
  await actions.profilWaehlen(kaffeeSyncApi, zeile, zeile.default!.titel)
  await actions.profilWaehlen(kaffeeSyncApi, zeile, zeile.alternativen[0].titel)
  assert.deepEqual(calls, [{ decaid_batch_id: 'batch-7' }, { decaid_batch_id: 'batch-7', profil_titel: 'Alternative' }])
})

test('B3: missing, empty and whitespace-only success titles use a complete translated confirmation', async (context) => {
  await loadLanguage('de')
  const zeile = { ...row(), default: null }
  try {
    for (const language of ['de', 'en'] as const) {
      setActiveLanguage(language)
      for (const profil_titel of [undefined, '', '   ']) {
        const mock = context.mock.method(globalThis, 'fetch', async () => response(200, { profil_titel }))
        const result = await actions.chargeWaehlen(kaffeeSyncApi, zeile)
        assert.equal(result.meldung.key, 'kaffeeKachel.meldung.gewaehltOhneTitel')
        assert.equal(actions.meldungText(result.meldung), language === 'de' ? 'Kaffee ist eingestellt' : 'Coffee is set')
        mock.mock.restore()
      }
    }
  } finally { setActiveLanguage('en') }
})

test('B1: pill title and aria-label name each warning in German and English, open and closed', async () => {
  await loadLanguage('de')
  try {
    for (const language of ['de', 'en'] as const) {
      setActiveLanguage(language)
      for (const offen of [false, true]) {
        for (const claude of [{ pausiert: true, warnung: false }, { pausiert: false, warnung: true }, { pausiert: true, warnung: true }, { pausiert: false, warnung: false }]) {
          const attrs = actions.pillAttribute(offen, claude)
          const expected = [t(offen ? 'kaffeeKachel.close' : 'kaffeeKachel.open'), ...actions.bannerKeys(claude).map(key => t(key))].join(' · ')
          assert.equal(attrs['aria-label'], expected)
          assert.equal(attrs.title, expected)
        }
      }
    }
  } finally { setActiveLanguage('en') }
})

test('B2: all tile actions translate all known plugin errors and never display raw fallbacks', async (context) => {
  await loadLanguage('de')
  const cases = [
    ['profil nicht gefunden', 'kaffeeKachel.meldung.profilNichtGefunden'],
    ['kaffee ohne profil', 'kaffeeKachel.meldung.kaffeeOhneProfil'],
    ['option veraltet', 'kaffeeKachel.meldung.optionVeraltet'],
    ['option bereits angewandt', 'kaffeeKachel.meldung.optionBereitsAngewandt'],
    ['option unbekannt', 'kaffeeKachel.meldung.optionUnbekannt'],
    ['laeuft', 'kaffeeKachel.meldung.laeuft'],
    ['ausgang voll', 'kaffeeKachel.meldung.ausgangVoll'],
    ['speicher noch nicht gelesen', 'kaffeeKachel.meldung.speicherNochNichtGelesen'],
    ['netzfehler', 'kaffeeKachel.meldung.netz'],
    ['charge unbekannt', 'kaffeeKachel.bereit.chargeUnbekannt'],
    ['charge nicht gefunden', 'kaffeeKachel.bereit.chargeUnbekannt'],
    ['bohne nicht gefunden', 'kaffeeKachel.meldung.bohneNichtGefunden'],
    ['art ungueltig', 'kaffeeKachel.meldung.optionUnbekannt'],
    ['analyse laeuft', 'kaffeeKachel.bereit.analyseLaeuft'],
    ['schon geoeffnet', 'kaffeeKachel.bereit.schonGeoeffnet'],
    ['dienst nicht erreichbar', 'kaffeeKachel.bereit.dienstNichtErreichbar'],
    ['http 502', 'kaffeeKachel.meldung.fehler'],
    ['Plugin not found', 'kaffeeKachel.meldung.fehler'],
    ['Decaid /beans returned 500', 'kaffeeKachel.meldung.fehler'],
    ['future error', 'kaffeeKachel.meldung.fehler'],
  ] as const
  const zeile = row([{ ...repeat, titel_kurz: 'Repeat' }])
  const taps = [
    () => actions.chargeWaehlen(kaffeeSyncApi, zeile),
    () => actions.profilWaehlen(kaffeeSyncApi, zeile, 'Alternative'),
    () => actions.standardSetzen(kaffeeSyncApi, zeile, 'Alternative'),
    () => actions.optionWaehlen(kaffeeSyncApi, zeile, zeile.optionen!.optionen[0]),
  ]
  context.mock.method(console, 'warn', () => {})
  try {
    for (const language of ['de', 'en'] as const) {
      setActiveLanguage(language)
      for (const [raw, key] of cases) {
        const mock = context.mock.method(globalThis, 'fetch', async () => response(503, { fehler: raw }))
        for (const tap of taps) {
          const result = await tap()
          assert.equal(result.meldung.key, key, `${language}: ${raw}`)
          assert.equal(actions.meldungText(result.meldung), t(key))
          assert.equal('detail' in result.meldung, false)
        }
        mock.mock.restore()
      }
      assert.equal(cases.filter(([raw]) => Object.values(SYNC_FEHLER).some(code => code === raw)).length, Object.keys(SYNC_FEHLER).length)
    }
  } finally { setActiveLanguage('en') }
})

test('B2: Decaid loading failure becomes a translated hint without English service detail', async (context) => {
  await loadLanguage('de')
  context.mock.method(console, 'warn', () => {})
  try {
    for (const language of ['de', 'en'] as const) {
      setActiveLanguage(language)
      const hint = actions.meldungText(actions.ladefehlerMeldung(new Error('Decaid /beans returned 500')))
      assert.equal(hint, language === 'de' ? 'Kaffees konnten nicht geladen werden. Bitte Verbindung prüfen und erneut versuchen.' : 'Could not load coffees. Please check your connection and try again.')
      assert.doesNotMatch(hint, /Decaid|500|returned/)
    }
  } finally { setActiveLanguage('en') }
})

test('E16-M1: production CSS clamps the first option span to two lines for WebView 91', () => {
  const css = postcss.parse(readFileSync(new URL('../src/features/kaffeeKachel/kaffeeKachel.css', import.meta.url), 'utf8'))
  const declarations = new Map<string, string>()
  css.walkRules('.kaffee-kachel__option span:first-of-type', (rule) => {
    rule.walkDecls((decl) => { declarations.set(decl.prop, decl.value) })
  })
  assert.equal(declarations.get('display'), '-webkit-box')
  assert.equal(declarations.get('-webkit-line-clamp'), '2')
  assert.equal(declarations.get('-webkit-box-orient'), 'vertical')
  assert.equal(declarations.get('overflow'), 'hidden')
})

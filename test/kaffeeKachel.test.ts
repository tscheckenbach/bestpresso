// The project's node:test runner has no DOM renderer (see newCoffeeWizard.source.test.ts), so the tile's
// behaviour is tested through its handler logic in kaffeeKachelActions.ts plus source-level checks of the
// component and its mount point.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  AKTUALISIERUNG_MS, ausblendenBereinigen, automatischAktualisieren, bannerKeys, chargeWaehlen, dosisErtragText, kachelLaden, meldungText,
  optionDetails, optionWaehlen, profilWaehlen, sichtbareOptionen, standardSetzen, type AktualisierungsUmgebung,
} from '../src/features/kaffeeKachel/kaffeeKachelActions.ts'
import type { KachelOption, KachelZeile } from '../src/features/kaffeeKachel/kaffeeKachelData.ts'
import type { KaffeeSyncApi, SyncErgebnis } from '../src/features/kaffeeKachel/kaffeeSyncApi.ts'
import { de } from '../src/i18n/de/index.ts'
import { en } from '../src/i18n/en/index.ts'

const option = (nr: number, extra: Partial<KachelOption> = {}): KachelOption => ({ nr, art: 'profil_aenderung', titelKurz: `Option ${nr}`, begruendung: null, konfidenz: 0.62, erwartung: null, profilTitel: 'El Mexicano Adaptive', ...extra })

const zeile = (extra: Partial<KachelZeile> = {}): KachelZeile => ({
  decaidBatchId: 'batch-7',
  decaidBeanId: 'bean-mex',
  kaffee: 'El Mexicano',
  roester: 'Rösterei A',
  geoeffnetAm: new Date('2026-10-01T08:00:00Z'),
  default: { titel: 'El Mexicano Adaptive', dosis_g: 18, ertrag_g: 36 },
  alternativen: [{ titel: 'LRv3', dosis_g: 18, ertrag_g: 40 }],
  optionen: { analyseId: 77, erstelltAt: null, optionen: [option(1), option(2, { titelKurz: 'Bloom kürzer', konfidenz: null })] },
  ...extra,
})

type Aufruf = [string, ...unknown[]]
const fakeApi = (antwort: SyncErgebnis) => {
  const aufrufe: Aufruf[] = []
  const api: KaffeeSyncApi = {
    kachelWaehlen: async (batch, title) => { aufrufe.push(title === undefined ? ['kachel-waehlen', batch] : ['kachel-waehlen', batch, title]); return antwort },
    alsStandard: async (...args) => { aufrufe.push(['als-standard', ...args]); return antwort },
    optionAnwenden: async (analyse, option) => { aufrufe.push(['option-anwenden', analyse, option]); return antwort },
    profilGespeichert: async (...args) => { aufrufe.push(['profil-gespeichert', ...args]); return antwort },
    neueSorte: async (...args) => { aufrufe.push(['neue-sorte', ...args]); return antwort },
    chargeOeffnen: async (...args) => { aufrufe.push(['charge-oeffnen', ...args]); return antwort },
    oeffnenStatus: async (...args) => { aufrufe.push(['oeffnen-status', ...args]); return antwort },
  }
  return { api, aufrufe }
}
const ok = (daten: Record<string, unknown> = {}): SyncErgebnis => ({ ok: true, status: 200, eingereiht: false, daten })
const eingereiht: SyncErgebnis = { ok: true, status: 202, eingereiht: true, daten: { eingereiht: true, id: 'a-1' } }
const fehler = (status: number | null, text: string): SyncErgebnis => ({ ok: false, status, fehler: text })

test('tapping a row calls kachel-waehlen with that batch id and no title, success confirms the set profile', async () => {
  const { api, aufrufe } = fakeApi(ok({ ok: true, profil_titel: 'El Mexicano Adaptive', decaid_profil_id: 'p-1' }))
  const ergebnis = await chargeWaehlen(api, zeile())
  assert.deepEqual(aufrufe, [['kachel-waehlen', 'batch-7']])
  assert.equal(ergebnis.meldung.ton, 'erfolg')
  assert.equal(ergebnis.meldung.key, 'kaffeeKachel.meldung.gewaehlt')
  assert.equal(meldungText(ergebnis.meldung), 'El Mexicano Adaptive is set')
  assert.equal(ergebnis.ausblenden, undefined)
})

test('choosing an alternative calls kachel-waehlen with batch id and title', async () => {
  const { api, aufrufe } = fakeApi(ok({ ok: true, profil_titel: 'LRv3' }))
  const ergebnis = await profilWaehlen(api, zeile(), 'LRv3')
  assert.deepEqual(aufrufe, [['kachel-waehlen', 'batch-7', 'LRv3']])
  assert.equal(meldungText(ergebnis.meldung), 'LRv3 is set')
})

test('"★ als Standard" calls als-standard with bean id and title', async () => {
  const { api, aufrufe } = fakeApi(ok({ ok: true }))
  const ergebnis = await standardSetzen(api, zeile(), 'LRv3')
  assert.deepEqual(aufrufe, [['als-standard', 'bean-mex', 'LRv3']])
  assert.equal(ergebnis.meldung.key, 'kaffeeKachel.meldung.standardGesetzt')
  assert.equal(meldungText(ergebnis.meldung), 'LRv3 is now the default')
})

test('an option calls option-anwenden with analysis id and option number and hides the analysis (T1-E12)', async () => {
  const { api, aufrufe } = fakeApi(ok())
  const ergebnis = await optionWaehlen(api, zeile(), option(2, { titelKurz: 'Bloom kürzer' }))
  assert.deepEqual(aufrufe, [['kachel-waehlen', 'batch-7'], ['option-anwenden', 77, 2]])
  assert.equal(ergebnis.meldung.key, 'kaffeeKachel.meldung.optionAngewandt')
  assert.equal(ergebnis.ausblenden, '77')
})

test('plugin answers map to the right hints (spec wording in German)', async () => {
  const faelle: [SyncErgebnis, (api: KaffeeSyncApi) => Promise<{ meldung: { key: string; ton: string } }>, string, string][] = [
    [fehler(404, 'profil nicht gefunden'), (api) => chargeWaehlen(api, zeile()), 'kaffeeKachel.meldung.profilNichtGefunden', 'hinweis'],
    [fehler(404, 'kaffee ohne profil'), (api) => chargeWaehlen(api, zeile()), 'kaffeeKachel.meldung.kaffeeOhneProfil', 'hinweis'],
    [eingereiht, (api) => standardSetzen(api, zeile(), 'LRv3'), 'kaffeeKachel.meldung.vorgemerkt', 'hinweis'],
    [eingereiht, (api) => chargeWaehlen(api, zeile()), 'kaffeeKachel.meldung.vorgemerkt', 'hinweis'],
    [fehler(503, 'ausgang voll'), (api) => standardSetzen(api, zeile(), 'LRv3'), 'kaffeeKachel.meldung.ausgangVoll', 'fehler'],
    [fehler(409, 'option veraltet'), (api) => optionWaehlen(api, zeile(), option(1)), 'kaffeeKachel.meldung.optionVeraltet', 'hinweis'],
    [fehler(404, 'option unbekannt'), (api) => optionWaehlen(api, zeile(), option(1)), 'kaffeeKachel.meldung.optionUnbekannt', 'hinweis'],
    [fehler(409, 'laeuft'), (api) => optionWaehlen(api, zeile(), option(1)), 'kaffeeKachel.meldung.laeuft', 'hinweis'],
    [fehler(null, 'netzfehler'), (api) => chargeWaehlen(api, zeile()), 'kaffeeKachel.meldung.netz', 'fehler'],
    [fehler(500, 'irgendwas'), (api) => optionWaehlen(api, zeile(), option(1)), 'kaffeeKachel.meldung.fehler', 'fehler'],
  ]
  for (const [antwort, aktion, key, ton] of faelle) {
    const { meldung } = await aktion(fakeApi(antwort).api)
    assert.deepEqual({ key: meldung.key, ton: meldung.ton }, { key, ton }, JSON.stringify(antwort))
  }
  assert.equal(de['kaffeeKachel.meldung.profilNichtGefunden'], 'Profil nicht auf dem Tablet')
  assert.equal(de['kaffeeKachel.meldung.optionVeraltet'], 'Profil hat sich geändert, neu vorschlagen')
  assert.equal(de['kaffeeKachel.alsStandard'], '★ als Standard')
})

test('unknown plugin errors show a generic translated hint', async () => {
  const { meldung } = await chargeWaehlen(fakeApi(fehler(500, 'decaid kaputt')).api, zeile())
  assert.equal(meldungText(meldung), 'Could not complete the action. Please try again later.')
})

test('409 "option bereits angewandt" gives a hint and hides the analysis until the mirror drops it (R-S5)', async () => {
  const { api } = fakeApi(fehler(409, 'option bereits angewandt'))
  api.kachelWaehlen = async () => ok()
  const ergebnis = await optionWaehlen(api, zeile(), option(1))
  assert.equal(ergebnis.meldung.key, 'kaffeeKachel.meldung.optionBereitsAngewandt')
  assert.equal(ergebnis.ausblenden, '77')
  const ausgeblendet = new Set([ergebnis.ausblenden])
  assert.equal(sichtbareOptionen(zeile(), ausgeblendet), null)
  assert.ok(sichtbareOptionen(zeile({ optionen: { analyseId: 78, erstelltAt: null, optionen: [option(1)] } }), ausgeblendet))
  assert.deepEqual([...ausblendenBereinigen(ausgeblendet, [zeile()])], ['77'], 'still mirrored -> stays hidden')
  assert.deepEqual([...ausblendenBereinigen(ausgeblendet, [zeile({ optionen: { analyseId: 78, erstelltAt: null, optionen: [option(1)] } })])], [], 'mirror moved on -> forgotten')
  assert.deepEqual([...ausblendenBereinigen(ausgeblendet, [zeile({ optionen: null })])], [])
})

test('banners: pausiert -> "Claude pausiert", warnung -> "Claude-Guthaben niedrig"', () => {
  assert.deepEqual(bannerKeys({ pausiert: true, warnung: false }), ['kaffeeKachel.banner.pausiert'])
  assert.deepEqual(bannerKeys({ pausiert: false, warnung: true }), ['kaffeeKachel.banner.warnung'])
  assert.deepEqual(bannerKeys({ pausiert: true, warnung: true }), ['kaffeeKachel.banner.pausiert', 'kaffeeKachel.banner.warnung'])
  assert.deepEqual(bannerKeys({ pausiert: false, warnung: false }), [])
  assert.deepEqual(bannerKeys(undefined), [])
  assert.equal(de['kaffeeKachel.banner.pausiert'], 'Claude pausiert')
  assert.equal(de['kaffeeKachel.banner.warnung'], 'Claude-Guthaben niedrig')
})

test('option details show confidence in percent only when known, plus the expected effect', () => {
  assert.deepEqual(optionDetails(option(1, { konfidenz: 0.62, erwartung: { zeit_s: 31, geschmack: 'süßer', ey: 20.1 } })), ['62% confident', '≈ 31 s', 'EY 20.1%', 'süßer'])
  assert.deepEqual(optionDetails(option(1, { konfidenz: null, erwartung: null })), [])
  assert.deepEqual(optionDetails(option(1, { konfidenz: 0, erwartung: { zeit_s: null, geschmack: null, ey: 19 } })), ['0% confident', 'EY 19%'])
})

test('dose → yield text tolerates missing values', () => {
  assert.equal(dosisErtragText({ titel: 'X', dosis_g: 18, ertrag_g: 36.5 }), '18 g → 36.5 g')
  assert.equal(dosisErtragText({ titel: 'X', dosis_g: null, ertrag_g: 36 }), '– → 36 g')
  assert.equal(dosisErtragText({ titel: 'X', dosis_g: null, ertrag_g: null }), null)
  assert.equal(dosisErtragText(null), null)
})

test('loading reads batches, beans and the mirror key "profile"; a failing mirror still gives rows', async () => {
  const gelesen: string[] = []
  const quellen = {
    listBeanBatches: async () => { gelesen.push('batches'); return [{ id: 'batch-7', beanId: 'bean-mex', openDate: '2026-10-01T08:00:00Z' }] },
    listBeans: async () => { gelesen.push('beans'); return [{ id: 'bean-mex', roaster: 'R', name: 'El Mexicano' }] },
    leseSpiegel: async (key: string) => { gelesen.push(`store:${key}`); throw new Error('store down') },
  }
  const stand = await kachelLaden(quellen, new Date('2026-10-11T12:00:00Z'))
  assert.deepEqual(gelesen.sort(), ['batches', 'beans', 'store:profile'])
  assert.equal(stand.zeilen.length, 1)
  assert.equal(stand.zeilen[0].default, null)
  assert.deepEqual(stand.claude, { pausiert: false, warnung: false })
  assert.equal(stand.spiegelGelesen, false, 'a failed mirror read is reported so hidden analyses are kept')
  const mitSpiegel = await kachelLaden({ ...quellen, leseSpiegel: async () => ({ claude: { pausiert: true, warnung: false }, kaffees: { 'bean-mex': { default: { profil_titel: 'LRv3' } } } }) }, new Date('2026-10-11T12:00:00Z'))
  assert.equal(mitSpiegel.zeilen[0].default?.titel, 'LRv3')
  assert.deepEqual(mitSpiegel.claude, { pausiert: true, warnung: false })
  assert.equal(mitSpiegel.spiegelGelesen, true)
  const leer = await kachelLaden({ ...quellen, leseSpiegel: async () => undefined }, new Date('2026-10-11T12:00:00Z'))
  assert.equal(leer.spiegelGelesen, true, 'store 404 (undefined) is a successful read of "no mirror"')
  await assert.rejects(kachelLaden({ ...quellen, listBeanBatches: async () => { throw new Error('decaid down') } }, new Date()))
})

test('auto refresh runs every 60 s only while the page is visible and stops on unmount (R-S6)', () => {
  let tick: (() => void) | undefined
  let intervall: number | undefined
  let sichtbar = true
  let sichtbarkeitsListener: (() => void) | undefined
  let geloescht = false
  const umgebung: AktualisierungsUmgebung = {
    setInterval: (fn, ms) => { tick = fn; intervall = ms; return 1 },
    clearInterval: () => { geloescht = true },
    sichtbar: () => sichtbar,
    beiSichtbarkeit: (fn) => { sichtbarkeitsListener = fn; return () => { sichtbarkeitsListener = undefined } },
  }
  let geladen = 0
  const stop = automatischAktualisieren(() => { geladen += 1 }, umgebung)
  assert.equal(intervall, AKTUALISIERUNG_MS)
  assert.equal(AKTUALISIERUNG_MS, 60000)
  tick?.()
  assert.equal(geladen, 1)
  sichtbar = false
  tick?.()
  assert.equal(geladen, 1, 'hidden page: no reload')
  sichtbarkeitsListener?.()
  assert.equal(geladen, 1, 'becoming hidden does not reload')
  sichtbar = true
  sichtbarkeitsListener?.()
  assert.equal(geladen, 2, 'coming back visible catches up once')
  stop()
  assert.equal(geloescht, true)
  assert.equal(sichtbarkeitsListener, undefined)
})

test('every kaffeeKachel key exists in English and German', () => {
  const enKeys = Object.keys(en).filter((key) => key.startsWith('kaffeeKachel.')).sort()
  const deKeys = Object.keys(de).filter((key) => key.startsWith('kaffeeKachel.')).sort()
  assert.ok(enKeys.length > 10)
  assert.deepEqual(deKeys, enKeys)
})

const kachel = readFileSync(new URL('../src/features/kaffeeKachel/KaffeeKachel.tsx', import.meta.url), 'utf8')
const aktionen = readFileSync(new URL('../src/features/kaffeeKachel/kaffeeKachelActions.ts', import.meta.url), 'utf8')
const shell = readFileSync(new URL('../src/app/AppShell.tsx', import.meta.url), 'utf8')

test('Tobs: coffee uses the existing settings page menu and never a topbar pill', () => {
  const settings = readFileSync(new URL('../src/features/settings/SettingsScreen.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(shell, /KaffeeKachel/)
  assert.match(settings, /id: 'coffee', group: 'bestpresso', labelKey: 'kaffeeKachel.menuLabel'/)
  assert.match(settings, /<SidebarNavItem active=\{candidate.id === activeSection\}/)
  assert.match(settings, /onClick=\{\(\) => setActiveSection\(candidate.id\)\}><i aria-hidden="true" \/>\{candidate.label\}/)
  assert.match(settings, /coffee: <KaffeeKachel onClose=/)
  assert.doesNotMatch(kachel, /kaffee-kachel__toggle|pillAttribute/)
  assert.match(kachel, /onClick=\{onClose\}/)
})

test('the tile wires every tap to its handler, reloads after each tap and uses the auto refresh', () => {
  for (const handler of ['chargeWaehlen', 'profilWaehlen', 'standardSetzen', 'optionWaehlen']) assert.match(kachel, new RegExp(`${handler}\\(kaffeeSyncApi,`), handler)
  assert.match(kachel, /automatischAktualisieren\(/)
  assert.match(kachel, /finally \{[^}]*void laden\(\)/, 'reload after every tap')
  assert.match(kachel, /if \(neu\.spiegelGelesen\) ausblendenBereinigen\(neu\.zeilen\)/)
  assert.match(kachel, /getKaffeeStoreValue/)
  assert.match(kachel, /listBeanBatches/)
  assert.match(kachel, /listBeans/)
})

test('the skin never writes workflow or profiles for the tile and never touches the grinder setting', () => {
  for (const quelle of [kachel, aktionen]) {
    assert.doesNotMatch(quelle, /setWorkflow|createProfile|updateProfile|fetch\(|grinderSetting/)
  }
})

test('S-2: absent default and null/missing returned title mean coffee has no profile; alternatives retain missing-tablet hint', async () => {
  for (const daten of [{ profil_titel: null }, {}, undefined]) {
    const antwort: SyncErgebnis = { ok: false, status: 404, fehler: 'profil nicht gefunden', daten }
    const api = fakeApi(antwort).api
    assert.deepEqual((await chargeWaehlen(api, zeile({ default: null }))).meldung,
      { ton: 'hinweis', key: 'kaffeeKachel.meldung.kaffeeOhneProfil' })
    assert.equal((await profilWaehlen(api, zeile({ default: null }), 'LRv3')).meldung.key, 'kaffeeKachel.meldung.profilNichtGefunden')
    assert.equal((await chargeWaehlen(api, zeile())).meldung.key, 'kaffeeKachel.meldung.profilNichtGefunden')
  }
  const named = fakeApi({ ok: false, status: 404, fehler: 'profil nicht gefunden', daten: { profil_titel: 'Gone' } }).api
  assert.equal((await chargeWaehlen(named, zeile({ default: null }))).meldung.key, 'kaffeeKachel.meldung.profilNichtGefunden')
})

test('S-2: persistent no-default text uses spec wording in de and en', () => {
  assert.equal(de['kaffeeKachel.noDefault'], 'kein Profil – Alternative wählen')
  assert.equal(en['kaffeeKachel.noDefault'], 'no profile – choose an alternative')
})

for (const art of ['profil_aenderung', 'profilwechsel', 'workflow']) {
  test(`I1: ${art} selects the row and its alternative working profile before applying`, async () => {
    const { api, aufrufe } = fakeApi(ok())
    let context = { beanBatchId: 'batch-b', coffeeName: 'Coffee B', grinderSetting: '11' }
    let profile = 'Coffee B profile'
    api.kachelWaehlen = async (batch, title) => {
      aufrufe.push(['kachel-waehlen', batch, title])
      context = { ...context, beanBatchId: batch, coffeeName: 'El Mexicano' }
      profile = title ?? 'El Mexicano Adaptive'
      return ok()
    }
    api.optionAnwenden = async () => {
      assert.equal(context.beanBatchId, 'batch-7')
      assert.equal(context.coffeeName, 'El Mexicano')
      assert.equal(context.grinderSetting, '11')
      assert.equal(profile, 'LRv3')
      aufrufe.push(['option-anwenden'])
      return ok()
    }
    await optionWaehlen(api, zeile(), option(1, { art, profilTitel: 'LRv3' }))
    assert.deepEqual(aufrufe, [['kachel-waehlen', 'batch-7', 'LRv3'], ['option-anwenden']])
  })
}

for (const result of [fehler(404, 'profil nicht gefunden'), eingereiht]) {
  test(`I1: unsuccessful or queued selection does not apply or hide advice (${result.status})`, async () => {
    const { api, aufrufe } = fakeApi(result)
    const applied = await optionWaehlen(api, zeile(), option(1))
    assert.deepEqual(aufrufe, [['kachel-waehlen', 'batch-7']])
    assert.equal(applied.ausblenden, undefined)
    assert.notEqual(applied.meldung.ton, 'erfolg')
  })
}

test('I1: repeat advice never selects a batch or working profile', async () => {
  const { api, aufrufe } = fakeApi(ok())
  await optionWaehlen(api, zeile(), option(1, { art: 'wiederholen' }))
  assert.deepEqual(aufrufe, [['option-anwenden', 77, 1]])
})

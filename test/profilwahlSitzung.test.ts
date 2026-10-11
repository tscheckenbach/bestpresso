import assert from 'node:assert/strict'
import test from 'node:test'
import { kaffeeSyncApi } from '../src/features/kaffeeKachel/kaffeeSyncApi.ts'
import { optionWaehlen } from '../src/features/kaffeeKachel/kaffeeKachelActions.ts'
import { manuelleProfilwahl } from '../src/features/kaffeeKachel/manuelleProfilwahl.ts'
import type { KachelOption, KachelZeile } from '../src/features/kaffeeKachel/kaffeeKachelData.ts'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}
const settle = () => new Promise<void>(resolve => setImmediate(resolve))
const row: KachelZeile = { decaidBatchId: 'a', decaidBeanId: 'a', kaffee: 'A', roester: '', geoeffnetAm: new Date(),
  default: { titel: 'A', dosis_g: 18, ertrag_g: 36 }, alternativen: [],
  optionen: { analyseId: 1, erstelltAt: null, optionen: [] } }
const option: KachelOption = { nr: 1, art: 'profil_aenderung', profilTitel: 'A', titelKurz: 'Advice',
  begruendung: null, konfidenz: null, erwartung: null }

test('I1: a newer tile selection discards a manual choice still awaiting its barrier', { timeout: 3000 }, async t => {
  const started = deferred()
  const release = deferred()
  t.after(release.resolve)
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const endpoint = String(input).split('/').pop()!
    calls.push(endpoint)
    if (endpoint === 'nutzer-wahl') { started.resolve(); await release.promise }
    return new Response('{"ok":true}')
  })
  const manual = manuelleProfilwahl({ profile: { title: 'A' } })
  const rejected = assert.rejects(manual, /wahl ueberholt/)
  await started.promise
  const selection = kaffeeSyncApi.kachelWaehlen('b')
  release.resolve()
  await rejected
  assert.equal((await selection).ok, true)
  assert.deepEqual(calls, ['nutzer-wahl', 'kachel-waehlen'])
})

test('I1: queued obsolete selections never reach the plugin, only the newest choice follows a running write', { timeout: 3000 }, async t => {
  const started = deferred()
  const release = deferred()
  t.after(release.resolve)
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (_input: string | URL | Request, init?: RequestInit) => {
    const batch = JSON.parse(String(init?.body)).decaid_batch_id
    calls.push(batch)
    if (batch === 'a') { started.resolve(); await release.promise }
    return new Response('{"ok":true}')
  })
  const first = kaffeeSyncApi.kachelWaehlen('a')
  await started.promise
  const second = kaffeeSyncApi.kachelWaehlen('b')
  const third = kaffeeSyncApi.kachelWaehlen('c')
  await settle()
  assert.deepEqual(calls, ['a'])
  release.resolve()
  const results = await Promise.all([first, second, third])
  assert.deepEqual(results.map(result => result.ok), [false, false, true])
  assert.deepEqual(calls, ['a', 'c'])
})

test('I1: a superseded preselection never sends option-anwenden', { timeout: 3000 }, async t => {
  const started = deferred()
  const release = deferred()
  t.after(release.resolve)
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    calls.push(String(input).split('/').pop()!)
    if (JSON.parse(String(init?.body)).decaid_batch_id === 'a') { started.resolve(); await release.promise }
    return new Response('{"ok":true}')
  })
  const applying = optionWaehlen(kaffeeSyncApi, row, option)
  await started.promise
  const selection = kaffeeSyncApi.kachelWaehlen('b')
  release.resolve()
  const [old, latest] = await Promise.all([applying, selection])
  assert.equal(latest.ok, true)
  assert.notEqual(old.meldung.ton, 'erfolg')
  assert.equal(old.ausblenden, undefined)
  assert.deepEqual(calls, ['kachel-waehlen', 'kachel-waehlen'])
})

test('I1/I2: a manual choice with an older plugin follows the running option across views', { timeout: 3000 }, async t => {
  const started = deferred()
  const release = deferred()
  t.after(release.resolve)
  t.mock.method(console, 'warn', () => {})
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const endpoint = String(input).split('/').pop()!
    calls.push(endpoint)
    if (endpoint === 'option-anwenden') { started.resolve(); await release.promise }
    if (endpoint === 'nutzer-wahl') return new Response('{}', { status: 404 })
    return new Response(endpoint === 'workflow' ? String(init?.body) : '{"ok":true}')
  })
  const applying = optionWaehlen(kaffeeSyncApi, row, option)
  await started.promise
  const manual = manuelleProfilwahl({ profile: { title: 'B' } })
  await settle()
  assert.deepEqual(calls, ['kachel-waehlen', 'option-anwenden'])
  release.resolve()
  const [old, workflow] = await Promise.all([applying, manual])
  assert.notEqual(old.meldung.ton, 'erfolg')
  assert.equal(workflow.profile?.title, 'B')
  assert.deepEqual(calls, ['kachel-waehlen', 'option-anwenden', 'nutzer-wahl', 'workflow'])
})

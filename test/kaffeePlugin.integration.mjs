// Run against a complete plugin file; no source rewriting or exposed private state.
// node --experimental-strip-types test/kaffeePlugin.integration.mjs <plugin.js>
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { manuelleProfilwahl } from '../src/features/kaffeeKachel/manuelleProfilwahl.ts'
import { optionWaehlen } from '../src/features/kaffeeKachel/kaffeeKachelActions.ts'
import { kaffeeSyncApi } from '../src/features/kaffeeKachel/kaffeeSyncApi.ts'

const source = readFileSync(process.argv[2], 'utf8')
const settle = () => new Promise(resolve => setImmediate(resolve))
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

async function fixture(t, { holdWrite = false, holdOpening = false, delayStorage = false, art = 'profil_aenderung', alternative = false } = {}) {
  const profile = { title: 'Coffee A', steps: [{ temperature: 90 }], target_weight: 36 }
  const working = alternative ? { title: 'Alternative A', steps: [{ temperature: 90 }], target_weight: 40 } : profile
  const option = { art, profil_titel: working.title, nr: 1, titel_kurz: 'Advice',
    aenderungen: [{ schritt: 0, feld: 'temperature', alt: 90, neu: 92 }], dosis_g: 19, ertrag_g: 41, ziel_profil_titel: 'Alternative A' }
  const mirror = { stand_at: '2026-10-11T12:00:00Z', claude: {}, kaffees: { a: { kaffee_id: 1,
    default: { profil_titel: profile.title, decaid_profil_id: 'pa', dosis_g: 18, ertrag_g: 36 },
    alternativen: [{ profil_titel: 'Alternative A', decaid_profil_id: 'alt', dosis_g: 19, ertrag_g: 40 }],
    optionen: { analyse_id: 10, optionen: [option] },
  } } }
  const records = [{ id: 'pa', profile }, { id: 'alt', profile: { ...working, title: 'Alternative A' } }]
  let workflow = { profile: { title: 'Coffee B', steps: [] }, context: { beanBatchId: 'batch-b', coffeeName: 'B', grinderSetting: '11' } }
  let commands = []
  const writes = []
  const saved = new Map()
  const reads = []
  const unexpected = []
  const startedWrite = deferred()
  const releaseWrite = deferred()
  const startedOpening = deferred()
  const releaseOpening = deferred()
  let plugin
  const fetchMock = async (input, init = {}) => {
    const url = new URL(String(input))
    const path = url.pathname.replace('/api/v1', '').replace(/^\/api(?=\/)/, '')
    const body = init.body ? JSON.parse(init.body) : {}
    const endpoint = path.match(/^\/plugins\/kaffee-sync.reaplugin\/(.+)$/)?.[1]
    if (endpoint) {
      const reply = await plugin.__httpRequestHandler({ endpoint, method: init.method, body })
      return new Response(reply.body, { status: reply.status })
    }
    if (path === '/workflow') {
      if (init.method === 'PUT') {
        if (holdWrite && body.profile?.title === 'Coffee A') {
          startedWrite.resolve()
          await releaseWrite.promise
        }
        workflow = { ...workflow, ...body, context: { ...workflow.context, ...body.context } }
        writes.push(JSON.parse(JSON.stringify(workflow)))
      }
      return json(workflow)
    }
    if (path === '/chargen/oeffnen') {
      startedOpening.resolve()
      if (holdOpening) await releaseOpening.promise
      return json({ charge_id: 1 }, 202)
    }
    if (path === '/kaffee-profile') return json(mirror)
    if (path === '/store/kaffee/profile') return json(init.method === 'POST' ? {} : mirror)
    if (path === '/bean-batches/batch-a') return json({ id: 'batch-a', beanId: 'a' })
    if (path === '/beans/a') return json({ name: 'A', roaster: 'Roaster A' })
    if (path === '/profiles') return json(records)
    if (path.startsWith('/profiles/')) {
      if (init.method === 'PUT') return json({ id: 'updated', profile: body.profile })
      return json(records.find(record => record.id === path.slice('/profiles/'.length)))
    }
    if (path === '/tablet/auftraege') return json({ auftraege: commands, gesamt: commands.length })
    if (path === '/tablet/auftraege/command/erledigt') { commands = []; return json({}) }
    if (['/profil-bibliothek', '/profil-anpassungen', '/profil-analysen/10', '/kaffees/1/profile'].includes(path)) return json({})
    unexpected.push(`${init.method ?? 'GET'} ${path}`)
    throw new Error(`Unexpected request: ${unexpected[unexpected.length - 1]}`)
  }
  const context = { fetch: fetchMock, URL, Date, setTimeout: () => 1, clearTimeout: () => {} }
  runInNewContext(source, context, { filename: 'kaffee-sync.plugin.js' })
  plugin = context.createPlugin({ log() {}, storage(request) {
    if (request.type === 'write') saved.set(request.key, JSON.parse(request.data))
    else reads.push(request.key)
  } })
  plugin.onLoad({ vmUrl: 'http://coffee.test/api', apiKey: 'fixture-only' })
  const readStorage = () => {
    for (const key of reads.splice(0)) plugin.onEvent({ name: 'storageRead', payload: { key, value: null } })
  }
  if (!delayStorage) readStorage()
  t.mock.method(globalThis, 'fetch', fetchMock)
  t.after(() => { plugin.onUnload(); assert.deepEqual(unexpected, []) })
  return { plugin, writes, saved, readStorage, startedWrite, releaseWrite, startedOpening, releaseOpening,
    workflow: () => workflow,
    open: () => kaffeeSyncApi.chargeOeffnen('batch-a'),
    complete: async () => {
      commands = [{ auftrag_id: 'command', art: 'profil_anlegen', kaffee_id: 1, charge_id: 1,
        nutzlast: { decaid_batch_id: 'batch-a', rolle: 'default', profil_titel: profile.title, profile } }]
      await plugin.holeAuftraege({ force: true })
    },
    row: { decaidBatchId: 'batch-a', decaidBeanId: 'a', kaffee: 'A', roester: 'Roaster A', geoeffnetAm: new Date(),
      default: { titel: profile.title, dosis_g: 18, ertrag_g: 36 }, alternativen: [],
      optionen: { analyseId: 10, erstelltAt: null, optionen: [] } },
    option: { nr: 1, art, profilTitel: working.title, titelKurz: 'Advice', begruendung: null, konfidenz: null, erwartung: null },
  }
}

test('control: an uncoordinated manual choice is overwritten by the real opening follow-up', async t => {
  const f = await fixture(t)
  assert.equal((await f.open()).ok, true)
  await fetch('http://localhost:8080/api/v1/workflow', { method: 'PUT', body: JSON.stringify({ profile: { title: 'Manual B' } }) })
  await f.complete()
  assert.equal(f.workflow().profile.title, 'Coffee A')
  assert.equal(f.workflow().context.beanBatchId, 'batch-a')
})

for (const source of ['Home', 'Library']) {
  test(`I2: real plugin completion cannot overwrite ${source} selection after leaving the menu`, async t => {
    const f = await fixture(t)
    assert.equal((await f.open()).ok, true)
    await manuelleProfilwahl({ profile: { title: `${source} B` } })
    await f.complete()
    assert.equal(f.workflow().profile.title, `${source} B`)
    assert.equal(f.workflow().context.beanBatchId, 'batch-b')
    assert.deepEqual(f.saved.get('oeffnenAusKachel'), {})
  })
}

test('I2: real plugin barrier waits for an automatic PUT already in flight', async t => {
  const f = await fixture(t, { holdWrite: true })
  await f.open()
  const completion = f.complete()
  await f.startedWrite.promise
  const selection = manuelleProfilwahl({ profile: { title: 'Manual B' } })
  // Capture rejection immediately so the RED run has no unhandled rejection.
  const result = selection.then(value => ({ value }), error => ({ error }))
  await settle()
  assert.equal(f.writes.length, 0)
  f.releaseWrite.resolve()
  await completion
  const outcome = await result
  assert.equal(outcome.error, undefined)
  assert.equal(f.workflow().profile.title, 'Manual B')
  assert.deepEqual(f.writes.map(write => write.profile.title), ['Coffee A', 'Manual B'])
})

test('I2: a delayed opening response cannot restore the superseded mark', async t => {
  const f = await fixture(t, { holdOpening: true })
  const opening = f.open()
  await f.startedOpening.promise
  const selection = await manuelleProfilwahl({ profile: { title: 'Manual B' } }).then(() => null, error => error)
  f.releaseOpening.resolve()
  await opening
  assert.equal(selection, null)
  await f.complete()
  assert.equal(f.workflow().profile.title, 'Manual B')
  assert.deepEqual(f.saved.get('oeffnenAusKachel'), {})
})

test('I2: cancellation refuses to acknowledge before persistent opening state is read', async t => {
  const f = await fixture(t, { delayStorage: true })
  const reply = await f.plugin.__httpRequestHandler({ endpoint: 'nutzer-wahl', method: 'POST', body: {} })
  assert.equal(reply.status, 503)
  assert.equal(f.writes.length, 0)
  f.readStorage()
  await manuelleProfilwahl({ profile: { title: 'Manual B' } })
  assert.equal(f.workflow().profile.title, 'Manual B')
})

for (const art of ['profil_aenderung', 'profilwechsel', 'workflow', 'wiederholen']) {
  for (const alternative of [false, true]) {
    test(`I1: real plugin applies ${art}, alternative=${alternative}, with the correct coffee context`, async t => {
      const f = await fixture(t, { art, alternative })
      const result = await optionWaehlen(kaffeeSyncApi, f.row, f.option)
      assert.equal(result.meldung.ton, 'erfolg')
      assert.equal(f.workflow().context.beanBatchId, art === 'wiederholen' ? 'batch-b' : 'batch-a')
      assert.equal(f.workflow().context.coffeeName, art === 'wiederholen' ? 'B' : 'A')
      assert.equal(f.workflow().context.grinderSetting, '11')
      if (art === 'profil_aenderung') {
        assert.equal(f.workflow().profile.title, alternative ? 'Alternative A' : 'Coffee A')
        assert.equal(f.workflow().profile.steps[0].temperature, 92)
      }
      if (art === 'workflow') {
        assert.equal(f.workflow().profile.title, alternative ? 'Alternative A' : 'Coffee A')
        assert.equal(f.workflow().context.targetDoseWeight, 19)
        assert.equal(f.workflow().context.targetYield, 41)
      }
      if (art === 'wiederholen') assert.equal(f.writes.length, 0)
    })
  }
}

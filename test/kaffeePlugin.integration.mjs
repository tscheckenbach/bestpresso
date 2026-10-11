// Run against a complete plugin file; no source rewriting or exposed private state.
// node --experimental-strip-types test/kaffeePlugin.integration.mjs <plugin.js>
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import nodeTest from 'node:test'
import { manuelleProfilwahl } from '../src/features/kaffeeKachel/manuelleProfilwahl.ts'
import { optionWaehlen } from '../src/features/kaffeeKachel/kaffeeKachelActions.ts'
import { kaffeeSyncApi } from '../src/features/kaffeeKachel/kaffeeSyncApi.ts'
import { kachelAnmelden } from '../src/features/kaffeeKachel/kaffeeKachelLebenszyklus.ts'
import { sitzung } from '../src/features/kaffeeKachel/kaffeeKachelSitzung.ts'

const source = readFileSync(process.argv[2], 'utf8')
const test = (name, run) => nodeTest(name, { timeout: 3000 }, run)
const settle = () => new Promise(resolve => setImmediate(resolve))
async function bounded(promise, label) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), 1500)
    })])
  } finally { clearTimeout(timer) }
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

async function fixture(t, { holdWrite = false, holdOpening = false, delayStorage = false, holdOptionProfile = false, art = 'profil_aenderung', alternative = false } = {}) {
  const profile = { title: 'Coffee A', steps: [{ temperature: 90 }], target_weight: 36 }
  const working = alternative ? { title: 'Alternative A', steps: [{ temperature: 90 }], target_weight: 40 } : profile
  const option = { art, profil_titel: working.title, nr: 1, titel_kurz: 'Advice',
    aenderungen: [{ schritt: 0, feld: 'temperature', alt: 90, neu: 92 }], dosis_g: 19, ertrag_g: 41, ziel_profil_titel: 'Alternative A' }
  const mirror = { stand_at: '2026-10-11T12:00:00Z', claude: {}, kaffees: { a: { kaffee_id: 1,
    default: { profil_titel: profile.title, decaid_profil_id: 'pa', dosis_g: 18, ertrag_g: 36 },
    alternativen: [{ profil_titel: 'Alternative A', decaid_profil_id: 'alt', dosis_g: 19, ertrag_g: 40 }],
    optionen: { analyse_id: 10, optionen: [option] },
  }, b: { kaffee_id: 2, default: { profil_titel: 'Coffee B', decaid_profil_id: 'pb', dosis_g: 20, ertrag_g: 44 }, alternativen: [] } } }
  const records = [{ id: 'pa', profile }, { id: 'alt', profile: { ...working, title: 'Alternative A' } }, { id: 'pb', profile: { title: 'Coffee B', steps: [] } }]
  let workflow = { profile: { title: 'Coffee B', steps: [] }, context: { beanBatchId: 'batch-b', coffeeName: 'B', grinderSetting: '11' } }
  let commands = []
  const writes = []
  const saved = new Map()
  const reads = []
  const unexpected = []
  const acknowledgements = []
  const startedWrite = deferred()
  const releaseWrite = deferred()
  const startedOpening = deferred()
  const releaseOpening = deferred()
  const startedOptionProfile = deferred()
  const releaseOptionProfile = deferred()
  let optionStarted = false
  let plugin
  const fetchMock = async (input, init = {}) => {
    const url = new URL(String(input))
    const path = url.pathname.replace('/api/v1', '').replace(/^\/api(?=\/)/, '')
    const body = init.body ? JSON.parse(init.body) : {}
    const endpoint = path.match(/^\/plugins\/kaffee-sync.reaplugin\/(.+)$/)?.[1]
    if (endpoint) {
      if (endpoint === 'option-anwenden') optionStarted = true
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
    if (path === '/bean-batches/batch-b') return json({ id: 'batch-b', beanId: 'b' })
    if (path === '/beans/b') return json({ name: 'B', roaster: 'Roaster B' })
    if (path === '/profiles') return json(records)
    if (path.startsWith('/profiles/')) {
      if (init.method === 'PUT') return json({ id: 'updated', profile: body.profile })
      if (holdOptionProfile && optionStarted && path === '/profiles/pa') {
        startedOptionProfile.resolve()
        await releaseOptionProfile.promise
      }
      return json(records.find(record => record.id === path.slice('/profiles/'.length)))
    }
    if (path === '/tablet/auftraege') return json({ auftraege: commands, gesamt: commands.length })
    if (path === '/tablet/auftraege/1/erledigt') {
      assert.equal(init.method, 'POST')
      acknowledgements.push(body)
      commands = []
      return json({})
    }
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
  t.after(() => {
    releaseWrite.resolve()
    releaseOpening.resolve()
    releaseOptionProfile.resolve()
    plugin.onUnload()
    assert.deepEqual(unexpected, [])
  })
  return { plugin, writes, saved, readStorage, startedWrite, releaseWrite, startedOpening, releaseOpening, startedOptionProfile, releaseOptionProfile,
    workflow: () => workflow,
    open: () => kaffeeSyncApi.chargeOeffnen('batch-a'),
    complete: async () => {
      commands = [{ auftrag_id: 1, art: 'profil_anlegen', kaffee_id: 1, charge_id: 1,
        nutzlast: { decaid_batch_id: 'batch-a', rolle: 'default', profil_titel: profile.title, profile } }]
      await bounded(plugin.holeAuftraege({ force: true }), 'command processing and opening follow-up')
      assert.equal(acknowledgements.length, 1, 'the command must actually complete, even when opening was cancelled')
      assert.equal(acknowledgements[0].decaid_profil_id, 'pa')
      assert.deepEqual(commands, [], 'the service received the matching acknowledgement')
      assert.equal(saved.get('auftragGeschrieben')?.['1']?.decaid_profil_id, 'pa')
    },
    row: { decaidBatchId: 'batch-a', decaidBeanId: 'a', kaffee: 'A', roester: 'Roaster A', geoeffnetAm: new Date(),
      default: { titel: profile.title, dosis_g: 18, ertrag_g: 36 }, alternativen: [],
      optionen: { analyseId: 10, erstelltAt: null, optionen: [] } },
    option: { nr: 1, art, profilTitel: working.title, titelKurz: 'Advice', begruendung: null, konfidenz: null, erwartung: null },
  }
}

test('I1: a delayed option and a selection after unmount/remount never mix A profile with B context', async t => {
  const f = await fixture(t, { holdOptionProfile: true })
  const unmount = kachelAnmelden(sitzung(), () => {})
  const applying = optionWaehlen(kaffeeSyncApi, f.row, f.option)
  await bounded(f.startedOptionProfile.promise, 'option profile read')
  unmount()
  const remount = kachelAnmelden(sitzung(), () => {})
  t.after(remount)
  const selection = kaffeeSyncApi.kachelWaehlen('batch-b')
  await settle()
  f.releaseOptionProfile.resolve()
  const [old, latest] = await bounded(Promise.all([applying, selection]), 'option and newer selection')
  assert.equal(latest.ok, true)
  assert.notEqual(old.meldung.ton, 'erfolg', 'a superseded action cannot announce itself as the active selection')
  assert.equal(f.workflow().profile.title, 'Coffee B')
  assert.equal(f.workflow().context.beanBatchId, 'batch-b')
  assert.equal(f.workflow().context.targetDoseWeight, 20)
  assert.equal(f.workflow().context.targetYield, 44)
  assert.equal(f.writes.some(write => write.profile.title === 'Coffee A' && write.context.beanBatchId === 'batch-b'), false)
})

test('control: an uncoordinated manual choice is overwritten by the real opening follow-up', async t => {
  const f = await fixture(t)
  assert.equal((await f.open()).ok, true)
  await fetch('http://localhost:8080/api/v1/workflow', { method: 'PUT', body: JSON.stringify({ profile: { title: 'Manual B' } }) })
  await f.complete()
  assert.equal(f.workflow().profile.title, 'Coffee A')
  assert.equal(f.workflow().context.beanBatchId, 'batch-a')
})

test('I2 Skin: manual selection remains available with the supplied plugin, regardless of rollout order', async t => {
  const f = await fixture(t)
  await f.open()
  await manuelleProfilwahl({ profile: { title: 'Manual B' } })
  assert.equal(f.workflow().profile.title, 'Manual B', 'the manual workflow write must succeed even with a 404 barrier')
  // Completion still has to execute; the separate contract tests require the new plugin's protection.
  await f.complete()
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
  await bounded(f.startedWrite.promise, 'automatic workflow PUT')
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
  await bounded(f.startedOpening.promise, 'opening request')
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

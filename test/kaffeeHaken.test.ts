import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { TestContext } from 'node:test'
import type { DecaidProfile, DecaidProfileRecord } from '../src/api/decaid/types.ts'
import {
  meldeImHintergrund, meldeNeueSorte, meldeProfilGespeichert, neueSorteBody, profilGespeichertBody,
} from '../src/features/kaffeeKachel/kaffeeHaken.ts'
import { applyGrindToWorkflow, saveNewProfile } from '../src/features/newCoffee/newCoffeeOrchestrator.ts'
import { cloneJsonData } from '../src/utils/browserCompatibility.ts'

const previous = (): DecaidProfile => ({
  title: 'Old coffee', target_weight: 36, steps: [{ name: 'Pour', temperature: 92, flow: 3 }],
})
const baseRecord = (): DecaidProfileRecord => ({ id: 'profile-old', profile: previous(), isDefault: false })
const savedRecord = (title = 'Renamed coffee'): DecaidProfileRecord => ({
  id: 'profile-new', profile: { title, target_weight: 43.5, steps: [{ name: 'Pour', temperature: 94, flow: 3 }] },
})
const wizardInput = () => ({ beanId: 'bean-1', created: savedRecord('New coffee'), baseRecord: baseRecord(), dose: 18.5, targetYield: 43.5 })
const settle = () => new Promise<void>(resolve => setImmediate(resolve))

interface Call { method: string; path: string; body: Record<string, unknown> }
type PluginMode = 'success' | 'http' | 'network' | 'pending'
function fixture(t: TestContext, mode: PluginMode = 'success') {
  const calls: Call[] = []
  const warnings: unknown[][] = []
  let pluginPending = false
  let duplicate = false
  let writeFailure = false
  let workflowFailure = false
  t.mock.method(console, 'warn', (...args: unknown[]) => { warnings.push(args) })
  if (mode === 'pending') t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace(/^.*\/api\/v1/, '')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {}
    calls.push({ method, path, body })
    const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status })
    if (path.includes('/plugins/')) {
      if (mode === 'http') return json(500, { fehler: 'plugin kaputt' })
      if (mode === 'network') throw new Error('offline')
      if (mode === 'pending') {
        const signal = init?.signal
        assert.ok(signal)
        pluginPending = true
        return new Promise<Response>((_resolve, reject) => signal.addEventListener('abort', () => {
          pluginPending = false
          reject(new Error('aborted'))
        }, { once: true }))
      }
      return json(202, { eingereiht: true })
    }
    if (path === '/profiles' && method === 'GET') return json(200, [baseRecord()])
    if (path === '/profiles' && method === 'POST') {
      if (writeFailure) return json(500, { message: 'save failed' })
      return json(201, duplicate ? baseRecord() : { ...body, id: 'profile-new' })
    }
    if (path === '/workflow' && method === 'PUT') return json(workflowFailure ? 500 : 200, workflowFailure ? { message: 'workflow failed' } : body)
    throw new Error(`Unexpected ${method} ${path}`)
  })
  t.after(async () => {
    if (mode === 'pending') t.mock.timers.tick(20001)
    await settle()
    t.mock.timers.reset()
  })
  return {
    calls, warnings, isPluginPending: () => pluginPending,
    setDuplicate: () => { duplicate = true },
    setWriteFailure: () => { writeFailure = true },
    setWorkflowFailure: () => { workflowFailure = true },
  }
}
const pluginCalls = (f: ReturnType<typeof fixture>) => f.calls.filter(call => call.path.includes('/plugins/'))

// Body builders are pure; the notification functions alone schedule plugin I/O.
test('overwrite body preserves old title and execution data with old/new IDs', () => {
  const before = previous()
  const saved = savedRecord()
  assert.deepEqual(profilGespeichertBody('profile-old', before, saved, true), {
    decaid_profil_id_alt: 'profile-old', decaid_profil_id_neu: 'profile-new', profil_vorher: before, profil_nachher: saved.profile,
  })
})

for (const overwrite of [true, false]) {
  test(`${overwrite ? 'overwrite' : 'copy with same title'} sends one profil-gespeichert request`, async t => {
    const f = fixture(t)
    const before = previous()
    const saved = savedRecord(overwrite ? 'Renamed coffee' : before.title)
    assert.equal(meldeProfilGespeichert('profile-old', before, saved, overwrite), undefined)
    await settle()
    assert.deepEqual(pluginCalls(f), [{
      method: 'POST', path: '/plugins/kaffee-sync.reaplugin/profil-gespeichert', body: {
        decaid_profil_id_alt: 'profile-old', decaid_profil_id_neu: 'profile-new', profil_vorher: before, profil_nachher: saved.profile,
      },
    }])
    assert.equal(f.warnings.length, 0)
  })
}

const editorSkips: Array<{ name: string; id?: string; before?: DecaidProfile; saved?: DecaidProfileRecord; overwrite?: boolean }> = [
  { name: 'copy with new title', id: 'profile-old', before: previous(), overwrite: false },
  { name: 'creation without source', overwrite: false },
  { name: 'source ID without record', id: 'profile-old' },
  { name: 'source record without ID', before: previous() },
  { name: 'empty source ID', id: '', before: previous() },
  { name: 'blank source ID', id: '  ', before: previous() },
  { name: 'source record without title', id: 'profile-old', before: { steps: [] } },
  { name: 'empty source title', id: 'profile-old', before: { title: '' } },
  { name: 'blank source title', id: 'profile-old', before: { title: '  ' } },
  { name: 'missing saved ID', id: 'profile-old', before: previous(), saved: { profile: previous() } },
  { name: 'blank saved ID', id: 'profile-old', before: previous(), saved: { ...savedRecord(), id: '  ' } },
  { name: 'missing saved profile', id: 'profile-old', before: previous(), saved: { id: 'profile-new' } },
  { name: 'empty saved title', id: 'profile-old', before: previous(), saved: savedRecord('') },
  { name: 'blank saved title', id: 'profile-old', before: previous(), saved: savedRecord('  ') },
]
for (const entry of editorSkips) {
  test(`editor skips ${entry.name} without inventing identity/title`, async t => {
    const f = fixture(t)
    const saved = entry.saved ?? savedRecord()
    const overwrite = entry.overwrite ?? true
    assert.equal(profilGespeichertBody(entry.id, entry.before, saved, overwrite), null)
    meldeProfilGespeichert(entry.id, entry.before, saved, overwrite)
    await settle()
    assert.equal(pluginCalls(f).length, 0)
    assert.equal(f.warnings.length, 1)
    assert.match(String(f.warnings[0]), /profil-gespeichert skipped/)
  })
}

test('overwrite also skips a source ID without a record', async t => {
  const f = fixture(t)
  assert.equal(profilGespeichertBody('profile-old', undefined, savedRecord(), true), null)
  meldeProfilGespeichert('profile-old', undefined, savedRecord(), true)
  await settle()
  assert.equal(pluginCalls(f).length, 0)
  assert.match(String(f.warnings[0]), /skipped/)
})

test('copy requires exact title equality, without trimming titles for comparison', () => {
  assert.equal(profilGespeichertBody('profile-old', previous(), savedRecord('Old coffee '), false), null)
})

test('editor notification keeps snapshots when inputs change before background sending', async t => {
  const f = fixture(t)
  const source = baseRecord()
  const before = cloneJsonData(source.profile)
  const saved = savedRecord()
  const expectedBefore = cloneJsonData(before)
  const expectedAfter = cloneJsonData(saved.profile)
  meldeProfilGespeichert(source.id, before, saved, true)
  assert.ok(source.profile && before && saved.profile)
  source.profile.title = 'Changed during save'
  before.title = 'Changed after notification'
  assert.ok(before.steps)
  before.steps[0].temperature = 99
  saved.profile.title = 'Changed before send'
  await settle()
  assert.deepEqual(pluginCalls(f)[0].body.profil_vorher, expectedBefore)
  assert.deepEqual(pluginCalls(f)[0].body.profil_nachher, expectedAfter)
})

test('neue-sorte body contains dose, actual saved yield, parent ID and both profiles', () => {
  const input = wizardInput()
  assert.deepEqual(neueSorteBody(input), {
    decaid_bean_id: 'bean-1', profil_titel: 'New coffee', decaid_profil_id: 'profile-new', eltern_profil_id: 'profile-old',
    dosis_g: 18.5, ertrag_g: 43.5, profil_vorher: input.baseRecord.profile, profil_nachher: input.created.profile,
  })
})

for (const beanId of [undefined, '', '  ']) {
  test(`wizard skips missing/blank bean identity (${String(beanId)}) with a warning`, async t => {
    const f = fixture(t)
    const input = { ...wizardInput(), beanId }
    assert.equal(neueSorteBody(input), null)
    assert.equal(meldeNeueSorte(input), undefined)
    await settle()
    assert.equal(pluginCalls(f).length, 0)
    assert.match(String(f.warnings[0]), /neue-sorte skipped/)
    assert.equal(f.warnings.length, 1)
  })
}

for (const created of [{}, { id: '' }, { id: '  ', profile: previous() }, { id: 'new', profile: {} }, savedRecord(''), savedRecord('  ')]) {
  test(`wizard rejects incomplete saved identity/profile ${JSON.stringify(created)}`, () => {
    assert.equal(neueSorteBody({ ...wizardInput(), created }), null)
  })
}

test('wizard omits unavailable/blank optional parent ID instead of sending an empty identity', () => {
  for (const id of [undefined, '', '  ']) {
    const body = neueSorteBody({ ...wizardInput(), baseRecord: { id } })
    assert.ok(body)
    assert.equal(Object.hasOwn(body, 'eltern_profil_id'), false)
  }
})

test('wizard body snapshots nested profile data without mutating inputs', () => {
  const input = wizardInput()
  const original = cloneJsonData(input)
  const body = neueSorteBody(input)
  assert.deepEqual(input, original)
  assert.ok(body && input.created.profile && input.baseRecord.profile?.steps)
  input.created.profile.title = 'Changed'
  input.baseRecord.profile.steps[0].temperature = 99
  assert.deepEqual(body.profil_nachher, original.created.profile)
  assert.deepEqual(body.profil_vorher, original.baseRecord.profile)
})

async function saveWizard(beanId: string | undefined = 'bean-1') {
  const base = baseRecord()
  const params = { ring: 11, dose: 18.5, targetYield: 43.5, temperature: 94 }
  const result = await saveNewProfile(base, 'New coffee', params)
  if (!result.created) throw new Error('duplicate')
  await applyGrindToWorkflow(result.record, params)
  meldeNeueSorte({ beanId, created: result.record, baseRecord: base, dose: params.dose, targetYield: params.targetYield })
  return result.record
}

test('wizard sends neue-sorte exactly once after real saveNewProfile and workflow writes', async t => {
  const f = fixture(t)
  const saved = await saveWizard()
  await settle()
  assert.equal(saved.id, 'profile-new')
  assert.deepEqual(f.calls.map(call => `${call.method} ${call.path}`), [
    'GET /profiles', 'POST /profiles', 'PUT /workflow', 'POST /plugins/kaffee-sync.reaplugin/neue-sorte',
  ])
  assert.deepEqual(pluginCalls(f)[0].body, {
    decaid_bean_id: 'bean-1', profil_titel: 'New coffee', decaid_profil_id: 'profile-new', eltern_profil_id: 'profile-old',
    dosis_g: 18.5, ertrag_g: 43.5, profil_vorher: baseRecord().profile, profil_nachher: saved.profile,
  })
  const workflow = f.calls.find(call => call.path === '/workflow')
  assert.ok(workflow)
  assert.equal((workflow.body.context as Record<string, unknown>).targetYield, pluginCalls(f)[0].body.ertrag_g)
})

test('wizard still completes the real save without a bean ID', async t => {
  const f = fixture(t)
  const saved = await saveWizard('')
  await settle()
  assert.equal(saved.id, 'profile-new')
  assert.equal(pluginCalls(f).length, 0)
  assert.match(String(f.warnings[0]), /neue-sorte skipped/)
})

for (const failure of ['duplicate', 'write', 'workflow'] as const) {
  test(`wizard emits no neue-sorte after ${failure} failure`, async t => {
    const f = fixture(t)
    if (failure === 'duplicate') f.setDuplicate()
    if (failure === 'write') f.setWriteFailure()
    if (failure === 'workflow') f.setWorkflowFailure()
    await assert.rejects(saveWizard())
    await settle()
    assert.equal(pluginCalls(f).length, 0)
  })
}

for (const endpoint of ['editor', 'wizard'] as const) {
  for (const mode of ['http', 'network', 'pending'] as const) {
    test(`${endpoint} save result is unchanged and immediate despite plugin ${mode}`, async t => {
      const f = fixture(t, mode)
      const saved = savedRecord()
      // The editor's save continuation returns its verified result without awaiting notification.
      const complete = endpoint === 'wizard' ? saveWizard() : (async () => {
        assert.equal(meldeProfilGespeichert('profile-old', previous(), saved, true), undefined)
        assert.equal(pluginCalls(f).length, 0, 'send is deferred until after synchronous continuation')
        return saved
      })()
      const result = await Promise.race([complete, settle().then(() => { throw new Error('save waited for plugin') })])
      assert.equal(result.id, 'profile-new')
      if (endpoint === 'editor') assert.equal(result, saved)
      await settle()
      assert.equal(pluginCalls(f).length, 1)
      assert.equal(f.warnings.length, mode === 'pending' ? 0 : 1)
      if (mode === 'pending') {
        assert.equal(f.isPluginPending(), true, 'save completed while fetch is still pending, before the 20s timeout')
        t.mock.timers.tick(20001)
        await settle()
        assert.equal(f.isPluginPending(), false)
        assert.equal(f.warnings.length, 1)
        assert.match(String(f.warnings[0]), /netzfehler/)
      } else {
        assert.match(String(f.warnings[0]), mode === 'http' ? /plugin kaputt/ : /netzfehler/)
      }
    })
  }
}

for (const failure of ['rejected', 'synchronous'] as const) {
  test(`background sender catches unexpected ${failure} exceptions`, async t => {
    const f = fixture(t)
    const send = () => {
      if (failure === 'synchronous') throw new Error('unexpected sync error')
      return Promise.reject(new Error('unexpected rejection'))
    }
    assert.equal(meldeImHintergrund('test', send, { id: 'saved' }), undefined)
    assert.equal(f.warnings.length, 0)
    await settle()
    assert.equal(f.warnings.length, 1)
    assert.match(String(f.warnings[0]), /kaffee-sync test failed.*unexpected/)
  })
}

test('editor wires notification after getProfile and both verification checks, before reference updates', () => {
  const source = readFileSync(new URL('../src/features/brew/useBrewingData.ts', import.meta.url), 'utf8')
  assert.match(source, /const previousProfile = cloneJsonData\(sourceRecord\?\.profile\)[\s\S]*?await updateProfile\(/)
  assert.match(source, /const verifiedRecord = await getProfile\(savedRecord\.id\)\s+assertMatchingProfileReadback\(savedRecord, verifiedRecord\)\s+assertVerifiedProfileRecord\(authoredProfile, metadata, expectedParentId, verifiedRecord\)\s+meldeProfilGespeichert\(sourceProfileId, previousProfile, verifiedRecord, shouldOverwrite\)\s+await rememberUpdatedReferences\(verifiedRecord\)/)
  assert.equal(source.match(/\bmeldeProfilGespeichert\(/g)?.length, 1)
  assert.doesNotMatch(source, /await meldeProfilGespeichert/)
})

test('S-3: wizard notifies after profile creation before the fallible workflow write', () => {
  const source = readFileSync(new URL('../src/features/newCoffee/NewCoffeeWizard.tsx', import.meta.url), 'utf8')
  assert.ok(/const result = await saveNewProfile\(baseRecord,[\s\S]*?if \(!result\.created\) throw[\s\S]*?const created = result\.record\s+meldeNeueSorte\(\{\s*beanId: state\.entities\.beanId,\s*created, baseRecord, dose: state\.base\.dose, targetYield: saveTargetYield,\s*\}\)\s+await applyGrindToWorkflow\(created, \{[^}]*\}\)\s+dispatch\(\{ type: 'patchSave'/.test(source), 'neue-sorte must be sent before workflow writes')
  assert.equal(source.match(/\bmeldeNeueSorte\(/g)?.length, 1)
  assert.doesNotMatch(source, /await meldeNeueSorte/)
})

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import type { TestContext } from 'node:test'
import type { DecaidProfile, DecaidProfileRecord } from '../src/api/decaid/types.ts'
import { t as translate } from '../src/i18n/index.ts'
import { cloneJsonData } from '../src/utils/browserCompatibility.ts'
import { profileAuthorForAccount } from '../src/features/profiles/profileAuthor.ts'
import { librarySaveMetadata } from '../src/features/profiles/profileLibraryModel.ts'
import { assertMatchingProfileReadback, assertVerifiedProfileRecord, ProfileSaveVerificationError } from '../src/features/profiles/profileSaveVerification.ts'
import { neueSorte, profilGespeichert } from '../src/features/kaffeeKachel/kaffeeSyncApi.ts'
import { resolveApiBase } from '../src/features/newCoffee/newCoffeeApi.ts'
import { applyGrindToWorkflow, discardWizardResumeState, saveNewProfile } from '../src/features/newCoffee/newCoffeeOrchestrator.ts'
import { initialWizardState } from '../src/features/newCoffee/newCoffeeState.ts'
import { weberToRing } from '../src/domain/grinder.ts'

// Execute the actual local handlers with UI state supplied by the fixture. Node cannot import
// the entire Vite hook (import.meta.env) or the JSX screen. REST and plugin calls stay real.
const brewingSource = readFileSync(new URL('../src/features/brew/useBrewingData.ts', import.meta.url), 'utf8')
const wizardSource = readFileSync(new URL('../src/features/newCoffee/NewCoffeeWizard.tsx', import.meta.url), 'utf8')
const clientSource = readFileSync(new URL('../src/api/decaid/client.ts', import.meta.url), 'utf8')
function evaluate<T>(source: string, scope: Record<string, unknown>, result: string): T {
  const javascript = stripTypeScriptTypes(source.replace(/^export /gm, ''), { mode: 'strip' })
  return new Function(...Object.keys(scope), `${javascript}\nreturn ${result}`)(...Object.values(scope)) as T
}
const client = evaluate<{
  createProfile: (profile: DecaidProfile, parentId?: string, metadata?: Record<string, unknown> | null) => Promise<DecaidProfileRecord>
  updateProfile: (id: string, profile: DecaidProfile, metadata?: Record<string, unknown> | null) => Promise<DecaidProfileRecord>
  getProfile: (id: string) => Promise<DecaidProfileRecord>
  getDecentAccountStatus: () => Promise<unknown>
  DecaidApiError: typeof Error
}>(clientSource.slice(clientSource.indexOf('export class DecaidApiError'), clientSource.indexOf('export async function deleteProfile')), {
  t: translate, getDecaidEndpoints: () => ({ apiBase: resolveApiBase() }),
  window: { setTimeout, clearTimeout },
}, '{createProfile, updateProfile, getProfile, getDecentAccountStatus, DecaidApiError}')

interface Call { method: string; path: string; body: Record<string, unknown> }
type PluginMode = 'success' | 'http' | 'network' | 'pending'
function fixture(t: TestContext, mode: PluginMode = 'success') {
  const calls: Call[] = []
  const warnings: unknown[][] = []
  const controllers: AbortSignal[] = []
  const original: DecaidProfileRecord = {
    id: 'profile-old', isDefault: false, parentId: 'parent', visibility: 'visible', metadata: {},
    profile: { title: 'Old coffee', target_weight: 36, steps: [{ name: 'Pour', temperature: 92, flow: 3 }] },
  }
  let stored: DecaidProfileRecord | undefined
  let duplicate = false
  let readbackMismatch = false
  let workflowFailure = false
  let saveFailure = false
  let onWrite = () => undefined
  t.mock.method(console, 'warn', (...args: unknown[]) => { warnings.push(args) })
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
        controllers.push(signal)
        return new Promise<Response>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
      }
      return json(202, { eingereiht: true })
    }
    if (path === '/account/decent') return json(200, { loggedIn: false })
    if (path === '/profiles' && method === 'GET') return json(200, [original])
    if (path.startsWith('/profiles') && (method === 'POST' || method === 'PUT')) {
      onWrite()
      if (saveFailure) return json(500, { message: 'save failed' })
      if (duplicate) return json(201, original)
      stored = { ...body, id: 'profile-new', parentId: method === 'PUT' ? original.parentId : body.parentId, isDefault: false, visibility: 'visible' } as DecaidProfileRecord
      return json(201, stored)
    }
    if (path === '/profiles/profile-new' && method === 'GET') return json(200, readbackMismatch ? { ...stored, profile: original.profile } : stored)
    if (path === '/workflow') return json(workflowFailure ? 500 : 200, workflowFailure ? { message: 'workflow failed' } : body)
    if (path === '/store/kaffee/wizard' && method === 'DELETE') return json(200, {})
    throw new Error(`Unexpected ${method} ${path}`)
  })
  // Abort only after assertions, so the never-finishing plugin request cannot keep Node alive.
  t.after(async () => {
    if (controllers.length) t.mock.timers.tick(20001)
    await settle()
    t.mock.timers.reset()
  })
  if (mode === 'pending') t.mock.timers.enable({ apis: ['setTimeout'] })
  return {
    calls, warnings, original,
    setDuplicate: () => { duplicate = true },
    setReadbackMismatch: () => { readbackMismatch = true },
    setWorkflowFailure: () => { workflowFailure = true },
    setSaveFailure: () => { saveFailure = true },
    onWrite: (action: () => undefined) => { onWrite = action },
  }
}
type Fixture = ReturnType<typeof fixture>
const settle = () => new Promise<void>(resolve => setImmediate(resolve))
const pluginCalls = (f: Fixture) => f.calls.filter(call => call.path.includes('/plugins/'))

function editor(f: Fixture, options: { source?: boolean; applyFailure?: boolean; sync?: typeof profilGespeichert } = {}) {
  const records = { current: options.source === false ? [] : [f.original] }
  const feedback: Array<{ status: string }> = []
  const save = evaluate<(profile: DecaidProfile, id: string | undefined, overwrite: boolean) => Promise<DecaidProfileRecord>>(
    brewingSource.slice(brewingSource.indexOf('  const saveProfileDraft ='), brewingSource.indexOf('  const deleteSavedProfile =')),
    {
      ...client, t: translate, connection: 'connected', profileRecords: records,
      cloneJsonData, profileAuthorForAccount, librarySaveMetadata,
      assertVerifiedProfileRecord, assertMatchingProfileReadback, ProfileSaveVerificationError,
      profilGespeichert: options.sync ?? profilGespeichert,
      showSettingFeedback: (value: { status: string }) => { feedback.push(value) },
      favoriteAssignments: { current: null }, allProfilesRef: { current: [] },
      resolveFavoriteProfileSlots: () => [], setAllProfiles: () => undefined, setFavoriteProfileSlots: () => undefined,
      profileRecordsToDomain: (items: DecaidProfileRecord[]) => items.map(item => ({ id: item.id })),
      latestModel: { current: { activeProfileId: 'other', profiles: [] } },
      retainedAdHocProfileId: { current: undefined },
      applySavedActiveProfile: async () => { if (options.applyFailure) throw new Error('apply failed'); return false },
      setModel: () => undefined, carouselProfiles: () => [],
    }, 'saveProfileDraft',
  )
  return { save, feedback }
}
const edited = (): DecaidProfile => ({ title: 'Renamed coffee', target_weight: 42, steps: [{ name: 'Pour', temperature: 94, flow: 3 }] })

function wizard(f: Fixture, options: { name?: string; beanId?: string; sync?: typeof neueSorte } = {}) {
  const state = cloneJsonData(initialWizardState)
  state.entities.beanId = options.beanId ?? 'bean-1'
  state.base.dose = 18.5
  state.base.targetYield = 36
  state.save.targetYield = 43.5
  const saved: DecaidProfileRecord[] = []
  const actions: unknown[] = []
  const save = evaluate<() => Promise<void>>(
    wizardSource.slice(wizardSource.indexOf('  const saveAsProfile ='), wizardSource.indexOf("  if (boot === 'loading')")),
    {
      run: (action: () => Promise<void>) => action(), baseRecord: f.original, finalWeber: 6, offset: 5,
      state, saveName: options.name ?? 'New coffee', saveTargetYield: 43.5, saveTemperature: 94,
      t: translate, weberToRing, saveNewProfile, applyGrindToWorkflow,
      neueSorte: options.sync ?? neueSorte,
      dispatch: (action: unknown) => { actions.push(action) }, setSavedProfile: (record: DecaidProfileRecord) => { saved.push(record) },
      stopKvMirror: () => undefined, discardWizardResumeState,
      onSetFavoriteSlot: async () => true, setError: () => undefined,
    }, 'saveAsProfile',
  )
  return { save, saved, actions }
}

for (const overwrite of [true, false]) {
  test(`editor ${overwrite ? 'update' : 'copy'} sends old/new IDs and the full old title after verified readback`, async t => {
    const f = fixture(t)
    const oldProfile = cloneJsonData(f.original.profile)
    const e = editor(f)
    const result = await e.save(edited(), f.original.id, overwrite)
    await settle()
    assert.equal(result.id, 'profile-new')
    assert.equal(e.feedback[e.feedback.length - 1].status, 'saved')
    assert.equal(pluginCalls(f).length, 1)
    assert.equal(pluginCalls(f)[0].path, '/plugins/kaffee-sync.reaplugin/profil-gespeichert')
    assert.deepEqual(pluginCalls(f)[0].body, {
      decaid_profil_id_alt: 'profile-old', decaid_profil_id_neu: 'profile-new',
      profil_vorher: oldProfile, profil_nachher: result.profile,
    })
    const read = f.calls.findIndex(call => call.path === '/profiles/profile-new' && call.method === 'GET')
    assert.ok(read < f.calls.indexOf(pluginCalls(f)[0]))
  })
}

test('editor snapshots old execution data before writing', async t => {
  const f = fixture(t)
  const oldProfile = cloneJsonData(f.original.profile)
  f.onWrite(() => {
    f.original.profile!.title = 'Changed during write'
    f.original.profile!.steps![0].temperature = 99
    return undefined
  })
  await editor(f).save(edited(), f.original.id, true)
  await settle()
  assert.equal(pluginCalls(f).length, 1)
  assert.deepEqual(pluginCalls(f)[0].body.profil_vorher, oldProfile)
})

test('editor creation without a source reports empty old identity/title', async t => {
  const f = fixture(t)
  const result = await editor(f, { source: false }).save(edited(), undefined, false)
  await settle()
  assert.equal(pluginCalls(f).length, 1)
  assert.deepEqual(pluginCalls(f)[0].body, {
    decaid_profil_id_alt: '', decaid_profil_id_neu: result.id, profil_vorher: { title: '' }, profil_nachher: result.profile,
  })
})

for (const mode of ['http', 'network', 'pending'] as const) {
  test(`editor save succeeds without waiting for plugin ${mode}`, async t => {
    const f = fixture(t, mode)
    const e = editor(f)
    const result = await e.save(edited(), f.original.id, true)
    await settle()
    assert.equal(result.id, 'profile-new')
    assert.equal(e.feedback[e.feedback.length - 1].status, 'saved')
    assert.equal(pluginCalls(f).length, 1)
    assert.equal(f.warnings.length, mode === 'pending' ? 0 : 1)
    if (mode !== 'pending') assert.match(String(f.warnings[0]), mode === 'http' ? /plugin kaputt/ : /netzfehler/)
  })
}

for (const failure of ['rejected', 'synchronous'] as const) {
  test(`editor catches an unexpected ${failure} plugin exception`, async t => {
    const f = fixture(t)
    const sync: typeof profilGespeichert = () => {
      if (failure === 'synchronous') throw new Error('unexpected sync error')
      return Promise.reject(new Error('unexpected rejection'))
    }
    const e = editor(f, { sync })
    assert.equal((await e.save(edited(), f.original.id, true)).id, 'profile-new')
    await settle()
    assert.equal(e.feedback[e.feedback.length - 1].status, 'saved')
    assert.equal(f.warnings.length, 1)
  })
}

test('editor still reports a verified save when applying the workflow fails', async t => {
  const f = fixture(t)
  assert.equal((await editor(f, { applyFailure: true }).save(edited(), f.original.id, true)).id, 'profile-new')
  await settle()
  assert.equal(pluginCalls(f).length, 1)
})

for (const failure of ['write', 'readback', 'empty title', 'empty steps', 'protected'] as const) {
  test(`editor emits no plugin request after ${failure} failure`, async t => {
    const f = fixture(t)
    if (failure === 'write') f.setSaveFailure()
    if (failure === 'readback') f.setReadbackMismatch()
    if (failure === 'protected') f.original.isDefault = true
    const profile = edited()
    if (failure === 'empty title') profile.title = '  '
    if (failure === 'empty steps') profile.steps = []
    await assert.rejects(editor(f).save(profile, f.original.id, true))
    await settle()
    assert.equal(pluginCalls(f).length, 0)
  })
}

test('wizard sends neue-sorte exactly once after workflow with actual dose and step-7 yield', async t => {
  const f = fixture(t)
  const w = wizard(f)
  await w.save()
  await settle()
  assert.equal(w.saved.length, 1)
  assert.equal(pluginCalls(f).length, 1)
  assert.equal(pluginCalls(f)[0].path, '/plugins/kaffee-sync.reaplugin/neue-sorte')
  assert.deepEqual(pluginCalls(f)[0].body, {
    decaid_bean_id: 'bean-1', profil_titel: 'New coffee', decaid_profil_id: 'profile-new', eltern_profil_id: 'profile-old',
    dosis_g: 18.5, ertrag_g: 43.5, profil_vorher: f.original.profile, profil_nachher: w.saved[0].profile,
  })
  const workflow = f.calls.findIndex(call => call.path === '/workflow')
  assert.ok(workflow >= 0 && workflow < f.calls.indexOf(pluginCalls(f)[0]))
})

for (const mode of ['http', 'network', 'pending'] as const) {
  test(`wizard finishes despite plugin ${mode}`, async t => {
    const f = fixture(t, mode)
    const w = wizard(f)
    await w.save()
    await settle()
    assert.equal(w.saved.length, 1)
    assert.equal(pluginCalls(f).length, 1)
    assert.equal(f.warnings.length, mode === 'pending' ? 0 : 1)
  })
}

test('wizard catches unexpected plugin exceptions and keeps its saved state', async t => {
  const f = fixture(t)
  const w = wizard(f, { sync: () => { throw new Error('unexpected sync error') } })
  await w.save()
  await settle()
  assert.equal(w.saved.length, 1)
  assert.equal(f.warnings.length, 1)
})

test('wizard logs missing bean identity without blocking the saved profile', async t => {
  const f = fixture(t)
  const w = wizard(f, { beanId: '' })
  await w.save()
  await settle()
  assert.equal(w.saved.length, 1)
  assert.equal(pluginCalls(f).length, 0)
  assert.equal(f.warnings.length, 1)
})

for (const failure of ['duplicate', 'workflow', 'write', 'empty title'] as const) {
  test(`wizard emits no neue-sorte after ${failure}`, async t => {
    const f = fixture(t)
    if (failure === 'duplicate') f.setDuplicate()
    if (failure === 'workflow') f.setWorkflowFailure()
    if (failure === 'write') f.setSaveFailure()
    const w = wizard(f, failure === 'empty title' ? { name: '  ' } : {})
    await assert.rejects(w.save())
    await settle()
    assert.equal(w.saved.length, 0)
    assert.equal(pluginCalls(f).length, 0)
  })
}

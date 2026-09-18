// Integration test for the "New Coffee" wizard's async wiring (spec §4.1, §6: "Wizard mit
// Decaid-Attrappe (fake fetch)"). Drives `newCoffeeOrchestrator.ts` through the full step 1-7 request
// sequence against a fake `fetch`, the same style `client.ts`/`newCoffeeApi.ts` use (raw `fetch`, no
// dependency injection) — `resolveApiBase()` falls back to a fixed base under Node so this runs without
// a DOM. Each orchestrator call corresponds to exactly one wizard button press.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { DecaidProfileRecord, ShotRecord } from '../src/api/decaid/types.ts'
import {
  applyGrindToWorkflow, discardWizardResumeState, ensureEg1Grinder, loadLatestShotMeasurement,
  loadTriageFactors, loadWizardResumeState, measureTds, saveBeanAndBatch, saveMeasurementToShot,
  saveNewProfile, saveOmniToBatch, saveWizardResumeState, SensorNotFoundError,
} from '../src/features/newCoffee/newCoffeeOrchestrator.ts'
import { correctionStep, startEstimate } from '../src/domain/newCoffeeFormula.ts'
import { weberToRing } from '../src/domain/grinder.ts'
import { initialWizardState } from '../src/features/newCoffee/newCoffeeState.ts'

interface FakeCall { method: string; path: string; body: unknown }

function fakeDecaid() {
  const calls: FakeCall[] = []
  const grinders: Record<string, unknown>[] = []
  const shots = new Map<string, ShotRecord>()
  const kv = new Map<string, unknown>()
  const sensors: unknown[] = []
  const sensorExecuteQueue: Array<() => { status: number; body: unknown }> = []
  let nextId = 1
  const profiles = new Map<string, DecaidProfileRecord>()
  // Set to an existing record to make the next POST /profiles simulate Decaid's content-hash dedup:
  // it returns that record instead of minting a new id (device test finding 1).
  let forceDuplicateProfile: DecaidProfileRecord | undefined

  const json = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  })

  const fetchFixture = async (input: unknown, init: { method?: string; body?: unknown } = {}) => {
    const url = new URL(String(input))
    const method = (init.method ?? 'GET').toUpperCase()
    const path = url.pathname.replace(/^.*\/api\/v1/, '')
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, path, body })

    if (path === '/beans' && method === 'POST') return json(201, { ...body, id: `bean-${nextId++}` })
    const batchCreate = /^\/beans\/([^/]+)\/batches$/.exec(path)
    if (batchCreate && method === 'POST') return json(201, { ...body, id: `batch-${nextId++}`, beanId: batchCreate[1] })
    const batchUpdate = /^\/bean-batches\/([^/]+)$/.exec(path)
    if (batchUpdate && method === 'PUT') return json(200, { id: batchUpdate[1], ...body })

    if (path === '/grinders' && method === 'GET') return json(200, grinders)
    if (path === '/grinders' && method === 'POST') {
      const created = { ...(body as Record<string, unknown>), id: `grinder-${nextId++}` }
      grinders.push(created)
      return json(201, created)
    }

    if (path === '/workflow' && method === 'PUT') return json(200, body)

    if (path === '/shots/latest' && method === 'GET') {
      const latest = [...shots.values()].at(-1)
      return json(200, latest ? { id: latest.id } : null)
    }
    const shotMatch = /^\/shots\/([^/]+)$/.exec(path)
    if (shotMatch && method === 'GET') {
      const shot = shots.get(shotMatch[1])
      return shot ? json(200, shot) : json(404, { message: 'not found' })
    }
    if (shotMatch && method === 'PUT') {
      const existing = shots.get(shotMatch[1])!
      const updated = { ...existing, ...(body as Partial<ShotRecord>) }
      shots.set(shotMatch[1], updated)
      return json(200, updated)
    }

    if (path === '/sensors' && method === 'GET') return json(200, sensors)
    if (/^\/sensors\/[^/]+\/execute$/.test(path) && method === 'POST') {
      const next = sensorExecuteQueue.shift()
      if (!next) return json(404, { message: 'Sensor not found' })
      const { status, body: responseBody } = next()
      return json(status, responseBody)
    }
    if (path === '/devices/scan' && method === 'GET') return json(200, [])

    const storeMatch = /^\/store\/kaffee\/([^/]+)$/.exec(path)
    if (storeMatch && method === 'GET') return kv.has(storeMatch[1]) ? json(200, kv.get(storeMatch[1])) : json(404, { message: 'not found' })
    if (storeMatch && method === 'POST') { kv.set(storeMatch[1], body); return json(204, undefined) }
    if (storeMatch && method === 'DELETE') { kv.delete(storeMatch[1]); return json(200, { deleted: true }) }

    if (path === '/profiles' && method === 'GET') return json(200, [...profiles.values()])
    if (path === '/profiles' && method === 'POST') {
      if (forceDuplicateProfile) return json(201, forceDuplicateProfile)
      const created: DecaidProfileRecord = { id: `profile-${nextId++}`, ...(body as Record<string, unknown>) }
      profiles.set(created.id!, created)
      return json(201, created)
    }

    throw new Error(`fake fetch: unhandled ${method} ${path}`)
  }

  return {
    fetchFixture, calls, grinders, shots, kv, sensors, sensorExecuteQueue, profiles,
    setForceDuplicateProfile: (record: DecaidProfileRecord | undefined) => { forceDuplicateProfile = record },
  }
}

const baseRecord = (): DecaidProfileRecord => ({
  id: 'extractamundo-dos',
  profile: { title: 'Extractamundo Dos!', steps: [{ name: 'Pour', temperature: 92, flow: 3 }] },
  metadata: {},
})

test('a full 1-7 run issues the expected Decaid requests in order and never writes the workflow before "Uebernehmen"', async (t) => {
  const fixture = fakeDecaid()
  t.mock.method(globalThis, 'fetch', fixture.fetchFixture)

  // Steps 1+2: bean, batch, Omni (no workflow write).
  const { beanId, batchId, batchExtras } = await saveBeanAndBatch({ roaster: 'Square Mile', name: 'Red Brick', kind: 'singleOrigin', country: 'Ethiopia', region: 'Yirgacheffe', processing: 'washed', roastGrade: 'mediumLight', roastDate: '2026-09-04', roastDateUnknown: false })
  await saveOmniToBatch(batchId, { agtronBean: 92.1, agtronGround: 88.55 }, batchExtras)
  assert.equal(beanId, 'bean-1')
  assert.equal(batchId, 'batch-2')
  assert.deepEqual(fixture.calls.map((c) => `${c.method} ${c.path}`), ['POST /beans', 'POST /beans/bean-1/batches', 'PUT /bean-batches/batch-2'])
  assert.equal(fixture.calls.filter((c) => c.path === '/workflow').length, 0, 'no workflow write yet')

  // Step 3 (choosing the base profile/dose/target) is purely local wizard state, no request.

  // Step 4: ensure the EG-1 grinder exists (none yet -> list then create), compute the start estimate,
  // and only THEN apply it — the write must not happen before this explicit call.
  const { grinder, created } = await ensureEg1Grinder(5)
  assert.equal(grinder.model, 'Weber EG-1 v3')
  assert.equal(created, true)
  const requestsBeforeApply = fixture.calls.length
  const estimate = startEstimate({ agtronGround: 88.55, roastAgeDays: 14, dose: 18 })
  assert.equal(fixture.calls.length, requestsBeforeApply, 'computing the estimate makes no request')
  await applyGrindToWorkflow(baseRecord(), { ring: weberToRing(estimate.weber), dose: 18, targetYield: 36, grinderId: grinder.id, grinderModel: grinder.model, beanBatchId: batchId, coffeeName: 'Red Brick', coffeeRoaster: 'Square Mile' })
  const workflowWrites = fixture.calls.filter((c) => c.path === '/workflow')
  assert.equal(workflowWrites.length, 1)
  assert.equal((workflowWrites[0].body as { context: { grinderSetting: string } }).context.grinderSetting, '1.0')

  // Step 5: automatic pickup after a stored shot (socket) uses the same fetch as the manual
  // "Letzten Bezug laden" button — both just call loadLatestShotMeasurement().
  fixture.shots.set('shot-1', { id: 'shot-1', measurements: [{ machine: { pressure: 6, flow: 1.0 } }], annotations: {}, workflow: { context: { grinderSetting: '1.0' } } })
  const latest = await loadLatestShotMeasurement()
  assert.equal(latest?.id, 'shot-1')

  // TDS measurement: sensor is present on the first try.
  fixture.sensors.push({ name: 'DiFluid R2', info: { id: 'sensor:difluid:1' } })
  fixture.sensorExecuteQueue.push(() => ({ status: 200, body: { timestamp: '2026-09-18T10:00:00Z', result: { tds: 9.2 } } }))
  const tds = await measureTds()
  assert.equal(tds, 9.2)

  await saveMeasurementToShot('shot-1', { drinkTds: 9.2, drinkEy: 18.4, tastes: ['sour'], rolle: 'start', predictedTicks: estimate.ticks, plateauFlow: 1.0 })
  const savedShot = fixture.shots.get('shot-1')!
  assert.equal(savedShot.annotations?.drinkTds, 9.2)

  // Step 6: one correction round, applied only on explicit "Noch ein Bezug".
  const correction = correctionStep({ weber: estimate.weber, plateauFlow: 1.0, tastes: ['sour'], ey: 18.4 })
  await applyGrindToWorkflow(baseRecord(), { ring: weberToRing(correction.weber), dose: 18, targetYield: 36, grinderId: grinder.id, grinderModel: grinder.model, beanBatchId: batchId })
  assert.equal(fixture.calls.filter((c) => c.path === '/workflow').length, 2)

  // Step 7: save as a new profile (a genuinely new id - "wie bisher"), then point the workflow at it.
  const saveResult = await saveNewProfile(baseRecord(), 'Red Brick', { ring: weberToRing(correction.weber), dose: 18, targetYield: 36 })
  assert.equal(saveResult.created, true)
  const createdProfile = saveResult.record
  assert.equal(createdProfile.profile?.title, 'Red Brick')
  await applyGrindToWorkflow(createdProfile, { ring: weberToRing(correction.weber), dose: 18, targetYield: 36, grinderId: grinder.id, grinderModel: grinder.model, beanBatchId: batchId })
  assert.equal(fixture.calls.filter((c) => c.path === '/workflow').length, 3)

  // The wizard never touches the favourite-slot endpoint (that stays with useBrewingData, on an
  // explicit slot pick) or any host outside Decaid's own gateway.
  assert.equal(fixture.calls.some((c) => c.path.includes('favorite-profiles')), false)
  assert.ok(fixture.calls.every((c) => !c.path.startsWith('http')))
})

test('a missing R2 triggers exactly one device scan and one retry; a second miss propagates for manual entry', async (t) => {
  const fixture = fakeDecaid()
  t.mock.method(globalThis, 'fetch', fixture.fetchFixture)

  // First attempt: no sensor in the list at all.
  await assert.rejects(measureTds(), SensorNotFoundError)
  assert.deepEqual(fixture.calls.map((c) => `${c.method} ${c.path}`), ['GET /sensors', 'GET /devices/scan', 'GET /sensors'])

  // Second run: the scan "finds" it, so the retry succeeds.
  fixture.calls.length = 0
  fixture.sensorExecuteQueue.length = 0
  const secondFixtureSensors = fixture.sensors
  const originalFetch = fixture.fetchFixture
  let scanned = false
  const patchedFetch: typeof originalFetch = async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/devices/scan')) { scanned = true; secondFixtureSensors.push({ name: 'DiFluid R2', info: { id: 'sensor:difluid:1' } }) }
    return originalFetch(input, init)
  }
  t.mock.method(globalThis, 'fetch', patchedFetch)
  fixture.sensorExecuteQueue.push(() => ({ status: 200, body: { result: { tds: 8.7 } } }))
  const tds = await measureTds()
  assert.equal(tds, 8.7)
  assert.equal(scanned, true)

  // A 404 from `execute` itself (sensor listed but the machine lost it) also triggers the same retry,
  // and the second attempt succeeds.
  fixture.calls.length = 0
  fixture.sensorExecuteQueue.length = 0
  fixture.sensorExecuteQueue.push(() => ({ status: 404, body: { message: 'Sensor not found' } }))
  fixture.sensorExecuteQueue.push(() => ({ status: 200, body: { result: { tds: 7.9 } } }))
  const secondTds = await measureTds()
  assert.equal(secondTds, 7.9)
  assert.deepEqual(fixture.calls.map((c) => `${c.method} ${c.path}`), ['GET /sensors', 'POST /sensors/sensor%3Adifluid%3A1/execute', 'GET /devices/scan', 'GET /sensors', 'POST /sensors/sensor%3Adifluid%3A1/execute'])
})

test('saveNewProfile detects Decaid\'s content-hash dedup (device test finding 1): an existing id/title back means nothing new was created', async (t) => {
  const fixture = fakeDecaid()
  t.mock.method(globalThis, 'fetch', fixture.fetchFixture)

  // Seed one existing profile, then force the POST to hand it straight back (as Decaid does when the
  // submitted profile hashes to the same id - an unchanged copy of the base profile, for example).
  const existing: DecaidProfileRecord = { id: 'profile:extractamundo-dos', profile: { title: 'Extractamundo Dos!', steps: [] } }
  fixture.profiles.set(existing.id!, existing)
  fixture.setForceDuplicateProfile(existing)

  const result = await saveNewProfile(baseRecord(), 'TEST Red Brick', { ring: 0.8, dose: 18, targetYield: 36 })
  assert.equal(result.created, false, 'the id already existed before this call, and the title does not match what was asked for')
  assert.equal(result.record.id, 'profile:extractamundo-dos')
  assert.deepEqual(fixture.calls.map((c) => `${c.method} ${c.path}`), ['GET /profiles', 'POST /profiles'], 'the existing-id list is fetched BEFORE the POST')
})

test('saveNewProfile reports created=true for a genuinely new id, unaffected by other existing profiles', async (t) => {
  const fixture = fakeDecaid()
  t.mock.method(globalThis, 'fetch', fixture.fetchFixture)
  fixture.profiles.set('profile:go-nuts', { id: 'profile:go-nuts', profile: { title: 'Go Nuts', steps: [] } })

  const result = await saveNewProfile(baseRecord(), 'Red Brick', { ring: 0.8, dose: 18, targetYield: 40 })
  assert.equal(result.created, true)
  assert.equal(result.record.profile?.title, 'Red Brick')
})

test('ensureEg1Grinder does not create a second grinder once one already exists', async (t) => {
  const fixture = fakeDecaid()
  t.mock.method(globalThis, 'fetch', fixture.fetchFixture)
  fixture.grinders.push({ id: 'grinder-existing', model: 'Weber EG-1 v3' })
  const result = await ensureEg1Grinder(5)
  assert.equal(result.created, false)
  assert.equal(result.grinder.id, 'grinder-existing')
  assert.deepEqual(fixture.calls.map((c) => `${c.method} ${c.path}`), ['GET /grinders'])
})

test('the wizard KV state resumes on reopen, and starts fresh (seed factors) when nothing is stored', async (t) => {
  const fixture = fakeDecaid()
  t.mock.method(globalThis, 'fetch', fixture.fetchFixture)

  const noFactors = await loadTriageFactors()
  assert.equal(noFactors.source, 'seed')
  const noResume = await loadWizardResumeState()
  assert.equal(noResume, undefined)

  const inProgress = { ...initialWizardState, step: 'omni' as const, bean: { ...initialWizardState.bean, roaster: 'Square Mile', name: 'Red Brick' } }
  await saveWizardResumeState(inProgress)
  const resumed = await loadWizardResumeState()
  assert.deepEqual(resumed, inProgress)

  fixture.kv.set('triage', { b_log_fluss: { wert: 0.12 } })
  const kvFactors = await loadTriageFactors()
  assert.equal(kvFactors.source, 'kv')
  assert.equal(kvFactors.factors.logFlowPerTick, 0.12)

  await discardWizardResumeState()
  assert.equal(await loadWizardResumeState(), undefined)
})

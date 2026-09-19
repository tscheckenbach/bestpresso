import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CLEANING_RESTORE_STORE_KEY,
  cleaningRestoreDecision,
  createCleaningRestoreStore,
} from '../src/features/cleaning/cleaningRestoreStore.ts'
import type { DecaidWorkflow } from '../src/api/decaid/types.ts'

const API_BASE = 'http://decaid.test/api/v1'
const FIXED_NOW = new Date('2026-09-19T12:34:56.000Z')
const espressoProfile = { title: 'Adaptive V2', beverage_type: 'espresso', steps: [{ name: 'Fill' }] }
const cleaningProfile = { title: 'Cleaning / Backflush', beverage_type: 'cleaning', steps: [{ name: 'Flush' }] }
const storedRestore = { profile: espressoProfile, context: { targetDoseWeight: 18, targetYield: 36 }, savedAt: FIXED_NOW.toISOString() }

const jsonResponse = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'Content-Type': 'application/json' },
})

test('cleaning restore decision restores only a cleaning workflow with a valid stored patch', () => {
  const cases: Array<{ name: string; workflow: DecaidWorkflow; stored: unknown; action: 'none' | 'restore' }> = [
    { name: 'workflow without profile', workflow: {}, stored: storedRestore, action: 'none' },
    { name: 'espresso workflow', workflow: { profile: espressoProfile }, stored: storedRestore, action: 'none' },
    { name: 'cleaning without stored data', workflow: { profile: cleaningProfile }, stored: null, action: 'none' },
    { name: 'cleaning with stored data', workflow: { profile: cleaningProfile }, stored: storedRestore, action: 'restore' },
    { name: 'cleaning with garbage data', workflow: { profile: cleaningProfile }, stored: { profile: 'broken', savedAt: 4 }, action: 'none' },
  ]

  for (const entry of cases) {
    const decision = cleaningRestoreDecision(entry.workflow, entry.stored)
    assert.equal(decision.action, entry.action, entry.name)
  }

  assert.deepEqual(cleaningRestoreDecision({ profile: cleaningProfile }, storedRestore), {
    action: 'restore',
    patch: { profile: espressoProfile, context: storedRestore.context },
  })
})

test('boot with a non-cleaning workflow performs no profile, workflow, or store write', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  let profileWrites = 0
  let workflowWrites = 0
  const store = createCleaningRestoreStore({
    apiBase: API_BASE,
    now: () => FIXED_NOW,
    fetch: async (url, init) => {
      calls.push({ url, init })
      return jsonResponse(storedRestore)
    },
  })

  await store.bootCleaningRestore({
    getWorkflow: async () => ({ profile: espressoProfile }),
    setMachineProfile: async () => { profileWrites += 1 },
    updateWorkflow: async () => { workflowWrites += 1; return {} },
    onRestored: () => assert.fail('non-cleaning boot must not restore'),
  })

  assert.equal(profileWrites, 0)
  assert.equal(workflowWrites, 0)
  assert.equal(calls.filter((call) => call.init?.method === 'DELETE').length, 0)
  assert.deepEqual(calls.map((call) => call.init?.method ?? 'GET'), ['GET'])
})

test('boot restores in profile, workflow, delete, callback order', async () => {
  const events: string[] = []
  const restoredWorkflow = { profile: espressoProfile, context: storedRestore.context }
  const store = createCleaningRestoreStore({
    apiBase: API_BASE,
    now: () => FIXED_NOW,
    fetch: async (_url, init) => {
      if (init?.method === 'DELETE') {
        events.push('delete')
        return new Response(null, { status: 204 })
      }
      return jsonResponse(storedRestore)
    },
  })

  await store.bootCleaningRestore({
    getWorkflow: async () => ({ profile: cleaningProfile }),
    onRestoreReady: (patch) => {
      events.push('ready')
      assert.deepEqual(patch, { profile: espressoProfile, context: storedRestore.context })
    },
    setMachineProfile: async (profile) => {
      events.push('profile')
      assert.deepEqual(profile, espressoProfile)
    },
    updateWorkflow: async (patch) => {
      events.push('workflow')
      assert.deepEqual(patch, { profile: espressoProfile, context: storedRestore.context })
      return restoredWorkflow
    },
    onRestored: (workflow) => {
      events.push('restored')
      assert.equal(workflow, restoredWorkflow)
    },
  })

  assert.deepEqual(events, ['ready', 'profile', 'workflow', 'delete', 'restored'])
})

test('load treats 200-null, 404, network failure, and garbage as absent without throwing', async () => {
  const responses: Array<() => Promise<Response>> = [
    async () => jsonResponse(null),
    async () => new Response(null, { status: 404 }),
    async () => { throw new Error('offline') },
    async () => jsonResponse({ profile: { title: '' }, context: [], savedAt: 'never' }),
  ]

  for (const response of responses) {
    const store = createCleaningRestoreStore({ apiBase: API_BASE, now: () => FIXED_NOW, fetch: response })
    await assert.doesNotReject(async () => assert.equal(await store.loadCleaningRestore(), null))
  }
})

test('save posts the profile, context, and injected ISO timestamp', async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const store = createCleaningRestoreStore({
    apiBase: API_BASE,
    now: () => FIXED_NOW,
    fetch: async (url, init) => {
      calls.push({ url, init })
      return new Response(null, { status: 204 })
    },
  })

  await store.saveCleaningRestore({ profile: espressoProfile, context: storedRestore.context })

  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, `${API_BASE}/store/streamline-app/${CLEANING_RESTORE_STORE_KEY}`)
  assert.equal(calls[0].init?.method, 'POST')
  assert.equal(new Headers(calls[0].init?.headers).get('Content-Type'), 'application/json')
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), storedRestore)
})

test('clear waits for an in-flight fire-and-forget save before deleting the key', async () => {
  const methods: string[] = []
  let finishPost: (() => void) | undefined
  const store = createCleaningRestoreStore({
    apiBase: API_BASE,
    now: () => FIXED_NOW,
    fetch: async (_url, init) => {
      const method = init?.method ?? 'GET'
      methods.push(method)
      if (method === 'POST') await new Promise<void>((resolve) => { finishPost = resolve })
      return new Response(null, { status: 204 })
    },
  })

  void store.saveCleaningRestore({ profile: espressoProfile })
  const clearing = store.clearCleaningRestore()
  await Promise.resolve()
  assert.deepEqual(methods, ['POST'])
  finishPost?.()
  await clearing
  assert.deepEqual(methods, ['POST', 'DELETE'])
})

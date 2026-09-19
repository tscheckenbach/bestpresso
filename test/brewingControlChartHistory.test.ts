import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { beforeEach } from 'node:test'
import type { ShotRecord } from '../src/api/decaid/types.ts'
import { getBeanBatchById, getShotById } from '../src/features/newCoffee/newCoffeeApi.ts'
import {
  clearBrewingChartHistoryCache,
  loadBrewingChartHistory,
  shotNeedsHistoryDetail,
} from '../src/features/brew/brewingControlChartHistory.ts'

const completeShot = (id: string, batchId: string | null, timestamp: string, overrides: Partial<ShotRecord> = {}): ShotRecord => ({
  id,
  timestamp,
  workflow: {
    name: 'Shared profile title',
    context: { beanBatchId: batchId, coffeeRoaster: null, coffeeName: null },
  },
  annotations: { drinkTds: 10.8, drinkEy: null, actualDoseWeight: 18, actualYield: 36 },
  ...overrides,
})

const beanIds: Record<string, string> = { 'batch-a': 'bean-1', 'batch-b': 'bean-1', 'batch-other': 'bean-2' }
const resolver = async (batchId: string) => beanIds[batchId]
const noDetail = async () => { throw new Error('unexpected detail request') }

beforeEach(clearBrewingChartHistoryCache)

test('only incomplete list rows load details; same bean across batches is retained and the current id is excluded', async () => {
  const current = completeShot('current', 'batch-a', '2026-09-19T12:00:00Z')
  const older = completeShot('older', 'batch-a', '2026-09-17T12:00:00Z')
  const incomplete: ShotRecord = { id: 'needs-detail', timestamp: '2026-09-18T12:00:00Z' }
  const otherBean = completeShot('other-bean', 'batch-other', '2026-09-16T12:00:00Z')
  const calls: string[] = []
  const result = await loadBrewingChartHistory({
    currentShot: current,
    shots: [current, incomplete, otherBean, older],
    getShot: async id => {
      calls.push(id)
      return completeShot(id, 'batch-b', '2026-09-18T12:00:00Z')
    },
    resolveBeanBatch: resolver,
  })

  assert.deepEqual(calls, ['needs-detail'])
  assert.deepEqual(result.points.map(point => point.id), ['older', 'needs-detail'])
  assert.equal(result.points[1].tdsPercent, 10.8)
  assert.equal(result.points[1].eyPercent, 21.6)
  assert.equal(result.points[1].doseG, 18)
  assert.equal(result.points[1].beverageG, 36)
  assert.equal(result.points.some(point => point.id === 'current'), false)
  assert.equal(result.points.some(point => point.id === 'other-bean'), false)
  assert.deepEqual(result.identity, { kind: 'bean', beanId: 'bean-1', heuristic: false })
})

test('a complete list row needs no detail while absent list fields do', () => {
  assert.equal(shotNeedsHistoryDetail(completeShot('complete', 'batch-a', '2026-09-19T12:00:00Z')), false)
  assert.equal(shotNeedsHistoryDetail({ id: 'partial', annotations: { drinkTds: 10 } }), true)
})

test('normalized roaster/name fallback is included and explicitly heuristic', async () => {
  const current = completeShot('current', null, '2026-09-19T12:00:00Z', {
    workflow: { context: { beanBatchId: null, coffeeRoaster: '  Example   Roaster ', coffeeName: ' Café Uno ' } },
  })
  const matching = completeShot('matching', null, '2026-09-18T12:00:00Z', {
    workflow: { context: { beanBatchId: null, coffeeRoaster: 'example roaster', coffeeName: 'café uno' } },
  })
  const result = await loadBrewingChartHistory({ currentShot: current, shots: [matching], getShot: noDetail, resolveBeanBatch: resolver })
  assert.deepEqual(result.points.map(point => point.id), ['matching'])
  assert.equal(result.heuristic, true)
  assert.deepEqual(result.identity, { kind: 'name', roaster: 'example roaster', name: 'café uno', heuristic: true })
})

test('an unreadable batch falls back to the marked name pair instead of a profile title', async () => {
  const named = (id: string): ShotRecord => completeShot(id, 'missing-batch', '2026-09-18T12:00:00Z', {
    workflow: { name: 'Same profile', context: { beanBatchId: 'missing-batch', coffeeRoaster: 'Roaster', coffeeName: 'Coffee' } },
  })
  const result = await loadBrewingChartHistory({
    currentShot: named('current'),
    shots: [named('older')],
    getShot: noDetail,
    resolveBeanBatch: async () => { throw new Error('404') },
  })
  assert.equal(result.heuristic, true)
  assert.deepEqual(result.points.map(point => point.id), ['older'])
})

test('an unknown current variety returns no history and makes no candidate detail requests', async () => {
  let calls = 0
  const result = await loadBrewingChartHistory({
    currentShot: { id: 'current', workflow: { name: 'Shared profile title', context: {} } },
    shots: [{ id: 'incomplete' }],
    getShot: async () => { calls++; return completeShot('incomplete', 'batch-a', '2026-09-18T12:00:00Z') },
    resolveBeanBatch: resolver,
  })
  assert.deepEqual(result.points, [])
  assert.equal(result.identity.kind, 'unknown')
  assert.equal(calls, 0)
})

test('detail loading never exceeds four concurrent requests', async () => {
  let active = 0
  let maximum = 0
  const summaries = Array.from({ length: 11 }, (_, index): ShotRecord => ({ id: `shot-${index}`, timestamp: `2026-09-${String(index + 1).padStart(2, '0')}T12:00:00Z` }))
  const result = await loadBrewingChartHistory({
    currentShot: completeShot('current', 'batch-a', '2026-09-19T12:00:00Z'),
    shots: summaries,
    getShot: async id => {
      active++
      maximum = Math.max(maximum, active)
      await new Promise(resolve => setTimeout(resolve, 3))
      active--
      return completeShot(id, 'batch-a', summaries.find(shot => shot.id === id)?.timestamp ?? '')
    },
    resolveBeanBatch: resolver,
    concurrency: 99,
  })
  assert.equal(maximum, 4)
  assert.equal(result.loaded, 11)
})

test('abort rejects without caching or returning late detail results', async () => {
  const controller = new AbortController()
  let calls = 0
  const incomplete: ShotRecord = { id: 'older', timestamp: '2026-09-18T12:00:00Z' }
  const loading = loadBrewingChartHistory({
    currentShot: completeShot('current', 'batch-a', '2026-09-19T12:00:00Z'),
    shots: [incomplete],
    getShot: async (id, signal) => {
      calls++
      await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }))
      return completeShot(id, 'batch-a', '2026-09-18T12:00:00Z')
    },
    resolveBeanBatch: resolver,
    signal: controller.signal,
  })
  await new Promise(resolve => setTimeout(resolve, 0))
  controller.abort()
  await assert.rejects(loading, (error: unknown) => error instanceof Error && error.name === 'AbortError')

  await loadBrewingChartHistory({
    currentShot: completeShot('current', 'batch-a', '2026-09-19T12:00:00Z'),
    shots: [incomplete],
    getShot: async id => { calls++; return completeShot(id, 'batch-a', '2026-09-18T12:00:00Z') },
    resolveBeanBatch: resolver,
  })
  assert.equal(calls, 2)
})

test('the bounded shot-id cache serves the second run without another detail request', async () => {
  let calls = 0
  const options = {
    currentShot: completeShot('current', 'batch-a', '2026-09-19T12:00:00Z'),
    shots: [{ id: 'older', timestamp: '2026-09-18T12:00:00Z' }],
    getShot: async (id: string) => { calls++; return completeShot(id, 'batch-a', '2026-09-18T12:00:00Z') },
    resolveBeanBatch: resolver,
  }
  assert.equal((await loadBrewingChartHistory(options)).points.length, 1)
  assert.equal((await loadBrewingChartHistory(options)).points.length, 1)
  assert.equal(calls, 1)
})

test('a failed detail counts as partial failure while successful points remain', async () => {
  const result = await loadBrewingChartHistory({
    currentShot: completeShot('current', 'batch-a', '2026-09-19T12:00:00Z'),
    shots: [{ id: 'good' }, { id: 'bad' }],
    getShot: async id => {
      if (id === 'bad') throw new Error('offline')
      return completeShot(id, 'batch-a', '2026-09-18T12:00:00Z')
    },
    resolveBeanBatch: resolver,
  })
  assert.deepEqual(result.points.map(point => point.id), ['good'])
  assert.equal(result.failed, 1)
  assert.equal(result.loaded, 1)
})

test('the hook requests exactly 100 records and aborts its detail plan on unmount', () => {
  const hook = readFileSync(new URL('../src/features/brew/useBrewingChartHistory.ts', import.meta.url), 'utf8')
  assert.match(hook, /getShotHistory\(100, 0\)/)
  assert.match(hook, /const controller = new AbortController\(\)/)
  assert.match(hook, /return \(\) => \{[\s\S]*active = false[\s\S]*controller\.abort\(\)/)
  assert.match(hook, /if \(!active \|\| controller\.signal\.aborted\) return[\s\S]*setCompleted/)
})

test('read-only shot and bean-batch helpers use the assumed paths and forward the abort signal', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ path: string; signal?: AbortSignal | null }> = []
  const controller = new AbortController()
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    calls.push({ path, signal: init?.signal })
    const body = path.includes('/bean-batches/') ? { id: 'batch/one', beanId: 'bean-1' } : { id: 'shot/one' }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    assert.equal((await getBeanBatchById('batch/one', controller.signal)).beanId, 'bean-1')
    assert.equal((await getShotById('shot/one', controller.signal)).id, 'shot/one')
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.deepEqual(calls.map(call => call.path), ['/api/v1/bean-batches/batch%2Fone', '/api/v1/shots/shot%2Fone'])
  assert.equal(calls.every(call => call.signal === controller.signal), true)
})

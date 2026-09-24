// #1066: which R2 value is stored. Decaid 0.8.6 resolves `execute measure` on the first result packet;
// the skin keeps listening on the sensor snapshot stream until the R2 ends its test. Mock sensor answers:
// first then end result, end status before/after the last result, time cap, quiet stream, R2 error packet,
// average statuses, no stream at all - plus the save path that tags `extras.kaffee.tdsErgebnis`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { ShotRecord } from '../src/api/decaid/types.ts'
import { buildLiveTdsUpdate, LiveTdsError, measureLiveTds, saveLiveTds } from '../src/features/brew/liveTds.ts'
import { measureTds } from '../src/features/newCoffee/newCoffeeOrchestrator.ts'
import {
  createR2ReadingTracker, measureR2Reading, R2_FOLLOW_UP_MAX_MS, R2_QUIET_MS, type OpenR2Stream, type R2Snapshot,
} from '../src/features/newCoffee/r2FinalReading.ts'

// -- scripted R2 behind a fake Decaid ------------------------------------------------------------------

interface Script {
  /** Snapshots Decaid publishes before `execute` answers (the answer is the first `tds` in here). */
  beforeAnswer: R2Snapshot[]
  /** Snapshots published during the follow-up, one batch per poll (200 ms each). */
  perPoll?: R2Snapshot[][]
  /** Overrides the execute answer (e.g. a Decaid 500). */
  executeStatus?: number
  executeBody?: unknown
}

function scriptedR2(script: Script) {
  let clock = 0
  let deliver: ((snapshot: R2Snapshot) => void) | undefined
  let closed = 0
  const polls = [...(script.perPoll ?? [])]
  const calls: string[] = []
  const bodies: unknown[] = []
  const openStream: OpenR2Stream = async (_id, onSnapshot) => {
    deliver = onSnapshot
    return { close: () => { closed += 1 } }
  }
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace(/^\/api\/v1/, '')
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${path}`)
    if (path === '/sensors') return json(200, [{ id: 'F4:12:34', info: { name: 'DiFluid R2', vendor: 'DiFluid' } }])
    if (path.endsWith('/execute')) {
      for (const snapshot of script.beforeAnswer) deliver?.(snapshot)
      if (script.executeStatus) return json(script.executeStatus, script.executeBody ?? {})
      const first = script.beforeAnswer.find((s) => typeof s.tds === 'number')
      return json(200, { status: 'ok', result: { reading: { tds: first?.tds } } })
    }
    const shot = /^\/shots\/([^/]+)$/.exec(path)
    if (shot && method === 'GET') return json(200, { id: 'shot-1', annotations: { actualDoseWeight: 18, actualYield: 36, extras: { kaffee: { rolle: 'routine' } } } })
    if (shot && method === 'PUT') { bodies.push(JSON.parse(String(init?.body))); return json(200, bodies.at(-1)) }
    return json(404, { message: `unexpected ${method} ${path}` })
  }
  const sleep = async (ms: number) => {
    clock += ms
    for (const snapshot of polls.shift() ?? []) deliver?.(snapshot)
  }
  return { fetchImpl, openStream, sleep, now: () => clock, calls, bodies, closedCount: () => closed, elapsed: () => clock }
}

async function withFetch<T>(fetchImpl: typeof fetch | ((input: string | URL | Request, init?: RequestInit) => Promise<Response>), run: () => Promise<T>) {
  const original = globalThis.fetch
  globalThis.fetch = fetchImpl as typeof fetch
  try { return await run() } finally { globalThis.fetch = original }
}

const reading = (tds: number): R2Snapshot => ({ tds, temperatureC: 40 } as R2Snapshot)
const status = (name: string, measuring: boolean | null): R2Snapshot => ({ status: name, measuring })

// -- the wait itself -----------------------------------------------------------------------------------

test('stable single test: end status before the only result -> end value at once, no "still measuring"', async () => {
  const r2 = scriptedR2({ beforeAnswer: [status('started', true), status('finished', false), reading(10.62)] })
  const firsts: number[] = []
  const result = await withFetch(r2.fetchImpl, () => measureR2Reading('F4:12:34', { openStream: r2.openStream, sleep: r2.sleep, now: r2.now, onFirstReading: (t) => firsts.push(t) }))
  assert.deepEqual(result, { tds: 10.62, ergebnis: 'endwert', erstwert: 10.62 })
  assert.deepEqual(firsts, [])
  assert.equal(r2.elapsed(), 0)
  assert.equal(r2.closedCount(), 1)
})

test('loop test (temperature not stable): stores the value the R2 ends on, not the first one', async () => {
  const r2 = scriptedR2({
    beforeAnswer: [status('unknown_7', null), status('unknown_8', null), reading(10.93)],
    perPoll: [[], [status('unknown_8', null)], [reading(10.81)], [], [status('unknown_8', null), reading(10.72)], [status('loop_finished', false)], [reading(10.70)]],
  })
  const firsts: number[] = []
  const result = await withFetch(r2.fetchImpl, () => measureR2Reading('F4:12:34', { openStream: r2.openStream, sleep: r2.sleep, now: r2.now, onFirstReading: (t) => firsts.push(t) }))
  assert.deepEqual(result, { tds: 10.7, ergebnis: 'endwert', erstwert: 10.93 })
  assert.deepEqual(firsts, [10.93])
  assert.ok(r2.elapsed() < R2_FOLLOW_UP_MAX_MS)
})

test('end status after the last result: waits a short grace, then takes that last result', async () => {
  const r2 = scriptedR2({
    beforeAnswer: [status('unknown_7', null), reading(11.02)],
    perPoll: [[reading(10.88)], [status('loop_finished', false)]],
  })
  const result = await withFetch(r2.fetchImpl, () => measureR2Reading('F4:12:34', { openStream: r2.openStream, sleep: r2.sleep, now: r2.now }))
  assert.deepEqual(result, { tds: 10.88, ergebnis: 'endwert', erstwert: 11.02 })
})

test('no end within the cap: the last result is stored and marked as unconfirmed', async () => {
  const busy = Array.from({ length: 200 }, (_, i) => [status('unknown_8', null), reading(10.9 - (i % 3) / 100)])
  const r2 = scriptedR2({ beforeAnswer: [status('unknown_7', null), reading(10.95)], perPoll: busy })
  const result = await withFetch(r2.fetchImpl, () => measureR2Reading('F4:12:34', { openStream: r2.openStream, sleep: r2.sleep, now: r2.now }))
  assert.equal(result.ergebnis, 'letzterwert')
  assert.equal(result.erstwert, 10.95)
  assert.ok(r2.elapsed() >= R2_FOLLOW_UP_MAX_MS && r2.elapsed() < R2_FOLLOW_UP_MAX_MS + 1000)
})

test('stream goes quiet without an end status: stops after the quiet window', async () => {
  const r2 = scriptedR2({ beforeAnswer: [status('unknown_7', null), reading(10.4)] })
  const result = await withFetch(r2.fetchImpl, () => measureR2Reading('F4:12:34', { openStream: r2.openStream, sleep: r2.sleep, now: r2.now }))
  assert.deepEqual(result, { tds: 10.4, ergebnis: 'letzterwert', erstwert: 10.4 })
  assert.ok(r2.elapsed() >= R2_QUIET_MS && r2.elapsed() < R2_QUIET_MS + 1000)
})

test('an R2 error packet mid-test keeps the last good result, marked unconfirmed', async () => {
  const r2 = scriptedR2({
    beforeAnswer: [status('unknown_7', null), reading(10.9)],
    perPoll: [[reading(10.8)], [{ error: 'no_liquid', measuring: false }], [reading(3.1)]],
  })
  const result = await withFetch(r2.fetchImpl, () => measureR2Reading('F4:12:34', { openStream: r2.openStream, sleep: r2.sleep, now: r2.now }))
  assert.deepEqual(result, { tds: 10.8, ergebnis: 'letzterwert', erstwert: 10.9 })
})

test('a malformed packet (Decaid protocol error, no "measuring") does not end the wait', async () => {
  const r2 = scriptedR2({
    beforeAnswer: [status('unknown_7', null), reading(10.9)],
    perPoll: [[{ error: 'invalid packet checksum' }], [reading(10.75)], [status('loop_finished', false), reading(10.74)]],
  })
  const result = await withFetch(r2.fetchImpl, () => measureR2Reading('F4:12:34', { openStream: r2.openStream, sleep: r2.sleep, now: r2.now }))
  assert.deepEqual(result, { tds: 10.74, ergebnis: 'endwert', erstwert: 10.9 })
})

test('average test: its mean sits in package 3, which Decaid 0.8.6 drops -> never marked as end value', async () => {
  const r2 = scriptedR2({
    beforeAnswer: [status('average_started', true), status('average_ongoing', true), reading(10.6)],
    perPoll: [[status('average_ongoing', true), reading(10.5)], [status('average_finished', false)]],
  })
  const result = await withFetch(r2.fetchImpl, () => measureR2Reading('F4:12:34', { openStream: r2.openStream, sleep: r2.sleep, now: r2.now }))
  assert.deepEqual(result, { tds: 10.5, ergebnis: 'letzterwert', erstwert: 10.6 })
})

test('no snapshot stream: Decaid\'s first reading, marked as such (pre-#1066 behaviour)', async () => {
  const r2 = scriptedR2({ beforeAnswer: [reading(10.9)] })
  const result = await withFetch(r2.fetchImpl, () => measureR2Reading('F4:12:34', { openStream: async () => undefined, sleep: r2.sleep, now: r2.now }))
  assert.deepEqual(result, { tds: 10.9, ergebnis: 'erstwert', erstwert: 10.9 })
})

test('under plain Node the default stream is off, so the wizard path still answers with the first reading', async () => {
  const r2 = scriptedR2({ beforeAnswer: [reading(9.8)] })
  assert.equal(await withFetch(r2.fetchImpl, () => measureTds()), 9.8)
})

test('a failing execute propagates unchanged and still closes the stream', async () => {
  const r2 = scriptedR2({ beforeAnswer: [], executeStatus: 500, executeBody: { status: 'error', message: 'TimeoutException after 0:00:30.000000: Timed out waiting for R2 reading' } })
  await assert.rejects(
    withFetch(r2.fetchImpl, () => measureLiveTds({ attempts: 1, openStream: r2.openStream, sleep: r2.sleep, now: r2.now, log: () => {} })),
    (error: unknown) => error instanceof LiveTdsError && error.code === 'measureTimeout',
  )
  assert.equal(r2.closedCount(), 1)
})

test('closing the window during the follow-up stops the wait and writes nothing', async () => {
  const r2 = scriptedR2({ beforeAnswer: [status('unknown_7', null), reading(10.9)] })
  let active = true
  const sleep = async (ms: number) => { await r2.sleep(ms); active = false }
  await assert.rejects(withFetch(r2.fetchImpl, () => measureLiveTds({ openStream: r2.openStream, sleep, now: r2.now, isActive: () => active, log: () => {} })))
  assert.ok(!r2.calls.some((c) => c.startsWith('PUT')))
})

test('tracker: a new test phase after an end status resets the end marker', () => {
  let clock = 0
  const tracker = createR2ReadingTracker(() => clock)
  tracker.push(status('finished', false))
  tracker.push(status('started', true))
  clock = 1500
  assert.equal(tracker.outcome(10, 0), undefined)
})

// -- the stored record ----------------------------------------------------------------------------------

test('measure -> save tags the stored value and keeps the first reading for comparison', async () => {
  const r2 = scriptedR2({
    beforeAnswer: [status('unknown_7', null), reading(10.93)],
    perPoll: [[reading(10.7)], [status('loop_finished', false), reading(10.68)]],
  })
  const saved = await withFetch(r2.fetchImpl, async () => {
    const measured = await measureLiveTds({ openStream: r2.openStream, sleep: r2.sleep, now: r2.now, log: () => {} })
    return saveLiveTds('shot-1', measured, undefined, () => new Date('2026-09-24T09:00:00Z'))
  })
  assert.deepEqual(saved, { tds: 10.68, ey: 21.36 })
  assert.deepEqual(r2.calls.filter((c) => c.startsWith('PUT')), ['PUT /shots/shot-1'])
  const kaffee = (r2.bodies[0] as { annotations: { extras: { kaffee: Record<string, unknown> } } }).annotations.extras.kaffee
  assert.deepEqual(kaffee, { rolle: 'routine', tdsGeraet: 'difluid_r2', tdsAm: '2026-09-24T09:00:00.000Z', tdsErgebnis: 'endwert', tdsErstwert: 10.93 })
})

test('update payload carries tdsErgebnis/tdsErstwert, and drops a stale tag when none is given', () => {
  const shot: Pick<ShotRecord, 'annotations'> = { annotations: { extras: { kaffee: { rolle: 'routine', tdsErgebnis: 'endwert', tdsErstwert: 11 } } } }
  const tagged = buildLiveTdsUpdate(shot, 10.68, 21.36, new Date(0), { ergebnis: 'endwert', erstwert: 10.93 })
  assert.deepEqual((tagged.annotations.extras as { kaffee: object }).kaffee, {
    rolle: 'routine', tdsGeraet: 'difluid_r2', tdsAm: '1970-01-01T00:00:00.000Z', tdsErgebnis: 'endwert', tdsErstwert: 10.93,
  })
  const untagged = buildLiveTdsUpdate(shot, 10.5, undefined, new Date(0))
  assert.deepEqual(Object.keys((untagged.annotations.extras as { kaffee: object }).kaffee).sort(), ['rolle', 'tdsAm', 'tdsGeraet'])
})

// -- UI wiring (source guards) ------------------------------------------------------------------------------

test('the live window shows "still measuring" with the first reading and saves the tagged reading', () => {
  const action = readFileSync(new URL('../src/features/brew/LiveTdsAction.tsx', import.meta.url), 'utf8')
  assert.match(action, /onFirstReading: \(firstTds\) => \{ if \(mounted\.current\) setPhase\(\{ kind: 'measuring', firstTds \}\) \}/)
  assert.match(action, /t\('brew\.liveTds\.settlingStatus', \{ tds: formatDecimal\(phase\.firstTds, 2\) \}\)/)
  assert.match(action, /saveLiveTds\(shotId, reading, fallbackYield\)/)
  // "Erneut versuchen" after a failed save repeats the write with the same tagged reading.
  assert.match(action, /save\(phase\.reading\)/)
})

test('the snapshot stream drops Decaid\'s replayed last snapshot before arming', () => {
  const source = readFileSync(new URL('../src/features/newCoffee/r2FinalReading.ts', import.meta.url), 'utf8')
  assert.match(source, /if \(!armed\) return/)
  assert.match(source, /\/sensors\/\$\{sensorPathSegment\(sensorId\)\}\/snapshot/)
})

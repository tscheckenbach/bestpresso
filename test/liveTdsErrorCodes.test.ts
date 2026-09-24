// Error handling for "TDS messen" (Tobs 2026-09-20, after five silent HTTP 500s in a row): every failure
// carries a short id (TDS-01 … TDS-08) plus one concrete instruction, device-side failures are repeated
// automatically, and each attempt leaves a diagnostic line behind.
//
// The bodies below are verbatim from the machine (device probe 2026-09-20, Decaid 0.8.6):
//   POST /sensors/F4:…/execute {"commandId":"measure","params":{"timeout":0.01}}
//     -> 500 {"status":"error","message":"TimeoutException after 0:00:00.010000: Timed out waiting for R2 reading"}
//   … {"commandId":"kaputt"}   -> 500 {"status":"error","message":"Unsupported operation: Unsupported R2 command: kaputt"}
//   … on an unknown sensor id  -> 404 {"error":"Sensor not found: AA:BB:CC:DD:EE:FF"}
//   … {"commandId":"measure","params":{"timeout":30}}
//     -> 200 {"status":"ok","result":{"reading":{"timestamp":"…","tds":13.58,"temperature":21.3,"temperatureC":21.3,"refractiveIndex":1.35721}}}
import assert from 'node:assert/strict'
import test, { after, before } from 'node:test'
import { de } from '../src/i18n/de/index.ts'
import { en } from '../src/i18n/en/index.ts'
import { loadLanguage, setActiveLanguage, t } from '../src/i18n/index.ts'
import {
  classifyTdsError, isRetryableTdsError, LIVE_TDS_ERROR_IDS, LiveTdsAborted, LiveTdsError,
  measureLiveTds, type LiveTdsDiagnostic, type LiveTdsErrorCode, type LiveTdsRetryInfo,
} from '../src/features/brew/liveTds.ts'
import { liveTdsRetryNotice } from '../src/features/brew/liveTdsRetryNotice.ts'
import { NewCoffeeApiError } from '../src/features/newCoffee/newCoffeeApi.ts'
import { SensorNotFoundError } from '../src/features/newCoffee/newCoffeeOrchestrator.ts'

before(() => { loadLanguage('de'); setActiveLanguage('de') })
after(() => setActiveLanguage('en'))

/** What `apiError()` makes of a Decaid error body: `message` first, `error` second. */
const decaidError = (status: number, body: { message?: string; error?: string }) =>
  new NewCoffeeApiError(body.message || body.error || `Decaid returned ${status}`, status)

const TIMEOUT_BODY = { status: 'error', message: 'TimeoutException after 0:00:00.010000: Timed out waiting for R2 reading' }
const UNSUPPORTED_BODY = { status: 'error', message: 'Unsupported operation: Unsupported R2 command: kaputt' }
const NOT_FOUND_BODY = { error: 'Sensor not found: AA:BB:CC:DD:EE:FF' }
const OK_BODY = { status: 'ok', result: { reading: { timestamp: '2026-09-20T11:10:24.762080', tds: 13.58, temperature: 21.3, temperatureC: 21.3, refractiveIndex: 1.35721 } } }
// Driver texts from decaid v0.8.6 difluid_r2_sensor.dart / difluid_r2_protocol.dart, wrapped by the
// handler as `message: e.toString()` — Dart prefixes plain `Exception`s with "Exception: ".
const NO_LIQUID_BODY = { status: 'error', message: 'Exception: no_liquid' }
const DISCONNECTED_BODY = { status: 'error', message: 'Exception: R2 disconnected' }
const NO_SERVICE_BODY = { status: 'error', message: 'Exception: Expected service 000000ee-… not found. Discovered services: [1800, 1801]' }

// -- classification ---------------------------------------------------------------------------------

test('TDS-04: the timeout body from the device is a timeout, whatever the sensor list says afterwards', () => {
  for (const present of [true, false, undefined]) {
    const failure = classifyTdsError(decaidError(500, TIMEOUT_BODY), present)
    assert.equal(failure.code, 'measureTimeout')
    assert.match(failure.detail!, /^TimeoutException after 0:00:00\.010000/)
  }
})

test('TDS-03: a 5xx the R2 answered while still connected is a rejected measurement, with its text', () => {
  const unsupported = classifyTdsError(decaidError(500, UNSUPPORTED_BODY), true)
  assert.equal(unsupported.code, 'measureRejected')
  assert.equal(unsupported.detail, 'Unsupported operation: Unsupported R2 command: kaputt')
  const noLiquid = classifyTdsError(decaidError(500, NO_LIQUID_BODY), true)
  assert.equal(noLiquid.code, 'measureRejected')
  // The `Exception: ` wrapper says nothing, so it is stripped: the UI maps `no_liquid` to plain words.
  assert.equal(noLiquid.detail, 'no_liquid')
})

test('TDS-03 details are cut at 80 characters so the error line stays readable', () => {
  const long = classifyTdsError(decaidError(500, { message: `Exception: ${'x'.repeat(400)}` }), true)
  assert.equal(long.detail!.length, 80)
  assert.ok(long.detail!.endsWith('…'))
})

test('TDS-02: the R2 dropping off the sensor list, or saying so itself, is a lost connection', () => {
  assert.equal(classifyTdsError(decaidError(500, UNSUPPORTED_BODY), false).code, 'sensorDisconnected')
  assert.equal(classifyTdsError(decaidError(500, DISCONNECTED_BODY), true).code, 'sensorDisconnected')
  assert.equal(classifyTdsError(decaidError(500, NO_SERVICE_BODY), true).code, 'sensorDisconnected')
})

test('TDS-01: no R2 at all — the 404 body and the orchestrator error mean the same thing', () => {
  assert.equal(classifyTdsError(decaidError(404, NOT_FOUND_BODY), false).code, 'sensorNotFound')
  assert.equal(classifyTdsError(new SensorNotFoundError(), false).code, 'sensorNotFound')
})

test('TDS-05/06/07: no usable value, a failed write and a mismatched shot keep their own codes', () => {
  assert.equal(classifyTdsError(new Error('sensorNoTds'), true).code, 'sensorNoTds')
  assert.equal(classifyTdsError(new LiveTdsError('saveFailed', 'db locked')).code, 'saveFailed')
  assert.equal(classifyTdsError(new LiveTdsError('shotMismatch')).code, 'shotMismatch')
})

test('TDS-08: anything without a Decaid status stays an unknown error, but keeps its text', () => {
  const failure = classifyTdsError(new Error('socket closed'), true)
  assert.equal(failure.code, 'unknown')
  assert.equal(failure.detail, 'socket closed')
})

test('only device-side failures are worth repeating automatically', () => {
  assert.deepEqual(
    (Object.keys(LIVE_TDS_ERROR_IDS) as LiveTdsErrorCode[]).filter(isRetryableTdsError).sort(),
    ['measureRejected', 'measureTimeout', 'sensorDisconnected'],
  )
})

test('every code has a stable id that German and English actually print', () => {
  assert.deepEqual(Object.values(LIVE_TDS_ERROR_IDS), ['TDS-01', 'TDS-02', 'TDS-03', 'TDS-04', 'TDS-05', 'TDS-06', 'TDS-07', 'TDS-08'])
  for (const [code, id] of Object.entries(LIVE_TDS_ERROR_IDS)) {
    const key = `brew.liveTds.error.${code}` as keyof typeof en
    assert.ok(de[key]?.startsWith(`${id} · `), `de ${key}`)
    assert.ok(en[key]?.startsWith(`${id} · `), `en ${key}`)
    // Each line ends in something Tobs can do, not just a diagnosis.
    assert.ok(de[key]!.split('. ').length >= 2, `de ${key} has no instruction`)
  }
})

test('the rejected-measurement line names the id and the device text', () => {
  const line = t('brew.liveTds.error.measureRejected', { detail: t('brew.liveTds.r2.noLiquid') })
  assert.equal(line, 'TDS-03 · R2 meldet Fehler: keine Flüssigkeit auf der Linse. Probe prüfen, Linse trocken wischen, erneut versuchen.')
})

// -- fake Decaid, scriptable over time ---------------------------------------------------------------

const R2 = [{ id: 'F4:12:FA:CE:6A:96', info: { name: 'DiFluid R2', vendor: 'DiFluid' } }]

function fakeDecaid(script: { sensors?: unknown[][]; execute?: Array<{ status: number; body: unknown }> }) {
  const calls: string[] = []
  const sensors = [...(script.sensors ?? [R2])]
  const execute = [...(script.execute ?? [])]
  let lastSensors: unknown[] = sensors[0] ?? R2
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace(/^\/api\/v1/, '')
    calls.push(`${init?.method ?? 'GET'} ${path}`)
    if (path === '/sensors') { lastSensors = sensors.shift() ?? lastSensors; return json(200, lastSensors) }
    if (path === '/devices/scan') return json(200, [])
    if (/^\/sensors\/[^/]+\/execute$/.test(path)) { const next = execute.shift() ?? { status: 500, body: { message: 'script exhausted' } }; return json(next.status, next.body) }
    return json(404, { error: `unexpected ${path}` })
  }
  return { calls, fetchImpl }
}

async function withFetch<T>(fixture: ReturnType<typeof fakeDecaid>, run: () => Promise<T>) {
  const original = globalThis.fetch
  globalThis.fetch = fixture.fetchImpl as typeof fetch
  try { return await run() } finally { globalThis.fetch = original }
}

/** A clock the sleeps drive: `waitForR2` gives up after eight seconds of it. */
function fakeClock() {
  let millis = 0
  const log: number[] = []
  return { now: () => millis, log, sleep: async (ms: number) => { log.push(ms); millis += ms } }
}

const collect = () => { const entries: LiveTdsDiagnostic[] = []; return { entries, log: (entry: LiveTdsDiagnostic) => entries.push(entry) } }

// -- automatic repeat --------------------------------------------------------------------------------

test('a 500 with the R2 gone is repeated once the R2 is listed again — exactly two polls in between', async () => {
  const fixture = fakeDecaid({
    sensors: [R2, [], R2, R2],
    execute: [{ status: 500, body: UNSUPPORTED_BODY }, { status: 200, body: OK_BODY }],
  })
  const clock = fakeClock()
  const diagnostics = collect()
  const retries: LiveTdsRetryInfo[] = []
  const tds = await withFetch(fixture, () => measureLiveTds({ ...clock, log: diagnostics.log, onRetry: (info) => {
    assert.equal(fixture.calls[fixture.calls.length - 1], 'GET /sensors')
    retries.push(info)
  } }))
  assert.equal(tds.tds, 13.58)
  assert.deepEqual(fixture.calls, [
    'GET /sensors', 'POST /sensors/F4:12:FA:CE:6A:96/execute',
    'GET /sensors', // the R2 is gone -> TDS-02
    'GET /sensors', // one second later it is back
    'GET /sensors', 'POST /sensors/F4:12:FA:CE:6A:96/execute',
  ])
  assert.deepEqual(clock.log, [1000])
  assert.deepEqual(retries, [{ attempt: 2, attempts: 3, reason: 'disconnected', code: 'sensorDisconnected', detail: 'Unsupported operation: Unsupported R2 command: kaputt' }])
  assert.equal(liveTdsRetryNotice(retries[0]), 'R2 verbindet neu … (Versuch 2/3)')
  assert.equal(diagnostics.entries[0].code, 'sensorDisconnected')
  assert.equal(diagnostics.entries[0].sensorPresent, false)
  assert.equal(diagnostics.entries[0].httpStatus, 500)
  assert.equal(diagnostics.entries[1].code, 'ok')
})

test('the R2 never coming back stops after eight seconds of polling and reports TDS-02', async () => {
  const fixture = fakeDecaid({ sensors: [R2, []], execute: [{ status: 500, body: UNSUPPORTED_BODY }] })
  const clock = fakeClock()
  await assert.rejects(
    withFetch(fixture, () => measureLiveTds({ ...clock, attempts: 2, log: () => {} })),
    (error: unknown) => error instanceof LiveTdsError && error.code === 'sensorDisconnected',
  )
  assert.equal(clock.log.length, 8)
  assert.equal(clock.log.reduce((sum, ms) => sum + ms, 0), 8000)
})

test('three rejected measurements in a row end in TDS-03 with the device text, and nothing is written', async () => {
  const rejected = { status: 500, body: NO_LIQUID_BODY }
  const fixture = fakeDecaid({ sensors: [R2], execute: [rejected, rejected, rejected] })
  const clock = fakeClock()
  const diagnostics = collect()
  const failure = await withFetch(fixture, () => measureLiveTds({ ...clock, log: diagnostics.log }).then(() => undefined, (error: unknown) => error))
  assert.ok(failure instanceof LiveTdsError)
  assert.equal(failure.code, 'measureRejected')
  assert.equal(failure.detail, 'no_liquid')
  const line = t('brew.liveTds.error.measureRejected', { detail: t('brew.liveTds.r2.noLiquid') })
  assert.ok(line.includes(LIVE_TDS_ERROR_IDS.measureRejected))
  assert.ok(line.includes('keine Flüssigkeit'))
  assert.equal(fixture.calls.filter((call) => call.includes('/execute')).length, 3)
  // The R2 stayed connected, so no reconnect wait was needed.
  assert.deepEqual(clock.log, [])
  assert.ok(!fixture.calls.some((call) => call.startsWith('PUT')))
  assert.deepEqual(diagnostics.entries.map((entry) => entry.attempt), [1, 2, 3])
  assert.equal(diagnostics.entries[2].bodyExcerpt, 'no_liquid')
})

test('a present R2 plus HTTP 500 repeats the measurement with TDS-03, never reconnect wording', async () => {
  const fixture = fakeDecaid({
    sensors: [R2],
    execute: [{ status: 500, body: UNSUPPORTED_BODY }, { status: 200, body: OK_BODY }],
  })
  const retries: LiveTdsRetryInfo[] = []
  await withFetch(fixture, () => measureLiveTds({ ...fakeClock(), onRetry: info => {
    assert.equal(fixture.calls[fixture.calls.length - 1], 'GET /sensors')
    retries.push(info)
  }, log: () => {} }))
  assert.deepEqual(retries, [{ attempt: 2, attempts: 3, reason: 'rejected', code: 'measureRejected', detail: 'Unsupported operation: Unsupported R2 command: kaputt' }])
  assert.equal(liveTdsRetryNotice(retries[0]), 'Messung wird wiederholt … (TDS-03; Versuch 2/3)')
  assert.doesNotMatch(liveTdsRetryNotice(retries[0]), /verbindet neu/)
})

test('a timeout retry carries TDS-04 as its cause instead of reconnect wording', async () => {
  const fixture = fakeDecaid({
    sensors: [R2],
    execute: [{ status: 500, body: TIMEOUT_BODY }, { status: 200, body: OK_BODY }],
  })
  const retries: LiveTdsRetryInfo[] = []
  await withFetch(fixture, () => measureLiveTds({ ...fakeClock(), onRetry: info => retries.push(info), log: () => {} }))
  assert.equal(retries[0].reason, 'timeout')
  assert.equal(retries[0].code, 'measureTimeout')
  assert.equal(liveTdsRetryNotice(retries[0]), 'Messung wird wiederholt … (TDS-04; Versuch 2/3)')
})

test('closing the window during the reconnect wait aborts: no second measurement, no write', async () => {
  const fixture = fakeDecaid({ sensors: [R2, []], execute: [{ status: 500, body: UNSUPPORTED_BODY }, { status: 200, body: OK_BODY }] })
  const clock = fakeClock()
  let open = true
  await assert.rejects(
    withFetch(fixture, () => measureLiveTds({
      now: clock.now,
      sleep: async (ms) => { clock.log.push(ms); open = false; await clock.sleep(0) },
      isActive: () => open,
      log: () => {},
    })),
    (error: unknown) => error instanceof LiveTdsAborted,
  )
  assert.equal(fixture.calls.filter((call) => call.includes('/execute')).length, 1)
  assert.ok(!fixture.calls.some((call) => call.startsWith('PUT')))
})

test('a reading outside the plausible range is TDS-05, not a stored value', async () => {
  const fixture = fakeDecaid({ sensors: [R2], execute: [{ status: 200, body: { status: 'ok', result: { reading: { tds: 91.4 } } } }] })
  await assert.rejects(
    withFetch(fixture, () => measureLiveTds({ ...fakeClock(), log: () => {} })),
    (error: unknown) => error instanceof LiveTdsError && error.code === 'sensorNoTds' && error.detail === '91.4',
  )
  assert.ok(!fixture.calls.some((call) => call.startsWith('PUT')))
})

test('the 1.0 percent floor rejects a reading just below it and accepts one just above it', async () => {
  const below = fakeDecaid({ sensors: [R2], execute: [{ status: 200, body: { status: 'ok', result: { reading: { tds: 0.99 } } } }] })
  await assert.rejects(
    withFetch(below, () => measureLiveTds({ ...fakeClock(), attempts: 1, log: () => {} })),
    (error: unknown) => error instanceof LiveTdsError && error.code === 'sensorNoTds' && error.detail === '0.99',
  )
  const above = fakeDecaid({ sensors: [R2], execute: [{ status: 200, body: { status: 'ok', result: { reading: { tds: 1.01 } } } }] })
  assert.equal(await withFetch(above, () => measureLiveTds({ ...fakeClock(), attempts: 1, log: () => {} })).then((r) => r.tds), 1.01)
  assert.equal(t('liveTdsNotice.invalidReading', { detail: '0' }), 'TDS-05 · Messwert 0 ist unplausibel. Linse benetzt? Erneut messen.')
})

test('the real 404 body from an unknown sensor id arrives as TDS-01 through the whole stack', async () => {
  const fixture = fakeDecaid({ sensors: [R2, R2, R2], execute: [{ status: 404, body: NOT_FOUND_BODY }, { status: 404, body: NOT_FOUND_BODY }] })
  await assert.rejects(
    withFetch(fixture, () => measureLiveTds({ ...fakeClock(), log: () => {} })),
    (error: unknown) => error instanceof LiveTdsError && error.code === 'sensorNotFound',
  )
})

test('each attempt leaves one diagnostic line, and no body excerpt grows past 300 characters', async () => {
  const fixture = fakeDecaid({ sensors: [R2], execute: [{ status: 500, body: { message: 'Exception: '.concat('y'.repeat(900)) } }] })
  const diagnostics = collect()
  await withFetch(fixture, () => measureLiveTds({ ...fakeClock(), attempts: 1, log: diagnostics.log }).catch(() => undefined))
  assert.equal(diagnostics.entries.length, 1)
  const entry = diagnostics.entries[0]
  assert.equal(entry.bodyExcerpt!.length, 300)
  assert.deepEqual(Object.keys(entry).sort(), ['attempt', 'bodyExcerpt', 'code', 'durationMs', 'httpStatus', 'sensorPresent'])
})

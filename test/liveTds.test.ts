// "TDS messen" in the finished pull window: pure payload/EY logic, the measure -> save request sequence
// against a fake Decaid, and source guards for the UI wiring (shot id only from the matched session, no
// button for demo/cleaning/active pulls, nothing written after the window closed mid-measurement).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { before } from 'node:test'
import type { ShotRecord } from '../src/api/decaid/types.ts'
import { loadLanguage, setActiveLanguage } from '../src/i18n/index.ts'
import {
  buildLiveTdsUpdate, LiveTdsError, liveTdsExtractionYield, liveTdsMeasureError, liveTdsResultText, measureLiveTds, saveLiveTds,
} from '../src/features/brew/liveTds.ts'
import { SensorNotFoundError } from '../src/features/newCoffee/newCoffeeOrchestrator.ts'

before(() => loadLanguage('de'))

const baseShot = (): ShotRecord => ({
  id: 'shot-1',
  workflow: { context: { targetDoseWeight: 18, targetYield: 36, grinderSetting: '1.0' } } as ShotRecord['workflow'],
  annotations: {
    actualDoseWeight: 18.2, actualYield: 36.4, enjoyment: 80, espressoNotes: 'nussig',
    extras: { other: { keep: true }, kaffee: { rolle: 'start', vorhersageStriche: 8 } },
  },
})

test('EY uses actual dose and yield, falls back to workflow dose and the live weight', () => {
  assert.equal(liveTdsExtractionYield(baseShot(), 9.5), 19)
  const noActuals: ShotRecord = { ...baseShot(), annotations: {} }
  assert.equal(liveTdsExtractionYield(noActuals, 9.5, 36), 19)
  assert.equal(liveTdsExtractionYield(noActuals, 9.5), undefined)
  assert.equal(liveTdsExtractionYield({ annotations: { actualYield: 36 } }, 9.5), undefined)
})

test('update payload replaces only drinkTds/drinkEy and keeps every other annotation', () => {
  const measuredAt = new Date('2026-09-18T19:00:00Z')
  const body = buildLiveTdsUpdate(baseShot(), 9.52, 19.04, measuredAt)
  assert.deepEqual(body, {
    annotations: {
      actualDoseWeight: 18.2, actualYield: 36.4, drinkTds: 9.52, drinkEy: 19.04, enjoyment: 80, espressoNotes: 'nussig',
      extras: { other: { keep: true }, kaffee: { rolle: 'start', vorhersageStriche: 8, tdsGeraet: 'difluid_r2', tdsAm: '2026-09-18T19:00:00.000Z' } },
    },
  })
})

test('an unknown EY keeps a previously stored drinkEy instead of clearing it', () => {
  const shot: ShotRecord = { annotations: { drinkTds: 9, drinkEy: 18.5 } }
  const body = buildLiveTdsUpdate(shot, 9.4, undefined, new Date(0))
  assert.equal(body.annotations.drinkTds, 9.4)
  assert.equal(body.annotations.drinkEy, 18.5)
  assert.equal(body.annotations.actualYield, null)
})

test('the payload never carries wizard-only fields', () => {
  const body = buildLiveTdsUpdate({ annotations: null }, 9.4, 19, new Date(0))
  assert.deepEqual(Object.keys((body.annotations.extras as { kaffee: object }).kaffee).sort(), ['tdsAm', 'tdsGeraet'])
})

test('result text uses the decimal comma in German', () => {
  setActiveLanguage('de')
  try {
    assert.equal(liveTdsResultText(9.523, 19.04), 'Aktueller Bezug · EXT 19,0 % · TDS 9,52 %')
    assert.equal(liveTdsResultText(9.5, undefined), 'Aktueller Bezug · EXT — % · TDS 9,50 %')
  } finally {
    setActiveLanguage('en')
  }
})

// Full code table and the classification rules: liveTdsErrorCodes.test.ts.
test('measure errors map onto translated codes', () => {
  assert.equal(liveTdsMeasureError(new SensorNotFoundError()).code, 'sensorNotFound')
  assert.equal(liveTdsMeasureError(new Error('sensorNoTds')).code, 'sensorNoTds')
  const other = liveTdsMeasureError(new Error('socket closed'))
  assert.equal(other.code, 'unknown')
  assert.equal(other.detail, 'socket closed')
})

// -- fake Decaid ----------------------------------------------------------------------------------

function fakeDecaid(options: { sensors?: unknown[]; execute?: Array<{ status: number; body: unknown }>; shotPutStatus?: number } = {}) {
  const calls: Array<{ method: string; path: string; body: unknown }> = []
  const shots = new Map<string, ShotRecord>([['shot-1', baseShot()], ['shot-0', { id: 'shot-0', annotations: {} }]])
  const sensors = options.sensors ?? [{ name: 'DiFluid R2', info: { id: 'sensor:r2' } }]
  const execute = [...(options.execute ?? [{ status: 200, body: { result: { tds: 9.5 } } }])]
  let putStatus = options.shotPutStatus ?? 200
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const path = url.pathname.replace(/^\/api\/v1/, '')
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })
    if (path === '/sensors' && method === 'GET') return json(200, sensors)
    if (path === '/devices/scan') return json(200, [])
    if (/^\/sensors\/[^/]+\/execute$/.test(path)) { const next = execute.shift() ?? { status: 500, body: {} }; return json(next.status, next.body) }
    const shotMatch = /^\/shots\/([^/]+)$/.exec(path)
    if (shotMatch && method === 'GET') { const shot = shots.get(decodeURIComponent(shotMatch[1])); return shot ? json(200, shot) : json(404, { message: 'not found' }) }
    if (shotMatch && method === 'PUT') {
      if (putStatus !== 200) { const status = putStatus; putStatus = 200; return json(status, { message: 'db locked' }) }
      const id = decodeURIComponent(shotMatch[1])
      const updated = { ...shots.get(id)!, ...(body as Partial<ShotRecord>) }
      shots.set(id, updated)
      return json(200, updated)
    }
    return json(404, { message: `unexpected ${method} ${path}` })
  }
  return { calls, shots, fetchImpl }
}

async function withFetch<T>(fixture: ReturnType<typeof fakeDecaid>, run: () => Promise<T>) {
  const original = globalThis.fetch
  globalThis.fetch = fixture.fetchImpl as typeof fetch
  try { return await run() } finally { globalThis.fetch = original }
}

test('measure then save writes exactly the finished shot, nothing else', async () => {
  const fixture = fakeDecaid()
  const result = await withFetch(fixture, async () => {
    const tds = await measureLiveTds({ log: () => {} })
    return saveLiveTds('shot-1', tds, 30, () => new Date('2026-09-18T19:00:00Z'))
  })
  assert.deepEqual(result, { tds: 9.5, ey: 19 })
  assert.deepEqual(fixture.calls.map((c) => `${c.method} ${c.path}`), ['GET /sensors', 'POST /sensors/sensor:r2/execute', 'GET /shots/shot-1', 'PUT /shots/shot-1'])
  const stored = fixture.shots.get('shot-1')!.annotations!
  assert.equal(stored.drinkTds, 9.5)
  assert.equal(stored.drinkEy, 19)
  assert.equal(stored.espressoNotes, 'nussig')
  assert.deepEqual(fixture.shots.get('shot-0')!.annotations, {})
})

test('R2 missing: one scan, one retry, then a sensorNotFound error and no shot write', async () => {
  const fixture = fakeDecaid({ sensors: [] })
  await assert.rejects(withFetch(fixture, () => measureLiveTds({ log: () => {} })), (error: unknown) => error instanceof LiveTdsError && error.code === 'sensorNotFound')
  // The last `GET /sensors` is the presence probe that tells TDS-01 (never there) from TDS-02 (dropped);
  // a missing R2 is not repeated automatically.
  assert.deepEqual(fixture.calls.map((c) => `${c.method} ${c.path}`), ['GET /sensors', 'GET /devices/scan', 'GET /sensors', 'GET /sensors'])
})

test('R2 result without a TDS field is reported, not stored', async () => {
  const fixture = fakeDecaid({ execute: [{ status: 200, body: { result: { temperature: 30 } } }] })
  await assert.rejects(withFetch(fixture, () => measureLiveTds({ log: () => {} })), (error: unknown) => error instanceof LiveTdsError && error.code === 'sensorNoTds')
  assert.ok(!fixture.calls.some((c) => c.method === 'PUT'))
})

test('a failed save can be retried with the same value, without measuring again', async () => {
  const fixture = fakeDecaid({ shotPutStatus: 500 })
  await withFetch(fixture, async () => {
    await assert.rejects(saveLiveTds('shot-1', 9.5, undefined), (error: unknown) => error instanceof LiveTdsError && error.code === 'saveFailed' && error.detail === 'db locked')
    await saveLiveTds('shot-1', 9.5, undefined)
  })
  assert.equal(fixture.calls.filter((c) => c.path.includes('/execute')).length, 0)
  assert.equal(fixture.shots.get('shot-1')!.annotations!.drinkTds, 9.5)
})

test('refuses to write when Decaid answers with a different shot', async () => {
  const fixture = fakeDecaid()
  fixture.shots.set('shot-2', { id: 'shot-1', annotations: {} })
  await assert.rejects(withFetch(fixture, () => saveLiveTds('shot-2', 9.5, undefined)), (error: unknown) => error instanceof LiveTdsError && error.code === 'shotMismatch')
  assert.ok(!fixture.calls.some((c) => c.method === 'PUT'))
})

// -- UI wiring (source guards, like liveSkipInteraction.test.ts) -------------------------------------

const screen = readFileSync(new URL('../src/features/brew/LiveBrewingScreen.tsx', import.meta.url), 'utf8')
const action = readFileSync(new URL('../src/features/brew/LiveTdsAction.tsx', import.meta.url), 'utf8')
const brewingData = readFileSync(new URL('../src/features/brew/useBrewingData.ts', import.meta.url), 'utf8')

test('the TDS button sits next to Close only for a finished, persisted espresso pull', () => {
  assert.match(screen, /const showTds = !liveBrew\.active && !isCleaning && \(Boolean\(liveBrew\.shotId\) \|\| liveBrew\.shotIdPending === true\)/)
  assert.match(screen, /<LiveTdsAction key=\{liveBrew\.shotId\} shotId=\{liveBrew\.shotId\}/)
  assert.match(screen, /live-pull-action--tds[\s\S]*live-pull-action--close/)
})

test('the shot id and stored TDS reach the window only for the session they belong to', () => {
  assert.match(brewingData, /const settleLiveShot = \(session: LiveShotSession, shot: ShotRecord \| undefined\) => \{[\s\S]*setLiveBrew\(\(current\) => current\.startedAt === session\.startedAt && !current\.active/)
  assert.match(brewingData, /tdsPercent: result\?\.tdsPercent, eyPercent: result\?\.eyPercent/)
  assert.match(brewingData, /settleLiveShot\(session, shot\)/)
  // The demo pull builds its finished state without any shot id and never runs the persisted-shot lookup.
  const demoFinish = brewingData.slice(brewingData.indexOf('const finishDemoBrew'), brewingData.indexOf('const startDemoBrew'))
  assert.ok(demoFinish.length > 0)
  assert.doesNotMatch(demoFinish, /shotId|schedulePersistedShotRefresh/)
})

test('closing during the measurement writes nothing and sets no state afterwards', () => {
  assert.match(action, /reading = await measureLiveTds\(\{\s*isActive: \(\) => mounted\.current && run\.isActive\(\),/)
  assert.match(action, /if \(error instanceof LiveTdsAborted\) return/)
  assert.match(action, /if \(!mounted\.current \|\| !run\.isActive\(\)\) return\s*await save\(reading\)/)
  assert.match(action, /return \(\) => \{ mounted\.current = false; currentRun\.current\?\.cancel\(\) \}/)
})

test('the automatic repeat passes its classified cause to the status line only while the window is open', () => {
  assert.match(action, /onRetry: \(retry\) => \{ if \(mounted\.current\) setPhase\(\{ kind: 'measuring', retry \}\) \}/)
  assert.match(action, /phase\.retry \? liveTdsRetryNotice\(phase\.retry\)/)
})

test('the TDS button keeps a fixed minimum width so the header metrics do not shift between labels', () => {
  const styles = readFileSync(new URL('../src/styles/index.css', import.meta.url), 'utf8')
  assert.match(styles, /\.live-pull-action--tds \{ min-width:220px;/)
  assert.match(styles, /@media\(max-width:600px\)\{[^\n]*\.live-pull-action--tds\{min-width:140px\}/)
  assert.match(styles, /@media\(max-height:700px\) \{\s*\.live-pull-action--tds \{ min-width:140px; \}/)
  assert.doesNotMatch(styles, /^\.live-pull-action--tds \{ min-width:140px; \}/m)
})

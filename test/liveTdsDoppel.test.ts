// F5 (Tobs 2026-09-25): the live TDS button measures twice, the second reading ~8 s after the first one
// ended. Covers the offset against a fake clock, skipping and closing, the mean/spread arithmetic, the
// stored `extras.kaffee` shape (plugin 0.4.6 reads `tdsMessungen`) and the UI wiring.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { before } from 'node:test'
import type { ShotRecord } from '../src/api/decaid/types.ts'
import { loadLanguage, setActiveLanguage, t } from '../src/i18n/index.ts'
import {
  LiveTdsAborted, liveTdsMittel, liveTdsStreuung, liveTdsStreuungHoch, measureLiveTdsDouble, saveLiveTds,
  TDS_STREUUNG_HOCH, TDS_ZWEITMESSUNG_VERSATZ_MS, type LiveTdsProtokoll,
} from '../src/features/brew/liveTds.ts'

before(() => loadLanguage('de'))

const T0 = Date.parse('2026-09-25T08:00:00Z')

/** Decaid with one R2 whose `execute measure` answers from a list; every call is stamped with the fake clock. */
function fakeR2(answers: Array<{ status: number; body: unknown }>) {
  let clock = T0
  const executedAt: number[] = []
  const puts: Array<{ path: string; body: { annotations: NonNullable<ShotRecord['annotations']> } }> = []
  const shot: ShotRecord = {
    id: 'shot-1',
    workflow: { context: { targetDoseWeight: 18, targetYield: 36 } } as ShotRecord['workflow'],
    annotations: { actualDoseWeight: 18, actualYield: 36, extras: { kaffee: { rolle: 'routine' } } },
  }
  const queue = [...answers]
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.replace(/^\/api\/v1/, '')
    const method = init?.method ?? 'GET'
    if (path === '/sensors') return json(200, [{ name: 'DiFluid R2', info: { id: 'sensor:r2' } }])
    if (path.endsWith('/execute')) {
      executedAt.push(clock)
      clock += 1500 // the R2 needs a moment for its single test
      const next = queue.shift() ?? { status: 500, body: { status: 'error', message: 'no more answers' } }
      return json(next.status, next.body)
    }
    if (path === '/shots/shot-1' && method === 'GET') return json(200, shot)
    if (path === '/shots/shot-1' && method === 'PUT') {
      const body = JSON.parse(String(init?.body))
      puts.push({ path, body })
      shot.annotations = body.annotations
      return json(200, shot)
    }
    return json(404, { message: `unexpected ${method} ${path}` })
  }
  return {
    fetchImpl, executedAt, puts, shot,
    now: () => clock,
    sleep: async (ms: number) => { clock += ms },
  }
}

const r2Reading = (tds: number) => ({ status: 200, body: { result: { reading: { tds } } } })

async function withFetch<T>(fetchImpl: unknown, run: () => Promise<T>) {
  const original = globalThis.fetch
  globalThis.fetch = fetchImpl as typeof fetch
  try { return await run() } finally { globalThis.fetch = original }
}

test('the second measurement starts 8 s after the first one ended, with a whole-second countdown', async () => {
  const r2 = fakeR2([r2Reading(10.74), r2Reading(10.7)])
  const countdown: number[] = []
  let zweitAb: number | undefined
  const result = await withFetch(r2.fetchImpl, () => measureLiveTdsDouble({
    sleep: r2.sleep, now: r2.now, log: () => {},
    onCountdown: (seconds) => countdown.push(seconds),
    onZweitmessung: () => { zweitAb = r2.now() },
  }))
  assert.equal(TDS_ZWEITMESSUNG_VERSATZ_MS, 8000)
  assert.deepEqual(countdown, [8, 7, 6, 5, 4, 3, 2, 1])
  const firstEnded = T0 + 1500
  assert.equal(zweitAb, firstEnded + 8000)
  assert.deepEqual(r2.executedAt, [T0, firstEnded + 8000])
  assert.deepEqual(result.messungen.map((m) => m.tds), [10.74, 10.7])
  assert.deepEqual(result.messungen.map((m) => m.am.toISOString()), ['2026-09-25T08:00:01.500Z', '2026-09-25T08:00:11.000Z'])
  assert.equal(result.zweitmessung, undefined)
})

test('skipping during the countdown keeps the first reading, marked, and never measures again', async () => {
  const r2 = fakeR2([r2Reading(10.74), r2Reading(10.7)])
  let ticks = 0
  const result = await withFetch(r2.fetchImpl, () => measureLiveTdsDouble({
    sleep: r2.sleep, now: r2.now, log: () => {},
    zweitmessungGewuenscht: () => ticks < 3,
    onCountdown: () => { ticks += 1 },
  }))
  assert.equal(r2.executedAt.length, 1)
  assert.deepEqual(result.messungen.map((m) => m.tds), [10.74])
  assert.equal(result.zweitmessung, 'abgebrochen')
})

test('skipping while the second measurement runs also keeps the first reading', async () => {
  const r2 = fakeR2([r2Reading(10.74), r2Reading(10.7)])
  let skip = false
  const result = await withFetch(r2.fetchImpl, () => measureLiveTdsDouble({
    sleep: r2.sleep, now: r2.now, log: () => {},
    zweitmessungGewuenscht: () => !skip || r2.executedAt.length < 2,
    onZweitmessung: () => { skip = true },
  }))
  // The command already went out; its answer is dropped because Tobs skipped.
  assert.equal(r2.executedAt.length, 2)
  assert.deepEqual(result.messungen.map((m) => m.tds), [10.74])
  assert.equal(result.zweitmessung, 'abgebrochen')
})

test('closing the window during the countdown aborts the whole run (nothing is written)', async () => {
  const r2 = fakeR2([r2Reading(10.74), r2Reading(10.7)])
  let ticks = 0
  await assert.rejects(withFetch(r2.fetchImpl, () => measureLiveTdsDouble({
    sleep: r2.sleep, now: r2.now, log: () => {},
    isActive: () => ticks < 2,
    onCountdown: () => { ticks += 1 },
  })), (error: unknown) => error instanceof LiveTdsAborted)
  assert.equal(r2.executedAt.length, 1)
  assert.equal(r2.puts.length, 0)
})

test('a failed second measurement keeps the first reading and names the failure', async () => {
  const r2 = fakeR2([r2Reading(10.74), { status: 200, body: { result: { temperature: 30 } } }])
  const result = await withFetch(r2.fetchImpl, () => measureLiveTdsDouble({ sleep: r2.sleep, now: r2.now, log: () => {} }))
  assert.deepEqual(result.messungen.map((m) => m.tds), [10.74])
  assert.equal(result.zweitmessung, 'fehlgeschlagen')
  assert.equal(result.fehler, 'sensorNoTds')
})

test('a failed first measurement still fails the run - there is nothing to keep', async () => {
  const r2 = fakeR2([{ status: 200, body: { result: { temperature: 30 } } }])
  await assert.rejects(withFetch(r2.fetchImpl, () => measureLiveTdsDouble({ sleep: r2.sleep, now: r2.now, log: () => {} })))
  assert.equal(r2.executedAt.length, 1)
})

const messung = (tds: number, am = new Date(T0)) => ({ tds, am, ergebnis: 'endwert' as const, erstwert: tds })

test('mean and spread are rounded to two decimals like the kaffee service', () => {
  assert.equal(liveTdsMittel({ messungen: [messung(10.74), messung(10.7)] }), 10.72)
  assert.equal(liveTdsMittel({ messungen: [messung(10.91), messung(10.6)] }), 10.76)
  assert.equal(liveTdsMittel({ messungen: [messung(10.74)] }), 10.74)
  assert.equal(liveTdsStreuung({ messungen: [messung(10.74), messung(10.7)] }), 0.04)
  assert.equal(liveTdsStreuung({ messungen: [messung(10.6), messung(10.91)] }), 0.31)
  assert.equal(liveTdsStreuung({ messungen: [messung(10.74)] }), undefined)
})

test('the spread hint starts above 0,10 percentage points', () => {
  assert.equal(TDS_STREUUNG_HOCH, 0.1)
  assert.equal(liveTdsStreuungHoch(0.1), false)
  assert.equal(liveTdsStreuungHoch(0.11), true)
  assert.equal(liveTdsStreuungHoch(undefined), false)
})

test('two readings are stored as mean + array; the old single fields carry the first reading', async () => {
  const r2 = fakeR2([])
  const protokoll: LiveTdsProtokoll = {
    messungen: [
      { tds: 10.74, am: new Date('2026-09-25T08:00:01.500Z'), ergebnis: 'endwert', erstwert: 10.93 },
      { tds: 10.7, am: new Date('2026-09-25T08:00:11.000Z'), ergebnis: 'letzterwert', erstwert: 10.7 },
    ],
  }
  const result = await withFetch(r2.fetchImpl, () => saveLiveTds('shot-1', protokoll, undefined, () => new Date('2026-09-25T08:05:00Z')))
  assert.deepEqual(result, { tds: 10.72, ey: 21.44 })
  const { annotations } = r2.puts[0].body
  assert.equal(annotations.drinkTds, 10.72)
  assert.equal(annotations.drinkEy, 21.44)
  assert.deepEqual(annotations.extras?.kaffee, {
    rolle: 'routine',
    tdsGeraet: 'difluid_r2', tdsAm: '2026-09-25T08:00:01.500Z', tdsErgebnis: 'endwert', tdsErstwert: 10.93,
    tdsMessungen: [
      { tds: 10.74, am: '2026-09-25T08:00:01.500Z', ergebnis: 'endwert', erstwert: 10.93 },
      { tds: 10.7, am: '2026-09-25T08:00:11.000Z', ergebnis: 'letzterwert', erstwert: 10.7 },
    ],
    tdsAnzahl: 2,
    tdsStreuung: 0.04,
  })
})

test('a single reading is stored with tdsAnzahl 1 and the reason, without a spread', async () => {
  const r2 = fakeR2([])
  const protokoll: LiveTdsProtokoll = { messungen: [messung(10.74, new Date('2026-09-25T08:00:01.500Z'))], zweitmessung: 'abgebrochen' }
  await withFetch(r2.fetchImpl, () => saveLiveTds('shot-1', protokoll, undefined))
  const kaffee = r2.puts[0].body.annotations.extras?.kaffee as Record<string, unknown>
  assert.equal(r2.puts[0].body.annotations.drinkTds, 10.74)
  assert.equal(kaffee.tdsAnzahl, 1)
  assert.equal(kaffee.tdsZweitmessung, 'abgebrochen')
  assert.equal('tdsStreuung' in kaffee, false)
  assert.equal((kaffee.tdsMessungen as unknown[]).length, 1)
})

test('a later plain save removes the protocol of an earlier double measurement', async () => {
  const r2 = fakeR2([])
  const protokoll: LiveTdsProtokoll = { messungen: [messung(10.74), messung(10.7)] }
  await withFetch(r2.fetchImpl, async () => {
    await saveLiveTds('shot-1', protokoll, undefined)
    await saveLiveTds('shot-1', 9.9, undefined)
  })
  const kaffee = r2.puts[1].body.annotations.extras?.kaffee as Record<string, unknown>
  assert.deepEqual(Object.keys(kaffee).sort(), ['rolle', 'tdsAm', 'tdsGeraet'])
  assert.equal(r2.puts[1].body.annotations.drinkTds, 9.9)
})

test('the card texts name both readings, the mean and the spread with the decimal comma', (context) => {
  setActiveLanguage('de')
  context.after(() => setActiveLanguage('en'))
  assert.equal(t('brew.liveTds.protokoll.doppel', { erste: '10,74', zweite: '10,70', mittel: '10,72', streuung: '0,04' }),
    '1. 10,74 % · 2. 10,70 % · Mittel 10,72 % · Streuung 0,04')
  assert.equal(t('brew.liveTds.secondIn', { seconds: 8 }), '2. Messung in 8 s')
  assert.equal(t('brew.liveTds.protokoll.streuungHoch'), 'Streuung hoch, noch einmal messen')
})

const action = readFileSync(new URL('../src/features/brew/LiveTdsAction.tsx', import.meta.url), 'utf8')

test('the button counts down, "Nur eine Messung" skips only the second reading, the card shows the protocol', () => {
  assert.match(action, /phase\.kind === 'waiting' \? t\('brew\.liveTds\.secondIn', \{ seconds: phase\.seconds \}\)/)
  assert.match(action, /zweitmessungGewuenscht: \(\) => !skipSecond\.current/)
  assert.match(action, /if \(secondPending\) \{ skipSecond\.current = true; return \}/)
  assert.match(action, /t\('brew\.liveTds\.skipSecond'\)/)
  assert.match(action, /readoutDetail=\{phase\.protokoll && <LiveTdsProtokollZeile/)
  assert.match(action, /liveTdsStreuungHoch\(protokoll\.streuung\) \? t\('brew\.liveTds\.protokoll\.streuungHoch'\)/)
})

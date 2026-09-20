import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { ShotRecord } from '../src/api/decaid/types.ts'
import { storedTdsResult } from '../src/domain/storedTds.ts'
import { normalizeShot, validHistoryCache, type HistoryCache, type HistoryRecord } from '../src/features/insights/historyData.ts'
import { historyTdsMarker } from '../src/features/insights/historyTds.ts'
import { setActiveLanguage } from '../src/i18n/index.ts'

const history = readFileSync(new URL('../src/features/history/PreviousShotScreen.tsx', import.meta.url), 'utf8')
const action = readFileSync(new URL('../src/features/brew/LiveTdsAction.tsx', import.meta.url), 'utf8')
const result = readFileSync(new URL('../src/features/brew/BrewingChartResult.tsx', import.meta.url), 'utf8')
const adapter = readFileSync(new URL('../src/api/decaid/adapters.ts', import.meta.url), 'utf8')
const insights = readFileSync(new URL('../src/features/insights/InsightsScreen.tsx', import.meta.url), 'utf8')

test('the opened saved-shot view reuses LiveTdsAction with the selected shot id and yield', () => {
  assert.match(history, /<LiveTdsAction[\s\S]*key=\{activeShot\.id\}[\s\S]*shotId=\{activeShot\.id\}[\s\S]*fallbackYield=\{Number\(activeShot\.totalYield\) \|\| undefined\}/)
  assert.match(history, /activeShot\?\.id && !isCleaning/)
  assert.match(history, /<LiveTdsAction[\s\S]*<button className="live-pull-action live-pull-action--close"/)
  assert.match(action, /live-pull-action live-pull-action--tds/)
})

test('a stored TDS initializes the exact P2 result surface and changes the button to measure again', () => {
  assert.match(insights, /repository\.detail\(shotId, true\)/)
  assert.match(history, /initialResult=\{activeShot\.tdsPercent === undefined \? undefined : \{ tds: activeShot\.tdsPercent, ey: activeShot\.eyPercent \}\}/)
  assert.match(action, /useState<LiveTdsPhase>\(\(\) => initialResult \? \{ kind: 'done', \.\.\.initialResult \} : \{ kind: 'idle' \}\)/)
  assert.match(action, /phase\.kind === 'done' \? t\('brew\.liveTds\.measureAgain'\)/)
  assert.match(action, /phase\.kind === 'done' && <BrewingChartResult/)
  assert.match(result, /<section className=\{rootClassName\}[\s\S]*<BrewingControlChart/)
})

test('saved annotations become a current BCC point using the §4.4 golden values', () => {
  const shot: ShotRecord = {
    annotations: { actualDoseWeight: 18, actualYield: 36, drinkTds: 10.8, drinkEy: 17 },
  }
  assert.deepEqual(storedTdsResult(shot), { tds: 10.8, ey: 21.6 })
  assert.match(adapter, /const tdsResult = storedTdsResult\(shot, lastWeight\)/)
  assert.match(adapter, /tdsPercent: tdsResult\?\.tds,[\s\S]*eyPercent: tdsResult\?\.ey/)
})

test('stored drinkEy is the fallback when dose or yield cannot be reconstructed', () => {
  assert.deepEqual(storedTdsResult({ annotations: { drinkTds: 10.8, drinkEy: 21.6 } }), { tds: 10.8, ey: 21.6 })
  assert.deepEqual(storedTdsResult({ workflow: { context: { targetDoseWeight: 18 } } as ShotRecord['workflow'], annotations: { drinkTds: 10.8 } }, 36), { tds: 10.8, ey: 21.6 })
  assert.deepEqual(storedTdsResult({ annotations: { drinkEy: 21.6 } }), undefined)
})

test('stored zero and sub-floor TDS never reappear as a successful result', () => {
  assert.equal(storedTdsResult({ annotations: { drinkTds: 0, drinkEy: 20 } }), undefined)
  assert.equal(storedTdsResult({ annotations: { drinkTds: 0.99, drinkEy: 20 } }), undefined)
  assert.deepEqual(storedTdsResult({ annotations: { drinkTds: 1 } }), { tds: 1, ey: undefined })
})

test('fresh history records distinguish measured and explicitly not measured TDS', async () => {
  await setActiveLanguage('de')
  const measured = normalizeShot({ id: 'measured', timestamp: '2026-09-20T10:00:00Z', annotations: { drinkTds: 10.8 } }, 'UTC')!
  const missing = normalizeShot({ id: 'missing', timestamp: '2026-09-20T10:01:00Z', annotations: {} }, 'UTC')!
  assert.equal(measured.tds, 10.8)
  assert.equal(missing.tds, null)
  assert.deepEqual(historyTdsMarker(measured.tds), { kind: 'measured', text: '10,80 %' })
  assert.deepEqual(historyTdsMarker(missing.tds), { kind: 'not-measured', text: 'nicht gemessen' })
})

test('legacy cache records without the optional field stay valid and display as unknown', async () => {
  await setActiveLanguage('de')
  const record: HistoryRecord = {
    id: 'legacy', timestamp: '2026-09-20T10:00:00Z', date: '2026-09-20', profile: 'Alt', profileKey: 'alt',
    beverage: 'espresso', dose: 18, yield: 36, duration: 30, signature: '{}', weekday: 6, hour: 10, minute: 0,
  }
  const cache: HistoryCache = { version: 1, source: 'test', timezone: 'UTC', syncedAt: '2026-09-20T10:02:00Z', total: 1, omitted: 0, records: [record], details: {} }
  assert.equal(validHistoryCache(cache, 'test'), true)
  assert.deepEqual(historyTdsMarker(record.tds), { kind: 'unknown', text: 'unbekannt' })
  assert.notEqual(historyTdsMarker(record.tds).text, 'nicht gemessen')
  assert.match(insights, /historyTdsColumn\(\)/)
  assert.match(insights, /historyTdsCell\(r\.tds\)/)
})

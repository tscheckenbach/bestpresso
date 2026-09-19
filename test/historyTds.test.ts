import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { ShotRecord } from '../src/api/decaid/types.ts'
import { storedTdsResult } from '../src/domain/storedTds.ts'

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

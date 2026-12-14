import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const component = readFileSync(new URL('../src/features/brew/BrewingControlChart.tsx', import.meta.url), 'utf8')
const styles = readFileSync(new URL('../src/features/brew/BrewingControlChart.css', import.meta.url), 'utf8')
const liveAction = readFileSync(new URL('../src/features/brew/LiveTdsAction.tsx', import.meta.url), 'utf8')
const result = readFileSync(new URL('../src/features/brew/BrewingChartResult.tsx', import.meta.url), 'utf8')
const preferences = readFileSync(new URL('../src/features/settings/bestpressoPreferences.ts', import.meta.url), 'utf8')

test('BrewingControlChart exposes the reusable point, mode and class contract', () => {
  assert.match(component, /interface BrewingControlChartProps \{[\s\S]*points\?: readonly BrewingControlPoint\[\][\s\S]*mode: ChartMode[\s\S]*onModeChange: \(mode: ChartMode\) => void[\s\S]*className\?: string/)
  assert.match(component, /projected\.filter\(\(point\) => !point\.current\)[\s\S]*projected\.filter\(\(point\) => point\.current\)/)
  assert.match(component, /point--current[\s\S]*point--history/)
})

test('the SVG is square, accessible and keeps its aspect ratio', () => {
  assert.match(component, /viewBox=\{`0 0 \$\{VIEW_SIZE\} \$\{VIEW_SIZE\}`\}/)
  assert.match(component, /preserveAspectRatio="xMidYMid meet" role="img" aria-label=\{chartLabel\}/)
  assert.match(component, /<title>\{t\('brew\.bcc\.title'\)\}<\/title>/)
  assert.match(component, /<desc>\{chartLabel\}<\/desc>/)
})

test('simple and pro views use BCC-1 geometry and pro renders all ratio lines', () => {
  assert.match(component, /projectPoint\(point, \{ outsideInset:/)
  assert.match(component, /ratioSegment\(ratio\)/)
  assert.match(component, /BREW_RATIOS\.map/)
  assert.match(component, /mode === 'pro'/)
  assert.match(component, /SIMPLE_EY_BOUNDARIES\.slice\(1, -1\)/)
  assert.match(component, /SIMPLE_TDS_BOUNDARIES\.slice\(1, -1\)/)
  assert.doesNotMatch(component, /eyPercent\s*\/\s*tdsPercent|tdsPercent\s*\*\s*ratio|tdsPercent\s*\/\s*ratio/)
  assert.doesNotMatch(component, /\(eyPercent\s*-\s*14\)|\(16\s*-\s*tdsPercent\)/)
})

test('outside markers and point styling retain current and historical meaning', () => {
  assert.match(component, /point\.outsideDirections\.map/)
  assert.match(component, /brewing-control-chart__outside-marker/)
  assert.match(styles, /--bcc-current:#e5484d/)
  assert.match(styles, /brewing-control-chart__point--history \{ opacity:\.55;/)
  assert.match(styles, /brewing-control-chart__point--history[\s\S]*fill:var\(--bcc-history\)/)
})

test('the mode switch is touch-sized and persists through Bestpresso preferences', () => {
  assert.match(component, /aria-pressed=\{mode === 'simple'\}/)
  assert.match(component, /aria-pressed=\{mode === 'pro'\}/)
  assert.match(styles, /brewing-control-chart__mode button \{[^}]*min-height:48px;/)
  assert.match(preferences, /brewingChartMode: ChartMode/)
  assert.match(preferences, /brewingChartMode: 'simple'/)
  assert.match(preferences, /candidate\.brewingChartMode === 'pro' \? 'pro' : 'simple'/)
  assert.match(preferences, /bestpresso\.preferences\.v1/)
})

test('the live result appears only after a successful save and keeps measurement errors outside it', () => {
  assert.match(liveAction, /phase\.kind === 'done' && <BrewingChartResult pointId=\{shotId\} tds=\{phase\.tds\} ey=\{phase\.ey\}/)
  assert.match(result, /currentPoint[\s\S]*current: true/)
  assert.match(result, /<BrewingControlChart[\s\S]*points=\{currentPoint \? \[\.\.\.history\.points, currentPoint\] : history\.points\}[\s\S]*mode=\{preferences\.brewingChartMode\}/)
  assert.match(result, /updatePreferences\(\{ brewingChartMode \}\)/)
  assert.match(result, /ey === undefined[\s\S]*brew\.bcc\.state\.unavailableMissingDoseYield/)
  assert.match(liveAction, /phase\.kind === 'error'[\s\S]*system-message--error/)
})

test('the live layout fits the short landscape viewport without covering its header actions', () => {
  assert.match(styles, /\.live-tds-result \{[\s\S]*top:var\(--live-tds-result-top,153px\);[\s\S]*bottom:24px;/)
  assert.match(styles, /@media\(max-height:700px\)[\s\S]*--live-tds-result-top:122px; bottom:16px;/)
  assert.match(styles, /--bcc-chart-size:min\(312px,calc\(100vw - 72px\)\)/)
  assert.match(styles, /\.brewing-chart-history \{[^}]*min-height:44px;/)
})

test('history points use pointer selection, a 44px target and update the fixed values row', () => {
  assert.match(component, /selectedId\?: string[\s\S]*onSelectPoint\?: \(point: BrewingControlPoint\) => void/)
  assert.match(component, /onPointerUp=\{point\.current \? undefined : selectPoint\}/)
  assert.match(component, /brewing-control-chart__hit" cx=\{x\} cy=\{y\} r=\{29\}/)
  assert.match(styles, /brewing-control-chart__point--history \{ cursor:pointer; touch-action:manipulation;/)
  assert.match(result, /selectedPoint \? historyPointText\(selectedPoint\) : latestPoint \? brewingChartHistoryComparisonText/)
  assert.match(result, /formatExtractionYield[\s\S]*formatTds[\s\S]*formatWeight[\s\S]*formatBrewRatio/)
  assert.match(styles, /\.brewing-chart-history__values \{[^}]*font-size:20px;[^}]*white-space:normal;/)
})

test('history is painted before the current red point and failure does not remove that point', () => {
  assert.match(component, /historyPoints\.filter\(\(point\) => point\.id !== selectedId\)[\s\S]*historyPoints\.filter\(\(point\) => point\.id === selectedId\)[\s\S]*projected\.filter\(\(point\) => point\.current\)/)
  assert.match(styles, /--bcc-current:#e5484d/)
  assert.match(result, /history\.status === 'error'[\s\S]*brew\.bcc\.history\.error/)
  assert.match(result, /currentPoint \? \[\.\.\.history\.points, currentPoint\] : history\.points/)
})

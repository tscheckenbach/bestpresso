// Source-level checks for NewCoffeeWizard.tsx, following the pattern grinderReadout.test.ts already uses
// for BrewingPanel/ProfilesPanel/SettingsScreen: no DOM renderer is wired up for this project's plain
// `node:test` runner, so component-level regressions in this file are guarded by asserting on its source
// text instead of rendering it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const wizard = readFileSync(new URL('../src/features/newCoffee/NewCoffeeWizard.tsx', import.meta.url), 'utf8')
const liveTdsAction = readFileSync(new URL('../src/features/brew/LiveTdsAction.tsx', import.meta.url), 'utf8')
const chartResult = readFileSync(new URL('../src/features/brew/BrewingChartResult.tsx', import.meta.url), 'utf8')
const measurement = readFileSync(new URL('../src/features/newCoffee/newCoffeeMeasurement.ts', import.meta.url), 'utf8')

test('MeasureStep and LiveTdsAction render the same P2 result surface with the shared preference switch', () => {
  const measureStep = wizard.slice(wizard.indexOf('function MeasureStep'), wizard.indexOf('function CorrectionStep'))
  assert.match(measureStep, /const chartPoint = measurementChartPoint\(draft\)/)
  assert.match(measureStep, /chartPoint && <BrewingChartResult className="nc-chart-result"/)
  assert.match(liveTdsAction, /phase\.kind === 'done' && <BrewingChartResult pointId=\{shotId\}/)
  assert.match(chartResult, /<BrewingControlChart/)
  assert.match(chartResult, /current: true/)
  assert.match(chartResult, /mode=\{preferences\.brewingChartMode\}/)
  assert.match(chartResult, /updatePreferences\(\{ brewingChartMode \}\)/)
  assert.doesNotMatch(chartResult, /saveMeasurementToShot|fetch\(/, 'rendering or switching the chart never writes shot data')
})

test('the chart requires TDS plus the already-derived EY and the wizard does not calculate EY in MeasureStep', () => {
  assert.match(measurement, /if \(tds === undefined \|\| ey === undefined\) return undefined/)
  assert.match(wizard, /measurementExtractionYield\(state\.measurement, \{ doseG: state\.base\.dose, beverageG: state\.base\.targetYield \}\)/)
  assert.match(wizard, /\[state\.measurement\.tds, state\.measurement\.doseGrams, state\.measurement\.yieldGrams, state\.base\.dose, state\.base\.targetYield\]/)
  const measureStep = wizard.slice(wizard.indexOf('function MeasureStep'), wizard.indexOf('function CorrectionStep'))
  assert.doesNotMatch(measureStep, /extractionYield/)
  assert.match(measureStep, /draft\.tds !== undefined && draft\.ey === undefined[\s\S]*brew\.bcc\.state\.unavailableMissingDoseYield/)
})

test('the big Weber readout is localized in both the start and the correction step (device test finding 2)', () => {
  assert.match(wizard, /<strong>\{localizeDecimalText\(readout\.value\)\}<\/strong>/)
  assert.equal([...wizard.matchAll(/<strong>\{localizeDecimalText\(readout\.value\)\}<\/strong>/g)].length, 2, 'StartStep and CorrectionStep both localize the readout')
  assert.doesNotMatch(wizard, /<strong>\{readout\.value\}<\/strong>/, 'no unlocalized readout.value left in a <strong>')
})

test('step 7 refuses to proceed when Decaid\'s content-hash dedup returned an existing profile (device test finding 1)', () => {
  // Order matters: `result.created` must be checked, and the throw must happen, BEFORE any
  // applyGrindToWorkflow/patchSave/setSavedProfile/favorite-slot call - none of those may fire on a
  // duplicate (no workflow write, no favourite write, no success message, step stays open).
  const saveAsProfileBody = /const saveAsProfile = \(\) => run\(async \(\) => \{[\s\S]*?\n  \}\)/.exec(wizard)?.[0] ?? ''
  assert.match(saveAsProfileBody, /if \(!result\.created\) throw new Error\(t\('newCoffee\.save\.duplicate', \{ name: result\.record\.profile\?\.title \?\? saveName \}\)\)/)
  const checkIndex = saveAsProfileBody.indexOf('if (!result.created)')
  const applyIndex = saveAsProfileBody.indexOf('await applyGrindToWorkflow(created')
  assert.ok(checkIndex >= 0 && applyIndex > checkIndex, 'the duplicate check happens before the workflow write')
})

test('step 7 lets Zielmenge and Temperatur be edited, prefilled from step 3/the base profile (device test finding 1c)', () => {
  assert.match(wizard, /const saveTargetYield = state\.save\.targetYield \?\? state\.base\.targetYield/)
  assert.match(wizard, /const saveTemperature = state\.save\.temperature \?\? defaultSaveTemperature/)
  assert.match(wizard, /targetYield: saveTargetYield, temperature: saveTemperature/)
})

test('the taste section title no longer carries the unrelated dose ("Geschmack · 18 g") (device test finding 11)', () => {
  assert.doesNotMatch(wizard, /tasteTitle'\)\} · \{formatDecimal\(dose, 0\)\} g/)
  assert.match(wizard, /<p className="nc-hint">\{t\('newCoffee\.measure\.tasteTitle'\)\}<\/p>/)
})

test('every text/number/date/select form field wraps its control in its own <label> instead of a bare sibling (device test finding 11: accessibility)', () => {
  // A `<label>...</label>` immediately followed by an unrelated `<input`/`<select` is the broken pattern
  // (no programmatic association for screen readers); checkbox labels that already wrap their `<input>`
  // are unaffected since the closing `</label>` there comes after the control, not before it.
  assert.doesNotMatch(wizard, /<label>\{t\([^)]*\)\}<\/label>\s*<(input|select)/, 'no field label sits as a bare sibling of its control any more')
})

test('step 6 corrects from the pulled shot\'s actual ring, falling back to the applied value only when the shot has none (device test finding 8)', () => {
  assert.match(wizard, /const correctionBaseWeber = shotRing !== undefined \? ringToWeber\(shotRing, offset\) : state\.appliedWeber/)
  assert.match(wizard, /if \(state\.step !== 'correction' \|\| correctionBaseWeber === undefined\) return undefined/)
  assert.match(wizard, /return correctionStep\(\{ weber: correctionBaseWeber,/)
})

test('step 3 preselects the suggested base profile once ready, but never overrides an existing choice (device test finding 7)', () => {
  assert.match(wizard, /if \(boot !== 'ready' \|\| state\.base\.profileId\) return/)
  assert.match(wizard, /if \(suggestedProfile\?\.id\) dispatch\(\{ type: 'patchBase', patch: \{ profileId: suggestedProfile\.id \} \}\)/)
})

test('the wizard-state KV mirror is debounced by >= 1s instead of writing on every keystroke (device test finding 6)', () => {
  assert.match(wizard, /kvSaveTimer\.current = setTimeout\(\(\) => \{[\s\S]*?\}, 1000\)/)
  assert.match(wizard, /kvSaveTimer\.current !== undefined && kvSavePending\.current\) void saveWizardResumeState\(kvSavePending\.current\)/, 'a pending save is flushed on unmount instead of dropped')
})

test('taste selection dispatches a toggleTaste action instead of recomputing from a render-closure array (device test finding 9)', () => {
  assert.match(wizard, /const toggleTaste = \(taste: Taste\) => dispatch\(\{ type: 'toggleTaste', taste \}\)/)
  assert.doesNotMatch(wizard, /state\.measurement\.tastes\.includes\(taste\)/, 'no closure-computed toggle left in the component')
})

test('"Uebernehmen" appears only once in step 4 (footer only, not duplicated in the step content) (device test finding 4)', () => {
  assert.equal([...wizard.matchAll(/newCoffee\.start\.apply/g)].length, 1, 'the apply key is referenced exactly once now that StartStep no longer renders its own button')
  const startStepBody = /function StartStep[\s\S]*?\n}/.exec(wizard)?.[0] ?? ''
  assert.doesNotMatch(startStepBody, /<button/, 'StartStep no longer renders a button of its own')
})

test('finishing or discarding stops the KV mirror so the deleted wizard state is not written back', () => {
  const source = readFileSync(new URL('../src/features/newCoffee/NewCoffeeWizard.tsx', import.meta.url), 'utf8')
  assert.match(source, /if \(boot !== 'ready' \|\| kvStopped\.current\) return/)
  assert.match(source, /if \(!kvStopped\.current && kvSaveTimer\.current !== undefined/)
  assert.match(source, /const closeAndDiscard = \(\) => \{ stopKvMirror\(\); void discardWizardResumeState\(\)/)
  assert.match(source, /stopKvMirror\(\)\n\s+void discardWizardResumeState\(\)\.catch\(\(\) => undefined\)\n\s+if \(created\.id/)
})

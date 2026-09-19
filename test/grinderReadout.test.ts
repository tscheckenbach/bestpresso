import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { grinderReadout } from '../src/features/brew/grinderReadout.ts'
import { setActiveLanguage } from '../src/i18n/index.ts'

// Owner's request 19.09.2026: the ring reading (what is dialled on the EG-1) is the large value,
// the Weber value from burr lock (default offset 5.0) is the subtext.
test('shows the ring reading large and the Weber value from burr lock (default 5.0 offset) as subtext', () => {
  assert.deepEqual(grinderReadout('1.0'), { value: '1.0', subtext: 'Weber 6.0' })
  assert.deepEqual(grinderReadout('0.8'), { value: '0.8', subtext: 'Weber 5.8' })
  assert.deepEqual(grinderReadout('0.5'), { value: '0.5', subtext: 'Weber 5.5' })
})

test('honors a non-default offset', () => {
  assert.deepEqual(grinderReadout('0.7', 4.5), { value: '0.7', subtext: 'Weber 5.2' })
})

test('keeps a non-numeric ring reading unchanged, with no subtext', () => {
  assert.deepEqual(grinderReadout('—'), { value: '—' })
  assert.deepEqual(grinderReadout(undefined), { value: '—' })
})

test('uses the German decimal comma in the subtext when the German catalog is active', () => {
  setActiveLanguage('de', ['de-DE'])
  try {
    assert.deepEqual(grinderReadout('1.0'), { value: '1.0', subtext: 'Weber 6,0' })
  } finally {
    setActiveLanguage('en', ['en-US'])
  }
})

const brewingPanel = readFileSync(new URL('../src/features/brew/BrewingPanel.tsx', import.meta.url), 'utf8')
const metric = readFileSync(new URL('../src/components/Metric/Metric.tsx', import.meta.url), 'utf8')
const profilesPanel = readFileSync(new URL('../src/features/profiles/ProfilesPanel.tsx', import.meta.url), 'utf8')
const settingsScreen = readFileSync(new URL('../src/features/settings/SettingsScreen.tsx', import.meta.url), 'utf8')

test('Metric passes variants and the selected variant through to the ruler', () => {
  assert.match(metric, /variants: edit\.variants, selectedVariantId: edit\.selectedVariantId, onSave: edit\.onSave/)
})

test('BrewingPanel offers a Ring (default) and Weber tab for the grind metric and saves the ring value back', () => {
  assert.match(brewingPanel, /label: t\('brew\.metric\.grindSize'\), value: grindReadout\.value, subtext: grindReadout\.subtext/)
  assert.match(brewingPanel, /selectedVariantId: 'ring'/)
  assert.match(brewingPanel, /id: 'weber',[\s\S]*?linkedOffset: grinderOffset,/)
  assert.match(brewingPanel, /id: 'ring',[\s\S]*?linkedOffset: 0,/)
  assert.match(brewingPanel, /onSave: \(value, variantId\) => onUpdateProfile\(activeProfile\.id, 'grindSetting', variantId === 'ring' \? value : weberToRing\(value, grinderOffset\)\)/)
})

test('the grind ruler shows the other scale as its value hint', () => {
  assert.match(brewingPanel, /t\('brew\.grinder\.hint\.ring', \{ value: localizeDecimalText\(formatGrinderSetting\(weberToRing\(value, grinderOffset\)\)\) \}\)/)
  assert.match(brewingPanel, /t\('brew\.grinder\.hint\.weber', \{ value: localizeDecimalText\(formatGrinderSetting\(ringToWeber\(value, grinderOffset\)\)\) \}\)/)
})

test('ProfilesPanel shows the same Weber/Ring readout in the profile detail view', () => {
  assert.match(profilesPanel, /grinderReadout\(detail\?\.grindSetting\?\?'—',preferences\.grinderOffset\)/)
  assert.match(profilesPanel, /localizeDecimalText\(grindDetail\.value\)/)
})

test('Settings offers the EG-1 offset from burr lock as a 0.1-step preference, default 5.0', () => {
  assert.match(settingsScreen, /GRINDER_OFFSET_MAX, GRINDER_OFFSET_MIN, GRINDER_TICK/)
  assert.match(settingsScreen, /value=\{preferences\.grinderOffset\} min=\{GRINDER_OFFSET_MIN\} max=\{GRINDER_OFFSET_MAX\} step=\{GRINDER_TICK\} digits=\{1\}/)
})

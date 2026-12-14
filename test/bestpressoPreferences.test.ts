import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { BESTPRESSO_PREFERENCES_KEY, DEFAULT_BESTPRESSO_PREFERENCES, migrateLegacyScreensaverBrightness, normalizeBestpressoPreferences } from '../src/features/settings/bestpressoPreferences.ts'

test('Bestpresso preferences preserve the released defaults', () => {
  assert.deepEqual(normalizeBestpressoPreferences(undefined), DEFAULT_BESTPRESSO_PREFERENCES)
})

test('screensaver brightness defaults to 60 but preserves user choices across the full range', () => {
  assert.equal(normalizeBestpressoPreferences({}).screensaverBrightness, 60)
  for (const value of [0, 3, 7, 45, 100]) {
    assert.equal(normalizeBestpressoPreferences({ screensaverBrightness: value }).screensaverBrightness, value)
  }
  assert.equal(normalizeBestpressoPreferences({ screensaverBrightness: NaN }).screensaverBrightness, 60)
  assert.equal(normalizeBestpressoPreferences({ screensaverBrightness: 120 }).screensaverBrightness, 100)
  const source = readFileSync(new URL('../src/features/brew/useBrewingData.ts', import.meta.url), 'utf8')
  assert.match(source, /displayBrightness.dim\(readBestpressoPreferences\(\).screensaverBrightness\)/)
})

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return { map, getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value) } }
}
const MIGRATION_KEY = 'bestpresso.brightness-migration.v1'

test('a stored screensaver brightness of 7 is migrated to 60 exactly once', () => {
  const storage = fakeStorage({ [BESTPRESSO_PREFERENCES_KEY]: JSON.stringify({ theme: 'light', screensaverBrightness: 7, grinderOffset: 3 }) })
  migrateLegacyScreensaverBrightness(storage)
  assert.deepEqual(JSON.parse(storage.map.get(BESTPRESSO_PREFERENCES_KEY)!), { theme: 'light', screensaverBrightness: 60, grinderOffset: 3 })
  assert.equal(storage.map.get(MIGRATION_KEY), '1')
  // Afterwards 7 is a deliberate choice again and must survive later starts.
  storage.map.set(BESTPRESSO_PREFERENCES_KEY, JSON.stringify({ screensaverBrightness: 7 }))
  migrateLegacyScreensaverBrightness(storage)
  assert.equal(JSON.parse(storage.map.get(BESTPRESSO_PREFERENCES_KEY)!).screensaverBrightness, 7)
})

test('the brightness migration leaves deliberate values, missing and broken preferences alone', () => {
  for (const value of [0, 6, 8, 45, 100]) {
    const storage = fakeStorage({ [BESTPRESSO_PREFERENCES_KEY]: JSON.stringify({ screensaverBrightness: value }) })
    migrateLegacyScreensaverBrightness(storage)
    assert.equal(JSON.parse(storage.map.get(BESTPRESSO_PREFERENCES_KEY)!).screensaverBrightness, value)
    assert.equal(storage.map.get(MIGRATION_KEY), '1')
  }
  const empty = fakeStorage()
  migrateLegacyScreensaverBrightness(empty)
  assert.equal(empty.map.has(BESTPRESSO_PREFERENCES_KEY), false)
  assert.equal(empty.map.get(MIGRATION_KEY), '1')
  const broken = fakeStorage({ [BESTPRESSO_PREFERENCES_KEY]: '{invalid json' })
  assert.doesNotThrow(() => migrateLegacyScreensaverBrightness(broken))
  assert.equal(broken.map.get(BESTPRESSO_PREFERENCES_KEY), '{invalid json')
})

test('the migration runs at boot before the preferences are applied', () => {
  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
  assert.ok(main.indexOf('migrateLegacyScreensaverBrightness()') > 0)
  assert.ok(main.indexOf('migrateLegacyScreensaverBrightness()') < main.indexOf('applyBestpressoPreferences()'))
})

test('screensaver screen-off delay defaults to disabled, clamps to the hour and rounds', () => {
  assert.equal(normalizeBestpressoPreferences({}).screensaverScreenOffDelaySeconds, 0)
  for (const value of [15, 300, 3_600]) {
    assert.equal(normalizeBestpressoPreferences({ screensaverScreenOffDelaySeconds: value }).screensaverScreenOffDelaySeconds, value)
  }
  assert.equal(normalizeBestpressoPreferences({ screensaverScreenOffDelaySeconds: NaN }).screensaverScreenOffDelaySeconds, 0)
  assert.equal(normalizeBestpressoPreferences({ screensaverScreenOffDelaySeconds: 9_000 }).screensaverScreenOffDelaySeconds, 3_600)
  assert.equal(normalizeBestpressoPreferences({ screensaverScreenOffDelaySeconds: -5 }).screensaverScreenOffDelaySeconds, 0)
  assert.equal(normalizeBestpressoPreferences({ screensaverScreenOffDelaySeconds: 90.6 }).screensaverScreenOffDelaySeconds, 91)
})

test('water warning preferences remain ordered and within the reservoir control range', () => {
  assert.deepEqual(normalizeBestpressoPreferences({ waterCriticalLevelMl: 500, waterWarningLevelMl: 100 }), {
    theme: 'dark',
    completionSoundEnabled: true,
    animationsEnabled: false,
    waterCriticalLevelMl: 500,
    waterWarningLevelMl: 501,
    chartLineWeight: 'fine',
    temperatureUnit: 'C',
    clockFormat: 'device',
    screensaverBrightness: 60,
    screensaverScreenOffDelaySeconds: 0,
    language: 'auto',
    brewingChartMode: 'simple',
    grinderOffset: 5,
  })
  const maximum = normalizeBestpressoPreferences({ waterCriticalLevelMl: 9_000, waterWarningLevelMl: 9_000 })
  assert.equal(maximum.waterCriticalLevelMl, 1_999)
  assert.equal(maximum.waterWarningLevelMl, 2_000)
})

test('settings are routed inside Bestpresso and expose real preference controls', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const screen = readFileSync(new URL('../src/features/settings/SettingsScreen.tsx', import.meta.url), 'utf8')
  const styles = readFileSync(new URL('../src/styles/index.css', import.meta.url), 'utf8')
  assert.match(app, /navigate\('settings'\)/)
  assert.match(screen, /completionSoundEnabled/)
  assert.match(screen, /waterWarningLevelMl/)
  assert.match(screen, /chartLineWeight/)
  assert.match(screen, /temperatureUnit/)
  assert.match(styles, /data-chart-line-weight="bold"/)
})

test('unified settings use Decaid domains instead of delegating to a second settings page', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const screen = readFileSync(new URL('../src/features/settings/SettingsScreen.tsx', import.meta.url), 'utf8')
  const state = readFileSync(new URL('../src/features/settings/useUnifiedSettings.ts', import.meta.url), 'utf8')
  const client = readFileSync(new URL('../src/api/decaid/client.ts', import.meta.url), 'utf8')
  const styles = readFileSync(new URL('../src/styles/index.css', import.meta.url), 'utf8')

  assert.doesNotMatch(app, /getDecaidSettingsUrl/)
  assert.doesNotMatch(screen, /Open Decaid controls/)
  assert.match(state, /getSettings\(\), getMachineSettings\(\), getAdvancedMachineSettings\(\), getWorkflow\(\), getDisplayState\(\)/)
  assert.match(state, /if \(Object\.keys\(rea\)\.length\) await updateSettings\(rea\)/)
  assert.match(state, /if \(Object\.keys\(machine\)\.length\) await updateMachineSettings\(machine\)/)
  assert.match(state, /if \(Object\.keys\(workflow\)\.length\) await hotWaterSettings\.save\(workflow\)/)
  assert.match(client, /body\.usb = patch\.usb \? 'enable' : 'disable'/)
  assert.match(client, /getMachineSettings = \(\) => getJson<DecaidMachineSettings>\('\/machine\/settings', 20000\)/)
  assert.doesNotMatch(screen, /label="Stop using scale"/)
  const brewing = readFileSync(new URL('../src/features/brew/useBrewingData.ts', import.meta.url), 'utf8')
  // Tablet fork: connecting a scale no longer rewrites Decaid's stopHotWaterAtWeight (see tabletSafety.test.ts).
  assert.doesNotMatch(brewing, /hotWaterWeightStoppingPatch|updateSettings\(/)
  assert.match(screen, /scalePowerMode/)
  assert.match(screen, /sleepTimeoutMinutes/)
  assert.match(screen, /automaticUpdateCheck/)
  assert.match(screen, /SETTINGS_PROTOCOL/)
  assert.match(screen, /useValueAdjustment\(\)/)
  assert.match(screen, /className="settings-number-value"/)
  assert.match(screen, /suggestionKey: key/)
  assert.match(screen, /settings\.draft\.workflow\.rinseData/)
  assert.match(screen, /label=\{t\('settings\.prepare\.espressoYield'\)\}/)
  assert.match(screen, /label=\{t\('settings\.prepare\.hotWaterYield'\)\}/)
  assert.match(screen, /label=\{t\('common\.metric\.volume'\)\} hint=\{t\('settings\.prepare\.volumeHint'\)\}/)
  assert.match(screen, /startRoutine\('descaling'/)
  assert.match(screen, /startRoutine\('airPurge'/)
  assert.match(client, /'descaling' \| 'airPurge'/)
  assert.match(styles, /flex:0 0 38px/)
  assert.match(styles, /\.settings-brand button\{width:42px;height:42px;aspect-ratio:1;[^}]*flex:0 0 42px;[^}]*border-radius:50%/)
  assert.match(styles, /\.settings-toggle span\{width:18px;height:18px;border-radius:50%\}/)
  assert.doesNotMatch(screen, /patchMachine\(\{ flushTemp \}\)/)
})

test('immediate settings actions preserve unrelated unsaved drafts', () => {
  const state = readFileSync(new URL('../src/features/settings/useUnifiedSettings.ts', import.meta.url), 'utf8')
  assert.match(state, /Refresh only the domain changed by this immediate action/)
  assert.match(state, /scanForDevices\(\), refreshDevices/)
  assert.match(state, /enablePlugin\(id, next\), refreshPlugins/)
  assert.match(state, /createWakeSchedule\(schedule\), refreshPresence/)
  assert.match(state, /presence: \{\s*\.\.\.current\.presence,\s*schedules: presence\.schedules/s)
})

test('EG-1 grinder offset defaults to 5.0 and is normalized to one tick', () => {
  assert.equal(normalizeBestpressoPreferences(undefined).grinderOffset, 5)
  assert.equal(normalizeBestpressoPreferences({ grinderOffset: 4.46 }).grinderOffset, 4.5)
  assert.equal(normalizeBestpressoPreferences({ grinderOffset: 'x' }).grinderOffset, 5)
})

test('brewing control chart mode defaults safely and preserves only supported values', () => {
  assert.equal(normalizeBestpressoPreferences(undefined).brewingChartMode, 'simple')
  assert.equal(normalizeBestpressoPreferences({ brewingChartMode: 'pro' }).brewingChartMode, 'pro')
  assert.equal(normalizeBestpressoPreferences({ brewingChartMode: 'simple' }).brewingChartMode, 'simple')
  assert.equal(normalizeBestpressoPreferences({ brewingChartMode: 'expert' as never }).brewingChartMode, 'simple')
})

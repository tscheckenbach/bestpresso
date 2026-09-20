import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { brewDe } from '../src/i18n/de/brew.ts'
import { brewEn } from '../src/i18n/en/brew.ts'
import { canDisplaceLiveBrew, displaceLiveBrew } from '../src/features/brew/liveShotState.ts'

const states = ['idle', 'sleeping', 'espresso', 'hotwater', 'steam', 'flush', 'needswater', 'refill', 'disconnected'] as const

test('displacement table preserves only the held result exceptions', () => {
  for (const next of states) {
    const source = next === 'hotwater' || next === 'steam' || next === 'flush' ? 'machine' : null
    assert.equal(canDisplaceLiveBrew(false, 'idle', next, source), true, `${next} keeps legacy routing outside the hold`)
    const expectedWhileHeld = next === 'espresso' || next === 'hotwater' || next === 'steam' || next === 'flush'
    assert.equal(canDisplaceLiveBrew(true, 'idle', next, source), expectedWhileHeld, `${next} while held`)
  }
})

test('only a newly entered espresso state displaces the held result', () => {
  assert.equal(canDisplaceLiveBrew(true, 'idle', 'espresso', null), true)
  assert.equal(canDisplaceLiveBrew(true, 'espresso', 'espresso', null), false)
})

test('utility states must come from the machine to count as manual user actions', () => {
  for (const state of ['hotwater', 'steam', 'flush']) {
    assert.equal(canDisplaceLiveBrew(true, 'idle', state, 'machine'), true)
    assert.equal(canDisplaceLiveBrew(true, 'idle', state, null), false)
  }
})

test('Close is the explicit non-machine displacement', () => {
  assert.equal(canDisplaceLiveBrew(true, 'needswater', 'closed', null), true)
})

test('lifecycle: completed pull survives needs-water and Close reveals the deferred surface', () => {
  let live = { visible: true, heldByUser: true }
  live = displaceLiveBrew(live, 'espresso', 'needswater', null)
  assert.deepEqual(live, { visible: true, heldByUser: true })

  live = displaceLiveBrew(live, 'needswater', 'closed', null)
  assert.deepEqual(live, { visible: false, heldByUser: false })
  const surfaceWithoutHold = live.visible ? 'live-result' : 'home-with-water-warning'
  assert.equal(surfaceWithoutHold, 'home-with-water-warning')
})

const banner = readFileSync(new URL('../src/features/brew/LiveHoldBanner.tsx', import.meta.url), 'utf8')
const screen = readFileSync(new URL('../src/features/brew/LiveBrewingScreen.tsx', import.meta.url), 'utf8')
const shell = readFileSync(new URL('../src/app/AppShell.tsx', import.meta.url), 'utf8')
const brewingData = readFileSync(new URL('../src/features/brew/useBrewingData.ts', import.meta.url), 'utf8')
const styles = readFileSync(new URL('../src/styles/index.css', import.meta.url), 'utf8')

test('banner is held-only and orders water before connection before scale and sleep', () => {
  assert.match(screen, /const holdNotices: LiveHoldNotice\[\] = liveBrew\.heldByUser/)
  const water = screen.indexOf("['water' as const]")
  const connection = screen.indexOf("['connection' as const]")
  const scale = screen.indexOf("['scale' as const]")
  const sleeping = screen.indexOf("['sleeping' as const]")
  assert.ok(water >= 0 && water < connection && connection < scale && scale < sleeping)
  assert.match(banner, /role="status" aria-live="polite"/)
  assert.match(banner, /notices\.map/)
})

test('German and English hold banner texts use the brew.liveHold prefix', () => {
  assert.equal(brewDe['brew.liveHold.water'], 'Wasser nachfüllen')
  assert.equal(brewDe['brew.liveHold.connection'], 'Verbindung zur Maschine unterbrochen')
  assert.equal(brewDe['brew.liveHold.scale'], 'Verbindung zur Waage unterbrochen')
  assert.equal(brewDe['brew.liveHold.sleeping'], 'Maschine schläft')
  assert.equal(brewEn['brew.liveHold.water'], 'Refill water')
  assert.equal(brewEn['brew.liveHold.connection'], 'Connection to the machine interrupted')
  assert.equal(brewEn['brew.liveHold.scale'], 'Connection to the scale interrupted')
  assert.equal(brewEn['brew.liveHold.sleeping'], 'Machine is sleeping')
})

test('all live-window hiding and overlay priority routes through the transition decision', () => {
  assert.match(brewingData, /setLiveBrew\(successful \? displaceLiveBrew\(completedShot, previousMachineState, nextMachineState, utilitySource\) : completedShot\)/)
  assert.match(brewingData, /displaceLiveBrew\(current, previousMachineState, machineState, 'machine'\)/)
  assert.match(brewingData, /displaceLiveBrew\(current, latestMachineState\.current, 'closed', null\)/)
  assert.equal([...brewingData.matchAll(/visible: false/g)].length, 1, 'only the initial hidden state bypasses transitions')
  assert.match(shell, /if \(liveBrew\.visible && liveBrew\.heldByUser\) return liveScreen[\s\S]*if \(sleepScreenActive\)/)
  assert.doesNotMatch(shell, /liveBrew\.visible && !utilityOperation/)
})

test('the compact non-animated banner reserves room above the scrollable TDS result', () => {
  assert.match(styles, /\.live-hold-banner \{ max-height:68px;/)
  assert.match(styles, /\.live-brew-screen\.live-brew-screen--hold-notices \{ grid-template-rows:115px auto minmax\(0,1fr\) auto;/)
  assert.match(styles, /\.live-brew-screen--hold-notices \.live-tds-result \{ --live-tds-result-top:221px;/)
  assert.match(styles, /@media\(max-height:700px\) \{[\s\S]*?\.live-brew-screen\.live-brew-screen--hold-notices \{ grid-template-rows:96px auto minmax\(0,1fr\) 128px; \}[\s\S]*?\.live-brew-screen--hold-notices \.live-tds-result \{ --live-tds-result-top:194px; \}[\s\S]*?\}/)
  assert.doesNotMatch(styles, /^\.live-brew-screen\.live-brew-screen--hold-notices \{ grid-template-rows:96px/m)
  assert.doesNotMatch(styles, /^\.live-brew-screen--hold-notices \.live-tds-result \{ --live-tds-result-top:194px;/m)
  assert.doesNotMatch(styles.slice(styles.indexOf('.live-hold-banner'), styles.indexOf('.live-shot-chart')), /animation:/)
})

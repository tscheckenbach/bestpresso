import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { normalizeBestpressoPreferences, applyBestpressoPreferences } from '../src/features/settings/bestpressoPreferences.ts'

// Tablet fork: the WebView 91 device shipped without these animations since de.7, so the skin
// keeps them off by default; switching them on in Settings is an explicit choice that survives.
test('animations stay off by default on the tablet fork, and an explicit opt-in survives normalization', () => {
  for (const value of [undefined, {}, { animationsEnabled: null }, { animationsEnabled: 'true' }]) {
    assert.equal(normalizeBestpressoPreferences(value).animationsEnabled, false)
  }
  const saved = JSON.parse(JSON.stringify(normalizeBestpressoPreferences({ animationsEnabled: true, theme: 'light' })))
  assert.equal(normalizeBestpressoPreferences(saved).animationsEnabled, true)
  assert.equal(normalizeBestpressoPreferences(saved).theme, 'light')
})

test('applying preferences enables the static rendering path before the app mounts', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const dataset: Record<string, string> = {}
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { dataset }, querySelector: () => null } })
  try {
    applyBestpressoPreferences(normalizeBestpressoPreferences({ animationsEnabled: false }))
    assert.equal(dataset.animations, 'off')
    applyBestpressoPreferences(normalizeBestpressoPreferences({ animationsEnabled: true }))
    assert.equal(dataset.animations, 'on')
  } finally {
    if (original) Object.defineProperty(globalThis, 'document', original)
    else Reflect.deleteProperty(globalThis, 'document')
  }
})

test('resource-saving mode removes orbit layers and interpolation without disabling operational loaders', () => {
  const css = readFileSync(new URL('../src/styles/homeAnimations.css', import.meta.url), 'utf8')
  assert.match(css, /content:none/)
  assert.match(css, /will-change:auto/)
  assert.match(css, /transition:none/)
  assert.doesNotMatch(css, /animation-play-state|live-brew-stage__loader|stop-request/)
  const source = readFileSync(new URL('../src/features/machine/TemperatureReading.tsx', import.meta.url), 'utf8')
  assert.match(source, /return animate \? <AnimatedTemperatureReading value=\{value\} \/> : <span className="temperature-digits">\{value\}<\/span>/)
})

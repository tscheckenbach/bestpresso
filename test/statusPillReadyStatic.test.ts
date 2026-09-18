import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const styles = readFileSync(new URL('../src/styles/index.css', import.meta.url), 'utf8')
const lightMode = readFileSync(new URL('../src/styles/lightMode.css', import.meta.url), 'utf8')

test('the "Ready" status pill keeps its glow but no longer spins forever', () => {
  const readyBefore = styles.match(/\.status-pill--ready::before\s*\{[^}]*\}/)?.[0]
  assert.ok(readyBefore, 'expected a .status-pill--ready::before rule')
  assert.doesNotMatch(readyBefore!, /animation\s*:/)
  // The static rule still paints the conic-gradient border so the pill keeps its look.
  assert.match(readyBefore!, /background:conic-gradient\(/)
  assert.doesNotMatch(styles, /status-ready-border-orbit/)
  assert.doesNotMatch(lightMode, /status-ready-border-orbit/)
})

test('the "Heating" status pill keeps spinning (only the ready state went static)', () => {
  assert.match(styles, /\.status-pill--heating::before\s*\{[^}]*animation:status-heating-border-orbit 3s linear infinite/)
  assert.match(styles, /@keyframes status-heating-border-orbit/)
})

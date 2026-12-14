import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const styles = readFileSync(new URL('../src/styles/index.css', import.meta.url), 'utf8')
const lightMode = readFileSync(new URL('../src/styles/lightMode.css', import.meta.url), 'utf8')
const homeAnimations = readFileSync(new URL('../src/styles/homeAnimations.css', import.meta.url), 'utf8')

test('the "Ready" status pill keeps its glow but no longer spins forever', () => {
  const readyBefore = styles.match(/\.status-pill--ready::before\s*\{[^}]*\}/)?.[0]
  assert.ok(readyBefore, 'expected a .status-pill--ready::before rule')
  // Tablet fork: with animations off (the shipped default) the orbit surface is dropped entirely.
  assert.match(homeAnimations, /\[data-animations="off"\][\s\S]*status-pill--ready[\s\S]*?content:none/)
  // The static rule still paints the conic-gradient border so the pill keeps its look.
  assert.match(readyBefore!, /background:conic-gradient\(/)
  assert.doesNotMatch(lightMode, /status-ready-border-orbit/)
})

test('the "Heating" status pill keeps spinning (only the ready state went static)', () => {
  assert.match(styles, /\.status-pill--heating::before\s*\{[^}]*animation:status-heating-border-orbit 3s linear infinite/)
  assert.match(styles, /@keyframes status-heating-border-orbit/)
})

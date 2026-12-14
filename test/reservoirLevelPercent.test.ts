import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { reservoirLevelPercent } from '../src/domain/brewing.ts'

test('quantizes fractional Decaid readings to a whole percent', () => {
  assert.equal(reservoirLevelPercent(72.7849), 73)
  assert.equal(reservoirLevelPercent(72.7925), 73)
  assert.equal(reservoirLevelPercent(72.49), 72)
})

test('near-identical jittering readings collapse to the same quantized value', () => {
  // The two readings from the bug report round to the same whole percent, so the CSS custom
  // property (and therefore the height transition) stays untouched between them.
  assert.equal(reservoirLevelPercent(72.7849), reservoirLevelPercent(72.7925))
})

test('clamps to 0..100 and treats non-finite input as empty', () => {
  assert.equal(reservoirLevelPercent(-4), 0)
  assert.equal(reservoirLevelPercent(104), 100)
  assert.equal(reservoirLevelPercent(Number.NaN), 0)
})

test('MachineUtilityCard feeds the raw reading through reservoirLevelPercent before it becomes the CSS custom property', () => {
  const source = readFileSync(new URL('../src/features/machine/MachineUtilityCard.tsx', import.meta.url), 'utf8')
  assert.match(source, /const level = reservoirLevelPercent\(utility\.levelPercent \?\? fallbackLevel\)/)
  assert.match(source, /'--reservoir-level': `\$\{level\}%`/)
})

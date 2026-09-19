import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BCC_VERSION,
  BREW_RATIOS,
  EY_AXIS,
  SIMPLE_EY_BOUNDARIES,
  SIMPLE_TDS_BOUNDARIES,
  TARGET_WINDOW,
  TDS_AXIS,
  calculateBrewRatio,
  calculateExtractionYield,
  formatBrewRatio,
  formatExtractionYield,
  formatTds,
  formatWeight,
  isInTargetWindow,
  isOnRatioLine,
  projectPoint,
  ratioSegment,
  simpleTileForPoint,
  type BrewRatio,
} from '../src/features/brew/brewingControlChart.ts'

const closeTo = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`)

test('BCC-1 exports the normative axes, target and ratio constants', () => {
  assert.equal(BCC_VERSION, '1')
  assert.deepEqual(EY_AXIS, { min: 14, max: 26, step: 1 })
  assert.deepEqual(TDS_AXIS, { min: 4, max: 16, step: 1 })
  assert.deepEqual(TARGET_WINDOW, { eyMin: 18, eyMax: 22, tdsMin: 8, tdsMax: 12 })
  assert.deepEqual(SIMPLE_EY_BOUNDARIES, [14, 18, 22, 26])
  assert.deepEqual(SIMPLE_TDS_BOUNDARIES, [4, 8, 12, 16])
  assert.deepEqual(BREW_RATIOS, [1, 2, 3, 4, 5, 6])
})

test('the four axis corners project with increasing EY rightwards and TDS upwards', () => {
  const cases = [
    [{ id: 'top-left', eyPercent: 14, tdsPercent: 16 }, { x: 0, y: 0 }],
    [{ id: 'top-right', eyPercent: 26, tdsPercent: 16 }, { x: 1, y: 0 }],
    [{ id: 'bottom-left', eyPercent: 14, tdsPercent: 4 }, { x: 0, y: 1 }],
    [{ id: 'bottom-right', eyPercent: 26, tdsPercent: 4 }, { x: 1, y: 1 }],
  ] as const
  for (const [point, expected] of cases) {
    const projected = projectPoint(point)
    assert.deepEqual({ x: projected?.x, y: projected?.y }, expected)
    assert.equal(projected?.outside, false)
  }
})

test('the axis midpoint projects to the center', () => {
  const projected = projectPoint({ id: 'center', eyPercent: 20, tdsPercent: 10 })
  assert.deepEqual({ x: projected?.x, y: projected?.y }, { x: 0.5, y: 0.5 })
})

test('the golden shot calculates EY 21.60 and ratio 1:2 without pre-rounding inputs', () => {
  assert.equal(calculateExtractionYield(10.8, 36, 18), 21.6)
  assert.equal(calculateBrewRatio(36, 18), 2)
  assert.equal(calculateExtractionYield(10.804, 35.999, 18.001), 21.61)
})

test('the golden point is in the target and exactly on ratio line 1:2', () => {
  const point = { eyPercent: 21.6, tdsPercent: 10.8 }
  assert.equal(isInTargetWindow(point), true)
  assert.equal(isOnRatioLine(point, 2), true)
  assert.equal(simpleTileForPoint(point)?.target, true)
})

test('the target-window boundaries are inclusive', () => {
  for (const eyPercent of [18, 22]) {
    for (const tdsPercent of [8, 12]) assert.equal(isInTargetWindow({ eyPercent, tdsPercent }), true)
  }
  assert.equal(isInTargetWindow({ eyPercent: 17.999, tdsPercent: 10 }), false)
  assert.equal(isInTargetWindow({ eyPercent: 22.001, tdsPercent: 10 }), false)
  assert.equal(isInTargetWindow({ eyPercent: 20, tdsPercent: 7.999 }), false)
  assert.equal(isInTargetWindow({ eyPercent: 20, tdsPercent: 12.001 }), false)
})

test('simple-view outer boundaries belong to the four corner tiles', () => {
  assert.deepEqual(simpleTileForPoint({ eyPercent: 14, tdsPercent: 16 }), { column: 'left', row: 'top', index: 0, target: false })
  assert.deepEqual(simpleTileForPoint({ eyPercent: 26, tdsPercent: 16 }), { column: 'right', row: 'top', index: 2, target: false })
  assert.deepEqual(simpleTileForPoint({ eyPercent: 14, tdsPercent: 4 }), { column: 'left', row: 'bottom', index: 6, target: false })
  assert.deepEqual(simpleTileForPoint({ eyPercent: 26, tdsPercent: 4 }), { column: 'right', row: 'bottom', index: 8, target: false })
})

test('the inclusive target boundaries belong to the middle tile', () => {
  for (const eyPercent of [18, 22]) {
    for (const tdsPercent of [8, 12]) {
      assert.deepEqual(simpleTileForPoint({ eyPercent, tdsPercent }), { column: 'center', row: 'center', index: 4, target: true })
    }
  }
})

test('values immediately beyond target boundaries enter their adjacent tiles', () => {
  assert.equal(simpleTileForPoint({ eyPercent: 17.999, tdsPercent: 10 })?.column, 'left')
  assert.equal(simpleTileForPoint({ eyPercent: 22.001, tdsPercent: 10 })?.column, 'right')
  assert.equal(simpleTileForPoint({ eyPercent: 20, tdsPercent: 12.001 })?.row, 'top')
  assert.equal(simpleTileForPoint({ eyPercent: 20, tdsPercent: 7.999 })?.row, 'bottom')
})

test('all six ratio lines are clipped to their mathematical visible segments', () => {
  const expected = [
    [1, 14, 14, 16, 16, 'top'],
    [2, 14, 7, 26, 13, 'right'],
    [3, 14, 14 / 3, 26, 26 / 3, 'right'],
    [4, 16, 4, 26, 6.5, 'right'],
    [5, 20, 4, 26, 5.2, 'right'],
    [6, 24, 4, 26, 26 / 6, 'right'],
  ] as const
  for (const [ratio, startEy, startTds, endEy, endTds, labelSide] of expected) {
    const segment = ratioSegment(ratio)
    closeTo(segment.start.eyPercent, startEy)
    closeTo(segment.start.tdsPercent, startTds)
    closeTo(segment.end.eyPercent, endEy)
    closeTo(segment.end.tdsPercent, endTds)
    assert.equal(segment.label, `1:${ratio}`)
    assert.equal(segment.labelSide, labelSide)
  }
})

test('ratio segment endpoints also contain normalized plot coordinates', () => {
  const oneToTwo = ratioSegment(2)
  assert.deepEqual({ x: oneToTwo.start.x, y: oneToTwo.start.y }, { x: 0, y: 0.75 })
  assert.deepEqual({ x: oneToTwo.end.x, y: oneToTwo.end.y }, { x: 1, y: 0.25 })
})

test('each single-axis overflow clamps inward and exposes its marker direction', () => {
  const cases = [
    [{ id: 'left', eyPercent: 13, tdsPercent: 10 }, 0.05, 0.5, ['left']],
    [{ id: 'right', eyPercent: 27, tdsPercent: 10 }, 0.95, 0.5, ['right']],
    [{ id: 'top', eyPercent: 20, tdsPercent: 17 }, 0.5, 0.05, ['top']],
    [{ id: 'bottom', eyPercent: 20, tdsPercent: 3 }, 0.5, 0.95, ['bottom']],
  ] as const
  for (const [point, x, y, outsideDirections] of cases) {
    const projected = projectPoint(point, { outsideInset: 0.05 })
    assert.deepEqual({ x: projected?.x, y: projected?.y, outside: projected?.outside, outsideDirections: projected?.outsideDirections }, {
      x, y, outside: true, outsideDirections,
    })
  }
})

test('all four outside corners clamp inward and carry two direction markers', () => {
  const cases = [
    [{ id: 'top-left', eyPercent: 13, tdsPercent: 17 }, 0.05, 0.05, ['left', 'top']],
    [{ id: 'top-right', eyPercent: 27, tdsPercent: 17 }, 0.95, 0.05, ['right', 'top']],
    [{ id: 'bottom-left', eyPercent: 13, tdsPercent: 3 }, 0.05, 0.95, ['left', 'bottom']],
    [{ id: 'bottom-right', eyPercent: 27, tdsPercent: 3 }, 0.95, 0.95, ['right', 'bottom']],
  ] as const
  for (const [point, x, y, outsideDirections] of cases) {
    const projected = projectPoint(point, { outsideInset: 0.05 })
    assert.deepEqual({ x: projected?.x, y: projected?.y, outsideDirections: projected?.outsideDirections }, { x, y, outsideDirections })
  }
})

test('clamping preserves true values and raw positions for the readout', () => {
  const projected = projectPoint({ id: 'raw', eyPercent: 32, tdsPercent: 1 }, { outsideInset: 0.1 })
  assert.equal(projected?.eyPercent, 32)
  assert.equal(projected?.tdsPercent, 1)
  assert.equal(projected?.rawX, 1.5)
  assert.equal(projected?.rawY, 1.25)
  assert.deepEqual({ x: projected?.x, y: projected?.y }, { x: 0.9, y: 0.9 })
})

test('non-finite and incomplete points are rejected instead of clamped', () => {
  assert.equal(projectPoint({ id: 'missing-tds', eyPercent: 20 }), undefined)
  assert.equal(projectPoint({ id: 'missing-ey', tdsPercent: 10 }), undefined)
  assert.equal(projectPoint({ id: 'nan', eyPercent: Number.NaN, tdsPercent: 10 }), undefined)
  assert.equal(projectPoint({ id: 'infinite', eyPercent: 20, tdsPercent: Number.POSITIVE_INFINITY }), undefined)
  assert.equal(projectPoint({ id: 'zero-tds', eyPercent: 20, tdsPercent: 0 }), undefined)
  assert.equal(projectPoint({ id: 'zero-ey', eyPercent: 0, tdsPercent: 10 }), undefined)
})

test('points outside the chart have no simple-view tile', () => {
  assert.equal(simpleTileForPoint({ eyPercent: 13.999, tdsPercent: 10 }), undefined)
  assert.equal(simpleTileForPoint({ eyPercent: 20, tdsPercent: 16.001 }), undefined)
})

test('ratio calculation rounds to two decimals and rejects unusable weights', () => {
  assert.equal(calculateBrewRatio(40, 18), 2.22)
  assert.equal(calculateBrewRatio(0, 18), undefined)
  assert.equal(calculateBrewRatio(36, 0), undefined)
  assert.equal(calculateBrewRatio(Number.POSITIVE_INFINITY, 18), undefined)
})

test('extraction yield rejects values that BCC-1 cannot position', () => {
  assert.equal(calculateExtractionYield(0, 36, 18), undefined)
  assert.equal(calculateExtractionYield(10.8, Number.NaN, 18), undefined)
  assert.equal(calculateExtractionYield(Number.POSITIVE_INFINITY, 36, 18), undefined)
})

test('German display formatting uses commas and the specified precision', () => {
  assert.equal(formatTds(10.8, 'de-DE'), '10,80')
  assert.equal(formatExtractionYield(21.6, 'de-DE'), '21,6')
  assert.equal(formatWeight(18, 'de-DE'), '18,0')
  assert.equal(formatBrewRatio(2, 'de-DE'), '1:2')
  assert.equal(formatBrewRatio(2.25, 'de-DE'), '1:2,25')
})

test('English display formatting uses points and the specified precision', () => {
  assert.equal(formatTds(10.8, 'en-US'), '10.80')
  assert.equal(formatExtractionYield(21.6, 'en-US'), '21.6')
  assert.equal(formatWeight(36, 'en-US'), '36.0')
  assert.equal(formatBrewRatio(2, 'en-US'), '1:2')
  assert.equal(formatBrewRatio(2.25, 'en-US'), '1:2.25')
})

test('display helpers reject non-finite transport values', () => {
  assert.equal(formatTds(Number.NaN, 'de-DE'), undefined)
  assert.equal(formatExtractionYield(Number.POSITIVE_INFINITY, 'en-US'), undefined)
  assert.equal(formatWeight(Number.NEGATIVE_INFINITY, 'de-DE'), undefined)
  assert.equal(formatBrewRatio(Number.NaN, 'en-US'), undefined)
})

test('all declared ratio types produce a segment', () => {
  for (const ratio of BREW_RATIOS) assert.equal(ratioSegment(ratio as BrewRatio).ratio, ratio)
})

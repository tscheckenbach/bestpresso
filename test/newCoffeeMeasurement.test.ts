import assert from 'node:assert/strict'
import test from 'node:test'
import { measurementChartPoint, measurementExtractionYield } from '../src/features/newCoffee/newCoffeeMeasurement.ts'

test('the measurement draft produces the BCC-1 golden point from actual shot weights', () => {
  const ey = measurementExtractionYield({ tds: 10.8, doseGrams: 18, yieldGrams: 36 }, { doseG: 20, beverageG: 40 })
  assert.equal(ey, 21.6, 'actual dose and yield win over workflow fallbacks')
  assert.deepEqual(measurementChartPoint({ shotId: 'shot-1', tds: 10.8, ey }), {
    id: 'shot-1', tdsPercent: 10.8, eyPercent: 21.6, current: true,
  })
})

test('workflow dose and target yield are used only when the loaded shot omits actual weights', () => {
  assert.equal(measurementExtractionYield({ tds: 10.8 }, { doseG: 18, beverageG: 36 }), 21.6)
  assert.equal(measurementExtractionYield({ tds: 10.8, doseGrams: 20, yieldGrams: 40 }, { doseG: 18, beverageG: 36 }), 21.6)
})

test('TDS without a usable dose has no EY and therefore no chart point', () => {
  const ey = measurementExtractionYield({ tds: 10.8, yieldGrams: 36 })
  assert.equal(ey, undefined)
  assert.equal(measurementChartPoint({ shotId: 'shot-1', tds: 10.8, ey }), undefined)
})

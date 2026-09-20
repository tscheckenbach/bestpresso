import assert from 'node:assert/strict'
import test, { before } from 'node:test'
import { brewingChartHistoryComparisonText } from '../src/features/brew/brewingChartHistoryComparison.ts'
import { loadLanguage, setActiveLanguage } from '../src/i18n/index.ts'

before(() => loadLanguage('de'))

test('history comparison uses signed differences and the German decimal comma', () => {
  setActiveLanguage('de', ['de-DE'])
  assert.equal(
    brewingChartHistoryComparisonText({ eyPercent: 19.1, tdsPercent: 9.6 }, { eyPercent: 20.3, tdsPercent: 9.2 }, 'de-DE'),
    'Letzter Bezug · EXT −1,2 % · TDS +0,40 %',
  )
})

test('history comparison uses signed differences and the English decimal point', () => {
  setActiveLanguage('en', ['en-US'])
  assert.equal(
    brewingChartHistoryComparisonText({ eyPercent: 20.6, tdsPercent: 9.2 }, { eyPercent: 20.3, tdsPercent: 9.6 }, 'en-US'),
    'Last shot · EXT +0.3 % · TDS −0.40 %',
  )
})

test('history comparison marks either unavailable value without hiding the available difference', () => {
  setActiveLanguage('de', ['de-DE'])
  assert.equal(
    brewingChartHistoryComparisonText({ tdsPercent: 9.6 }, { eyPercent: 20.3, tdsPercent: 9.2 }, 'de-DE'),
    'Letzter Bezug · EXT — % · TDS +0,40 %',
  )
  assert.equal(
    brewingChartHistoryComparisonText({ eyPercent: 20.3, tdsPercent: 9.6 }, { eyPercent: 20.3 }, 'de-DE'),
    'Letzter Bezug · EXT +0,0 % · TDS — %',
  )
})

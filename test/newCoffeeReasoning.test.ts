// Device test finding 3: the start-value terms showed raw ticks ("Referenz (Go Nuts): +60,00", "Agtron:
// -2,00") and the correction reasoning line was just a bare sentence with no numbers behind it.
import assert from 'node:assert/strict'
import test, { before } from 'node:test'
import { SEED_TRIAGE_FACTORS, correctionStep, startEstimate } from '../src/domain/newCoffeeFormula.ts'
import { correctionReasoningText, formatStartTermValue, signedTicksText } from '../src/features/newCoffee/newCoffeeReasoning.ts'
import { loadLanguage, setActiveLanguage } from '../src/i18n/index.ts'

before(() => loadLanguage('de'))

test('signed ticks are pluralized and keep at most one decimal', () => {
  assert.equal(signedTicksText(-2), '-2 ticks')
  assert.equal(signedTicksText(1), '+1 tick')
  assert.equal(signedTicksText(0.5), '+0.5 ticks')
  assert.equal(signedTicksText(0), '0 ticks')
  setActiveLanguage('de', ['de-DE'])
  try {
    assert.equal(signedTicksText(-1), '-1 Strich')
    assert.equal(signedTicksText(3), '+3 Striche')
    assert.equal(signedTicksText(0.5), '+0,5 Striche')
  } finally {
    setActiveLanguage('en', ['en-US'])
  }
})

test('the reference term reads as an absolute Weber value, not raw ticks', () => {
  const estimate = startEstimate({ dose: 18 })
  const reference = estimate.terms.find((term) => term.id === 'reference')!
  assert.equal(formatStartTermValue(reference), 'Weber 6.0')
})

test('other known terms read as signed pluralized ticks, unknown terms stay "unknown, 0"', () => {
  const estimate = startEstimate({ agtronGround: undefined, roastAgeDays: undefined, dose: 19 })
  const agtron = estimate.terms.find((term) => term.id === 'agtron')!
  assert.equal(agtron.unknown, true)
  assert.equal(formatStartTermValue(agtron), 'unknown, 0')
  const dose = estimate.terms.find((term) => term.id === 'dose')!
  assert.equal(formatStartTermValue(dose), '+0.5 ticks')
})

test('correction reasoning spells out the numbers behind a flow correction', () => {
  const correction = correctionStep({ weber: 6.0, plateauFlow: 1.08 })
  assert.equal(correction.reason, 'flow')
  const text = correctionReasoningText(correction, { plateauFlow: 1.08 }, SEED_TRIAGE_FACTORS)
  assert.equal(text, 'Flow 1.08 ml/s instead of target 1.0 ml/s → -1 tick.')
})

test('a capped flow correction says so', () => {
  const correction = correctionStep({ weber: 6.0, plateauFlow: 3.0 })
  assert.equal(correction.reason, 'flowCapped')
  const text = correctionReasoningText(correction, { plateauFlow: 3.0 }, SEED_TRIAGE_FACTORS)
  assert.match(text, /\(capped\)\.$/)
})

test('choked reasoning shows the fixed coarser jump', () => {
  const correction = correctionStep({ weber: 6.0, choked: true })
  const text = correctionReasoningText(correction, {}, SEED_TRIAGE_FACTORS)
  assert.equal(text, 'Choked → +3 ticks.')
})

test('taste-driven reasoning includes the EY window when known, and a plain "unknown" note otherwise', () => {
  const sourKnown = correctionStep({ weber: 6.0, plateauFlow: 1.0, tastes: ['sour'], ey: 17 })
  assert.equal(sourKnown.reason, 'tasteSour')
  assert.equal(correctionReasoningText(sourKnown, { plateauFlow: 1.0, ey: 17 }, SEED_TRIAGE_FACTORS), 'Sour, EY 17% < 18% → -1 tick.')

  const sourUnknown = correctionStep({ weber: 6.0, plateauFlow: 1.0, tastes: ['sour'] })
  assert.equal(correctionReasoningText(sourUnknown, { plateauFlow: 1.0 }, SEED_TRIAGE_FACTORS), 'Sour, EY unknown → -1 tick.')

  const bitterKnown = correctionStep({ weber: 6.0, plateauFlow: 1.0, tastes: ['bitter'], ey: 24 })
  assert.equal(bitterKnown.reason, 'tasteBitter')
  assert.equal(correctionReasoningText(bitterKnown, { plateauFlow: 1.0, ey: 24 }, SEED_TRIAGE_FACTORS), 'Bitter, EY 24% > 22% → +1 tick.')
})

test('onTarget and noFlow stay plain, param-less sentences', () => {
  const onTarget = correctionStep({ weber: 6.0, plateauFlow: 1.0 })
  assert.equal(correctionReasoningText(onTarget, { plateauFlow: 1.0 }, SEED_TRIAGE_FACTORS), 'On target.')
  const noFlow = correctionStep({ weber: 6.0 })
  assert.equal(correctionReasoningText(noFlow, {}, SEED_TRIAGE_FACTORS), 'No flow reading — grind unchanged.')
})

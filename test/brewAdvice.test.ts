import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brewAdviceChange, brewAdviceConfidencePercent, brewAdviceIsHold, brewAdviceStoreKey, normalizeBrewAdvice } from '../src/features/brew/brewAdvice.ts'

/** The exact shape the rule engine returns (regelwerk.py `_vorschlag`), used as the fixture below. */
const engineAdvice = {
  regel: 'fluss-korrektur',
  stellwert: 'mahlgrad',
  richtung: 'feiner',
  betrag: 3,
  neuer_wert: 1.3,
  konfidenz: 0.72,
  text_kurz: 'Mahlgrad 3 Kerben feiner → 1,3',
  beobachtungen: ['Fluss 0,80 ml/s unter der Erstickungsschwelle', 'EY 17,4 % unter dem Zielfenster'],
  zielfenster_quelle: 'standard',
  parameter_version: 3,
  parameter_quelle: 'triage_parameter',
}

test('normalizes the engine record into the shape the card renders', () => {
  const advice = normalizeBrewAdvice(engineAdvice)
  assert.ok(advice)
  assert.equal(advice.text, 'Mahlgrad 3 Kerben feiner → 1,3')
  assert.equal(advice.rule, 'fluss-korrektur')
  assert.equal(advice.control, 'mahlgrad')
  assert.equal(advice.amount, 3)
  assert.equal(advice.newValue, 1.3)
  assert.equal(advice.observations.length, 2)
})

test('a record without an action sentence counts as no advice at all', () => {
  assert.equal(normalizeBrewAdvice({ ...engineAdvice, text_kurz: '   ' }), undefined)
  assert.equal(normalizeBrewAdvice({ ...engineAdvice, text_kurz: null }), undefined)
  assert.equal(normalizeBrewAdvice(null), undefined)
  assert.equal(normalizeBrewAdvice('rat'), undefined)
})

test('non-finite numbers drop out instead of reaching the screen as NaN', () => {
  const advice = normalizeBrewAdvice({ ...engineAdvice, betrag: 'drei', neuer_wert: Number.NaN, konfidenz: 'hoch' })
  assert.ok(advice)
  assert.equal(advice.amount, undefined)
  assert.equal(advice.newValue, undefined)
  assert.equal(advice.confidence, undefined)
})

test('confidence is clamped into 0…1 and reported as whole percent', () => {
  assert.equal(brewAdviceConfidencePercent(normalizeBrewAdvice(engineAdvice)!), 72)
  assert.equal(normalizeBrewAdvice({ ...engineAdvice, konfidenz: 1.4 })!.confidence, 1)
  assert.equal(normalizeBrewAdvice({ ...engineAdvice, konfidenz: -0.2 })!.confidence, 0)
  assert.equal(brewAdviceConfidencePercent(normalizeBrewAdvice({ ...engineAdvice, konfidenz: undefined })!), undefined)
})

test('at most two observations survive, blanks are dropped', () => {
  const advice = normalizeBrewAdvice({ ...engineAdvice, beobachtungen: ['eins', '  ', 'zwei', 'drei'] })
  assert.deepEqual(advice!.observations, ['eins', 'zwei'])
  assert.deepEqual(normalizeBrewAdvice({ ...engineAdvice, beobachtungen: 'keine' })!.observations, [])
})

test('"halten" is an answer, not a correction - no change line', () => {
  const hold = normalizeBrewAdvice({
    ...engineAdvice, regel: 'halten', stellwert: 'halten', richtung: 'halten',
    betrag: 0, neuer_wert: null, konfidenz: 0.8, text_kurz: 'Alles im Zielfenster — Einstellung beibehalten.',
  })
  assert.ok(hold)
  assert.equal(brewAdviceIsHold(hold), true)
  assert.equal(brewAdviceChange(hold), undefined)
})

test('a correction yields a change line with the resulting setting', () => {
  const change = brewAdviceChange(normalizeBrewAdvice(engineAdvice)!)
  assert.ok(change)
  assert.equal(change.control, 'mahlgrad')
  assert.equal(change.direction, 'feiner')
  assert.equal(change.newValue, 1.3)
})

test('store key is one record per shot id', () => {
  assert.equal(brewAdviceStoreKey('16c68ea8-0000-4000-8000-000000000000'), 'rat:16c68ea8-0000-4000-8000-000000000000')
})

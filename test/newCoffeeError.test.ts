import assert from 'node:assert/strict'
import test, { before } from 'node:test'
import { translateWizardErrorMessage } from '../src/features/newCoffee/newCoffeeError.ts'
import { loadLanguage, setActiveLanguage } from '../src/i18n/index.ts'

before(() => loadLanguage('de'))

test('known error codes are translated (device test finding 5: "sensorNotFound" showed up raw)', () => {
  assert.equal(translateWizardErrorMessage('sensorNotFound'), 'TDS sensor not found. Enter the value by hand.')
  assert.equal(translateWizardErrorMessage('sensorNoTds'), 'TDS sensor returned no reading. Enter the value by hand.')
  setActiveLanguage('de', ['de-DE'])
  try {
    assert.equal(translateWizardErrorMessage('sensorNotFound'), 'TDS-Sensor nicht gefunden. Trag den Wert von Hand ein.')
  } finally {
    setActiveLanguage('en', ['en-US'])
  }
})

test('an unrecognised code-shaped message still gets a generic text with the code kept, not shown raw', () => {
  assert.equal(translateWizardErrorMessage('somethingNew'), 'Unknown error (somethingNew).')
})

test('an already-formed sentence (a localized Error or a server message) passes through unchanged', () => {
  assert.equal(translateWizardErrorMessage('Choose a base profile first.'), 'Choose a base profile first.')
  assert.equal(translateWizardErrorMessage('Decaid /profiles returned 500'), 'Decaid /profiles returned 500')
})

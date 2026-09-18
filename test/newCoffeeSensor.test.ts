import assert from 'node:assert/strict'
import test from 'node:test'
import { findR2Sensor, parseTdsMeasurement, sensorId } from '../src/features/newCoffee/newCoffeeSensor.ts'
import type { SensorListEntry } from '../src/features/newCoffee/newCoffeeTypes.ts'

test('the R2 is found by vendor, name or id containing "DiFluid" or "R2", case-insensitively', () => {
  const scale: SensorListEntry = { name: 'Acaia scale', info: { id: 'sensor:acaia:1', vendor: 'Acaia' } }
  const r2ByVendor: SensorListEntry = { name: 'TDS meter', info: { id: 'sensor:difluid:1', vendor: 'DiFluid' } }
  const r2ByName: SensorListEntry = { name: 'DiFluid R2', info: { id: 'sensor:acme:2' } }
  assert.equal(findR2Sensor([scale]), undefined)
  assert.equal(findR2Sensor([scale, r2ByVendor]), r2ByVendor)
  assert.equal(findR2Sensor([scale, r2ByName]), r2ByName)
  assert.equal(sensorId(r2ByVendor), 'sensor:difluid:1')
  assert.equal(findR2Sensor([]), undefined)
})

test('TDS is read from the first numeric result field whose key mentions "tds"', () => {
  assert.equal(parseTdsMeasurement({ tds: 9.2, temperature: 22 }), 9.2)
  assert.equal(parseTdsMeasurement({ TDS: 8.7 }), 8.7)
  assert.equal(parseTdsMeasurement({ drinkTds: 7.1 }), 7.1)
  assert.equal(parseTdsMeasurement({ temperature: 22 }), undefined)
  assert.equal(parseTdsMeasurement(null), undefined)
  assert.equal(parseTdsMeasurement('9.2'), undefined)
})

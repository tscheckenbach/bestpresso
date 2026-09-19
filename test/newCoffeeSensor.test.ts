import assert from 'node:assert/strict'
import test from 'node:test'
import { findR2Sensor, parseTdsMeasurement, sensorId } from '../src/features/newCoffee/newCoffeeSensor.ts'
import type { SensorListEntry } from '../src/features/newCoffee/newCoffeeTypes.ts'
import { sensorPathSegment } from '../src/features/newCoffee/newCoffeeApi.ts'

// Decaid 0.8.6 does not percent-decode the sensor path segment: an encoded BLE address
// (`F4%3A12…`) answers 404 "Sensor not found", the literal one (`F4:12…`) works (device 19.09.2026).
test('the sensor id keeps its colons in the execute path, everything else is still encoded', () => {
  assert.equal(sensorPathSegment('F4:12:FA:CE:6A:96'), 'F4:12:FA:CE:6A:96')
  assert.equal(sensorPathSegment('sensor:r2'), 'sensor:r2')
  assert.equal(sensorPathSegment('a b/c'), 'a%20b%2Fc')
})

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

// Real Decaid 0.8.6 shape (device log 19.09.2026): the id is a top-level field, `info` carries only
// name/vendor/data/commands. Reading the id from `info.id` made every live measurement fail with
// "R2 nicht gefunden" although the sensor was listed.
test('the sensor id is read from the top-level "id" that Decaid actually sends', () => {
  const r2: SensorListEntry = { id: 'F4:12:00:00:00:01', info: { name: 'DiFluid R2', vendor: 'DiFluid', data: [], commands: [{ id: 'measure' }] } }
  assert.equal(findR2Sensor([r2]), r2)
  assert.equal(sensorId(r2), 'F4:12:00:00:00:01')
  // The older fixture shape (id inside info) keeps working.
  assert.equal(sensorId({ info: { id: 'sensor:difluid:1' } }), 'sensor:difluid:1')
  assert.equal(sensorId({ info: { name: 'DiFluid R2' } }), undefined)
})

// Real Decaid 0.8.6 execute answer (device 19.09.2026): `result: { reading: { timestamp, tds, temperature, ... } }`,
// per the command's resultsSchema `{ reading: object }`. The value is one level down.
test('TDS is found inside the nested "reading" object Decaid actually returns', () => {
  const result = { reading: { timestamp: '2026-09-19T10:21:18.785356', tds: 10.47, temperature: 21.5, temperatureC: 21.5, refractiveIndex: 1.35163 } }
  assert.equal(parseTdsMeasurement(result), 10.47)
  assert.equal(parseTdsMeasurement({ reading: { temperature: 21.5 } }), undefined)
  assert.equal(parseTdsMeasurement({ reading: 'n/a' }), undefined)
})

test('TDS is read from the first numeric result field whose key mentions "tds"', () => {
  assert.equal(parseTdsMeasurement({ tds: 9.2, temperature: 22 }), 9.2)
  assert.equal(parseTdsMeasurement({ TDS: 8.7 }), 8.7)
  assert.equal(parseTdsMeasurement({ drinkTds: 7.1 }), 7.1)
  assert.equal(parseTdsMeasurement({ temperature: 22 }), undefined)
  assert.equal(parseTdsMeasurement(null), undefined)
  assert.equal(parseTdsMeasurement('9.2'), undefined)
})

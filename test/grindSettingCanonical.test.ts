import assert from 'node:assert/strict'
import test from 'node:test'
import { workflowValuesForProfile } from '../src/api/decaid/profileWorkflow.ts'
import type { DecaidProfileRecord } from '../src/api/decaid/types.ts'
import type { BrewProfile } from '../src/domain/brewing.ts'

const domainProfile = (grindSetting: string): BrewProfile => ({
  id: 'filter-3',
  name: 'Filter 3',
  temperature: '92',
  grindSetting,
  dose: '18',
  targetYield: '36',
})

const record: DecaidProfileRecord = {
  id: 'filter-3',
  profile: {
    title: 'Filter 3',
    steps: [{ name: 'Pour', temperature: 92, flow: 3 }],
  },
  metadata: {},
}

test('selecting a profile keeps a canonical "1.0" grind setting in the workflow context and metadata', () => {
  const values = workflowValuesForProfile(record, domainProfile('1.0'))
  assert.equal(values.patch.context?.grinderSetting, '1.0')
  assert.equal(values.metadata.grinderSetting, '1.0')
})

test('a plain "1" (e.g. from the ruler saving `String(value)`) round-trips to the canonical "1.0"', () => {
  const values = workflowValuesForProfile(record, domainProfile('1'))
  assert.equal(values.patch.context?.grinderSetting, '1.0')
  assert.equal(values.metadata.grinderSetting, '1.0')
})

test('other tick precisions stay as their canonical one-decimal text', () => {
  assert.equal(workflowValuesForProfile(record, domainProfile('0.8')).patch.context?.grinderSetting, '0.8')
  assert.equal(workflowValuesForProfile(record, domainProfile('0,5')).patch.context?.grinderSetting, '0.5')
})

test('a non-numeric grind setting falls back to the value-adjustment default', () => {
  const values = workflowValuesForProfile(record, domainProfile('—'))
  assert.equal(values.patch.context?.grinderSetting, '20.0')
  assert.equal(values.metadata.grinderSetting, '20.0')
})

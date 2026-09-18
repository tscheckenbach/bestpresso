import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { workflowValuesForProfile } from '../src/api/decaid/profileWorkflow.ts'
import type { DecaidProfileRecord } from '../src/api/decaid/types.ts'
import type { BrewProfile } from '../src/domain/brewing.ts'

const blooming = (): DecaidProfileRecord => ({
  id: 'blooming',
  profile: {
    title: 'Blooming espresso',
    target_weight: 40,
    steps: [97.5, 97.5, 90, 92, 92, 98].map((temperature, index) => ({ name: `Stage ${index + 1}`, temperature, flow: 2 })),
  },
})

const brewProfile = (temperature: string): BrewProfile => ({ id: 'blooming', name: 'Blooming espresso', temperature, grindSetting: '20', dose: '18', targetYield: '40' })

test('selecting a profile keeps every stage temperature', () => {
  const { patch } = workflowValuesForProfile(blooming(), brewProfile('97.5'))
  assert.deepEqual(patch.profile?.steps?.map((step) => step.temperature), [97.5, 97.5, 90, 92, 92, 98])
})

test('a temperature change shifts all stages by the same offset', () => {
  const { patch, metadata } = workflowValuesForProfile(blooming(), brewProfile('95.5'))
  assert.deepEqual(patch.profile?.steps?.map((step) => step.temperature), [95.5, 95.5, 88, 90, 90, 96])
  assert.equal(metadata.temperature, 95.5)
})

test('profiles without a stop-at-weight target send 0 instead of null (Decaid >= 0.8.6 rejects null)', () => {
  const record = blooming()
  record.profile!.target_weight = 0
  const { patch } = workflowValuesForProfile(record, { ...brewProfile('97.5'), targetYield: '—' })
  assert.equal(patch.context?.targetYield, 0)
  assert.equal(patch.profile?.target_weight, 0)
})

test('index.html polyfills the APIs missing in Android System WebView 91', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1])
  // Fresh V8 realm with the Chromium-91 gaps recreated.
  const crypto = { getRandomValues: (bytes: Uint8Array) => globalThis.crypto.getRandomValues(bytes) }
  const context = vm.createContext({ crypto })
  vm.runInContext('var window = globalThis; delete Object.hasOwn; delete globalThis.structuredClone', context)
  assert.equal(vm.runInContext('typeof structuredClone + typeof Object.hasOwn + typeof crypto.randomUUID', context), 'undefinedundefinedundefined')
  for (const script of scripts) vm.runInContext(script, context)
  const window = context as Record<string, unknown>
  const clone = window.structuredClone as <T>(value: T) => T
  const source = vm.runInContext("({ steps: [{ temperature: 92, exit: { type: 'pressure' } }], at: new Date(0), tags: new Set(['a']) })", context)
  const copy = clone(source)
  assert.equal(JSON.stringify(copy), JSON.stringify(source))
  assert.notEqual(copy.steps[0], source.steps[0])
  assert.notEqual(copy.at, source.at)
  assert.equal(copy.at.getTime(), 0)
  assert.equal(copy.tags.has('a'), true)

  const hasOwn = vm.runInContext('Object.hasOwn', context) as (target: object, key: string) => boolean
  assert.equal(hasOwn({ a: 1 }, 'a'), true)
  assert.equal(hasOwn({ a: 1 }, 'toString'), false)
  assert.throws(() => hasOwn(null as unknown as object, 'a'), { name: 'TypeError' })

  const uuid = (crypto as unknown as { randomUUID: () => string }).randomUUID()
  assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

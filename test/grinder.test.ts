import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_GRINDER_OFFSET, formatGrinderSetting, grinderDisplay, normalizeGrinderOffset, parseGrinderSetting, ringToWeber, weberToRing } from '../src/domain/grinder.ts'

test('EG-1 ring values map to Weber-from-burr-lock with the default 5.0 offset', () => {
  assert.equal(DEFAULT_GRINDER_OFFSET, 5)
  assert.equal(ringToWeber(1.0), 6.0)
  assert.equal(ringToWeber(0.8), 5.8)
  assert.equal(ringToWeber(0.5), 5.5)
  assert.equal(weberToRing(6.0), 1.0)
  assert.equal(weberToRing(5.8), 0.8)
  assert.equal(weberToRing(5.5), 0.5)
  assert.equal(ringToWeber(0.7, 4.5), 5.2)
})

test('grinder display keeps the stored ring text and derives the Weber value', () => {
  assert.deepEqual(grinderDisplay('1.0'), { weber: '6.0', ring: '1.0' })
  assert.deepEqual(grinderDisplay('1'), { weber: '6.0', ring: '1.0' })
  assert.deepEqual(grinderDisplay('0.8'), { weber: '5.8', ring: '0.8' })
  assert.deepEqual(grinderDisplay('0,5'), { weber: '5.5', ring: '0.5' })
  assert.deepEqual(grinderDisplay('—'), { ring: '—' })
  assert.deepEqual(grinderDisplay(undefined), { ring: '—' })
})

test('grinder setting text is canonical with one decimal', () => {
  assert.equal(formatGrinderSetting(1), '1.0')
  assert.equal(formatGrinderSetting(1.0), '1.0')
  assert.equal(formatGrinderSetting(0.8), '0.8')
  assert.equal(formatGrinderSetting(20), '20.0')
  assert.equal(formatGrinderSetting(1.25), '1.25')
  assert.equal(parseGrinderSetting('1.0'), 1)
  assert.equal(parseGrinderSetting(''), undefined)
  assert.equal(parseGrinderSetting('abc'), undefined)
})

test('grinder offset is clamped and falls back to 5.0', () => {
  assert.equal(normalizeGrinderOffset(undefined), 5)
  assert.equal(normalizeGrinderOffset('x'), 5)
  assert.equal(normalizeGrinderOffset(4.46), 4.5)
  assert.equal(normalizeGrinderOffset(99), 20)
})

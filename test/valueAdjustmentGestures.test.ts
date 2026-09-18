import assert from 'node:assert/strict'
import test from 'node:test'
import { appendNumericKey, formatSuggestion, gestureIncrement, linkedVariantValue, maximumGesturePointers, normalizedAdjustmentValue, normalizedNumericDraft, numericDraftRangeIssue, removeNumericKey } from '../src/components/ValueAdjustment/valueAdjustmentGestures.ts'
import { VALUE_ADJUSTMENTS } from '../src/domain/valueAdjustments.ts'

test('ruler snapping cannot exceed the Fahrenheit steam temperature bound', () => {
  const request = { min: 275, max: 338, step: 2, mode: 'integer' as const }
  assert.equal(normalizedAdjustmentValue(338, request), 338)
  assert.equal(normalizedAdjustmentValue(400, request), 338)
  assert.equal(normalizedAdjustmentValue(274, request), 275)
  assert.equal(normalizedAdjustmentValue(300, request), 301)
})

test('a whole-number preset drops the decimal, except for the grind metric, which always keeps one (device test finding 10)', () => {
  assert.equal(formatSuggestion(18, 'decimal', 'dose'), '18')
  assert.equal(formatSuggestion(18.5, 'decimal', 'dose'), '18.5')
  assert.equal(formatSuggestion(6, 'decimal', 'grindSetting'), '6.0')
  assert.equal(formatSuggestion(0.8, 'decimal', 'grindSetting'), '0.8')
  assert.equal(formatSuggestion(6, 'decimal'), '6', 'unknown/absent suggestionKey keeps the old whole-number behaviour')
  assert.equal(formatSuggestion(36, 'integer', 'grindSetting'), '36', 'integer mode never gets a decimal, regardless of key')
})

test('clamping preserves existing whole-step and decimal adjustments', () => {
  assert.equal(normalizedAdjustmentValue(35, VALUE_ADJUSTMENTS.hotWaterDuration), 35)
  assert.equal(normalizedAdjustmentValue(120, VALUE_ADJUSTMENTS.hotWaterDuration), 120)
  assert.equal(normalizedAdjustmentValue(0.79, VALUE_ADJUSTMENTS.steamFlow), 0.8)
  assert.equal(normalizedAdjustmentValue(3, VALUE_ADJUSTMENTS.steamFlow), 2.5)
})

test('one finger follows the selected ruler precision', () => {
  assert.equal(gestureIncrement('decimal', 1, true), 0.1)
  assert.equal(gestureIncrement('integer', 1, true), 1)
})

test('two fingers move by ten for every adjustment ruler', () => {
  assert.equal(gestureIncrement('decimal', 2, false), 10)
  assert.equal(gestureIncrement('integer', 2, true), 10)
})

test('three fingers move by one hundred when the adjustment enables it', () => {
  assert.equal(gestureIncrement('integer', 3, true), 100)
  assert.equal(gestureIncrement('decimal', 3, false), null)
  assert.equal(maximumGesturePointers(true), 3)
  assert.equal(maximumGesturePointers(false), 2)
})

test('grind size keeps the requested default and full reference range', () => {
  assert.equal(VALUE_ADJUSTMENTS.grindSetting.defaultValue, 20)
  assert.equal(VALUE_ADJUSTMENTS.grindSetting.max, 2500)
  assert.equal(VALUE_ADJUSTMENTS.grindSetting.mode, 'decimal')
  assert.equal(VALUE_ADJUSTMENTS.grindSetting.step, 0.1)
})

test('yield supports the Decaid-compatible reference range', () => {
  assert.equal(VALUE_ADJUSTMENTS.targetYield.min, 0)
  assert.equal(VALUE_ADJUSTMENTS.targetYield.max, 1000)
  assert.equal(VALUE_ADJUSTMENTS.targetYield.step, 0.1)
})

test('hot water temperature includes Decaid-supported low-temperature dispensing', () => {
  assert.equal(VALUE_ADJUSTMENTS.hotWaterTemperature.min, 35)
  assert.equal(VALUE_ADJUSTMENTS.hotWaterTemperature.max, 95)
})

test('direct numeric entry accepts locale decimal separators', () => {
  assert.equal(normalizedNumericDraft('18,3'), '18.3')
})

test('direct numeric entry reports values outside the allowed range', () => {
  assert.equal(numericDraftRangeIssue('', 0, 2500), 'required')
  assert.equal(numericDraftRangeIssue('-1', 0, 2500), 'below')
  assert.equal(numericDraftRangeIssue('2500', 0, 2500), null)
  assert.equal(numericDraftRangeIssue('2500.1', 0, 2500), 'above')
})

test('carries a value between linked variants such as EG-1 Weber and Ring (next = current - fromOffset + toOffset)', () => {
  const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} !== ${expected}`)
  close(linkedVariantValue(6.0, 5, 0), 1.0)
  close(linkedVariantValue(1.0, 0, 5), 6.0)
  close(linkedVariantValue(5.8, 5, 0), 0.8)
  close(linkedVariantValue(0.7, 0, 4.5), 5.2)
  // The caller (ValueAdjustmentProvider.selectVariant) always rounds the result through
  // normalizedAdjustmentValue, which absorbs float noise like 5.8 - 5 = 0.7999999999999998.
  assert.equal(normalizedAdjustmentValue(linkedVariantValue(5.8, 5, 0), { min: 0, max: 2505, step: 0.1, mode: 'decimal' }), 0.8)
})

test('in-app keypad replaces the selected value and keeps one decimal separator', () => {
  assert.equal(appendNumericKey('20', '4', true), '4')
  assert.equal(appendNumericKey('20', '.', true), '0.')
  assert.equal(appendNumericKey('18.3', '.'), '18.3')
  assert.equal(appendNumericKey('0', '7'), '7')
  assert.equal(removeNumericKey('18.3'), '18.')
})

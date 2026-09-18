import { createContext, useContext } from 'react'
import type { FixedValueSuggestion, ValueAdjustmentKey, ValueAdjustmentMode } from '../../domain/valueAdjustments'

export type { ValueAdjustmentMode } from '../../domain/valueAdjustments'

export interface ValueAdjustmentVariant {
  id: string
  label: string
  value: number
  unit?: string
  min: number
  max: number
  step: number
  mode: ValueAdjustmentMode
  suggestionKey: ValueAdjustmentKey
  presets?: readonly number[]
  valueHint?: (value: number) => string | undefined
  /**
   * Value in this variant's scale at the same physical point as `linkedOffset: 0` in another
   * variant (e.g. the EG-1's Weber-from-burr-lock offset for a "Weber" variant, 0 for "Ring").
   * When both the current and the target variant define it, switching tabs carries the value
   * across scales (`next = current - currentOffset + nextOffset`) instead of restoring whatever
   * was last edited on that tab.
   */
  linkedOffset?: number
}

export interface ValueAdjustmentRequest {
  label: string
  value: number
  unit?: string
  min: number
  max: number
  step: number
  mode: ValueAdjustmentMode
  suggestionKey: ValueAdjustmentKey
  presets?: readonly number[]
  fixedSuggestions?: readonly FixedValueSuggestion[]
  valueHint?: (value: number) => string | undefined
  variants?: readonly ValueAdjustmentVariant[]
  selectedVariantId?: string
  onSave: (value: number, variantId?: string) => void
}

export type OpenAdjustment = (request: ValueAdjustmentRequest) => void

export const ValueAdjustmentContext = createContext<OpenAdjustment | null>(null)

export function useValueAdjustment() {
  const openAdjustment = useContext(ValueAdjustmentContext)
  if (!openAdjustment) throw new Error('useValueAdjustment must be used inside ValueAdjustmentProvider')
  return openAdjustment
}

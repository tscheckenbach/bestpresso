import { extractionYield } from '../../domain/newCoffeeFormula.ts'

export const BCC_VERSION = '1'

export const EY_AXIS = Object.freeze({ min: 14, max: 26, step: 1 })
export const TDS_AXIS = Object.freeze({ min: 4, max: 16, step: 1 })
export const TARGET_WINDOW = Object.freeze({
  eyMin: 18,
  eyMax: 22,
  tdsMin: 8,
  tdsMax: 12,
})
export const SIMPLE_EY_BOUNDARIES = Object.freeze([14, 18, 22, 26] as const)
export const SIMPLE_TDS_BOUNDARIES = Object.freeze([4, 8, 12, 16] as const)
export const BREW_RATIOS = Object.freeze([1, 2, 3, 4, 5, 6] as const)

export type ChartMode = 'simple' | 'pro'
export type BrewRatio = (typeof BREW_RATIOS)[number]
export type OutsideDirection = 'left' | 'right' | 'top' | 'bottom'
export type TileColumn = 'left' | 'center' | 'right'
export type TileRow = 'top' | 'center' | 'bottom'
export type SupportedLocale = 'de-DE' | 'en-US'

export interface BrewingControlPoint {
  id: string
  tdsPercent: number
  eyPercent: number
  doseG?: number
  beverageG?: number
  measuredAt?: string
  current?: boolean
}

export interface ProjectedPoint extends BrewingControlPoint {
  /** Normalized horizontal position, with 0 at the left plot edge. */
  x: number
  /** Normalized vertical position, with 0 at the top plot edge. */
  y: number
  /** True data-space position before clamping. */
  rawX: number
  rawY: number
  outside: boolean
  outsideDirections: readonly OutsideDirection[]
}

export interface ChartCoordinate {
  eyPercent: number
  tdsPercent: number
  x: number
  y: number
}

export interface LineSegment {
  ratio: BrewRatio
  label: `1:${BrewRatio}`
  labelSide: 'top' | 'right'
  start: ChartCoordinate
  end: ChartCoordinate
}

export interface SimpleTile {
  column: TileColumn
  row: TileRow
  /** Row-major index from the top-left tile, 0 through 8. */
  index: number
  target: boolean
}

export interface ProjectionOptions {
  /**
   * Normalized plot inset used only on violated edges. A renderer passes
   * (point radius + outline width) / plot side length here.
   */
  outsideInset?: number
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const roundTo = (value: number, digits: number) => {
  const factor = 10 ** digits
  return Math.round((value + Number.EPSILON) * factor) / factor
}

const normalizedCoordinate = (eyPercent: number, tdsPercent: number): ChartCoordinate => ({
  eyPercent,
  tdsPercent,
  x: (eyPercent - EY_AXIS.min) / (EY_AXIS.max - EY_AXIS.min),
  y: (TDS_AXIS.max - tdsPercent) / (TDS_AXIS.max - TDS_AXIS.min),
})

/** Calculates the stored BCC extraction yield through the existing domain formula. */
export function calculateExtractionYield(tdsPercent: number, beverageG: number, doseG: number) {
  if (!Number.isFinite(tdsPercent) || !Number.isFinite(beverageG) || !Number.isFinite(doseG)) return undefined
  if (!(tdsPercent > 0) || !(beverageG > 0) || !(doseG > 0)) return undefined
  return extractionYield(tdsPercent, beverageG, doseG)
}

/** Brew ratio (beverage / dose), rounded to at most two decimal places. */
export function calculateBrewRatio(beverageG: number, doseG: number) {
  if (!Number.isFinite(beverageG) || !Number.isFinite(doseG) || !(beverageG > 0) || !(doseG > 0)) return undefined
  return roundTo(beverageG / doseG, 2)
}

/** Inclusive BCC-1 target-window check. */
export function isInTargetWindow(point: Pick<BrewingControlPoint, 'eyPercent' | 'tdsPercent'>) {
  const { eyPercent, tdsPercent } = point
  return Number.isFinite(eyPercent) && Number.isFinite(tdsPercent)
    && eyPercent >= TARGET_WINDOW.eyMin && eyPercent <= TARGET_WINDOW.eyMax
    && tdsPercent >= TARGET_WINDOW.tdsMin && tdsPercent <= TARGET_WINDOW.tdsMax
}

/** True when the point lies on EY = TDS * ratio, allowing only floating-point noise. */
export function isOnRatioLine(point: Pick<BrewingControlPoint, 'eyPercent' | 'tdsPercent'>, ratio: BrewRatio) {
  if (!Number.isFinite(point.eyPercent) || !Number.isFinite(point.tdsPercent)) return false
  const expected = point.tdsPercent * ratio
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(expected), Math.abs(point.eyPercent)) * 4
  return Math.abs(point.eyPercent - expected) <= tolerance
}

/**
 * Projects and clamps a point into the normalized square. Non-finite or
 * incomplete inputs are not drawable and return undefined.
 */
export function projectPoint(
  point: Partial<BrewingControlPoint> & Pick<BrewingControlPoint, 'id'>,
  options: ProjectionOptions = {},
): ProjectedPoint | undefined {
  const { eyPercent, tdsPercent } = point
  if (typeof eyPercent !== 'number' || typeof tdsPercent !== 'number') return undefined
  if (!Number.isFinite(eyPercent) || !Number.isFinite(tdsPercent)) return undefined
  if (!(eyPercent > 0) || !(tdsPercent > 0)) return undefined

  const left = eyPercent < EY_AXIS.min
  const right = eyPercent > EY_AXIS.max
  const top = tdsPercent > TDS_AXIS.max
  const bottom = tdsPercent < TDS_AXIS.min
  const outsideDirections: OutsideDirection[] = []
  if (left) outsideDirections.push('left')
  if (right) outsideDirections.push('right')
  if (top) outsideDirections.push('top')
  if (bottom) outsideDirections.push('bottom')

  const rawX = (eyPercent - EY_AXIS.min) / (EY_AXIS.max - EY_AXIS.min)
  const rawY = (TDS_AXIS.max - tdsPercent) / (TDS_AXIS.max - TDS_AXIS.min)
  const outsideInset = clamp(
    Number.isFinite(options.outsideInset) ? options.outsideInset ?? 0 : 0,
    0,
    0.5,
  )
  let x = clamp(rawX, 0, 1)
  let y = clamp(rawY, 0, 1)
  if (left) x = outsideInset
  if (right) x = 1 - outsideInset
  if (top) y = outsideInset
  if (bottom) y = 1 - outsideInset

  return {
    ...point,
    tdsPercent,
    eyPercent,
    x,
    y,
    rawX,
    rawY,
    outside: outsideDirections.length > 0,
    outsideDirections,
  }
}

/** Returns the visible part of the origin-defined ratio line. */
export function ratioSegment(ratio: BrewRatio): LineSegment {
  if (!BREW_RATIOS.includes(ratio)) throw new RangeError(`Unsupported BCC ratio: ${ratio}`)
  const minimumTds = Math.max(TDS_AXIS.min, EY_AXIS.min / ratio)
  const maximumTds = Math.min(TDS_AXIS.max, EY_AXIS.max / ratio)
  const start = normalizedCoordinate(minimumTds * ratio, minimumTds)
  const end = normalizedCoordinate(maximumTds * ratio, maximumTds)
  return {
    ratio,
    label: `1:${ratio}`,
    labelSide: ratio === 1 ? 'top' : 'right',
    start,
    end,
  }
}

const tileColumn = (eyPercent: number): TileColumn => {
  if (eyPercent < TARGET_WINDOW.eyMin) return 'left'
  if (eyPercent <= TARGET_WINDOW.eyMax) return 'center'
  return 'right'
}

const tileRow = (tdsPercent: number): TileRow => {
  if (tdsPercent > TARGET_WINDOW.tdsMax) return 'top'
  if (tdsPercent >= TARGET_WINDOW.tdsMin) return 'center'
  return 'bottom'
}

/** Assigns an in-range point to one of the nine simple-view tiles. */
export function simpleTileForPoint(point: Pick<BrewingControlPoint, 'eyPercent' | 'tdsPercent'>): SimpleTile | undefined {
  const { eyPercent, tdsPercent } = point
  if (!Number.isFinite(eyPercent) || !Number.isFinite(tdsPercent)) return undefined
  if (eyPercent < EY_AXIS.min || eyPercent > EY_AXIS.max || tdsPercent < TDS_AXIS.min || tdsPercent > TDS_AXIS.max) return undefined
  const column = tileColumn(eyPercent)
  const row = tileRow(tdsPercent)
  const columnIndex = column === 'left' ? 0 : column === 'center' ? 1 : 2
  const rowIndex = row === 'top' ? 0 : row === 'center' ? 1 : 2
  return { column, row, index: rowIndex * 3 + columnIndex, target: column === 'center' && row === 'center' }
}

function formatFixed(value: number, digits: number, locale: SupportedLocale) {
  if (!Number.isFinite(value)) return undefined
  return new Intl.NumberFormat(locale, {
    useGrouping: false,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value)
}

export const formatTds = (value: number, locale: SupportedLocale) => formatFixed(value, 2, locale)
export const formatExtractionYield = (value: number, locale: SupportedLocale) => formatFixed(value, 1, locale)
export const formatWeight = (value: number, locale: SupportedLocale) => formatFixed(value, 1, locale)

/** Formats a ratio value with no insignificant zeroes and at most two decimals. */
export function formatBrewRatio(value: number, locale: SupportedLocale) {
  if (!Number.isFinite(value) || !(value > 0)) return undefined
  const rounded = roundTo(value, 2)
  const formatted = new Intl.NumberFormat(locale, {
    useGrouping: false,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(rounded)
  return `1:${formatted}`
}

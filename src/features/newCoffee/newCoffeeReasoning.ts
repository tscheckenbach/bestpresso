// Presentation-only formatting for the "New Coffee" wizard's two reasoning panels (device test finding 3):
// step 4's start-value term list and step 6's correction reasoning line. Pure functions (no React), so
// they can be unit tested directly instead of only through NewCoffeeWizard.tsx's source-regex checks.
import { formatGrinderSetting, ticksToValue } from '../../domain/grinder.ts'
import type { Correction, StartTerm, TriageFactors } from '../../domain/newCoffeeFormula.ts'
import { formatDecimal, localizeDecimalText, plural, t } from '../../i18n/index.ts'

const roundTo = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

/** Whole numbers stay whole ("2"), fractional values keep up to `digits` decimals ("0.5" / "17.4"). */
const smartDecimal = (value: number, digits = 1) => {
  const rounded = roundTo(value, digits)
  return localizeDecimalText(Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(digits))
}

/** Signed grind ticks with a pluralized, localized unit: "+3 Striche"/"+3 ticks", "-1 Strich"/"-1 tick". */
export function signedTicksText(ticks: number): string {
  const rounded = roundTo(ticks, 1)
  const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : ''
  return `${sign}${plural('newCoffee.ticksValue', Math.abs(rounded))}`
}

/**
 * Value part of one start-value term (spec: the reference term reads as an absolute Weber value, e.g.
 * "Weber 6,0"; every other known term reads as signed, pluralized ticks, at most one decimal, e.g.
 * "-2 Striche"/"+0,5 Striche"; an unknown input still reads as "unbekannt, 0").
 */
export function formatStartTermValue(term: Pick<StartTerm, 'id' | 'ticks' | 'unknown'>): string {
  if (term.unknown) return t('newCoffee.start.term.unknown')
  if (term.id === 'reference') return t('newCoffee.start.term.referenceValue', { value: localizeDecimalText(formatGrinderSetting(ticksToValue(term.ticks))) })
  return signedTicksText(term.ticks)
}

/**
 * Step 6's reasoning line: the correction reason plus the numbers behind it (spec: "Fluss 1,08 ml/s statt
 * Ziel 1,0 ml/s -> -1 Strich", "erstickt -> +3 Striche", "sauer, EY 17 % < 18 % -> -1 Strich"), instead of
 * just the bare reason sentence the old CORRECTION_REASON_KEY lookup showed.
 */
export function correctionReasoningText(correction: Correction, measurement: { plateauFlow?: number; ey?: number }, factors: TriageFactors): string {
  const delta = signedTicksText(correction.deltaTicks)
  const eyKnown = typeof measurement.ey === 'number' && Number.isFinite(measurement.ey)
  switch (correction.reason) {
    case 'choked':
      return t('newCoffee.correction.reason.choked', { delta })
    case 'flow':
      return t('newCoffee.correction.reason.flow', { measured: localizeDecimalText(formatDecimal(measurement.plateauFlow ?? 0, 2)), target: localizeDecimalText(formatDecimal(factors.targetFlow, 1)), delta })
    case 'flowCapped':
      return t('newCoffee.correction.reason.flowCapped', { measured: localizeDecimalText(formatDecimal(measurement.plateauFlow ?? 0, 2)), target: localizeDecimalText(formatDecimal(factors.targetFlow, 1)), delta })
    case 'tasteSour':
      return eyKnown
        ? t('newCoffee.correction.reason.tasteSourKnown', { ey: smartDecimal(measurement.ey!), eyLow: smartDecimal(factors.eyLow), delta })
        : t('newCoffee.correction.reason.tasteSourUnknown', { delta })
    case 'tasteBitter':
      return eyKnown
        ? t('newCoffee.correction.reason.tasteBitterKnown', { ey: smartDecimal(measurement.ey!), eyHigh: smartDecimal(factors.eyHigh), delta })
        : t('newCoffee.correction.reason.tasteBitterUnknown', { delta })
    case 'onTarget':
      return t('newCoffee.correction.reason.onTarget')
    case 'noFlow':
      return t('newCoffee.correction.reason.noFlow')
    default:
      return correction.reason
  }
}

import { t } from '../../i18n/index.ts'
import type { BrewingControlPoint, SupportedLocale } from './brewingControlChart.ts'

type ComparisonPoint = Partial<Pick<BrewingControlPoint, 'eyPercent' | 'tdsPercent'>>

const signedDifference = (current: number | undefined, previous: number | undefined, digits: number, locale: SupportedLocale) => {
  if (current === undefined || previous === undefined || !Number.isFinite(current) || !Number.isFinite(previous)) return '—'
  const difference = current - previous
  return new Intl.NumberFormat(locale, {
    useGrouping: false,
    signDisplay: 'always',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Object.is(difference, -0) ? 0 : difference).replace(/^-/, '−')
}

/** Plain-text comparison used until the user selects a specific history point. */
export function brewingChartHistoryComparisonText(current: ComparisonPoint, previous: ComparisonPoint, locale: SupportedLocale) {
  return t('liveTdsNotice.historyComparison', {
    ext: signedDifference(current.eyPercent, previous.eyPercent, 1, locale),
    tds: signedDifference(current.tdsPercent, previous.tdsPercent, 2, locale),
  })
}

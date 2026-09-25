import { useState, type ReactNode } from 'react'
import type { ShotRecord } from '../../api/decaid/types.ts'
import { activeLanguage, dateFormatter, plural, t } from '../../i18n/index.ts'
import { useBestpressoPreferences } from '../settings/bestpressoPreferences.ts'
import { BrewAdviceCard } from './BrewAdviceCard.tsx'
import { BrewingControlChart } from './BrewingControlChart.tsx'
import { brewingChartHistoryComparisonText } from './brewingChartHistoryComparison.ts'
import {
  calculateBrewRatio,
  formatBrewRatio,
  formatExtractionYield,
  formatTds,
  formatWeight,
  type BrewingControlPoint,
  type SupportedLocale,
} from './brewingControlChart.ts'
import { liveTdsResultText } from './liveTds.ts'
import { useBrewingChartHistory } from './useBrewingChartHistory.ts'

interface BrewingChartResultProps {
  pointId: string
  tds: number
  ey?: number
  currentShot?: ShotRecord
  className?: string
  /**
   * Opt-in for the advice card. Off by default on purpose: the wizard "Neue Sorte" renders this very
   * surface in its measuring step, and a correction advice would contradict the wizard's own guidance.
   */
  showAdvice?: boolean
  /** Shown right under the readout, e.g. the two R2 readings of the live TDS measurement (F5). */
  readoutDetail?: ReactNode
}

const displayLocale = (): SupportedLocale => activeLanguage() === 'de' ? 'de-DE' : 'en-US'

const pointDate = (point: BrewingControlPoint) => {
  if (!point.measuredAt) return t('brew.bcc.history.unknownDate')
  const date = new Date(point.measuredAt)
  if (!Number.isFinite(date.getTime())) return t('brew.bcc.history.unknownDate')
  return dateFormatter({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date)
}

const historyPointText = (point: BrewingControlPoint) => {
  const locale = displayLocale()
  const ratio = point.doseG !== undefined && point.beverageG !== undefined
    ? calculateBrewRatio(point.beverageG, point.doseG)
    : undefined
  return t('brew.bcc.history.values', {
    date: pointDate(point),
    ext: formatExtractionYield(point.eyPercent, locale) ?? '—',
    tds: formatTds(point.tdsPercent, locale) ?? '—',
    dose: point.doseG === undefined ? '—' : formatWeight(point.doseG, locale) ?? '—',
    yield: point.beverageG === undefined ? '—' : formatWeight(point.beverageG, locale) ?? '—',
    ratio: ratio === undefined ? '—' : formatBrewRatio(ratio, locale) ?? '—',
  })
}

/** Shared P2 result surface for a measured shot: readout, BCC point, mode switch and missing-EY state. */
export function BrewingChartResult({ pointId, tds, ey, currentShot, className, showAdvice, readoutDetail }: BrewingChartResultProps) {
  const { preferences, updatePreferences } = useBestpressoPreferences()
  const history = useBrewingChartHistory(pointId, currentShot)
  const [selection, setSelection] = useState<{ pointId: string; selectedId: string } | undefined>()
  const selectedId = selection?.pointId === pointId ? selection.selectedId : undefined
  const selectedPoint = history.points.find(point => point.id === selectedId)
  const latestPoint = history.points.length > 0 ? history.points[history.points.length - 1] : undefined
  const currentPoint: BrewingControlPoint | undefined = ey === undefined
    ? undefined
    : { id: pointId, tdsPercent: tds, eyPercent: ey, current: true }
  const rootClassName = `live-tds-result${className ? ` ${className}` : ''}`

  return <section className={rootClassName} aria-label={t('brew.bcc.resultRegion')}>
    {showAdvice && <BrewAdviceCard shotId={pointId} />}
    <p className="live-tds-result__readout" role="status">{liveTdsResultText(tds, ey)}</p>
    {readoutDetail}
    <BrewingControlChart
      points={currentPoint ? [...history.points, currentPoint] : history.points}
      mode={preferences.brewingChartMode}
      onModeChange={(brewingChartMode) => updatePreferences({ brewingChartMode })}
      selectedId={selectedId}
      onSelectPoint={(point) => setSelection({ pointId, selectedId: point.id })}
    />
    <div className="brewing-chart-history" aria-live="polite">
      <p className="brewing-chart-history__values">
        {selectedPoint ? historyPointText(selectedPoint) : latestPoint ? brewingChartHistoryComparisonText({ tdsPercent: tds, eyPercent: ey }, latestPoint, displayLocale()) : plural('brew.bcc.history.count', history.points.length)}
      </p>
      {history.status === 'loading' && <p className="brewing-chart-history__status">{t('brew.bcc.history.loading')}</p>}
      {history.status === 'error' && <p className="brewing-chart-history__status brewing-chart-history__error">{t('brew.bcc.history.error')}</p>}
      {history.status === 'ready' && history.failed > 0 && <p className="brewing-chart-history__status brewing-chart-history__error">{t('brew.bcc.history.partialError', { count: history.failed })}</p>}
      {history.status === 'ready' && history.heuristic && <p className="brewing-chart-history__heuristic">{t('brew.bcc.history.heuristic')}</p>}
    </div>
    {ey === undefined && <p className="live-tds-result__unavailable">{t('brew.bcc.state.unavailableMissingDoseYield')}</p>}
  </section>
}

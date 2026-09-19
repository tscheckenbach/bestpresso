import { t } from '../../i18n/index.ts'
import { useBestpressoPreferences } from '../settings/bestpressoPreferences.ts'
import { BrewingControlChart } from './BrewingControlChart.tsx'
import { liveTdsResultText } from './liveTds.ts'

interface BrewingChartResultProps {
  pointId: string
  tds: number
  ey?: number
  className?: string
}

/** Shared P2 result surface for a measured shot: readout, BCC point, mode switch and missing-EY state. */
export function BrewingChartResult({ pointId, tds, ey, className }: BrewingChartResultProps) {
  const { preferences, updatePreferences } = useBestpressoPreferences()
  const rootClassName = `live-tds-result${className ? ` ${className}` : ''}`

  return <section className={rootClassName} aria-label={t('brew.bcc.resultRegion')}>
    <p className="live-tds-result__readout" role="status">{liveTdsResultText(tds, ey)}</p>
    <BrewingControlChart
      points={ey === undefined ? [] : [{ id: pointId, tdsPercent: tds, eyPercent: ey, current: true }]}
      mode={preferences.brewingChartMode}
      onModeChange={(brewingChartMode) => updatePreferences({ brewingChartMode })}
    />
    {ey === undefined && <p className="live-tds-result__unavailable">{t('brew.bcc.state.unavailableMissingDoseYield')}</p>}
  </section>
}

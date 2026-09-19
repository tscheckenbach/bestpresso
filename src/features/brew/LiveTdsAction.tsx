import { useEffect, useRef, useState } from 'react'
import { formatDecimal, t } from '../../i18n/index.ts'
import { useBestpressoPreferences } from '../settings/bestpressoPreferences.ts'
import { BrewingControlChart } from './BrewingControlChart.tsx'
import { LiveTdsError, liveTdsResultText, measureLiveTds, saveLiveTds, type LiveTdsErrorCode } from './liveTds.ts'

type LiveTdsPhase =
  | { kind: 'idle' }
  | { kind: 'measuring' }
  | { kind: 'saving'; tds: number }
  | { kind: 'done'; tds: number; ey?: number }
  | { kind: 'error'; code: LiveTdsErrorCode; detail?: string; tds?: number }

interface LiveTdsActionProps {
  /** Decaid id of the finished pull currently shown, either live completion or saved-shot detail. */
  shotId: string
  /** Final weight the live screen showed, used for EY only when Decaid stored no yield. */
  fallbackYield?: number
  /** A result already persisted on this shot is visible immediately and can be overwritten. */
  initialResult?: { tds: number; ey?: number }
  onSaved?: (result: { tds: number; ey?: number }) => void
}

const errorText = (code: LiveTdsErrorCode, detail?: string) => {
  switch (code) {
    case 'sensorNotFound': return t('brew.liveTds.error.sensorNotFound')
    case 'sensorNoTds': return t('brew.liveTds.error.sensorNoTds')
    case 'shotMismatch': return t('brew.liveTds.error.shotMismatch')
    case 'saveFailed': return t('brew.liveTds.error.saveFailed', { detail: detail ?? '—' })
    default: return t('brew.liveTds.error.measureFailed', { detail: detail ?? '—' })
  }
}


/**
 * "TDS messen" next to "Close" once the pull has ended. Closing the window while the R2 is still measuring
 * abandons the measurement: nothing is written and no state is set after unmount. A save that has already
 * been sent is allowed to finish (it targets the right shot either way).
 */
export function LiveTdsAction({ shotId, fallbackYield, initialResult, onSaved }: LiveTdsActionProps) {
  const [phase, setPhase] = useState<LiveTdsPhase>(() => initialResult ? { kind: 'done', ...initialResult } : { kind: 'idle' })
  const { preferences, updatePreferences } = useBestpressoPreferences()
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const save = async (tds: number) => {
    setPhase({ kind: 'saving', tds })
    try {
      const result = await saveLiveTds(shotId, tds, fallbackYield)
      if (mounted.current) {
        setPhase({ kind: 'done', tds: result.tds, ey: result.ey })
        onSaved?.(result)
      }
    } catch (error) {
      const failure = error instanceof LiveTdsError ? error : new LiveTdsError('saveFailed')
      if (mounted.current) setPhase({ kind: 'error', code: failure.code, detail: failure.detail, tds })
    }
  }

  const measure = async () => {
    setPhase({ kind: 'measuring' })
    let tds: number
    try {
      tds = await measureLiveTds()
    } catch (error) {
      const failure = error instanceof LiveTdsError ? error : new LiveTdsError('measureFailed')
      if (mounted.current) setPhase({ kind: 'error', code: failure.code, detail: failure.detail })
      return
    }
    if (!mounted.current) return
    await save(tds)
  }

  const busy = phase.kind === 'measuring' || phase.kind === 'saving'
  // A failed save keeps the measured value: "Erneut versuchen" then only repeats the write.
  const retrySaveOnly = phase.kind === 'error' && phase.tds !== undefined && phase.code !== 'shotMismatch'
  const onClick = () => { void (retrySaveOnly && phase.kind === 'error' && phase.tds !== undefined ? save(phase.tds) : measure()) }
  const label = phase.kind === 'measuring' ? t('brew.liveTds.measuring')
    : phase.kind === 'saving' ? t('brew.liveTds.saving')
      : phase.kind === 'error' ? t('brew.liveTds.retry')
        : phase.kind === 'done' ? t('brew.liveTds.measureAgain')
          : t('brew.liveTds.measure')

  return <>
    {(busy || phase.kind === 'error') && <div className="system-messages">
      {busy && <div className="system-message system-message--saving" role="status">{phase.kind === 'measuring' ? t('brew.liveTds.measuringStatus') : t('brew.liveTds.savingStatus', { tds: formatDecimal(phase.tds, 2) })}</div>}
      {phase.kind === 'error' && <div className="system-message system-message--error" role="alert">{errorText(phase.code, phase.detail)}</div>}
    </div>}
    {phase.kind === 'done' && <section className="live-tds-result" aria-label={t('brew.bcc.resultRegion')}>
      <p className="live-tds-result__readout" role="status">{liveTdsResultText(phase.tds, phase.ey)}</p>
      <BrewingControlChart
        points={phase.ey === undefined ? [] : [{ id: shotId, tdsPercent: phase.tds, eyPercent: phase.ey, current: true }]}
        mode={preferences.brewingChartMode}
        onModeChange={(brewingChartMode) => updatePreferences({ brewingChartMode })}
      />
      {phase.ey === undefined && <p className="live-tds-result__unavailable">{t('brew.bcc.state.unavailableMissingDoseYield')}</p>}
    </section>}
    <button className="live-pull-action live-pull-action--tds" type="button" disabled={busy} onClick={onClick} aria-label={t('brew.liveTds.ariaLabel')}>{label}</button>
  </>
}

import { useEffect, useRef, useState } from 'react'
import { formatDecimal, t } from '../../i18n/index.ts'
import { BrewingChartResult } from './BrewingChartResult.tsx'
import { LIVE_TDS_R2_ERROR_KEYS, LiveTdsError, measureLiveTds, saveLiveTds, type LiveTdsErrorCode, type LiveTdsReading, type LiveTdsRetryInfo } from './liveTds.ts'
import { measuredTdsNoticeKey, scheduleLiveTdsNoticeHide } from './liveTdsNotice.ts'
import { cancelledLiveTdsRetry, createLiveTdsRunControl, LiveTdsAborted, type LiveTdsRunControl } from './liveTdsRetry.ts'
import { liveTdsRetryNotice } from './liveTdsRetryNotice.ts'

type LiveTdsPhase =
  | { kind: 'idle' }
  | { kind: 'measuring'; retry?: LiveTdsRetryInfo; firstTds?: number }
  | { kind: 'saving'; tds: number }
  | { kind: 'done'; tds: number; ey?: number }
  | { kind: 'error'; code: LiveTdsErrorCode; detail?: string; tds?: number; reading?: LiveTdsReading; cancelled?: true }

interface LiveTdsActionProps {
  /** Decaid id of the finished pull currently shown, either live completion or saved-shot detail. */
  shotId: string
  /** Final weight the live screen showed, used for EY only when Decaid stored no yield. */
  fallbackYield?: number
  /** A result already persisted on this shot is visible immediately and can be overwritten. */
  initialResult?: { tds: number; ey?: number }
  onSaved?: (result: { tds: number; ey?: number }) => void
}

/** `no_liquid`/`beyond_range` are the R2's own error packet codes - show them in words, not as raw ids. */
const detailText = (detail?: string) => {
  const key = detail === undefined ? undefined : LIVE_TDS_R2_ERROR_KEYS[detail]
  return key ? t(key) : detail ?? '—'
}

/** Every line starts with the code (TDS-01 … TDS-08) and ends in one concrete thing Tobs can do. */
const errorText = (code: LiveTdsErrorCode, detail?: string) => {
  switch (code) {
    case 'sensorNotFound': return t('brew.liveTds.error.sensorNotFound')
    case 'sensorDisconnected': return t('brew.liveTds.error.sensorDisconnected')
    case 'measureRejected': return t('brew.liveTds.error.measureRejected', { detail: detailText(detail) })
    case 'measureTimeout': return t('brew.liveTds.error.measureTimeout')
    case 'sensorNoTds': return detail === undefined
      ? t('brew.liveTds.error.sensorNoTds', { detail: detailText(detail) })
      : t('liveTdsNotice.invalidReading', { detail: detailText(detail) })
    case 'shotMismatch': return t('brew.liveTds.error.shotMismatch')
    case 'saveFailed': return t('brew.liveTds.error.saveFailed', { detail: detailText(detail) })
    default: return t('brew.liveTds.error.unknown', { detail: detailText(detail) })
  }
}


/**
 * "TDS messen" next to "Close" once the pull has ended. Closing the window while the R2 is still measuring
 * abandons the measurement: nothing is written and no state is set after unmount. A save that has already
 * been sent is allowed to finish (it targets the right shot either way).
 */
export function LiveTdsAction({ shotId, fallbackYield, initialResult, onSaved }: LiveTdsActionProps) {
  const [phase, setPhase] = useState<LiveTdsPhase>(() => initialResult ? { kind: 'done', ...initialResult } : { kind: 'idle' })
  const [noticeVisible, setNoticeVisible] = useState(false)
  const mounted = useRef(true)
  const currentRun = useRef<LiveTdsRunControl | null>(null)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; currentRun.current?.cancel() }
  }, [])
  useEffect(() => noticeVisible ? scheduleLiveTdsNoticeHide(() => setNoticeVisible(false)) : undefined, [noticeVisible])

  const save = async (reading: LiveTdsReading) => {
    const { tds } = reading
    setNoticeVisible(false)
    setPhase({ kind: 'saving', tds })
    try {
      const result = await saveLiveTds(shotId, reading, fallbackYield)
      if (mounted.current) {
        setPhase({ kind: 'done', tds: result.tds, ey: result.ey })
        onSaved?.(result)
      }
    } catch (error) {
      const failure = error instanceof LiveTdsError ? error : new LiveTdsError('saveFailed')
      if (mounted.current) {
        setPhase({ kind: 'error', code: failure.code, detail: failure.detail, tds, reading })
        setNoticeVisible(true)
      }
    }
  }

  const measure = async () => {
    setNoticeVisible(false)
    setPhase({ kind: 'measuring' })
    currentRun.current?.cancel()
    const run = createLiveTdsRunControl()
    currentRun.current = run
    let reading: LiveTdsReading
    try {
      reading = await measureLiveTds({
        isActive: () => mounted.current && run.isActive(),
        sleep: run.sleep,
        onRetry: (retry) => { if (mounted.current) setPhase({ kind: 'measuring', retry }) },
        onFirstReading: (firstTds) => { if (mounted.current) setPhase({ kind: 'measuring', firstTds }) },
      })
    } catch (error) {
      // Closing or cancelling during a measurement/reconnect wait abandons everything without a write.
      if (error instanceof LiveTdsAborted) return
      const failure = error instanceof LiveTdsError ? error : new LiveTdsError('unknown')
      if (mounted.current) {
        setPhase({ kind: 'error', code: failure.code, detail: failure.detail })
        setNoticeVisible(true)
      }
      return
    } finally {
      if (currentRun.current === run) currentRun.current = null
    }
    if (!mounted.current || !run.isActive()) return
    await save(reading)
  }

  const cancelRetry = () => {
    if (phase.kind !== 'measuring' || !phase.retry) return
    currentRun.current?.cancel()
    setPhase(cancelledLiveTdsRetry(phase.retry))
    setNoticeVisible(true)
  }

  const busy = phase.kind === 'measuring' || phase.kind === 'saving'
  const measuredErrorKey = phase.kind === 'error' && phase.tds !== undefined ? measuredTdsNoticeKey(phase.code) : undefined
  // A failed save keeps the measured value: "Erneut versuchen" then only repeats the write.
  const retrySaveOnly = phase.kind === 'error' && phase.reading !== undefined && phase.code !== 'shotMismatch'
  const onClick = () => { void (retrySaveOnly && phase.kind === 'error' && phase.reading !== undefined ? save(phase.reading) : measure()) }
  const label = phase.kind === 'measuring' ? t('brew.liveTds.measuring')
    : phase.kind === 'saving' ? t('brew.liveTds.saving')
      : phase.kind === 'error' ? phase.cancelled ? t('brew.liveTds.measure') : t('brew.liveTds.retry')
        : phase.kind === 'done' ? t('brew.liveTds.measureAgain')
          : t('brew.liveTds.measure')

  return <>
    {(busy || (phase.kind === 'error' && phase.tds === undefined && noticeVisible)) && <div className="system-messages">
      {busy && <div className="system-message system-message--saving" role="status">{phase.kind === 'measuring'
        ? phase.retry ? liveTdsRetryNotice(phase.retry)
          : phase.firstTds !== undefined ? t('brew.liveTds.settlingStatus', { tds: formatDecimal(phase.firstTds, 2) })
            : t('brew.liveTds.measuringStatus')
        : t('brew.liveTds.savingStatus', { tds: formatDecimal(phase.tds, 2) })}</div>}
      {phase.kind === 'error' && phase.tds === undefined && noticeVisible && <div className="system-message system-message--error" role="alert">{errorText(phase.code, phase.detail)}</div>}
    </div>}
    {phase.kind === 'error' && phase.tds !== undefined && <section className="live-tds-result live-tds-result--measured-error" aria-label={t('liveTdsNotice.measuredRegion')}>
      <p className="live-tds-result__readout" role="status">{t('liveTdsNotice.measuredValue', { tds: formatDecimal(phase.tds, 2) })}</p>
      {noticeVisible && <div className="system-messages live-tds-result__notices">
        <div className="system-message system-message--error" role="alert">{measuredErrorKey ? t(measuredErrorKey) : errorText(phase.code, phase.detail)}</div>
      </div>}
    </section>}
    {phase.kind === 'done' && <BrewingChartResult pointId={shotId} tds={phase.tds} ey={phase.ey} showAdvice />}
    <button className="live-pull-action live-pull-action--tds" type="button" disabled={busy} onClick={onClick} aria-label={t('brew.liveTds.ariaLabel')}>{label}</button>
    {phase.kind === 'measuring' && phase.retry && <button className="live-pull-action live-pull-action--close" type="button" onClick={cancelRetry}>{t('liveTdsNotice.cancel')}</button>}
  </>
}

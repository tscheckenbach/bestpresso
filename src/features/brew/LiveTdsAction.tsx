import { useEffect, useRef, useState } from 'react'
import { formatDecimal, t } from '../../i18n/index.ts'
import { BrewingChartResult } from './BrewingChartResult.tsx'
import {
  LIVE_TDS_R2_ERROR_KEYS, LiveTdsError, liveTdsMittel, liveTdsStreuung, liveTdsStreuungHoch, measureLiveTdsDouble, saveLiveTds,
  type LiveTdsErrorCode, type LiveTdsProtokoll, type LiveTdsReading, type LiveTdsRetryInfo, type LiveTdsZweitmessung,
} from './liveTds.ts'
import { measuredTdsNoticeKey, scheduleLiveTdsNoticeHide } from './liveTdsNotice.ts'
import { cancelledLiveTdsRetry, createLiveTdsRunControl, LiveTdsAborted, type LiveTdsRunControl } from './liveTdsRetry.ts'
import { liveTdsRetryNotice } from './liveTdsRetryNotice.ts'

type LiveTdsPhase =
  | { kind: 'idle' }
  | { kind: 'measuring'; retry?: LiveTdsRetryInfo; firstTds?: number; nr?: 2; erste?: number }
  | { kind: 'waiting'; seconds: number; erste: number }
  | { kind: 'saving'; tds: number }
  | { kind: 'done'; tds: number; ey?: number; protokoll?: LiveTdsProtokollAnzeige }
  | { kind: 'error'; code: LiveTdsErrorCode; detail?: string; tds?: number; reading?: LiveTdsReading | LiveTdsProtokoll; cancelled?: true }

/** What the card shows under the result: both readings, their spread, or why there is only one. */
interface LiveTdsProtokollAnzeige {
  werte: number[]
  streuung?: number
  zweitmessung?: LiveTdsZweitmessung
}

const protokollAnzeige = (protokoll: LiveTdsProtokoll): LiveTdsProtokollAnzeige => ({
  werte: protokoll.messungen.map((messung) => messung.tds),
  streuung: liveTdsStreuung(protokoll),
  zweitmessung: protokoll.zweitmessung,
})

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


/** "1. 10,74 % · 2. 10,70 % · Mittel 10,72 % · Streuung 0,04" plus the hint when it is too high or single. */
function LiveTdsProtokollZeile({ tds, protokoll }: { tds: number; protokoll: LiveTdsProtokollAnzeige }) {
  const [erste, zweite] = protokoll.werte
  const hinweis = liveTdsStreuungHoch(protokoll.streuung) ? t('brew.liveTds.protokoll.streuungHoch')
    : protokoll.zweitmessung === 'abgebrochen' ? t('brew.liveTds.protokoll.einzelAbgebrochen')
      : protokoll.zweitmessung === 'fehlgeschlagen' ? t('brew.liveTds.protokoll.einzelFehlgeschlagen')
        : undefined
  return <div className="live-tds-protokoll">
    <p className="live-tds-protokoll__werte">{zweite === undefined
      ? t('brew.liveTds.protokoll.einzel', { erste: formatDecimal(erste, 2) })
      : t('brew.liveTds.protokoll.doppel', {
        erste: formatDecimal(erste, 2), zweite: formatDecimal(zweite, 2), mittel: formatDecimal(tds, 2), streuung: formatDecimal(protokoll.streuung ?? 0, 2),
      })}</p>
    {hinweis && <p className="live-tds-protokoll__hinweis">{hinweis}</p>}
  </div>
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
  // Skipping the second measurement is not closing the window: the first reading is still stored.
  const skipSecond = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; currentRun.current?.cancel() }
  }, [])
  useEffect(() => noticeVisible ? scheduleLiveTdsNoticeHide(() => setNoticeVisible(false)) : undefined, [noticeVisible])

  const save = async (reading: LiveTdsReading | LiveTdsProtokoll) => {
    const tds = 'messungen' in reading ? liveTdsMittel(reading) : reading.tds
    setNoticeVisible(false)
    setPhase({ kind: 'saving', tds })
    try {
      const result = await saveLiveTds(shotId, reading, fallbackYield)
      if (mounted.current) {
        setPhase({ kind: 'done', tds: result.tds, ey: result.ey, protokoll: 'messungen' in reading ? protokollAnzeige(reading) : undefined })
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
    skipSecond.current = false
    let erste: number | undefined
    let reading: LiveTdsProtokoll
    try {
      reading = await measureLiveTdsDouble({
        isActive: () => mounted.current && run.isActive(),
        zweitmessungGewuenscht: () => !skipSecond.current,
        sleep: run.sleep,
        onRetry: (retry) => { if (mounted.current) setPhase({ kind: 'measuring', retry, ...(erste === undefined ? {} : { nr: 2 as const, erste }) }) },
        onFirstReading: (firstTds) => { if (mounted.current) setPhase({ kind: 'measuring', firstTds, ...(erste === undefined ? {} : { nr: 2 as const, erste }) }) },
        onCountdown: (seconds, messung) => { erste = messung.tds; if (mounted.current) setPhase({ kind: 'waiting', seconds, erste: messung.tds }) },
        onZweitmessung: (messung) => { erste = messung.tds; if (mounted.current) setPhase({ kind: 'measuring', nr: 2, erste: messung.tds }) },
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

  // Waiting for or running the second measurement: "Nur eine Messung" keeps the first reading (marked).
  const secondPending = phase.kind === 'waiting' || (phase.kind === 'measuring' && phase.nr === 2)
  const cancelRetry = () => {
    if (secondPending) { skipSecond.current = true; return }
    if (phase.kind !== 'measuring' || !phase.retry) return
    currentRun.current?.cancel()
    setPhase(cancelledLiveTdsRetry(phase.retry))
    setNoticeVisible(true)
  }

  const busy = phase.kind === 'measuring' || phase.kind === 'waiting' || phase.kind === 'saving'
  const measuredErrorKey = phase.kind === 'error' && phase.tds !== undefined ? measuredTdsNoticeKey(phase.code) : undefined
  // A failed save keeps the measured value: "Erneut versuchen" then only repeats the write.
  const retrySaveOnly = phase.kind === 'error' && phase.reading !== undefined && phase.code !== 'shotMismatch'
  const onClick = () => { void (retrySaveOnly && phase.kind === 'error' && phase.reading !== undefined ? save(phase.reading) : measure()) }
  const label = phase.kind === 'waiting' ? t('brew.liveTds.secondIn', { seconds: phase.seconds })
    : phase.kind === 'measuring' ? phase.nr === 2 ? t('brew.liveTds.measuringSecond') : t('brew.liveTds.measuring')
    : phase.kind === 'saving' ? t('brew.liveTds.saving')
      : phase.kind === 'error' ? phase.cancelled ? t('brew.liveTds.measure') : t('brew.liveTds.retry')
        : phase.kind === 'done' ? t('brew.liveTds.measureAgain')
          : t('brew.liveTds.measure')

  return <>
    {(busy || (phase.kind === 'error' && phase.tds === undefined && noticeVisible)) && <div className="system-messages">
      {busy && <div className="system-message system-message--saving" role="status">{phase.kind === 'waiting'
        ? t('brew.liveTds.waitingSecondStatus', { tds: formatDecimal(phase.erste, 2), seconds: phase.seconds })
        : phase.kind === 'measuring'
          ? phase.retry ? liveTdsRetryNotice(phase.retry)
            : phase.firstTds !== undefined ? t('brew.liveTds.settlingStatus', { tds: formatDecimal(phase.firstTds, 2) })
              : phase.nr === 2 && phase.erste !== undefined ? t('brew.liveTds.measuringSecondStatus', { tds: formatDecimal(phase.erste, 2) })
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
    {phase.kind === 'done' && <BrewingChartResult pointId={shotId} tds={phase.tds} ey={phase.ey} showAdvice
      readoutDetail={phase.protokoll && <LiveTdsProtokollZeile tds={phase.tds} protokoll={phase.protokoll} />} />}
    <button className="live-pull-action live-pull-action--tds" type="button" disabled={busy} onClick={onClick} aria-label={t('brew.liveTds.ariaLabel')}>{label}</button>
    {secondPending
      ? <button className="live-pull-action live-pull-action--close" type="button" onClick={cancelRetry}>{t('brew.liveTds.skipSecond')}</button>
      : phase.kind === 'measuring' && phase.retry && <button className="live-pull-action live-pull-action--close" type="button" onClick={cancelRetry}>{t('liveTdsNotice.cancel')}</button>}
  </>
}

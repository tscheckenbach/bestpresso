import { memo, useMemo } from 'react'
import type { LiveShotPoint, PreviousShot } from '../../domain/brewing'
import { smoothShotTelemetry } from '../brew/chartSmoothing'
import { t, useLanguage } from '../../i18n/index.ts'

const WIDTH = 600
const HEIGHT = 108

const snapshotPath = (points: LiveShotPoint[], key: keyof LiveShotPoint, maximum: number, durationMs: number, minimum = 0) => {
  let path = ''
  let drawing = false
  for (const point of points) {
    const value = point[key]
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      drawing = false
      continue
    }
    const x = Math.min(1, point.elapsedMs / durationMs) * WIDTH
    const y = HEIGHT - Math.max(0, Math.min(1, (value - minimum) / (maximum - minimum))) * (HEIGHT - 5)
    path += `${drawing ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`
    drawing = true
  }
  return path
}

/** `full` draws every series of the shot detail chart, on its axes; the thumbnail keeps pressure and flow. */
function MiniShotChartComponent({ shot, full = false }: { shot: PreviousShot; full?: boolean }) {
  // The component is memoised on its props alone, so a language change would not otherwise re-render it.
  useLanguage()
  const points = useMemo(() => shot.points ?? [], [shot.points])
  const displayPoints = useMemo(() => smoothShotTelemetry(points), [points])
  const durationMs = Math.max(1, points.at(-1)?.elapsedMs ?? Number(shot.totalTime) * 1000)
  const showWeight = shot.beverageType?.toLowerCase() !== 'cleaning'
  const pressurePath = useMemo(() => snapshotPath(displayPoints, 'pressure', 12, durationMs), [displayPoints, durationMs])
  const flowPath = useMemo(() => snapshotPath(displayPoints, 'flow', full ? 12 : 6, durationMs), [displayPoints, durationMs, full])
  const weightPath = useMemo(() => snapshotPath(points, 'weightFlow', full ? 12 : 6, durationMs), [points, durationMs, full])
  const temperaturePath = useMemo(() => full ? snapshotPath(displayPoints, 'temperature', 100, durationMs, 70) : '', [displayPoints, durationMs, full])
  const targetPressurePath = useMemo(() => full ? snapshotPath(points, 'targetPressure', 12, durationMs) : '', [points, durationMs, full])
  const targetFlowPath = useMemo(() => full ? snapshotPath(points, 'targetFlow', 12, durationMs) : '', [points, durationMs, full])

  return <div className="mini-chart">
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={showWeight ? t('insights.miniChart.ariaLabelWeight') : t('insights.miniChart.ariaLabelCleaning')} preserveAspectRatio="none">
      {full && <path className="chart-line chart-line--target-pressure" d={targetPressurePath} />}
      {full && <path className="chart-line chart-line--target-flow" d={targetFlowPath} />}
      {full && <path className="chart-line chart-line--temperature" d={temperaturePath} />}
      <path className="chart-line chart-line--pressure" d={pressurePath} />
      <path className="chart-line chart-line--flow" d={flowPath} />
      {showWeight && <path className={`chart-line chart-line--weight${full ? '' : ' mini-chart__weight'}`} d={weightPath} />}
    </svg>
  </div>
}

export const MiniShotChart = memo(MiniShotChartComponent)

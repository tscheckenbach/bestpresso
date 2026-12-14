import { useId } from 'react'
import { activeLanguage, dateFormatter, t } from '../../i18n/index.ts'
import {
  BREW_RATIOS,
  EY_AXIS,
  SIMPLE_EY_BOUNDARIES,
  SIMPLE_TDS_BOUNDARIES,
  TARGET_WINDOW,
  TDS_AXIS,
  formatExtractionYield,
  formatTds,
  projectPoint,
  ratioSegment,
  type BrewingControlPoint,
  type ChartMode,
  type OutsideDirection,
  type ProjectedPoint,
  type SupportedLocale,
} from './brewingControlChart.ts'
import './BrewingControlChart.css'

export interface BrewingControlChartProps {
  /** Oldest history point first; the current point is painted last above the grey history. */
  points?: readonly BrewingControlPoint[]
  mode: ChartMode
  onModeChange: (mode: ChartMode) => void
  selectedId?: string
  onSelectPoint?: (point: BrewingControlPoint) => void
  className?: string
}

const VIEW_SIZE = 360
const PLOT = Object.freeze({ left: 48, top: 32, side: 264 })
const PLOT_RIGHT = PLOT.left + PLOT.side
const PLOT_BOTTOM = PLOT.top + PLOT.side
const CURRENT_RADIUS = 6
const HISTORY_RADIUS = 4.5
const POINT_OUTLINE = 2

const ticks = (minimum: number, maximum: number, step: number) =>
  Array.from({ length: Math.floor((maximum - minimum) / step) + 1 }, (_, index) => minimum + index * step)

const plotX = (normalized: number) => PLOT.left + normalized * PLOT.side
const plotY = (normalized: number) => PLOT.top + normalized * PLOT.side

const axisProjection = (eyPercent: number, tdsPercent: number) => {
  const projected = projectPoint({ id: 'axis-guide', eyPercent, tdsPercent })
  if (!projected) throw new RangeError('BCC axis guides must be finite and inside BCC-1')
  return projected
}

const xForEy = (eyPercent: number) => plotX(axisProjection(eyPercent, TDS_AXIS.min).x)
const yForTds = (tdsPercent: number) => plotY(axisProjection(EY_AXIS.min, tdsPercent).y)

const markerPoints = (direction: OutsideDirection, x: number, y: number) => {
  switch (direction) {
    case 'left': return `${PLOT.left},${y} ${PLOT.left + 7},${y - 4.5} ${PLOT.left + 7},${y + 4.5}`
    case 'right': return `${PLOT_RIGHT},${y} ${PLOT_RIGHT - 7},${y - 4.5} ${PLOT_RIGHT - 7},${y + 4.5}`
    case 'top': return `${x},${PLOT.top} ${x - 4.5},${PLOT.top + 7} ${x + 4.5},${PLOT.top + 7}`
    case 'bottom': return `${x},${PLOT_BOTTOM} ${x - 4.5},${PLOT_BOTTOM - 7} ${x + 4.5},${PLOT_BOTTOM - 7}`
  }
}

const displayLocale = (): SupportedLocale => activeLanguage() === 'de' ? 'de-DE' : 'en-US'

const pointDate = (measuredAt: string | undefined) => {
  if (!measuredAt) return undefined
  const date = new Date(measuredAt)
  if (!Number.isFinite(date.getTime())) return undefined
  return dateFormatter({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date)
}

const pointDescription = (point: ProjectedPoint, locale: SupportedLocale) => {
  const values = {
    kind: t(point.current ? 'brew.bcc.point.current' : 'brew.bcc.point.previous'),
    ext: formatExtractionYield(point.eyPercent, locale) ?? '—',
    tds: formatTds(point.tdsPercent, locale) ?? '—',
    outside: point.outside ? ` · ${t('brew.bcc.state.outsideRange')}` : '',
  }
  const measuredAt = point.current ? undefined : pointDate(point.measuredAt)
  return measuredAt
    ? t('brew.bcc.history.pointAriaLabel', { date: measuredAt, ext: values.ext, tds: values.tds, outside: values.outside })
    : t('brew.bcc.pointAriaLabel', values)
}

export function BrewingControlChart({ points = [], mode, onModeChange, selectedId, onSelectPoint, className }: BrewingControlChartProps) {
  const clipId = `${useId().replace(/:/g, '')}-bcc-plot`
  const locale = displayLocale()
  const projected = points.flatMap((point) => {
    const radius = point.current ? CURRENT_RADIUS : HISTORY_RADIUS
    const value = projectPoint(point, { outsideInset: (radius + POINT_OUTLINE) / PLOT.side })
    return value ? [value] : []
  })
  const historyPoints = projected.filter((point) => !point.current)
  const orderedPoints = [
    ...historyPoints.filter((point) => point.id !== selectedId),
    ...historyPoints.filter((point) => point.id === selectedId),
    ...projected.filter((point) => point.current),
  ]
  const descriptions = orderedPoints.map((point) => pointDescription(point, locale))
  const chartLabel = t('brew.bcc.ariaLabel', {
    summary: descriptions.length ? descriptions.join('; ') : t('brew.bcc.emptySummary'),
  })
  const targetLeft = xForEy(TARGET_WINDOW.eyMin)
  const targetRight = xForEy(TARGET_WINDOW.eyMax)
  const targetTop = yForTds(TARGET_WINDOW.tdsMax)
  const targetBottom = yForTds(TARGET_WINDOW.tdsMin)
  const rootClassName = `brewing-control-chart${className ? ` ${className}` : ''}`

  return <section className={rootClassName} aria-label={t('brew.bcc.controlsAriaLabel')}>
    <svg viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={chartLabel}>
      <title>{t('brew.bcc.title')}</title>
      <desc>{chartLabel}</desc>
      <defs><clipPath id={clipId}><rect x={PLOT.left} y={PLOT.top} width={PLOT.side} height={PLOT.side} /></clipPath></defs>

      <rect className="brewing-control-chart__plot" x={PLOT.left} y={PLOT.top} width={PLOT.side} height={PLOT.side} />
      {mode === 'pro' ? <g className="brewing-control-chart__grid" aria-hidden="true">
        {ticks(EY_AXIS.min, EY_AXIS.max, EY_AXIS.step).map((tick) => <line key={`x-${tick}`} x1={xForEy(tick)} x2={xForEy(tick)} y1={PLOT.top} y2={PLOT_BOTTOM} />)}
        {ticks(TDS_AXIS.min, TDS_AXIS.max, TDS_AXIS.step).map((tick) => <line key={`y-${tick}`} x1={PLOT.left} x2={PLOT_RIGHT} y1={yForTds(tick)} y2={yForTds(tick)} />)}
      </g> : <g className="brewing-control-chart__grid brewing-control-chart__grid--simple" aria-hidden="true">
        {SIMPLE_EY_BOUNDARIES.slice(1, -1).map((boundary) => <line key={`x-${boundary}`} x1={xForEy(boundary)} x2={xForEy(boundary)} y1={PLOT.top} y2={PLOT_BOTTOM} />)}
        {SIMPLE_TDS_BOUNDARIES.slice(1, -1).map((boundary) => <line key={`y-${boundary}`} x1={PLOT.left} x2={PLOT_RIGHT} y1={yForTds(boundary)} y2={yForTds(boundary)} />)}
      </g>}

      <rect className="brewing-control-chart__target" x={targetLeft} y={targetTop} width={targetRight - targetLeft} height={targetBottom - targetTop}>
        <title>{t('brew.bcc.targetWindow')}</title>
      </rect>
      <text className="brewing-control-chart__target-label" x={(targetLeft + targetRight) / 2} y={(targetTop + targetBottom) / 2 + 5} textAnchor="middle" aria-hidden="true">{t('brew.bcc.targetWindow')}</text>

      {mode === 'pro' && <g className="brewing-control-chart__ratios" clipPath={`url(#${clipId})`} aria-label={t('brew.bcc.ratioLines')}>
        {BREW_RATIOS.map((ratio) => {
          const segment = ratioSegment(ratio)
          return <line key={segment.label} data-ratio={segment.label} x1={plotX(segment.start.x)} y1={plotY(segment.start.y)} x2={plotX(segment.end.x)} y2={plotY(segment.end.y)} />
        })}
      </g>}
      {mode === 'pro' && <g className="brewing-control-chart__ratio-labels" aria-hidden="true">
        {BREW_RATIOS.map((ratio) => {
          const segment = ratioSegment(ratio)
          const x = plotX(segment.end.x)
          const y = plotY(segment.end.y)
          return <text key={segment.label} x={segment.labelSide === 'top' ? x : PLOT_RIGHT + 5} y={segment.labelSide === 'top' ? PLOT.top - 6 : y + 5} textAnchor={segment.labelSide === 'top' ? 'middle' : 'start'}>{segment.label}</text>
        })}
      </g>}

      {mode === 'pro' ? <g className="brewing-control-chart__ticks" aria-hidden="true">
        {ticks(EY_AXIS.min, EY_AXIS.max, EY_AXIS.step).map((tick) => <text key={`x-${tick}`} x={xForEy(tick)} y={PLOT_BOTTOM + 18} textAnchor="middle">{tick}</text>)}
        {ticks(TDS_AXIS.min, TDS_AXIS.max, TDS_AXIS.step).map((tick) => <text key={`y-${tick}`} x={PLOT.left - 8} y={yForTds(tick) + 5} textAnchor="end">{tick}</text>)}
      </g> : <g className="brewing-control-chart__directions" aria-hidden="true">
        <text x={PLOT.left + 8} y={PLOT.top + PLOT.side / 2 + 5}>{t('brew.bcc.direction.sour')}</text>
        <text x={PLOT_RIGHT - 8} y={PLOT.top + PLOT.side / 2 + 5} textAnchor="end">{t('brew.bcc.direction.bitter')}</text>
        <text x={PLOT.left + PLOT.side / 2} y={PLOT.top - 8} textAnchor="middle">{t('brew.bcc.direction.strong')}</text>
        <text x={PLOT.left + PLOT.side / 2} y={PLOT_BOTTOM + 20} textAnchor="middle">{t('brew.bcc.direction.weak')}</text>
      </g>}

      <g className="brewing-control-chart__axis-labels" aria-hidden="true">
        <text x={PLOT_RIGHT} y={VIEW_SIZE - 6} textAnchor="end">{t('brew.bcc.axis.ext')} →</text>
        <text x={4} y={18}>{t('brew.bcc.axis.tds')} ↑</text>
      </g>

      <g className="brewing-control-chart__points">
        {orderedPoints.map((point) => {
          const x = plotX(point.x)
          const y = plotY(point.y)
          const description = pointDescription(point, locale)
          const selected = !point.current && point.id === selectedId
          const selectPoint = () => { if (!point.current) onSelectPoint?.(point) }
          return <g
            className={point.current ? 'brewing-control-chart__point brewing-control-chart__point--current' : `brewing-control-chart__point brewing-control-chart__point--history${selected ? ' brewing-control-chart__point--selected' : ''}`}
            data-current={point.current ? 'true' : undefined}
            aria-label={description}
            aria-pressed={point.current ? undefined : selected}
            role={point.current ? undefined : 'button'}
            tabIndex={point.current ? undefined : 0}
            onPointerUp={point.current ? undefined : selectPoint}
            onKeyDown={point.current ? undefined : (event) => {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectPoint() }
            }}
            key={point.id}
          >
            <title>{description}</title>
            <circle className="brewing-control-chart__hit" cx={x} cy={y} r={29} />
            {selected && <circle className="brewing-control-chart__selection" cx={x} cy={y} r={11} />}
            <circle className="brewing-control-chart__dot" cx={x} cy={y} r={point.current ? CURRENT_RADIUS : HISTORY_RADIUS} />
            {point.outsideDirections.map((direction) => <polygon className="brewing-control-chart__outside-marker" points={markerPoints(direction, x, y)} key={direction} />)}
          </g>
        })}
      </g>
    </svg>
    <div className="brewing-control-chart__mode" role="group" aria-label={t('brew.bcc.mode.ariaLabel')}>
      <button type="button" aria-pressed={mode === 'simple'} onClick={() => onModeChange('simple')}>{t('brew.bcc.mode.simple')}</button>
      <button type="button" aria-pressed={mode === 'pro'} onClick={() => onModeChange('pro')}>{t('brew.bcc.mode.pro')}</button>
    </div>
  </section>
}

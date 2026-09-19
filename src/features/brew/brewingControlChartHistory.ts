import type { ShotRecord } from '../../api/decaid/types.ts'
import { calculateExtractionYield, type BrewingControlPoint } from './brewingControlChart.ts'

export const HISTORY_DETAIL_CONCURRENCY = 4
const HISTORY_SHOT_CACHE_LIMIT = 200

export type ShotIdentity =
  | { kind: 'bean'; beanId: string; heuristic: false }
  | { kind: 'name'; roaster: string; name: string; heuristic: true }
  | { kind: 'unknown'; heuristic: false }

export interface BrewingChartHistoryResult {
  points: BrewingControlPoint[]
  identity: ShotIdentity
  heuristic: boolean
  loaded: number
  failed: number
}

export interface BrewingChartHistoryLoadOptions {
  currentShot: ShotRecord
  shots: readonly ShotRecord[]
  getShot: (id: string, signal: AbortSignal) => Promise<ShotRecord>
  resolveBeanBatch: (batchId: string, signal: AbortSignal) => Promise<string | undefined>
  signal?: AbortSignal
  concurrency?: number
}

const shotDetailCache = new Map<string, ShotRecord>()

const hasOwn = (value: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(value, key)
const positiveFinite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

const abortError = () => {
  const error = new Error('Brewing chart history request aborted')
  error.name = 'AbortError'
  return error
}

const throwIfAborted = (signal: AbortSignal) => {
  if (signal.aborted) throw abortError()
}

const normalizedName = (value: string | null | undefined) => value
  ?.normalize('NFKC')
  .trim()
  .replace(/\s+/g, ' ')
  .toLowerCase()
  || undefined

const shotId = (shot: ShotRecord) => shot.id?.trim() || undefined

/** List records only avoid a detail lookup when every field used by identity, plotting and the readout is present. */
export function shotNeedsHistoryDetail(shot: ShotRecord) {
  const context = shot.workflow?.context
  const annotations = shot.annotations
  if (!context || !annotations) return true
  if (!hasOwn(context, 'beanBatchId') || !hasOwn(context, 'coffeeRoaster') || !hasOwn(context, 'coffeeName')) return true
  return !hasOwn(annotations, 'drinkTds')
    || !hasOwn(annotations, 'drinkEy')
    || !hasOwn(annotations, 'actualDoseWeight')
    || !hasOwn(annotations, 'actualYield')
}

const mergeShot = (summary: ShotRecord, detail: ShotRecord): ShotRecord => ({
  ...summary,
  ...detail,
  id: detail.id ?? summary.id,
  timestamp: detail.timestamp ?? summary.timestamp,
  workflow: summary.workflow || detail.workflow ? {
    ...summary.workflow,
    ...detail.workflow,
    context: summary.workflow?.context || detail.workflow?.context ? {
      ...summary.workflow?.context,
      ...detail.workflow?.context,
    } : undefined,
  } : undefined,
  annotations: detail.annotations === null
    ? null
    : summary.annotations || detail.annotations ? { ...summary.annotations, ...detail.annotations } : undefined,
})

const cachedShot = (id: string) => {
  const cached = shotDetailCache.get(id)
  if (!cached) return undefined
  shotDetailCache.delete(id)
  shotDetailCache.set(id, cached)
  return cached
}

const cacheShot = (id: string, shot: ShotRecord) => {
  shotDetailCache.delete(id)
  shotDetailCache.set(id, shot)
  while (shotDetailCache.size > HISTORY_SHOT_CACHE_LIMIT) {
    const oldest = shotDetailCache.keys().next().value
    if (typeof oldest !== 'string') break
    shotDetailCache.delete(oldest)
  }
}

/** Test/device-refresh seam; normal consumers retain the bounded module-wide cache. */
export const clearBrewingChartHistoryCache = () => shotDetailCache.clear()

async function mapLimited<T, R>(items: readonly T[], concurrency: number, work: (item: T, index: number) => Promise<R>) {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await work(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()))
  return results
}

export async function determineShotIdentity(
  shot: ShotRecord,
  resolveBeanBatch: BrewingChartHistoryLoadOptions['resolveBeanBatch'],
  signal: AbortSignal,
): Promise<ShotIdentity> {
  throwIfAborted(signal)
  const context = shot.workflow?.context
  const batchId = context?.beanBatchId?.trim()
  if (batchId) {
    try {
      const beanId = (await resolveBeanBatch(batchId, signal))?.trim()
      throwIfAborted(signal)
      if (beanId) return { kind: 'bean', beanId, heuristic: false }
    } catch (error) {
      if (signal.aborted) throw abortError()
      // A missing/unreadable batch is deliberately treated like an unresolved batch.
      void error
    }
  }
  const roaster = normalizedName(context?.coffeeRoaster)
  const name = normalizedName(context?.coffeeName)
  return roaster && name
    ? { kind: 'name', roaster, name, heuristic: true }
    : { kind: 'unknown', heuristic: false }
}

const sameIdentity = (left: ShotIdentity, right: ShotIdentity) => {
  if (left.kind === 'bean' && right.kind === 'bean') return left.beanId === right.beanId
  if (left.kind === 'name' && right.kind === 'name') return left.roaster === right.roaster && left.name === right.name
  return false
}

const historyPoint = (shot: ShotRecord): BrewingControlPoint | undefined => {
  const id = shot.id?.trim()
  const annotations = shot.annotations
  const tdsPercent = annotations?.drinkTds
  if (!id || !positiveFinite(tdsPercent)) return undefined
  const doseG = positiveFinite(annotations?.actualDoseWeight) ? annotations.actualDoseWeight : undefined
  const beverageG = positiveFinite(annotations?.actualYield) ? annotations.actualYield : undefined
  const storedEy = positiveFinite(annotations?.drinkEy) ? annotations.drinkEy : undefined
  const eyPercent = storedEy ?? (doseG !== undefined && beverageG !== undefined
    ? calculateExtractionYield(tdsPercent, beverageG, doseG)
    : undefined)
  if (!positiveFinite(eyPercent)) return undefined
  return { id, tdsPercent, eyPercent, doseG, beverageG, measuredAt: shot.timestamp }
}

const chronological = (left: BrewingControlPoint, right: BrewingControlPoint) => {
  const leftTime = left.measuredAt ? Date.parse(left.measuredAt) : Number.NEGATIVE_INFINITY
  const rightTime = right.measuredAt ? Date.parse(right.measuredAt) : Number.NEGATIVE_INFINITY
  const safeLeft = Number.isFinite(leftTime) ? leftTime : Number.NEGATIVE_INFINITY
  const safeRight = Number.isFinite(rightTime) ? rightTime : Number.NEGATIVE_INFINITY
  return safeLeft - safeRight
}

/**
 * Enriches only incomplete list rows, then filters conservatively by stable bean id or the explicitly
 * heuristic name pair. Detail failures retain any usable list data; aborts never return a partial result.
 */
export async function loadBrewingChartHistory(options: BrewingChartHistoryLoadOptions): Promise<BrewingChartHistoryResult> {
  const signal = options.signal ?? new AbortController().signal
  const requestedConcurrency = Math.floor(options.concurrency ?? HISTORY_DETAIL_CONCURRENCY)
  const concurrency = Number.isFinite(requestedConcurrency)
    ? Math.max(1, Math.min(HISTORY_DETAIL_CONCURRENCY, requestedConcurrency))
    : HISTORY_DETAIL_CONCURRENCY
  throwIfAborted(signal)

  const batchIds = new Map<string, Promise<string | undefined>>()
  const resolveBeanBatch = (batchId: string, requestSignal: AbortSignal) => {
    let pending = batchIds.get(batchId)
    if (!pending) {
      pending = options.resolveBeanBatch(batchId, requestSignal)
      batchIds.set(batchId, pending)
    }
    return pending
  }
  const identity = await determineShotIdentity(options.currentShot, resolveBeanBatch, signal)
  if (identity.kind === 'unknown') return { points: [], identity, heuristic: false, loaded: 0, failed: 0 }

  const currentId = shotId(options.currentShot)
  const seen = new Set<string>()
  const summaries = options.shots.filter(shot => {
    const id = shotId(shot)
    if (!id || id === currentId || seen.has(id)) return false
    seen.add(id)
    return true
  })
  let failed = 0
  const shots = await mapLimited(summaries, concurrency, async summary => {
    throwIfAborted(signal)
    const id = summary.id?.trim()
    if (!id || !shotNeedsHistoryDetail(summary)) return summary
    const cached = cachedShot(id)
    if (cached) return mergeShot(summary, cached)
    try {
      const detail = await options.getShot(id, signal)
      throwIfAborted(signal)
      if (detail.id && detail.id !== id) throw new Error('Decaid returned a different shot')
      const complete = mergeShot(summary, detail)
      cacheShot(id, complete)
      return complete
    } catch (error) {
      if (signal.aborted) throw abortError()
      failed++
      void error
      return summary
    }
  })
  throwIfAborted(signal)

  const identities = await mapLimited(shots, concurrency, shot => determineShotIdentity(shot, resolveBeanBatch, signal))
  throwIfAborted(signal)
  const points = shots.flatMap((shot, index) => sameIdentity(identity, identities[index]) ? [historyPoint(shot)] : [])
    .filter((point): point is BrewingControlPoint => point !== undefined)
    .sort(chronological)
  return { points, identity, heuristic: identity.heuristic, loaded: points.length, failed }
}

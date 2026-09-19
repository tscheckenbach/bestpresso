import { useEffect, useState } from 'react'
import { getShotHistory } from '../../api/decaid/client.ts'
import type { ShotRecord } from '../../api/decaid/types.ts'
import { getBeanBatchById, getShotById } from '../newCoffee/newCoffeeApi.ts'
import { loadBrewingChartHistory, type BrewingChartHistoryResult } from './brewingControlChartHistory.ts'
import type { BrewingControlPoint } from './brewingControlChart.ts'

export type BrewingChartHistoryStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface BrewingChartHistoryState {
  points: BrewingControlPoint[]
  status: BrewingChartHistoryStatus
  heuristic: boolean
  failed: number
}

const idleState = (): BrewingChartHistoryState => ({ points: [], status: 'idle', heuristic: false, failed: 0 })
const loadingState = (): BrewingChartHistoryState => ({ points: [], status: 'loading', heuristic: false, failed: 0 })

/** Loads the last 100 shots without ever making the measured-shot result wait for history. */
export function useBrewingChartHistory(id: string, currentShot?: ShotRecord): BrewingChartHistoryState {
  const [completed, setCompleted] = useState<{ id: string; state: BrewingChartHistoryState } | undefined>()

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    let active = true

    void Promise.all([
      currentShot ? Promise.resolve(currentShot) : getShotById(id, controller.signal),
      getShotHistory(100, 0),
    ]).then(async ([shot, history]) => {
      if (!active || controller.signal.aborted) return
      const result: BrewingChartHistoryResult = await loadBrewingChartHistory({
        currentShot: shot,
        shots: history.items,
        getShot: getShotById,
        resolveBeanBatch: async (batchId, signal) => (await getBeanBatchById(batchId, signal)).beanId,
        signal: controller.signal,
      })
      if (!active || controller.signal.aborted) return
      setCompleted({ id, state: { points: result.points, status: 'ready', heuristic: result.heuristic, failed: result.failed } })
    }).catch(() => {
      if (active && !controller.signal.aborted) setCompleted({ id, state: { points: [], status: 'error', heuristic: false, failed: 0 } })
    })

    return () => {
      active = false
      controller.abort()
    }
  }, [id, currentShot])

  if (!id) return idleState()
  return completed?.id === id ? completed.state : loadingState()
}

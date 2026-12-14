import type { ShotRecord } from '../../api/decaid/types.ts'
import { storedTdsResult, validStoredTdsPercent } from '../../domain/storedTds.ts'
import { formatDecimal, t } from '../../i18n/index.ts'

export type HistoryTdsValue = number | null | undefined
export type HistoryTdsMarker =
  | { kind: 'measured'; text: string }
  | { kind: 'not-measured'; text: string }
  | { kind: 'unknown'; text: string }

/** Fresh Decaid summaries record explicit absence as null; only legacy cache rows omit the field. */
export const historyTdsFromShot = (shot: Pick<ShotRecord, 'annotations' | 'workflow'>): number | null =>
  storedTdsResult(shot)?.tds ?? null

/** Cache v1 remains backwards compatible while rejecting malformed new marker values. */
export const validHistoryTdsField = (record: Record<string, unknown>) =>
  !Object.prototype.hasOwnProperty.call(record, 'tds') || record.tds === null || validStoredTdsPercent(record.tds) !== undefined

/** One presentation decision keeps “not measured” distinct from unclassified legacy cache rows. */
export function historyTdsMarker(value: HistoryTdsValue): HistoryTdsMarker {
  const measured = validStoredTdsPercent(value)
  if (measured !== undefined) return { kind: 'measured', text: `${formatDecimal(measured, 2)} %` }
  return value === null
    ? { kind: 'not-measured', text: t('liveTdsNotice.historyNotMeasured') }
    : { kind: 'unknown', text: t('liveTdsNotice.historyUnknown') }
}


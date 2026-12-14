import { t } from '../../i18n/index.ts'
import { historyTdsMarker, type HistoryTdsValue } from './historyTds.ts'
import './historyTds.css'

export const historyTdsColumn = () => ({ id: 'tds', label: t('liveTdsNotice.historyColumn') })

export function historyTdsCell(value: HistoryTdsValue) {
  const marker = historyTdsMarker(value)
  return <span role="cell" className={`ins-tds-marker ins-tds-marker--${marker.kind}`}>{marker.text}</span>
}


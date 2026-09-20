import type { Translation } from '../types.ts'
import { liveTdsNoticeEn } from '../en/liveTdsNotice.ts'

export const liveTdsNoticeDe = {
  'liveTdsNotice.measuredValue': 'TDS {tds} %',
  'liveTdsNotice.measuredRegion': 'Gemessener TDS-Wert mit Speicherfehler',
  'liveTdsNotice.saveFailed': 'TDS-06 · Gemessen, noch nicht gespeichert — „Erneut versuchen“ speichert diesen Wert nach.',
  'liveTdsNotice.shotMismatch': 'TDS-07 · Gemessen, diesem Bezug aber nicht mehr zuzuordnen.',
  'liveTdsNotice.historyComparison': 'Letzter Bezug · EXT {ext} % · TDS {tds} %',
  'liveTdsNotice.invalidReading': 'TDS-05 · Messwert {detail} ist unplausibel. Linse benetzt? Erneut messen.',
  'liveTdsNotice.repeating': 'Messung wird wiederholt … ({code}; Versuch {attempt}/{attempts})',
  'liveTdsNotice.cancel': 'Abbrechen',
  'liveTdsNotice.historyColumn': 'TDS',
  'liveTdsNotice.historyNotMeasured': 'nicht gemessen',
  'liveTdsNotice.historyUnknown': 'unbekannt',
} satisfies Translation<typeof liveTdsNoticeEn>

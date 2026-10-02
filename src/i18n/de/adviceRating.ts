import type { Translation } from '../types.ts'
import { adviceRatingEn } from '../en/adviceRating.ts'

export const adviceRatingDe = {
  'adviceRating.region': 'Bewertung nach Rat',
  'adviceRating.prompt': 'Wie war dieser Bezug?',
  'adviceRating.adviceWas': 'Rat war: {advice}',
  'adviceRating.followed.ja': 'befolgt: ja',
  'adviceRating.followed.nein': 'befolgt: nein',
  'adviceRating.followed.unbekannt': 'befolgt: unbekannt',
  'adviceRating.change.mahlgrad': 'Mahlgrad {from} → {to}',
  'adviceRating.change.ertrag': 'Ertrag {from} g → {to} g',
  'adviceRating.change.dosis': 'Dosis {from} g → {to} g',
  'adviceRating.rate': 'Bewerten',
  'adviceRating.dismiss': 'Nicht jetzt',
  'adviceRating.noteLabel': 'Note (1–10)',
  'adviceRating.noteAria': 'Note {note}',
  'adviceRating.termsLabel': 'Geschmack',
  'adviceRating.moreTerms': 'Weitere Begriffe',
  'adviceRating.fewerTerms': 'Weniger Begriffe',
  'adviceRating.save': 'Bewertung speichern',
  'adviceRating.saving': 'Speichert …',
  'adviceRating.cancel': 'Abbrechen',
  'adviceRating.saved': 'Bewertung gespeichert – sie geht mit dem nächsten Sync an den Rat.',
  'adviceRating.error': 'Bewertung nicht gespeichert ({detail}). Bitte erneut versuchen.',
} satisfies Translation<typeof adviceRatingEn>

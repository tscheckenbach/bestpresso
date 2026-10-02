/**
 * V5 rating offer after a correction advice. The advice sentence itself is NOT translated: it arrives
 * ready-made from the rule engine and is shown verbatim inside `adviceWas`.
 */
export const adviceRatingEn = {
  'adviceRating.region': 'Rating after advice',
  'adviceRating.prompt': 'How was this pull?',
  'adviceRating.adviceWas': 'Advice was: {advice}',
  'adviceRating.followed.ja': 'followed: yes',
  'adviceRating.followed.nein': 'followed: no',
  'adviceRating.followed.unbekannt': 'followed: unknown',
  'adviceRating.change.mahlgrad': 'grind {from} → {to}',
  'adviceRating.change.ertrag': 'yield {from} g → {to} g',
  'adviceRating.change.dosis': 'dose {from} g → {to} g',
  'adviceRating.rate': 'Rate',
  'adviceRating.dismiss': 'Not now',
  'adviceRating.noteLabel': 'Score (1–10)',
  'adviceRating.noteAria': 'Score {note}',
  'adviceRating.termsLabel': 'Taste',
  'adviceRating.moreTerms': 'More terms',
  'adviceRating.fewerTerms': 'Fewer terms',
  'adviceRating.save': 'Save rating',
  'adviceRating.saving': 'Saving …',
  'adviceRating.cancel': 'Cancel',
  'adviceRating.saved': 'Rating saved – it reaches the advice with the next sync.',
  'adviceRating.error': 'Rating not saved ({detail}). Please try again.',
} as const

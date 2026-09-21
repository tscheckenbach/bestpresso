import type { Translation } from '../types.ts'
import { brewAdviceEn } from '../en/brewAdvice.ts'

export const brewAdviceDe = {
  'brewAdvice.region': 'Rat des Regelwerks',
  'brewAdvice.newValue': 'neuer Wert {value}',
  'brewAdvice.rule': 'Regel {rule}',
  'brewAdvice.ruleWithConfidence': 'Regel {rule} · Konfidenz {percent} %',
  'brewAdvice.observationsLabel': 'Beobachtungen',
} satisfies Translation<typeof brewAdviceEn>

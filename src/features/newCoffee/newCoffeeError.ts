// Maps this wizard's raw error "codes" onto translated text for the error banner (device test finding 5:
// a failed TDS lookup showed the bare "sensorNotFound" string instead of a message). A "code" here is an
// `Error.message` that is just a bare identifier (SensorNotFoundError's message, the plain string thrown
// by measureTds() when the sensor result has no TDS field) - as opposed to an already-formed sentence,
// which every other Error thrown in this wizard already is (`new Error(t('newCoffee.error....'))`, or a
// message coming back from the Decaid server).
import { t } from '../../i18n/index.ts'
import type { MessageKey } from '../../i18n/index.ts'

// `t()`'s generic signature infers whether a call needs `params` from the *literal* key type; with a
// `MessageKey`-typed variable (from the `ERROR_CODE_KEY` lookup below) it can't narrow, so it demands
// params unconditionally. Both codes below translate to a param-less message, so this file only ever
// looks up plain keys that way (same reasoning as NewCoffeeWizard.tsx's `translateKey`).
const translateKey = (key: MessageKey): string => (t as (key: MessageKey, params?: Record<string, string | number>) => string)(key)

/** Error "codes" this feature's own modules throw as a bare `Error.message`. */
const ERROR_CODE_KEY: Record<string, MessageKey> = {
  sensorNotFound: 'newCoffee.error.sensorNotFound',
  sensorNoTds: 'newCoffee.error.sensorNoTds',
}

/** A raw code looks like one camelCase identifier: no spaces, no sentence punctuation. */
const looksLikeCode = (message: string) => /^[a-zA-Z][a-zA-Z0-9]*$/.test(message)

/**
 * Translates a caught error's message for display. A known code gets its proper text; an unrecognised
 * code-shaped message still gets a generic sentence with the code kept in parentheses (so a future code
 * this mapping forgets can never show up raw again); anything not code-shaped is assumed to already be a
 * formed sentence (a localized `Error(t(...))`, or a message from the Decaid server) and passes through.
 */
export function translateWizardErrorMessage(message: string): string {
  const key = ERROR_CODE_KEY[message]
  if (key) return translateKey(key)
  if (looksLikeCode(message)) return t('newCoffee.error.unknownCode', { code: message })
  return message
}

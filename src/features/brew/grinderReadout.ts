import { DEFAULT_GRINDER_OFFSET, grinderDisplay } from '../../domain/grinder.ts'
import { localizeDecimalText, t } from '../../i18n/index.ts'

export interface GrinderReadout {
  /** Ring reading as set on the EG-1 (dot-based text, e.g. "1.0"), or the raw text when it is not numeric. */
  value: string
  /** "Weber 6,0" (burr-lock value) in the active language; undefined when the ring value is not numeric. */
  subtext?: string
}

/**
 * Shared Weber/Ring readout for the EG-1 grind setting: BrewingPanel's editable metric,
 * ProfilesPanel's read-only detail view and any future consumer show the same large value
 * with the other scale as a subtext, instead of each formatting it themselves.
 *
 * Large = the ring reading, i.e. what is actually dialled on the EG-1; small = the Weber value from
 * burr lock (owner's request 19.09.2026: "what I have to set on the EG-1 must be visible at once").
 */
export function grinderReadout(ringSetting: unknown, offset = DEFAULT_GRINDER_OFFSET): GrinderReadout {
  const display = grinderDisplay(ringSetting, offset)
  if (display.weber === undefined) return { value: display.ring }
  return { value: display.ring, subtext: t('brew.metric.grinderSubtext', { weber: localizeDecimalText(display.weber) }) }
}

import { DEFAULT_GRINDER_OFFSET, grinderDisplay } from '../../domain/grinder.ts'
import { localizeDecimalText, t } from '../../i18n/index.ts'

export interface GrinderReadout {
  /** Weber value from burr lock (dot-based text, e.g. "6.0"), or the raw ring text when it is not numeric. */
  value: string
  /** "EG-1 · Ring 1,0" in the active language; undefined when the ring value is not numeric. */
  subtext?: string
}

/**
 * Shared Weber/Ring readout for the EG-1 grind setting: BrewingPanel's editable metric,
 * ProfilesPanel's read-only detail view and any future consumer show the same large Weber
 * value with the stored ring reading as a subtext, instead of each formatting it themselves.
 */
export function grinderReadout(ringSetting: unknown, offset = DEFAULT_GRINDER_OFFSET): GrinderReadout {
  const display = grinderDisplay(ringSetting, offset)
  if (display.weber === undefined) return { value: display.ring }
  return { value: display.weber, subtext: t('brew.metric.grinderSubtext', { ring: localizeDecimalText(display.ring) }) }
}

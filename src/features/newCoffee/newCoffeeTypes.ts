// Decaid entities used by the "New Coffee" wizard (spec docs/superpowers/specs/2026-09-18-neue-sorte-design.md
// §4.1). These mirror the OpenAPI schemas in `_downloads/ts/rest_v1.yml` (Bean, BeanBatch, Grinder) closely
// enough for the wizard's needs; they are intentionally narrower than the full spec (extra server fields are
// tolerated via the index signature).

export interface Bean {
  id?: string
  roaster: string
  name: string
  species?: string | null
  decaf?: boolean
  country?: string | null
  region?: string | null
  producer?: string | null
  variety?: string[] | null
  processing?: string | null
  notes?: string | null
  extras?: Record<string, unknown> | null
  [key: string]: unknown
}

export interface BeanBatch {
  id?: string
  beanId?: string
  roastDate?: string | null
  roastLevel?: string | null
  /** When the bag was opened (date-time); the coffee tile only lists opened batches. */
  openDate?: string | null
  freezeDate?: string | null
  unfreezeDate?: string | null
  frozen?: boolean
  archived?: boolean
  notes?: string | null
  extras?: Record<string, unknown> | null
  [key: string]: unknown
}

export type GrinderSettingType = 'numeric' | 'preset'

export interface Grinder {
  id?: string
  model: string
  burrs?: string | null
  burrType?: string | null
  notes?: string | null
  settingType?: GrinderSettingType
  settingSmallStep?: number | null
  settingBigStep?: number | null
  extras?: Record<string, unknown> | null
  archived?: boolean
  [key: string]: unknown
}

export interface SensorListEntry {
  /** Decaid 0.8.6: the sensor id (BLE address) lives here, not in `info`. */
  id?: string
  name?: string
  info?: {
    id?: string
    name?: string
    vendor?: string
    [key: string]: unknown
  }
}

export interface SensorExecuteResult {
  timestamp?: string
  result?: unknown
}

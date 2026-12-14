// TDS sensor lookup for the "New Coffee" wizard (spec §4.1 step 5): find the DiFluid R2 among
// `GET /api/v1/sensors`, and pull a TDS percentage out of the open-ended `execute` result.
import type { SensorListEntry } from './newCoffeeTypes.ts'

const looksLikeR2 = (text: string | undefined) => typeof text === 'string' && /difluid|\br2\b/i.test(text)

export function findR2Sensor(sensors: readonly SensorListEntry[]): SensorListEntry | undefined {
  return sensors.find((sensor) => looksLikeR2(sensor.name) || looksLikeR2(sensor.info?.name) || looksLikeR2(sensor.info?.vendor) || looksLikeR2(sensor.info?.id))
}

// Decaid 0.8.6 sends the id at the top level (`{ id, info: { name, vendor, data, commands } }`);
// `info.id` is kept as a fallback for older fixtures/servers.
export const sensorId = (sensor: SensorListEntry) => sensor.id ?? sensor.info?.id

/**
 * Best-effort TDS extraction from `POST /sensors/{id}/execute`'s `result` object: the OpenAPI schema
 * leaves it `object | null` (driver-specific), so this looks for the first numeric property whose key
 * mentions "tds". Returns undefined when nothing matches — the wizard then falls back to manual entry.
 */
export function parseTdsMeasurement(result: unknown): number | undefined {
  if (!result || typeof result !== 'object') return undefined
  const entries = Object.entries(result as Record<string, unknown>)
  // Top level first (older/other drivers), ...
  for (const [key, value] of entries) {
    if (/tds/i.test(key) && typeof value === 'number' && Number.isFinite(value)) return value
  }
  // ... then one level down: Decaid 0.8.6 wraps the DiFluid R2 values as `{ reading: { tds, ... } }`
  // (resultsSchema `{ reading: object }`, device 19.09.2026).
  for (const [, value] of entries) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
        if (/tds/i.test(key) && typeof inner === 'number' && Number.isFinite(inner)) return inner
      }
    }
  }
  return undefined
}

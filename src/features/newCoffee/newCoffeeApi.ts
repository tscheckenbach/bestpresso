// Decaid REST calls for the "New Coffee" wizard (spec §4.1). Kept separate from `api/decaid/client.ts` per
// Tobs' instruction. Endpoints and field names come from `_downloads/ts/rest_v1.yml` (beans, bean-batches,
// grinders, sensors, devices/scan, store, shots, profiles, workflow).
//
// `getDecaidEndpoints()` resolves the gateway host from `window.location`, so it cannot run under plain
// Node (the unit tests fake `fetch`, not a DOM). `resolveApiBase()` falls back to a fixed local base in that
// case; on the tablet `window` is always present, so behaviour there is unchanged.
import { getDecaidEndpoints } from '../../api/decaid/config.ts'
import { parseJsonBody } from '../../api/decaid/jsonBody.ts'
import type { DecaidProfile, DecaidProfileRecord, DecaidWorkflow, DecaidWorkflowPatch, ShotRecord } from '../../api/decaid/types.ts'
import type { ShotUpdateRequestLike } from './newCoffeeShot.ts'
import type { Bean, BeanBatch, Grinder, SensorExecuteResult, SensorListEntry } from './newCoffeeTypes.ts'

const NODE_TEST_API_BASE = 'http://127.0.0.1:8080/api/v1'

export function resolveApiBase() {
  return typeof window === 'undefined' || !window.location ? NODE_TEST_API_BASE : getDecaidEndpoints().apiBase
}

export class NewCoffeeApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'NewCoffeeApiError'
    this.status = status
  }
}

async function apiError(response: Response, fallback: string) {
  const body = await response.json().catch(() => null) as { message?: string; error?: string } | null
  return new NewCoffeeApiError(body?.message || body?.error || fallback, response.status)
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${resolveApiBase()}${path}`, { signal })
  if (!response.ok) throw await apiError(response, `Decaid ${path} returned ${response.status}`)
  return await response.json() as T
}

async function sendJson<T>(path: string, method: 'POST' | 'PUT', body: unknown): Promise<T> {
  const response = await fetch(`${resolveApiBase()}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw await apiError(response, `Decaid ${path} returned ${response.status}`)
  const text = await response.text()
  return parseJsonBody<T>(text) as T
}

// -- Beans / batches (step 1, 2) ---------------------------------------------------------------

export const createBean = (payload: Partial<Bean>) => sendJson<Bean>('/beans', 'POST', payload)
export const createBeanBatch = (beanId: string, payload: Partial<BeanBatch>) => sendJson<BeanBatch>(`/beans/${encodeURIComponent(beanId)}/batches`, 'POST', payload)
export const updateBeanBatch = (batchId: string, payload: Partial<BeanBatch>) => sendJson<BeanBatch>(`/bean-batches/${encodeURIComponent(batchId)}`, 'PUT', payload)
/** `GET /beans` (rest_v1.yml): active beans; archived ones only with `includeArchived`, which the tile does not want. */
export const listBeans = () => getJson<Bean[]>('/beans')
/** `GET /bean-batches` (rest_v1.yml): batches across all beans, archived ones excluded by default. */
export const listBeanBatches = () => getJson<BeanBatch[]>('/bean-batches')
/** Read-only lookup used to resolve a shot's batch to the stable bean identity. */
export const getBeanBatchById = (batchId: string, signal?: AbortSignal) => getJson<BeanBatch>(`/bean-batches/${encodeURIComponent(batchId)}`, signal)

// -- Grinders (step 4, once) --------------------------------------------------------------------

export const listGrinders = () => getJson<Grinder[]>('/grinders')
export const createGrinder = (payload: Partial<Grinder>) => sendJson<Grinder>('/grinders', 'POST', payload)

// -- Sensors / device scan (step 5) --------------------------------------------------------------

export const listSensors = () => getJson<SensorListEntry[]>('/sensors')
/**
 * Decaid sensor ids are BLE addresses (`F4:12:…`). Decaid 0.8.6 does NOT percent-decode the path segment:
 * `/sensors/F4%3A12…/execute` answers 404 "Sensor not found: F4%3A12…" while `/sensors/F4:12…/execute`
 * works (device test 19.09.2026). ':' is a legal pchar (RFC 3986 §3.3), so keep it literal.
 */
export const sensorPathSegment = (sensorId: string) => encodeURIComponent(sensorId).replace(/%3A/gi, ':')
export const executeSensorCommand = (sensorId: string, commandId: string, params: Record<string, unknown>) =>
  sendJson<SensorExecuteResult>(`/sensors/${sensorPathSegment(sensorId)}/execute`, 'POST', { commandId, params })
export async function scanForDevices() {
  const response = await fetch(`${resolveApiBase()}/devices/scan`)
  if (!response.ok) throw await apiError(response, `Decaid device scan returned ${response.status}`)
}

// -- Key-value store, namespace "kaffee" (wizard resume state + triage factors) -----------------

export async function getKaffeeStoreValue<T>(key: string): Promise<T | undefined> {
  const response = await fetch(`${resolveApiBase()}/store/kaffee/${encodeURIComponent(key)}`)
  if (response.status === 404) return undefined
  if (!response.ok) throw await apiError(response, `Decaid store/kaffee/${key} returned ${response.status}`)
  return await response.json() as T
}

export async function setKaffeeStoreValue(key: string, value: unknown) {
  const response = await fetch(`${resolveApiBase()}/store/kaffee/${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  })
  if (!response.ok) throw await apiError(response, `Decaid store/kaffee/${key} write returned ${response.status}`)
}

export async function deleteKaffeeStoreValue(key: string) {
  const response = await fetch(`${resolveApiBase()}/store/kaffee/${encodeURIComponent(key)}`, { method: 'DELETE' })
  if (!response.ok && response.status !== 404) throw await apiError(response, `Decaid store/kaffee/${key} delete returned ${response.status}`)
}

// -- Shots (step 5, 6) ----------------------------------------------------------------------------

export const getShotById = (id: string, signal?: AbortSignal) => getJson<ShotRecord>(`/shots/${encodeURIComponent(id)}`, signal)

export async function getLatestShot(): Promise<ShotRecord | null> {
  const latest = await getJson<{ id?: string } | null>('/shots/latest')
  if (!latest?.id) return null
  return getShotById(latest.id)
}

export const updateShot = (id: string, patch: ShotUpdateRequestLike) => sendJson<ShotRecord>(`/shots/${encodeURIComponent(id)}`, 'PUT', patch)

// -- Profiles / workflow (step 4, 6, 7) ------------------------------------------------------------

export async function createProfile(profile: DecaidProfile, parentId?: string, metadata?: Record<string, unknown> | null) {
  return sendJson<DecaidProfileRecord>('/profiles', 'POST', { profile, parentId: parentId ?? null, metadata: metadata ?? null })
}

export const getProfileById = (id: string) => getJson<DecaidProfileRecord>(`/profiles/${encodeURIComponent(id)}`)

/** Full profile list, used to detect Decaid's content-hash dedup on `POST /profiles` (spec: profile IDs
 * are a hash of execution-relevant fields; an unchanged copy of the base profile creates nothing new and
 * `POST` returns the EXISTING record instead - device test finding 1). */
export const listProfiles = () => getJson<DecaidProfileRecord[]>('/profiles')

export const setWorkflow = (patch: DecaidWorkflowPatch) => sendJson<DecaidWorkflow>('/workflow', 'PUT', patch)

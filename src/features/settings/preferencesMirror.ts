import { getDecaidEndpoints } from '../../api/decaid/config.ts'
import {
  applyBestpressoPreferences,
  BESTPRESSO_PREFERENCES_KEY,
  normalizeBestpressoPreferences,
  type BestpressoPreferences,
} from './bestpressoPreferences.ts'

const STORE_NAMESPACE = 'streamline-app'
export const PREFERENCES_STORE_KEY = 'bestpresso-preferences-v1'
export const DISPLAY_BRIGHTNESS_STORE_KEY = 'bestpresso-display-brightness'
const DISPLAY_BRIGHTNESS_LOCAL_KEY = 'bestpresso:display-brightness'
const PREFERENCES_EVENT = 'bestpresso:preferences-changed'
const DEFAULT_DEBOUNCE_MS = 500

interface MirrorStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
}

type MirrorFetch = (input: string, init?: RequestInit) => Promise<Response>

interface PreferencesMirrorDependencies {
  storage: MirrorStorage
  fetch: MirrorFetch
  now: () => Date
  apiBase: string
  events: EventTarget
  applyPreferences: (preferences: BestpressoPreferences) => unknown
  setTimer: (callback: () => void, delayMs: number) => number
  clearTimer: (timer: number) => void
  debounceMs?: number
  warn?: (message: string, error: unknown) => void
}

type StoredValue = { present: false } | { present: true; value: string }

function brightnessValue(value: unknown): number | null {
  if (!value || typeof value !== 'object') return null
  const candidate = (value as { value?: unknown }).value
  return typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 0 && candidate <= 100
    ? candidate
    : null
}

function localBrightnessValue(value: string): number | null {
  const candidate = Number(value)
  return Number.isInteger(candidate) && candidate >= 0 && candidate <= 100 ? candidate : null
}

export function createPreferencesMirror(dependencies: PreferencesMirrorDependencies) {
  const debounceMs = dependencies.debounceMs ?? DEFAULT_DEBOUNCE_MS
  let warned = false
  let started = false
  let disposed = false
  let restoringPreferences = false
  let bootPromise: Promise<void> | null = null
  let pendingPreferences: BestpressoPreferences | null = null
  let preferenceTimer: number | null = null
  let preferenceRequest: AbortController | null = null
  let brightnessRequest: AbortController | null = null

  const warnOnce = (error: unknown) => {
    if (warned) return
    warned = true
    dependencies.warn?.('Bestpresso preference mirror is unavailable; local settings remain active.', error)
  }

  const storeUrl = (key: string) => `${dependencies.apiBase}/store/${STORE_NAMESPACE}/${encodeURIComponent(key)}`

  const readLocal = (key: string): StoredValue => {
    const value = dependencies.storage.getItem(key)
    return value === null ? { present: false } : { present: true, value }
  }

  const getStoreValue = async (key: string): Promise<{ found: boolean; value?: unknown }> => {
    const response = await dependencies.fetch(storeUrl(key))
    if (response.status === 404) return { found: false }
    if (!response.ok) throw new Error(`Decaid store read returned ${response.status}`)
    return { found: true, value: await response.json() as unknown }
  }

  const postStoreValue = async (key: string, value: unknown, signal: AbortSignal) => {
    const response = await dependencies.fetch(storeUrl(key), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
      signal,
    })
    if (!response.ok) throw new Error(`Decaid store write returned ${response.status}`)
  }

  const preferencePayload = (preferences: BestpressoPreferences) => ({
    ...normalizeBestpressoPreferences(preferences),
    updatedAt: dependencies.now().toISOString(),
  })

  const brightnessPayload = (value: number) => ({ value, updatedAt: dependencies.now().toISOString() })

  const postPreferences = async (preferences: BestpressoPreferences) => {
    preferenceRequest?.abort()
    const controller = new AbortController()
    preferenceRequest = controller
    try {
      await postStoreValue(PREFERENCES_STORE_KEY, preferencePayload(preferences), controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) warnOnce(error)
    } finally {
      if (preferenceRequest === controller) preferenceRequest = null
    }
  }

  const postBrightness = async (value: number) => {
    brightnessRequest?.abort()
    const controller = new AbortController()
    brightnessRequest = controller
    try {
      await postStoreValue(DISPLAY_BRIGHTNESS_STORE_KEY, brightnessPayload(value), controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) warnOnce(error)
    } finally {
      if (brightnessRequest === controller) brightnessRequest = null
    }
  }

  const schedulePreferences = (value: unknown) => {
    pendingPreferences = normalizeBestpressoPreferences(value)
    preferenceRequest?.abort()
    if (preferenceTimer !== null) dependencies.clearTimer(preferenceTimer)
    preferenceTimer = dependencies.setTimer(() => {
      preferenceTimer = null
      const next = pendingPreferences
      pendingPreferences = null
      if (next) void postPreferences(next)
    }, debounceMs)
  }

  const onPreferencesChanged = (event: Event) => {
    if (restoringPreferences || disposed) return
    schedulePreferences((event as CustomEvent<unknown>).detail)
  }

  const reconcilePreferences = async () => {
    try {
      const local = readLocal(BESTPRESSO_PREFERENCES_KEY)
      if (local.present) {
        try {
          await postPreferences(normalizeBestpressoPreferences(JSON.parse(local.value)))
        } catch (error) {
          warnOnce(error)
        }
        return
      }

      const stored = await getStoreValue(PREFERENCES_STORE_KEY)
      if (!stored.found || disposed) return

      // A choice made while the GET was in flight is the truth for this session.
      const current = readLocal(BESTPRESSO_PREFERENCES_KEY)
      if (current.present) {
        try {
          await postPreferences(normalizeBestpressoPreferences(JSON.parse(current.value)))
        } catch (error) {
          warnOnce(error)
        }
        return
      }

      const next = normalizeBestpressoPreferences(stored.value)
      dependencies.storage.setItem(BESTPRESSO_PREFERENCES_KEY, JSON.stringify(next))
      dependencies.applyPreferences(next)
      restoringPreferences = true
      try {
        dependencies.events.dispatchEvent(new CustomEvent<BestpressoPreferences>(PREFERENCES_EVENT, { detail: next }))
      } finally {
        restoringPreferences = false
      }
    } catch (error) {
      warnOnce(error)
    }
  }

  const reconcileBrightness = async () => {
    try {
      const local = readLocal(DISPLAY_BRIGHTNESS_LOCAL_KEY)
      if (local.present) {
        const value = localBrightnessValue(local.value)
        if (value !== null) await postBrightness(value)
        return
      }

      const stored = await getStoreValue(DISPLAY_BRIGHTNESS_STORE_KEY)
      if (!stored.found || disposed) return

      const current = readLocal(DISPLAY_BRIGHTNESS_LOCAL_KEY)
      if (current.present) {
        const value = localBrightnessValue(current.value)
        if (value !== null) await postBrightness(value)
        return
      }

      const value = brightnessValue(stored.value)
      if (value !== null) dependencies.storage.setItem(DISPLAY_BRIGHTNESS_LOCAL_KEY, String(value))
    } catch (error) {
      warnOnce(error)
    }
  }

  const boot = () => {
    if (bootPromise) return bootPromise
    if (disposed) return Promise.resolve()
    if (!started) {
      started = true
      dependencies.events.addEventListener(PREFERENCES_EVENT, onPreferencesChanged)
    }
    bootPromise = Promise.all([reconcilePreferences(), reconcileBrightness()]).then(() => undefined)
    return bootPromise
  }

  const mirrorDisplayBrightness = (value: number) => {
    if (!Number.isInteger(value) || value < 0 || value > 100 || disposed) return
    void postBrightness(value)
  }

  const dispose = () => {
    disposed = true
    dependencies.events.removeEventListener(PREFERENCES_EVENT, onPreferencesChanged)
    if (preferenceTimer !== null) dependencies.clearTimer(preferenceTimer)
    preferenceTimer = null
    pendingPreferences = null
    preferenceRequest?.abort()
    brightnessRequest?.abort()
  }

  return { boot, mirrorDisplayBrightness, dispose }
}

let browserMirror: ReturnType<typeof createPreferencesMirror> | null = null

function getBrowserMirror() {
  browserMirror ??= createPreferencesMirror({
    storage: window.localStorage,
    fetch: (input, init) => fetch(input, init),
    now: () => new Date(),
    apiBase: getDecaidEndpoints().apiBase,
    events: window,
    applyPreferences: applyBestpressoPreferences,
    setTimer: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimer: (timer) => window.clearTimeout(timer),
    warn: (message, error) => console.warn(message, error),
  })
  return browserMirror
}

/** Starts asynchronous reconciliation and subscribes to future preference changes. */
export function bootPreferencesMirror() {
  void getBrowserMirror().boot()
}

/** Mirrors a successfully persisted local brightness choice without delaying the display policy. */
export function mirrorDisplayBrightness(value: number) {
  getBrowserMirror().mirrorDisplayBrightness(value)
}

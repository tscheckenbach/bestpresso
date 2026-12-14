import { useEffect, useState } from 'react'
import { DEFAULT_GRINDER_OFFSET, normalizeGrinderOffset } from '../../domain/grinder.ts'
import type { TemperatureUnit } from '../../domain/temperature'
import { isLanguage, resolveLanguage, setActiveLanguage, type LanguagePreference } from '../../i18n/index.ts'
import type { ChartMode } from '../brew/brewingControlChart.ts'
import type { ClockFormat } from '../sleep/deviceTime'
import { DEFAULT_SCREENSAVER_BRIGHTNESS, LEGACY_SCREENSAVER_BRIGHTNESS } from './displayBrightnessDefaults.ts'

export type ChartLineWeight = 'fine' | 'standard' | 'bold'

export interface BestpressoPreferences {
  theme: 'dark' | 'light'
  completionSoundEnabled: boolean
  animationsEnabled: boolean
  waterWarningLevelMl: number
  waterCriticalLevelMl: number
  chartLineWeight: ChartLineWeight
  temperatureUnit: TemperatureUnit
  clockFormat: ClockFormat
  screensaverBrightness: number
  screensaverScreenOffDelaySeconds: number
  language: LanguagePreference
  brewingChartMode: ChartMode
  /** EG-1: Weber value from burr lock = ring value + this offset. */
  grinderOffset: number
}

export const BESTPRESSO_PREFERENCES_KEY = 'bestpresso.preferences.v1'
const preferenceEvent = 'bestpresso:preferences-changed'

export const DEFAULT_BESTPRESSO_PREFERENCES: BestpressoPreferences = {
  theme: 'dark',
  completionSoundEnabled: true,
  // Tablet fork: the WebView 91 device runs without the home animations (measured in de.7-de.13).
  animationsEnabled: false,
  waterWarningLevelMl: 426,
  waterCriticalLevelMl: 300,
  chartLineWeight: 'fine',
  temperatureUnit: 'C',
  clockFormat: 'device',
  screensaverBrightness: DEFAULT_SCREENSAVER_BRIGHTNESS,
  screensaverScreenOffDelaySeconds: 0,
  language: 'auto',
  brewingChartMode: 'simple',
  grinderOffset: DEFAULT_GRINDER_OFFSET,
}

const finiteRange = (value: unknown, fallback: number) => {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? Math.round(Math.max(0, Math.min(2_000, number))) : fallback
}

export function normalizeBestpressoPreferences(value: unknown): BestpressoPreferences {
  const candidate = value && typeof value === 'object' ? value as Partial<BestpressoPreferences> : {}
  const critical = finiteRange(candidate.waterCriticalLevelMl, DEFAULT_BESTPRESSO_PREFERENCES.waterCriticalLevelMl)
  const warning = Math.max(critical + 1, finiteRange(candidate.waterWarningLevelMl, DEFAULT_BESTPRESSO_PREFERENCES.waterWarningLevelMl))
  const chartLineWeight = candidate.chartLineWeight === 'standard' || candidate.chartLineWeight === 'bold'
    ? candidate.chartLineWeight
    : 'fine'
  const temperatureUnit = candidate.temperatureUnit === 'F' ? 'F' : 'C'
  return {
    // Light is opt-in: neither device appearance nor old/missing settings enable it.
    theme: candidate.theme === 'light' ? 'light' : 'dark',
    completionSoundEnabled: candidate.completionSoundEnabled !== false,
    animationsEnabled: candidate.animationsEnabled === true,
    screensaverBrightness: typeof candidate.screensaverBrightness === 'number' && Number.isFinite(candidate.screensaverBrightness)
      ? Math.round(Math.max(0, Math.min(100, candidate.screensaverBrightness)))
      : DEFAULT_BESTPRESSO_PREFERENCES.screensaverBrightness,
    screensaverScreenOffDelaySeconds: typeof candidate.screensaverScreenOffDelaySeconds === 'number' && Number.isFinite(candidate.screensaverScreenOffDelaySeconds)
      ? Math.round(Math.max(0, Math.min(3_600, candidate.screensaverScreenOffDelaySeconds)))
      : DEFAULT_BESTPRESSO_PREFERENCES.screensaverScreenOffDelaySeconds,
    waterWarningLevelMl: Math.min(2_000, warning),
    waterCriticalLevelMl: Math.min(1_999, critical),
    chartLineWeight,
    temperatureUnit,
    clockFormat: candidate.clockFormat === '12h' || candidate.clockFormat === '24h' ? candidate.clockFormat : 'device',
    language: isLanguage(candidate.language) ? candidate.language : 'auto',
    brewingChartMode: candidate.brewingChartMode === 'pro' ? 'pro' : 'simple',
    grinderOffset: normalizeGrinderOffset(candidate.grinderOffset),
  }
}

export function readBestpressoPreferences() {
  if (typeof window === 'undefined') return DEFAULT_BESTPRESSO_PREFERENCES
  try {
    const stored = window.localStorage.getItem(BESTPRESSO_PREFERENCES_KEY)
    return normalizeBestpressoPreferences(stored ? JSON.parse(stored) : undefined)
  } catch {
    return DEFAULT_BESTPRESSO_PREFERENCES
  }
}

const BRIGHTNESS_MIGRATION_KEY = 'bestpresso.brightness-migration.v1'

/** Runs once per origin: a stored screensaver brightness of 7 % is the old default, not a choice. */
export function migrateLegacyScreensaverBrightness(source?: Pick<Storage, 'getItem' | 'setItem'>) {
  try {
    const storage = source ?? window.localStorage
    if (storage.getItem(BRIGHTNESS_MIGRATION_KEY) !== null) return
    const stored = storage.getItem(BESTPRESSO_PREFERENCES_KEY)
    const parsed = stored ? JSON.parse(stored) : null
    if (parsed && typeof parsed === 'object' && parsed.screensaverBrightness === LEGACY_SCREENSAVER_BRIGHTNESS) {
      storage.setItem(BESTPRESSO_PREFERENCES_KEY, JSON.stringify({ ...parsed, screensaverBrightness: DEFAULT_SCREENSAVER_BRIGHTNESS }))
    }
    storage.setItem(BRIGHTNESS_MIGRATION_KEY, '1')
  } catch {
    // Storage unavailable or unreadable: keep the stored value, retry on the next start.
  }
}

export function applyBestpressoPreferences(preferences = readBestpressoPreferences()) {
  setActiveLanguage(resolveLanguage(preferences.language))
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.chartLineWeight = preferences.chartLineWeight
    document.documentElement.dataset.theme = preferences.theme
    document.documentElement.dataset.animations = preferences.animationsEnabled ? 'on' : 'off'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', preferences.theme === 'light' ? '#f4f5ef' : '#171717')
  }
  return preferences
}

export function writeBestpressoPreferences(patch: Partial<BestpressoPreferences>) {
  const next = normalizeBestpressoPreferences({ ...readBestpressoPreferences(), ...patch })
  try {
    window.localStorage.setItem(BESTPRESSO_PREFERENCES_KEY, JSON.stringify(next))
  } catch {
    // The current session can still use the selection when storage is unavailable.
  }
  applyBestpressoPreferences(next)
  window.dispatchEvent(new CustomEvent(preferenceEvent, { detail: next }))
  return next
}

export function useBestpressoPreferences() {
  const [preferences, setPreferences] = useState(readBestpressoPreferences)
  useEffect(() => {
    const onPreference = (event: Event) => setPreferences((event as CustomEvent<BestpressoPreferences>).detail ?? readBestpressoPreferences())
    const onStorage = (event: StorageEvent) => {
      if (event.key === BESTPRESSO_PREFERENCES_KEY || event.key === null) setPreferences(applyBestpressoPreferences())
    }
    window.addEventListener(preferenceEvent, onPreference)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(preferenceEvent, onPreference)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return {
    preferences,
    updatePreferences: writeBestpressoPreferences,
    resetPreferences: () => writeBestpressoPreferences(DEFAULT_BESTPRESSO_PREFERENCES),
  }
}

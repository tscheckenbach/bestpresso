import type { DecaidProfileStep } from '../api/decaid/types.ts'
import type { StageAdvanceEvidence, StageReasonAnalysis } from '../features/brew/stageMoveOn.ts'

export type MachineReadiness = 'ready' | 'heating' | 'notHeating' | 'thirsty' | 'sleeping' | 'disconnected'
export type DataConnection = 'connecting' | 'connected' | 'fixture' | 'disconnected'
export type UtilityId = 'water' | 'steam' | 'scale' | 'tank'
export type ScaleConnectionStatus = 'connected' | 'disconnected' | 'searching'
export type EditableMachineSetting = 'hotWaterVolume' | 'hotWaterTemperature' | 'hotWaterDuration' | 'steamTemperature' | 'steamDuration' | 'steamFlow'
export type EditableProfileSetting = 'temperature' | 'grindSetting' | 'dose' | 'targetYield'
export type PreviousShotStatus = 'loading' | 'loaded' | 'empty' | 'error' | 'fixture'
export const WATER_TANK_CAPACITY_ML = 1207
export const WATER_TANK_SENSOR_FULL_MM = 43
export const WATER_TANK_LOW_LEVEL_ML = 300
export const WATER_TANK_WARNING_LEVEL_ML = 426

export interface WaterWarningThresholds { warningLevelMl: number; criticalLevelMl: number }

/**
 * Whole-percent reading for the reservoir meter's CSS height. Decaid pushes the water level
 * several times a second with jittering fractional digits (72.7849% -> 72.7925%); feeding that
 * straight into `--reservoir-level` restarts the `.reservoir-meter__level` height transition on
 * every message. Rounding to a whole percent means near-identical readings produce the exact
 * same style value, so the transition only fires on a real, visible change.
 */
export function reservoirLevelPercent(rawPercent: number): number {
  if (!Number.isFinite(rawPercent)) return 0
  return Math.max(0, Math.min(100, Math.round(rawPercent)))
}

export function waterTankLevelState(volumeMl: number, machineNeedsWater = false, thresholds: WaterWarningThresholds = { warningLevelMl: WATER_TANK_WARNING_LEVEL_ML, criticalLevelMl: WATER_TANK_LOW_LEVEL_ML }) {
  if (machineNeedsWater || volumeMl <= thresholds.criticalLevelMl) return 'needsWater'
  if (volumeMl <= thresholds.warningLevelMl) return 'warning'
  return 'normal'
}

export interface ScaleConnection {
  status: ScaleConnectionStatus
  id?: string
  name?: string
}

export interface AvailableScale {
  id: string
  name: string
}

export interface DisplayMetric {
  label: string
  value: string
  unit?: string
  subtext?: string
  subtextVariant?: 'plain' | 'pill'
  highlight?: boolean
}

/** Stable metric identities; the visible label comes from the catalog (`common.metric.<id>`). */
export type UtilityMetricId = 'volume' | 'temperature' | 'maxDuration' | 'current' | 'target' | 'duration' | 'flow' | 'weight'

export interface UtilityMetric {
  id: UtilityMetricId
  value: string
  unit?: string
  highlight?: boolean
}

export interface MachineUtility {
  id: UtilityId
  metrics: UtilityMetric[]
  enabled?: boolean
  alert?: boolean
  warning?: boolean
  levelPercent?: number
}

export interface ProfileTargetPoint {
  elapsedMs: number
  pressure?: number
  flow?: number
  temperature?: number
}

export interface BrewProfile {
  id: string
  source?: 'Created' | 'Imported' | 'Built-in' | 'Saved'
  createdAt?: string
  author?: string
  name: string
  category?: string
  version?: string
  beverageType?: string
  description?: string
  temperature: string
  grindSetting: string
  dose: string
  targetYield: string
  targetPoints?: ProfileTargetPoint[]
  stepNames?: string[]
  profileSteps?: DecaidProfileStep[]
}

export interface PreviousShot {
  profileNameFallback?: 'previousPull' | 'espresso' | 'cleaning'
  profileSteps?: DecaidProfileStep[]
  telemetryStartedAt?: number
  stageEvidence?: StageAdvanceEvidence[]
  stageReasons?: StageReasonAnalysis
  stopReason?: string
  id?: string
  profileName: string
  beverageType?: string
  timestamp?: string
  totalYield: string
  totalTime: string
  targetYield?: number
  tdsPercent?: number
  eyPercent?: number
  points?: LiveShotPoint[]
}

export interface BrewingScreenModel {
  readiness: MachineReadiness
  activeProfileId?: string
  utilities: MachineUtility[]
  profiles: BrewProfile[]
  previousShot: PreviousShot | null
}

export interface SettingFeedback {
  status: 'saving' | 'saved' | 'error'
  message: string
}

export interface LiveShotPoint {
  stageNameFallback?: 'stageNumber' | 'preinfusion' | 'cooling' | 'extraction'
  elapsedMs: number
  pressure?: number
  flow?: number
  targetPressure?: number
  targetFlow?: number
  temperature?: number
  weight?: number
  weightFlow?: number
  stageIndex?: number
  stageName?: string
}

export interface LiveBrewState {
  profileNameFallback?: PreviousShot['profileNameFallback']
  profileSteps?: DecaidProfileStep[]
  telemetryStartedAt?: number
  stageEvidence?: StageAdvanceEvidence[]
  stopReason?: string
  /** Decaid id of this pull once it is confirmed persisted (matched to this session, never an older shot). */
  shotId?: string
  /** True from a successful espresso end until the persisted shot is found (or the lookup gives up). */
  shotIdPending?: boolean
  active: boolean
  visible: boolean
  /** A completed espresso result that only the allowed user actions may replace. */
  heldByUser: boolean
  startedAt?: number
  kind?: 'espresso' | 'cleaning'
  profileName?: string
  targetYield?: number
  tdsPercent?: number
  eyPercent?: number
  scaleWeight?: number
  /** Whether this completed pull still had a scale when its result was captured. */
  scaleConnectedAtCompletion?: boolean
  elapsedMs: number
  points: LiveShotPoint[]
}

export type UtilityOperationKind = 'hotWater' | 'steam' | 'flush'

export interface LiveUtilityOperation {
  kind: UtilityOperationKind
  elapsedMs: number
  flow: number
  temperature?: number
  targetTemperature?: number
  volumeMl: number
  scaleConnected?: boolean
  weightGrams?: number
  targetDuration?: number
  targetVolume?: number
}

export function liveHotWaterMeasurement(operation: Pick<LiveUtilityOperation, 'scaleConnected' | 'weightGrams' | 'volumeMl' | 'targetVolume'>) {
  return operation.scaleConnected
    ? { label: 'Weight', value: operation.weightGrams, target: operation.targetVolume, unit: 'g' }
    : { label: 'Volume', value: operation.volumeMl, target: operation.targetVolume, unit: 'ml' }
}

export function scaleConnectionIsActive(deviceListConnected: boolean, liveStreamConnected: boolean) {
  return deviceListConnected || liveStreamConnected
}

export function liveScaleDisplayWeight(weight: unknown) {
  return typeof weight === 'number' && Number.isFinite(weight) ? weight : undefined
}

export function scaleWeightCanTare(weight: unknown) {
  const displayWeight = liveScaleDisplayWeight(weight)
  return displayWeight !== undefined && Math.abs(displayWeight) >= 0.05
}

export function normalizedLiveScaleWeight(weight: unknown) {
  const displayWeight = liveScaleDisplayWeight(weight)
  return displayWeight === undefined ? undefined : Math.max(0, displayWeight)
}

export function liveShotYield(scaleWeight: unknown, points: Pick<LiveShotPoint, 'weight'>[]) {
  const streamedWeight = normalizedLiveScaleWeight(scaleWeight)
  let sampledWeight: number | undefined
  for (let index = points.length - 1; index >= 0; index -= 1) {
    sampledWeight = normalizedLiveScaleWeight(points[index].weight)
    if (sampledWeight !== undefined) break
  }
  if (streamedWeight === undefined) return sampledWeight
  if (sampledWeight === undefined) return streamedWeight
  // The header receives raw scale packets more frequently than stage cards.
  // Do not let a later downward-drifting packet undercut the shot-timeline
  // reading already shown on the active stage.
  return Math.max(streamedWeight, sampledWeight)
}

export function liveShotFlowRate(points: Pick<LiveShotPoint, 'weightFlow'>[]) {
  for (let index = points.length - 1; index >= 0; index -= 1) {
    const flowRate = points[index].weightFlow
    if (typeof flowRate === 'number' && Number.isFinite(flowRate)) return Math.max(0, flowRate)
  }
  return undefined
}

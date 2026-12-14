// Wizard state model + reducer for "New Coffee" (spec §4.1). Pure, no React: `NewCoffeeWizard.tsx` drives
// this with `useReducer`. The same shape is what gets mirrored to Decaid KV `store/kaffee/wizard` (resume
// on reopen), via `serializeWizardState` / `parseWizardState`.
import type { Taste } from '../../domain/newCoffeeFormula.ts'

export const WIZARD_STEPS = ['bean', 'omni', 'base', 'start', 'measure', 'correction', 'save'] as const
export type WizardStepId = typeof WIZARD_STEPS[number]

export type BeanKind = 'blend' | 'singleOrigin'

/** Processing codes from the kaffee metadata contract (Bean.extras.kaffee.aufbereitung). */
export const PROCESSING_CODES = ['washed', 'natural', 'honey', 'semiWashed', 'anaerobic', 'mixed'] as const
export type ProcessingCode = typeof PROCESSING_CODES[number] | ''

/** Roast-grade codes from the kaffee metadata contract (Bean.extras.kaffee.roestgrad). */
export const ROAST_GRADE_CODES = ['light', 'mediumLight', 'medium', 'mediumDark', 'dark'] as const
export type RoastGradeCode = typeof ROAST_GRADE_CODES[number] | ''

export interface BeanDraft {
  roaster: string
  name: string
  kind: BeanKind
  country: string
  region: string
  processing: ProcessingCode
  roastGrade: RoastGradeCode
  roastDate: string
  roastDateUnknown: boolean
}

export interface OmniDraft {
  agtronBean?: number
  agtronGround?: number
}

export interface BaseDraft {
  profileId?: string
  dose: number
  targetYield: number
  frozen: boolean
}

export interface MeasurementDraft {
  shotId?: string
  timeSeconds?: number
  plateauFlow?: number
  /** Dose actually weighed for the loaded shot; EY falls back to `base.dose` when Decaid omits it. */
  doseGrams?: number
  yieldGrams?: number
  choked: boolean
  tds?: number
  ey?: number
  tastes: Taste[]
  saved: boolean
  /** The pulled shot's own `workflow.context.grinderSetting`, parsed to a ring number - the true
   * correction basis (device test finding 8), which may differ from what the wizard itself last applied. */
  shotGrinderRing?: number
  /** The pulled shot's own timestamp, to warn when it predates this assistant run. */
  shotTimestamp?: string
  /** The profile title the pulled shot actually ran with, to warn on a mismatch with the base profile. */
  shotProfileTitle?: string
}

export interface SavedEntities {
  beanId?: string
  batchId?: string
  grinderId?: string
  grinderModel?: string
}

export interface SaveDraft {
  newProfileName: string
  favoriteSlot?: number
  savedProfileId?: string
  /** Editable in step 7, prefilled from step 3/the base profile (device test finding 1c): undefined means
   * "still the default", not "zero" - the wizard computes the actual default at render/save time. */
  targetYield?: number
  temperature?: number
}

export interface WizardState {
  step: WizardStepId
  bean: BeanDraft
  omni: OmniDraft
  base: BaseDraft
  entities: SavedEntities
  /** Weber value from burr lock last written to the workflow via an explicit "Uebernehmen" press. */
  appliedWeber?: number
  measurement: MeasurementDraft
  correctionRounds: number
  save: SaveDraft
}

export const initialBeanDraft: BeanDraft = { roaster: '', name: '', kind: 'singleOrigin', country: '', region: '', processing: '', roastGrade: '', roastDate: '', roastDateUnknown: false }
export const initialOmniDraft: OmniDraft = {}
export const initialBaseDraft: BaseDraft = { dose: 18, targetYield: 36, frozen: false }
export const initialMeasurementDraft: MeasurementDraft = { choked: false, tastes: [], saved: false }
export const initialSaveDraft: SaveDraft = { newProfileName: '' }

export const initialWizardState: WizardState = {
  step: 'bean',
  bean: initialBeanDraft,
  omni: initialOmniDraft,
  base: initialBaseDraft,
  entities: {},
  measurement: initialMeasurementDraft,
  correctionRounds: 0,
  save: initialSaveDraft,
}

export type WizardAction =
  | { type: 'setStep'; step: WizardStepId }
  | { type: 'patchBean'; patch: Partial<BeanDraft> }
  | { type: 'patchOmni'; patch: Partial<OmniDraft> }
  | { type: 'patchBase'; patch: Partial<BaseDraft> }
  | { type: 'setEntities'; patch: Partial<SavedEntities> }
  | { type: 'setAppliedWeber'; weber: number }
  | { type: 'patchMeasurement'; patch: Partial<MeasurementDraft> }
  | { type: 'toggleTaste'; taste: Taste }
  | { type: 'recordCorrectionRound' }
  | { type: 'patchSave'; patch: Partial<SaveDraft> }
  | { type: 'restore'; state: WizardState }
  | { type: 'reset' }

export function newCoffeeReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'setStep': return { ...state, step: action.step }
    case 'patchBean': return { ...state, bean: { ...state.bean, ...action.patch } }
    case 'patchOmni': return { ...state, omni: { ...state.omni, ...action.patch } }
    case 'patchBase': return { ...state, base: { ...state.base, ...action.patch } }
    case 'setEntities': return { ...state, entities: { ...state.entities, ...action.patch } }
    case 'setAppliedWeber': return { ...state, appliedWeber: action.weber }
    case 'patchMeasurement': return { ...state, measurement: { ...state.measurement, ...action.patch } }
    // Recomputed from the reducer's own accumulated state, not a value read out of the component's
    // render closure: two toggles dispatched before React re-renders (e.g. two quick taps, or an
    // automated click helper firing back-to-back) must not both start from the same stale array and
    // have the second overwrite the first (device test finding 9).
    case 'toggleTaste': {
      const tastes = state.measurement.tastes.includes(action.taste)
        ? state.measurement.tastes.filter((candidate) => candidate !== action.taste)
        : [...state.measurement.tastes, action.taste]
      return { ...state, measurement: { ...state.measurement, tastes } }
    }
    case 'recordCorrectionRound': return { ...state, correctionRounds: state.correctionRounds + 1, measurement: initialMeasurementDraft, step: 'measure' }
    case 'patchSave': return { ...state, save: { ...state.save, ...action.patch } }
    case 'restore': return action.state
    case 'reset': return initialWizardState
    default: return state
  }
}

const WIZARD_STATE_SCHEMA_VERSION = 1

/** JSON body for `POST /api/v1/store/kaffee/wizard`. */
export function serializeWizardState(state: WizardState) {
  return { schemaVersion: WIZARD_STATE_SCHEMA_VERSION, ...state }
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object'

/** Defensive parse of the KV mirror: any shape mismatch (older schema, corrupt write) restarts fresh. */
export function parseWizardState(raw: unknown): WizardState | undefined {
  if (!isRecord(raw) || raw.schemaVersion !== WIZARD_STATE_SCHEMA_VERSION) return undefined
  if (!WIZARD_STEPS.includes(raw.step as WizardStepId)) return undefined
  if (!isRecord(raw.bean) || !isRecord(raw.omni) || !isRecord(raw.base) || !isRecord(raw.entities) || !isRecord(raw.measurement) || !isRecord(raw.save)) return undefined
  return {
    step: raw.step as WizardStepId,
    bean: { ...initialBeanDraft, ...raw.bean },
    omni: { ...initialOmniDraft, ...raw.omni },
    base: { ...initialBaseDraft, ...raw.base },
    entities: { ...raw.entities },
    // Only set the key when it is a real number — an explicit `appliedWeber: undefined` key would
    // break `deepEqual` against a state that never had the key at all (e.g. the initial state).
    ...(typeof raw.appliedWeber === 'number' ? { appliedWeber: raw.appliedWeber } : {}),
    measurement: { ...initialMeasurementDraft, ...raw.measurement, tastes: Array.isArray((raw.measurement as { tastes?: unknown }).tastes) ? (raw.measurement as { tastes: Taste[] }).tastes : [] },
    correctionRounds: typeof raw.correctionRounds === 'number' ? raw.correctionRounds : 0,
    save: { ...initialSaveDraft, ...raw.save },
  }
}

/** Roast-age input for `startEstimate`/`correctionStep`: null when the roast date is unknown or unset. */
export function roastAgeInputFromBean(bean: Pick<BeanDraft, 'roastDate' | 'roastDateUnknown'>) {
  return bean.roastDateUnknown || !bean.roastDate ? null : bean.roastDate
}

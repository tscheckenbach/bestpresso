// "Neue Sorte" triage formula (spec docs/superpowers/specs/2026-09-18-neue-sorte-design.md §4.4).
// Pure functions, all grind values in EG-1 ticks (Striche, 0.1 = 5 µm) on the Weber-from-burr-lock
// scale. Positive ticks = coarser. Factors come from Decaid KV `store/kaffee/triage` (mirrored from
// the VM table `kaffee.triage_parameter`), falling back to the seed values below.
import { ticksToValue, valueToTicks } from './grinder.ts'

export interface TriageFactors {
  /** b in Δs = ln(Q_target / Q_actual) / b, per tick. */
  logFlowPerTick: number
  /** Cap for one flow correction step, ticks. */
  maxCorrectionTicks: number
  /** Fixed coarser jump when the puck choked (plateau flow below chokeFlow), ticks. */
  chokedJumpTicks: number
  /** Below this plateau flow (ml/s) the log model is not used. */
  chokeFlow: number
  /** Ticks per Agtron point (ground, SCA) above the reference; negative = lighter goes finer. */
  agtronPerPoint: number
  /** Ticks per gram of dose above the reference dose. */
  dosePerGram: number
  /** Roast age < 7 days, ticks. */
  ageFreshUnder7Days: number
  /** Ticks per week of roast age beyond 21 days. */
  agePerWeekAfter21Days: number
  /** Beans ground frozen, ticks. */
  frozen: number
  /** Target plateau flow, ml/s (Tobs sets it after the next Go Nuts shot; 1.0 until then). */
  targetFlow: number
  /** Extraction yield window, %. */
  eyLow: number
  eyHigh: number
  /** Ticks for one taste step (sour -> finer, bitter -> coarser). */
  tasteStepTicks: number
  /** Median residual (hit - prediction) learned nightly on the VM from >= 3 finished coffees; 0 = seed. */
  learnedStartOffset: number
}

export const SEED_TRIAGE_FACTORS: TriageFactors = {
  logFlowPerTick: 0.10,
  maxCorrectionTicks: 6,
  chokedJumpTicks: 3,
  chokeFlow: 0.5,
  agtronPerPoint: -0.25,
  dosePerGram: 0.5,
  ageFreshUnder7Days: 1,
  agePerWeekAfter21Days: -0.5,
  frozen: 1,
  targetFlow: 1.0,
  eyLow: 18,
  eyHigh: 22,
  tasteStepTicks: 1,
  learnedStartOffset: 0,
}

/** Names in `kaffee.triage_parameter` (and the KV mirror) per factor. */
export const TRIAGE_PARAMETER_NAMES: Record<keyof TriageFactors, string> = {
  logFlowPerTick: 'b_log_fluss',
  maxCorrectionTicks: 'korrektur_max_striche',
  chokedJumpTicks: 'erstickt_sprung_striche',
  chokeFlow: 'erstickt_fluss',
  agtronPerPoint: 'agtron_je_punkt',
  dosePerGram: 'dosis_je_g',
  ageFreshUnder7Days: 'alter_frisch_lt7',
  agePerWeekAfter21Days: 'alter_je_woche_ab21',
  frozen: 'gefroren',
  targetFlow: 'q_ziel',
  eyLow: 'ey_min',
  eyHigh: 'ey_max',
  tasteStepTicks: 'geschmack_schritt',
  learnedStartOffset: 'start_versatz_gelernt',
}

/**
 * Accepts the plugin mirror `{name: {wert, einheit, vertrauen}}` (VM `GET /triage-parameter`),
 * a plain `{name: number}` map, or an array of `{name, wert}` rows. Unknown or invalid values
 * keep the seed.
 */
export function triageFactorsFromStore(raw: unknown): TriageFactors {
  const values = new Map<string, unknown>()
  if (Array.isArray(raw)) {
    for (const row of raw) if (row && typeof row === 'object' && 'name' in row) values.set(String((row as { name: unknown }).name), (row as { wert?: unknown }).wert)
  } else if (raw && typeof raw === 'object') {
    const source = 'parameter' in raw && raw.parameter && typeof raw.parameter === 'object' ? raw.parameter as Record<string, unknown> : raw as Record<string, unknown>
    for (const [name, entry] of Object.entries(source)) values.set(name, entry && typeof entry === 'object' && 'wert' in entry ? (entry as { wert: unknown }).wert : entry)
  }
  const factors = { ...SEED_TRIAGE_FACTORS }
  for (const key of Object.keys(TRIAGE_PARAMETER_NAMES) as (keyof TriageFactors)[]) {
    const value = values.get(TRIAGE_PARAMETER_NAMES[key])
    const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
    if (Number.isFinite(number)) factors[key] = number
  }
  if (!(factors.logFlowPerTick > 0)) factors.logFlowPerTick = SEED_TRIAGE_FACTORS.logFlowPerTick
  if (!(factors.targetFlow > 0)) factors.targetFlow = SEED_TRIAGE_FACTORS.targetFlow
  if (factors.eyLow > factors.eyHigh) [factors.eyLow, factors.eyHigh] = [SEED_TRIAGE_FACTORS.eyLow, SEED_TRIAGE_FACTORS.eyHigh]
  return factors
}

export interface TriageReference {
  /** Weber value from burr lock that hit the target for the reference coffee. */
  weber: number
  /** Ground Agtron (SCA), sample ground at ring 0.8. */
  agtronGround: number
  dose: number
  targetYield: number
  profileName: string
}

/** Go Nuts on Extractamundo Dos!, 18 -> 36 g, ring 1.0 = Weber 6.0, Omni ground 88.55 (18.09.2026). */
export const GO_NUTS_REFERENCE: TriageReference = {
  weber: 6.0,
  agtronGround: 88.55,
  dose: 18,
  targetYield: 36,
  profileName: 'Extractamundo Dos!',
}

export type StartTermId = 'reference' | 'agtron' | 'age' | 'dose' | 'frozen' | 'learned'

export interface StartTerm {
  id: StartTermId
  /** Contribution in ticks (unrounded). */
  ticks: number
  /** True when the input was missing and the term therefore counts 0. */
  unknown?: boolean
}

export interface StartInput {
  /** Omni ground Agtron (SCA, sample at ring 0.8); undefined = not measured. */
  agtronGround?: number
  /** Days since roast; undefined/null = unknown (term 0). */
  roastAgeDays?: number | null
  dose: number
  frozen?: boolean
}

export interface StartEstimate {
  /** Rounded Weber value from burr lock. */
  weber: number
  /** Whole ticks from burr lock. */
  ticks: number
  terms: StartTerm[]
}

export function ageTicks(roastAgeDays: number | null | undefined, factors: TriageFactors = SEED_TRIAGE_FACTORS) {
  if (roastAgeDays === null || roastAgeDays === undefined || !Number.isFinite(roastAgeDays) || roastAgeDays < 0) return undefined
  if (roastAgeDays < 7) return factors.ageFreshUnder7Days
  if (roastAgeDays <= 21) return 0
  return factors.agePerWeekAfter21Days * (roastAgeDays - 21) / 7
}

export function startEstimate(input: StartInput, factors: TriageFactors = SEED_TRIAGE_FACTORS, reference: TriageReference = GO_NUTS_REFERENCE): StartEstimate {
  const agtronKnown = typeof input.agtronGround === 'number' && Number.isFinite(input.agtronGround)
  const age = ageTicks(input.roastAgeDays, factors)
  const dose = Number.isFinite(input.dose) ? input.dose : reference.dose
  const terms: StartTerm[] = [
    { id: 'reference', ticks: valueToTicks(reference.weber) },
    agtronKnown
      ? { id: 'agtron', ticks: factors.agtronPerPoint * (input.agtronGround! - reference.agtronGround) }
      : { id: 'agtron', ticks: 0, unknown: true },
    age === undefined ? { id: 'age', ticks: 0, unknown: true } : { id: 'age', ticks: age },
    { id: 'dose', ticks: factors.dosePerGram * (dose - reference.dose) },
    { id: 'frozen', ticks: input.frozen ? factors.frozen : 0 },
    { id: 'learned', ticks: factors.learnedStartOffset },
  ]
  const ticks = Math.round(terms.reduce((sum, term) => sum + term.ticks, 0))
  return { weber: ticksToValue(ticks), ticks, terms }
}

export type Taste = 'sour' | 'bitter' | 'separated' | 'round' | 'thin' | 'full' | 'nutty' | 'fruity'

export interface CorrectionInput {
  /** Weber value used for the measured shot. */
  weber: number
  /** Plateau flow of that shot, ml/s; undefined = unknown. */
  plateauFlow?: number
  /** The shot was aborted / choked regardless of the measured flow. */
  choked?: boolean
  ey?: number
  tastes?: readonly Taste[]
}

export type CorrectionReason = 'choked' | 'flow' | 'flowCapped' | 'tasteSour' | 'tasteBitter' | 'onTarget' | 'noFlow'

export interface Correction {
  deltaTicks: number
  weber: number
  reason: CorrectionReason
  /** Unrounded log-model ticks when the flow rule applied. */
  rawTicks?: number
}

const sign = (value: number) => value > 0 ? 1 : value < 0 ? -1 : 0

/**
 * One correction step. Flow first (log model, capped; fixed coarser jump when choked).
 * Only when the flow is on target (|Δs| < 1 tick) does taste decide, gated by the EY window:
 * sour + EY below window (or unknown) -> 1 tick finer, bitter + EY above window (or unknown) -> 1 tick coarser.
 */
export function correctionStep(input: CorrectionInput, factors: TriageFactors = SEED_TRIAGE_FACTORS): Correction {
  const baseTicks = valueToTicks(input.weber)
  const result = (deltaTicks: number, reason: CorrectionReason, rawTicks?: number): Correction => ({ deltaTicks, weber: ticksToValue(baseTicks + deltaTicks), reason, ...(rawTicks === undefined ? {} : { rawTicks }) })
  const flow = input.plateauFlow
  if (input.choked || (typeof flow === 'number' && Number.isFinite(flow) && flow < factors.chokeFlow)) return result(factors.chokedJumpTicks, 'choked')
  if (typeof flow !== 'number' || !Number.isFinite(flow) || flow <= 0) return result(0, 'noFlow')
  const rawTicks = Math.log(factors.targetFlow / flow) / factors.logFlowPerTick
  const rounded = Math.round(rawTicks)
  if (rounded !== 0) {
    const capped = Math.abs(rounded) > factors.maxCorrectionTicks ? sign(rounded) * factors.maxCorrectionTicks : rounded
    return result(capped, capped === rounded ? 'flow' : 'flowCapped', rawTicks)
  }
  const tastes = input.tastes ?? []
  const eyKnown = typeof input.ey === 'number' && Number.isFinite(input.ey)
  const sour = tastes.includes('sour')
  const bitter = tastes.includes('bitter')
  if (sour && !bitter && (!eyKnown || input.ey! < factors.eyLow)) return result(-factors.tasteStepTicks, 'tasteSour', rawTicks)
  if (bitter && !sour && (!eyKnown || input.ey! > factors.eyHigh)) return result(factors.tasteStepTicks, 'tasteBitter', rawTicks)
  return result(0, 'onTarget', rawTicks)
}

export interface FlowSample {
  pressure: number
  flow: number
}

/** Mean flow over samples with pressure >= 90 % of the plateau (max) pressure, from the first time that is reached. */
export function plateauFlow(samples: readonly FlowSample[], threshold = 0.9) {
  const valid = samples.filter((sample) => Number.isFinite(sample.pressure) && Number.isFinite(sample.flow))
  const peak = valid.reduce((max, sample) => Math.max(max, sample.pressure), 0)
  if (!(peak > 0)) return undefined
  const first = valid.findIndex((sample) => sample.pressure >= threshold * peak)
  const plateau = valid.slice(first).filter((sample) => sample.pressure >= threshold * peak)
  if (!plateau.length) return undefined
  return plateau.reduce((sum, sample) => sum + sample.flow, 0) / plateau.length
}

/** Extraction yield in % from TDS in %, beverage weight and dose in g. */
export function extractionYield(tds: number, beverageWeight: number, dose: number) {
  if (!(tds >= 0) || !(beverageWeight > 0) || !(dose > 0)) return undefined
  return Math.round(tds * beverageWeight / dose * 100) / 100
}

/** Days between an ISO roast date and a reference date (both local calendar days). */
export function roastAgeDays(roastDate: string | undefined | null, now: Date = new Date()) {
  if (!roastDate) return undefined
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(roastDate)
  if (!match) return undefined
  const roast = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((today - roast) / 86_400_000)
  return days >= 0 ? days : undefined
}

/**
 * Ticks as the VM contract counts them (`mahlgrad_striche`, `vorhersage_striche`): on the RING scale,
 * number * 10 + tick ("1.0" -> 10, "0.8" -> 8). Weber values must be converted with the offset first.
 */
export const ringTicks = (ring: number) => valueToTicks(ring)

// Bean/batch payload builders for step 1 (bean) and step 2 (Omni) of the "New Coffee" wizard.
// Native Decaid fields (rest_v1.yml) carry roaster/name/country/region/processing/roastLevel, as the
// original wizard spec requires. Additionally, everything the VM-mirror plugin will later read gets a
// mirrored `extras.kaffee` block with the exact German field names from the kaffee metadata contract
// (see coordinator note 2026-09-18) — additive only, native fields stay authoritative for this skin.
import type { BeanDraft, OmniDraft, ProcessingCode, RoastGradeCode } from './newCoffeeState.ts'
import type { Bean, BeanBatch } from './newCoffeeTypes.ts'

export const beanDraftIsComplete = (bean: BeanDraft) => bean.roaster.trim().length > 0 && bean.name.trim().length > 0

const PROCESSING_NATIVE_LABEL: Record<Exclude<ProcessingCode, ''>, string> = {
  washed: 'washed', natural: 'natural', honey: 'honey', semiWashed: 'semi-washed', anaerobic: 'anaerobic', mixed: 'mixed',
}
const PROCESSING_KAFFEE_CODE: Record<Exclude<ProcessingCode, ''>, string> = {
  washed: 'washed', natural: 'natural', honey: 'honey', semiWashed: 'semi_washed', anaerobic: 'anaerob', mixed: 'gemischt',
}
const ROAST_GRADE_NATIVE_LABEL: Record<Exclude<RoastGradeCode, ''>, string> = {
  light: 'light', mediumLight: 'medium-light', medium: 'medium', mediumDark: 'medium-dark', dark: 'dark',
}
const ROAST_GRADE_KAFFEE_CODE: Record<Exclude<RoastGradeCode, ''>, string> = {
  light: 'hell', mediumLight: 'mittelhell', medium: 'mittel', mediumDark: 'mitteldunkel', dark: 'dunkel',
}

export function beanCreatePayload(bean: BeanDraft): Partial<Bean> {
  const origin = [bean.country.trim(), bean.region.trim()].filter(Boolean)
  return {
    roaster: bean.roaster.trim(),
    name: bean.name.trim(),
    country: bean.country.trim() || null,
    region: bean.region.trim() || null,
    processing: bean.processing ? PROCESSING_NATIVE_LABEL[bean.processing] : null,
    extras: {
      kaffee: {
        art: bean.kind === 'blend' ? 'blend' : 'single_origin',
        herkunft: origin,
        ...(bean.processing ? { aufbereitung: PROCESSING_KAFFEE_CODE[bean.processing] } : {}),
        ...(bean.roastGrade ? { roestgrad: ROAST_GRADE_KAFFEE_CODE[bean.roastGrade] } : {}),
      },
    },
  }
}

export function batchCreatePayload(bean: BeanDraft): Partial<BeanBatch> {
  return {
    roastDate: bean.roastDateUnknown || !bean.roastDate ? null : `${bean.roastDate}T00:00:00Z`,
    roastLevel: bean.roastGrade ? ROAST_GRADE_NATIVE_LABEL[bean.roastGrade] : null,
    frozen: false,
  }
}

/** Merges the Omni readings into whatever `extras` the batch already carries (created moments earlier). */
export function batchOmniExtras(existingExtras: Record<string, unknown> | null | undefined, omni: OmniDraft): Record<string, unknown> {
  const existingKaffee = existingExtras && typeof existingExtras.kaffee === 'object' && existingExtras.kaffee ? existingExtras.kaffee as Record<string, unknown> : {}
  const kaffee: Record<string, unknown> = { ...existingKaffee, agtron_skala: 'SCA' }
  if (typeof omni.agtronBean === 'number' && Number.isFinite(omni.agtronBean)) kaffee.agtron_bohne = omni.agtronBean
  if (typeof omni.agtronGround === 'number' && Number.isFinite(omni.agtronGround)) kaffee.agtron_pulver = omni.agtronGround
  return { ...(existingExtras ?? {}), kaffee }
}

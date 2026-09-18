// EG-1 grinder bootstrap (spec §4.1 step 4): create the Decaid `Grinder` entity once, so the wizard
// can link shots and workflow context to it. Pure payload/lookup helpers; the actual GET/POST calls
// live in `newCoffeeApi.ts` (see `ensureEg1Grinder` in `newCoffeeOrchestrator.ts`).
import type { Grinder } from './newCoffeeTypes.ts'

export const EG1_MODEL = 'Weber EG-1 v3'
export const EG1_MOTOR_RPM = 760
export const EG1_BURRS = 'Core'
export const EG1_SETTING_SMALL_STEP = 0.1
export const EG1_SETTING_BIG_STEP = 1.0

export const isEg1Grinder = (grinder: Grinder) => typeof grinder.model === 'string' && grinder.model.toLowerCase().includes('eg-1')

export const findEg1Grinder = (grinders: readonly Grinder[]) => grinders.find(isEg1Grinder)

/** Ring-scale ticks per whole dial number (kaffee metadata contract: `striche_pro_zahl`). */
export const EG1_TICKS_PER_NUMBER = 10
/** Microns per ring tick (domain/grinder.ts `MICRONS_PER_TICK`, mirrored so the plugin needs no lookup). */
export const EG1_MICRONS_PER_TICK = 5

/** Payload for `POST /api/v1/grinders`. `offset` is the current Weber-from-lock offset (domain/grinder.ts). */
export function eg1GrinderPayload(offset: number): Partial<Grinder> {
  return {
    model: EG1_MODEL,
    burrs: EG1_BURRS,
    notes: `${EG1_BURRS}-Scheiben, ${EG1_MOTOR_RPM} U/min, Versatz ${offset}`,
    settingType: 'numeric',
    settingSmallStep: EG1_SETTING_SMALL_STEP,
    settingBigStep: EG1_SETTING_BIG_STEP,
    extras: {
      motorRpm: EG1_MOTOR_RPM,
      weberOffset: offset,
      kaffee: {
        name: 'EG-1',
        modell: 'Weber EG-1',
        version: 'v3',
        scheiben: EG1_BURRS,
        um_pro_strich: EG1_MICRONS_PER_TICK,
        striche_pro_zahl: EG1_TICKS_PER_NUMBER,
        nullpunkt_notiz: `Burr-Lock bei Ring -5,0; Weber = Ring + Versatz (${offset})`,
        notiz: `${EG1_MOTOR_RPM} U/min`,
      },
    },
  }
}

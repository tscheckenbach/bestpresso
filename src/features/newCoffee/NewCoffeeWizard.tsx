// Guided "New Coffee" wizard (spec docs/superpowers/specs/2026-09-18-neue-sorte-design.md §4.1).
// Thin screen: all Decaid I/O lives in newCoffeeOrchestrator.ts, all formula/grind math in
// domain/newCoffeeFormula.ts + domain/grinder.ts, all payload shaping in the other newCoffee* modules.
// This component only holds UI state (which step, transient loading/error) and wires button presses to
// the orchestrator — no Decaid write ever fires outside an explicit onClick handler.
import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { subscribe } from '../../api/decaid/socket.ts'
import { getProfileById } from './newCoffeeApi.ts'
import { neueSorte } from '../kaffeeKachel/kaffeeSyncApi.ts'
import type { DecaidProfileRecord, ShotRecord, ShotStateEvent } from '../../api/decaid/types.ts'
import type { BrewProfile } from '../../domain/brewing.ts'
import { DEFAULT_GRINDER_OFFSET, formatGrinderSetting, ringToWeber, weberToRing } from '../../domain/grinder.ts'
import {
  correctionStep, GO_NUTS_REFERENCE, plateauFlow, roastAgeDays, SEED_TRIAGE_FACTORS,
  startEstimate, type Correction, type StartEstimate, type StartTermId, type Taste, type TriageFactors,
} from '../../domain/newCoffeeFormula.ts'
import { grinderReadout } from '../brew/grinderReadout.ts'
import { BrewingChartResult } from '../brew/BrewingChartResult.tsx'
import { useBestpressoPreferences } from '../settings/bestpressoPreferences.ts'
import { formatDecimal, localizeDecimalText, t, type MessageKey } from '../../i18n/index.ts'
import {
  applyGrindToWorkflow, discardWizardResumeState, ensureEg1Grinder, loadLatestShotMeasurement, loadShotMeasurement,
  loadTriageFactors, loadWizardResumeState, measureTds, saveBeanAndBatch, saveMeasurementToShot, saveNewProfile,
  saveOmniToBatch, saveWizardResumeState,
} from './newCoffeeOrchestrator.ts'
import { translateWizardErrorMessage } from './newCoffeeError.ts'
import { correctionReasoningText, formatStartTermValue } from './newCoffeeReasoning.ts'
import { suggestedBaseProfile } from './newCoffeeWorkflow.ts'
import { PROCESSING_CODES, ROAST_GRADE_CODES, WIZARD_STEPS, initialWizardState, newCoffeeReducer, roastAgeInputFromBean, type BeanDraft, type ProcessingCode, type RoastGradeCode, type WizardState } from './newCoffeeState.ts'
import { beanDraftIsComplete } from './newCoffeeBean.ts'
import {
  beverageWeightFromShot, doseWeightFromShot, flowSamplesFromShot, kaffeeRingTicks, shotDurationSeconds, shotGrinderRing, shotGrinderRingMismatch,
  shotIdFromStateEvent, shotIsBeforeStart, shotRanDifferentProfile,
} from './newCoffeeShot.ts'
import { measurementChartPoint, measurementExtractionYield } from './newCoffeeMeasurement.ts'
import type { Grinder } from './newCoffeeTypes.ts'
import './newCoffeeWizard.css'

// `t()`'s generic signature infers whether a call needs `params` from the *literal* key type; with a
// `MessageKey`-typed variable (from a Record lookup or a template key) it can't narrow, so it demands
// params unconditionally. This file only ever looks up plain, param-less keys that way (see
// SettingsScreen.tsx for the same wrapper and the same reasoning).
const translateKey = (key: MessageKey): string => (t as (key: MessageKey, params?: Record<string, string | number>) => string)(key)

const TASTE_OPTIONS: readonly Taste[] = ['sour', 'bitter', 'separated', 'round', 'thin', 'full', 'nutty', 'fruity']
const PROCESSING_KEY: Record<Exclude<ProcessingCode, ''>, MessageKey> = {
  washed: 'newCoffee.bean.processing.washed', natural: 'newCoffee.bean.processing.natural', honey: 'newCoffee.bean.processing.honey',
  semiWashed: 'newCoffee.bean.processing.semiWashed', anaerobic: 'newCoffee.bean.processing.anaerobic', mixed: 'newCoffee.bean.processing.mixed',
}
const ROAST_GRADE_KEY: Record<Exclude<RoastGradeCode, ''>, MessageKey> = {
  light: 'newCoffee.bean.roastGrade.light', mediumLight: 'newCoffee.bean.roastGrade.mediumLight', medium: 'newCoffee.bean.roastGrade.medium',
  mediumDark: 'newCoffee.bean.roastGrade.mediumDark', dark: 'newCoffee.bean.roastGrade.dark',
}
// One entry per `StartTermId`: the compiler forces a new line here the day the formula gains a term
// (e.g. 'learned'), so nothing can silently fall back to "unknown, 0" in the UI.
const START_TERM_KEY: Record<StartTermId, MessageKey> = {
  reference: 'newCoffee.start.term.reference', agtron: 'newCoffee.start.term.agtron', age: 'newCoffee.start.term.age',
  dose: 'newCoffee.start.term.dose', frozen: 'newCoffee.start.term.frozen',
  learned: 'newCoffee.start.term.learned',
}
const TASTE_KEY: Record<Taste, MessageKey> = {
  sour: 'newCoffee.measure.taste.sour', bitter: 'newCoffee.measure.taste.bitter', separated: 'newCoffee.measure.taste.separated',
  round: 'newCoffee.measure.taste.round', thin: 'newCoffee.measure.taste.thin', full: 'newCoffee.measure.taste.full',
  nutty: 'newCoffee.measure.taste.nutty', fruity: 'newCoffee.measure.taste.fruity',
}

interface NewCoffeeWizardProps {
  allProfiles: BrewProfile[]
  favoriteProfileSlots: Array<string | null>
  onSetFavoriteSlot: (profileId: string, slot: number) => Promise<boolean>
  onClose: () => void
}

export function NewCoffeeWizard({ allProfiles, favoriteProfileSlots, onSetFavoriteSlot, onClose }: NewCoffeeWizardProps) {
  const { preferences } = useBestpressoPreferences()
  const offset = preferences.grinderOffset ?? DEFAULT_GRINDER_OFFSET
  const [state, dispatch] = useReducer(newCoffeeReducer, initialWizardState)
  const [boot, setBoot] = useState<'loading' | 'resume' | 'ready'>('loading')
  const resumeCandidate = useRef<WizardState | undefined>(undefined)
  const [factors, setFactors] = useState<TriageFactors>(SEED_TRIAGE_FACTORS)
  const [factorsSource, setFactorsSource] = useState<'seed' | 'kv'>('seed')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [baseRecord, setBaseRecord] = useState<DecaidProfileRecord | undefined>()
  const [grinder, setGrinder] = useState<Grinder | undefined>()
  const [savedProfile, setSavedProfile] = useState<DecaidProfileRecord | undefined>()

  // Boot: load a possible resume state and the triage factors, once.
  useEffect(() => {
    let alive = true
    void Promise.all([loadWizardResumeState(), loadTriageFactors()]).then(([resume, loadedFactors]) => {
      if (!alive) return
      setFactors(loadedFactors.factors)
      setFactorsSource(loadedFactors.source)
      if (resume) { resumeCandidate.current = resume; setBoot('resume') } else setBoot('ready')
    })
    return () => { alive = false }
  }, [])

  // Mirror the wizard state to Decaid KV `store/kaffee/wizard` once booted, so a reopen can resume.
  // Debounced >= 1s of inactivity (device test finding 6): every keystroke used to fire its own POST
  // (14 writes for one bean form), instead of one write once the person pauses or moves on.
  const kvSaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const kvSavePending = useRef<WizardState | undefined>(undefined)
  // Once the wizard is finished or discarded the KV entry is deleted; no pending or later debounced
  // save may write it back (device test: the "saved" state re-created store/kaffee/wizard after DELETE).
  const kvStopped = useRef(false)
  const stopKvMirror = () => {
    kvStopped.current = true
    if (kvSaveTimer.current !== undefined) clearTimeout(kvSaveTimer.current)
    kvSaveTimer.current = undefined
    kvSavePending.current = undefined
  }
  useEffect(() => {
    if (boot !== 'ready' || kvStopped.current) return
    kvSavePending.current = state
    if (kvSaveTimer.current !== undefined) clearTimeout(kvSaveTimer.current)
    kvSaveTimer.current = setTimeout(() => {
      kvSaveTimer.current = undefined
      kvSavePending.current = undefined
      void saveWizardResumeState(state).catch(() => undefined)
    }, 1000)
  }, [state, boot])
  // Flush a still-pending debounced save on unmount (closing the wizard right after the last edit,
  // inside the 1s window, must not lose it).
  useEffect(() => () => {
    if (!kvStopped.current && kvSaveTimer.current !== undefined && kvSavePending.current) void saveWizardResumeState(kvSavePending.current).catch(() => undefined)
  }, [])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await action()
    } catch (caught) {
      setError(translateWizardErrorMessage(caught instanceof Error ? caught.message : String(caught)))
    } finally {
      setBusy(false)
    }
  }

  const closeAndKeep = () => onClose()
  const closeAndDiscard = () => { stopKvMirror(); void discardWizardResumeState().catch(() => undefined); onClose() }

  // -- Step 1/2: bean + Omni -----------------------------------------------------------------------
  const goToOmni = () => run(async () => {
    if (state.entities.beanId && state.entities.batchId) { dispatch({ type: 'setStep', step: 'omni' }); return }
    const { beanId, batchId } = await saveBeanAndBatch(state.bean)
    dispatch({ type: 'setEntities', patch: { beanId, batchId } })
    dispatch({ type: 'setStep', step: 'omni' })
  })
  const goToBase = () => run(async () => {
    if (state.entities.batchId) await saveOmniToBatch(state.entities.batchId, state.omni, undefined)
    dispatch({ type: 'setStep', step: 'base' })
  })

  // -- Step 3: base profile --------------------------------------------------------------------------
  const suggestedProfile = suggestedBaseProfile(allProfiles)
  // Preselect it once the wizard is ready to use (spec: still changeable, and never overrides a resumed
  // in-progress choice - this only fires while base.profileId is still empty) (device test finding 7).
  useEffect(() => {
    if (boot !== 'ready' || state.base.profileId) return
    if (suggestedProfile?.id) dispatch({ type: 'patchBase', patch: { profileId: suggestedProfile.id } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boot, allProfiles])
  const goToStart = () => run(async () => {
    if (!state.base.profileId) throw new Error(t('newCoffee.error.profileRequired'))
    const record = await getProfileById(state.base.profileId)
    setBaseRecord(record)
    const ensured = await ensureEg1Grinder(offset)
    setGrinder(ensured.grinder)
    dispatch({ type: 'setEntities', patch: { grinderId: ensured.grinder.id, grinderModel: ensured.grinder.model } })
    dispatch({ type: 'setStep', step: 'start' })
  })

  // -- Step 4: start value -----------------------------------------------------------------------------
  const estimate: StartEstimate | undefined = useMemo(() => {
    if (state.step !== 'start' && state.step !== 'measure') return undefined
    return startEstimate({ agtronGround: state.omni.agtronGround, roastAgeDays: roastAgeDays(roastAgeInputFromBean(state.bean) ?? undefined), dose: state.base.dose, frozen: state.base.frozen }, factors, GO_NUTS_REFERENCE)
  }, [state.step, state.omni.agtronGround, state.bean, state.base.dose, state.base.frozen, factors])

  const applyStart = () => run(async () => {
    if (!baseRecord || !estimate) return
    const ring = weberToRing(estimate.weber, offset)
    await applyGrindToWorkflow(baseRecord, {
      ring, dose: state.base.dose, targetYield: state.base.targetYield,
      grinderId: state.entities.grinderId, grinderModel: state.entities.grinderModel, beanBatchId: state.entities.batchId,
      coffeeName: state.bean.name, coffeeRoaster: state.bean.roaster,
    })
    dispatch({ type: 'setAppliedWeber', weber: estimate.weber })
  })

  // -- Step 5: measurement -------------------------------------------------------------------------
  // Assistant-start timestamp, captured once, so a stale shot pulled from before this run started can
  // be flagged in step 5 (device test finding 8).
  const wizardStartedAt = useRef(new Date().toISOString())
  const applyShotToDraft = (shot: ShotRecord) => {
    const flow = plateauFlow(flowSamplesFromShot(shot))
    dispatch({
      type: 'patchMeasurement',
      patch: {
        shotId: shot.id, plateauFlow: flow, timeSeconds: shotDurationSeconds(shot), doseGrams: doseWeightFromShot(shot), yieldGrams: beverageWeightFromShot(shot), saved: false,
        shotGrinderRing: shotGrinderRing(shot), shotTimestamp: shot.timestamp, shotProfileTitle: shot.workflow?.profile?.title,
      },
    })
  }
  const loadLatest = () => run(async () => {
    const shot = await loadLatestShotMeasurement()
    if (shot) applyShotToDraft(shot)
  })
  useEffect(() => {
    if (state.step !== 'measure') return
    const subscription = subscribe<ShotStateEvent>('/machine/shotState', (event) => {
      const shotId = shotIdFromStateEvent(event)
      if (!shotId) return
      void loadShotMeasurement(shotId).then(applyShotToDraft).catch(() => undefined)
    }, () => undefined)
    return () => subscription.close()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.step])

  useEffect(() => {
    const ey = measurementExtractionYield(state.measurement, { doseG: state.base.dose, beverageG: state.base.targetYield })
    dispatch({ type: 'patchMeasurement', patch: { ey } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.measurement.tds, state.measurement.doseGrams, state.measurement.yieldGrams, state.base.dose, state.base.targetYield])

  const measureTdsNow = () => run(async () => {
    const tds = await measureTds()
    dispatch({ type: 'patchMeasurement', patch: { tds } })
  })
  // Dispatched as its own action (not computed here from `state.measurement.tastes`) so the reducer
  // always toggles against the current accumulated state, never a stale render-time snapshot (finding 9).
  const toggleTaste = (taste: Taste) => dispatch({ type: 'toggleTaste', taste })
  const predictedRingTicks = state.appliedWeber !== undefined ? kaffeeRingTicks(weberToRing(state.appliedWeber, offset)) : undefined

  // The pulled shot's own ring (device test finding 8) is the true correction basis - it can differ from
  // what the wizard itself last applied (a ruler nudge between "Uebernehmen" and pulling the shot, or an
  // old/foreign shot picked up by mistake), and step 6 must correct from reality, not from memory.
  const shotRing = state.measurement.shotGrinderRing
  const appliedRing = state.appliedWeber !== undefined ? weberToRing(state.appliedWeber, offset) : undefined
  const shotRingMismatch = shotGrinderRingMismatch(shotRing, appliedRing)
  const shotStale = shotIsBeforeStart(state.measurement.shotTimestamp, wizardStartedAt.current)
  const shotProfileMismatch = shotRanDifferentProfile(state.measurement.shotProfileTitle, baseRecord?.profile?.title)
  const correctionBaseWeber = shotRing !== undefined ? ringToWeber(shotRing, offset) : state.appliedWeber
  const measureWarnings = useMemo(() => {
    const warnings: string[] = []
    if (!state.measurement.shotId) return warnings
    if (shotRingMismatch) warnings.push(t('newCoffee.measure.grinderMismatch', { actual: localizeDecimalText(formatGrinderSetting(shotRing!)), applied: localizeDecimalText(formatGrinderSetting(appliedRing!)) }))
    if (shotStale) warnings.push(t('newCoffee.measure.shotStale'))
    if (shotProfileMismatch) warnings.push(t('newCoffee.measure.shotProfileMismatch', { name: state.measurement.shotProfileTitle ?? '' }))
    return warnings
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.measurement.shotId, shotRingMismatch, shotStale, shotProfileMismatch, shotRing, appliedRing, state.measurement.shotProfileTitle])
  const saveMeasurement = () => run(async () => {
    if (!state.measurement.shotId) return
    await saveMeasurementToShot(state.measurement.shotId, {
      drinkTds: state.measurement.tds, drinkEy: state.measurement.ey, tastes: state.measurement.tastes,
      rolle: state.correctionRounds > 0 ? 'korrektur' : 'start', predictedTicks: predictedRingTicks,
      plateauFlow: state.measurement.plateauFlow, frozen: state.base.frozen,
      grinderSettingFallback: state.appliedWeber !== undefined ? formatGrinderSetting(weberToRing(state.appliedWeber, offset)) : undefined,
    })
    dispatch({ type: 'patchMeasurement', patch: { saved: true } })
    dispatch({ type: 'setStep', step: 'correction' })
  })

  // -- Step 6: correction -----------------------------------------------------------------------------
  const correction: Correction | undefined = useMemo(() => {
    if (state.step !== 'correction' || correctionBaseWeber === undefined) return undefined
    return correctionStep({ weber: correctionBaseWeber, plateauFlow: state.measurement.plateauFlow, choked: state.measurement.choked, ey: state.measurement.ey, tastes: state.measurement.tastes }, factors)
  }, [state.step, correctionBaseWeber, state.measurement.plateauFlow, state.measurement.choked, state.measurement.ey, state.measurement.tastes, factors])

  const anotherShot = () => run(async () => {
    if (!baseRecord || !correction) return
    await applyGrindToWorkflow(baseRecord, {
      ring: weberToRing(correction.weber, offset), dose: state.base.dose, targetYield: state.base.targetYield,
      grinderId: state.entities.grinderId, grinderModel: state.entities.grinderModel, beanBatchId: state.entities.batchId,
      coffeeName: state.bean.name, coffeeRoaster: state.bean.roaster,
    })
    dispatch({ type: 'setAppliedWeber', weber: correction.weber })
    dispatch({ type: 'recordCorrectionRound' })
  })

  // -- Step 7: save -------------------------------------------------------------------------------
  const finalWeber = state.appliedWeber
  const saveName = state.save.newProfileName || state.bean.name
  // Editable in step 7, prefilled from step 3/the base profile (device test finding 1c) - changing
  // either is the way out of a duplicate-content save, since Decaid hashes a profile's execution fields,
  // and an unchanged copy of the base profile (same target/temperature) hashes to the SAME id.
  const defaultSaveTemperature = (() => {
    const stepTemperature = Number(baseRecord?.profile?.steps?.[0]?.temperature)
    return Number.isFinite(stepTemperature) ? stepTemperature : 92
  })()
  const saveTargetYield = state.save.targetYield ?? state.base.targetYield
  const saveTemperature = state.save.temperature ?? defaultSaveTemperature
  const saveAsProfile = () => run(async () => {
    if (!baseRecord || finalWeber === undefined) return
    if (!saveName.trim()) throw new Error(t('newCoffee.error.saveNameRequired'))
    const ring = weberToRing(finalWeber, offset)
    const result = await saveNewProfile(baseRecord, saveName, { ring, dose: state.base.dose, targetYield: saveTargetYield, temperature: saveTemperature })
    // Decaid's content-hash dedup returned an EXISTING profile instead of minting a new one (finding 1b):
    // no workflow write, no favourite write, no success message - the step stays open so Tobs can change
    // the target yield/temperature above and save again.
    if (!result.created) throw new Error(t('newCoffee.save.duplicate', { name: result.record.profile?.title ?? saveName }))
    const created = result.record
    await applyGrindToWorkflow(created, {
      ring, dose: state.base.dose, targetYield: saveTargetYield,
      grinderId: state.entities.grinderId, grinderModel: state.entities.grinderModel, beanBatchId: state.entities.batchId,
      coffeeName: state.bean.name, coffeeRoaster: state.bean.roaster,
    })
    if (state.entities.beanId && created.id && created.profile) {
      // Notify once after both writes; plugin failures must not delay completing the wizard.
      void Promise.resolve().then(() => neueSorte({
        decaid_bean_id: state.entities.beanId!,
        profil_titel: created.profile!.title!,
        decaid_profil_id: created.id!,
        eltern_profil_id: baseRecord.id,
        dosis_g: state.base.dose,
        ertrag_g: saveTargetYield,
        profil_vorher: baseRecord.profile,
        profil_nachher: created.profile!,
      })).then((result) => {
        if (!result.ok) console.warn('kaffee-sync neue-sorte failed', result.fehler)
      }).catch((error: unknown) => console.warn('kaffee-sync neue-sorte failed', error))
    } else {
      console.warn('kaffee-sync neue-sorte skipped: missing bean or profile data')
    }
    dispatch({ type: 'patchSave', patch: { savedProfileId: created.id } })
    setSavedProfile(created)
    stopKvMirror()
    void discardWizardResumeState().catch(() => undefined)
    if (created.id && state.save.favoriteSlot !== undefined) {
      const ok = await onSetFavoriteSlot(created.id, state.save.favoriteSlot)
      if (!ok) setError(t('newCoffee.error.favoriteSlotFailed'))
    }
  })

  if (boot === 'loading') return <div className="nc-theme" />
  if (boot === 'resume') return <div className="nc-theme">
    <div className="nc-resume-overlay">
      <div className="nc-resume-card">
        <h2>{t('newCoffee.resume.title')}</h2>
        <p>{t('newCoffee.resume.body')}</p>
        <div className="nc-resume-actions">
          <button className="nc-button" type="button" onClick={() => { void discardWizardResumeState().catch(() => undefined); setBoot('ready') }}>{t('newCoffee.resume.discard')}</button>
          <button className="nc-button nc-button--primary" type="button" onClick={() => { dispatch({ type: 'restore', state: resumeCandidate.current! }); setBoot('ready') }}>{t('newCoffee.resume.continue')}</button>
        </div>
      </div>
    </div>
  </div>

  const stepIndex = WIZARD_STEPS.indexOf(state.step)

  return <div className="nc-theme">
    <header className="nc-header">
      <h1>{t('newCoffee.title')}</h1>
      <div className="nc-header-meta">
        <span className="nc-factor-badge">{t(factorsSource === 'kv' ? 'newCoffee.factors.kv' : 'newCoffee.factors.seed')}</span>
        <button className="nc-close" type="button" onClick={closeAndKeep}>{t('newCoffee.cancel')}</button>
      </div>
    </header>
    <nav className="nc-steps" aria-label={t('newCoffee.title')}>
      {WIZARD_STEPS.map((step, index) => <span key={step} className="nc-step-dot" data-active={step === state.step} data-done={index < stepIndex}>
        <i aria-hidden="true" />{translateKey(`newCoffee.step.${step}` as MessageKey)}
      </span>)}
    </nav>
    <div className="nc-content">
      {error && <p className="nc-error" role="alert">{t('newCoffee.error.generic', { message: error })}</p>}
      {state.step === 'bean' && <BeanStep bean={state.bean} onChange={(patch) => dispatch({ type: 'patchBean', patch })} />}
      {state.step === 'omni' && <OmniStep agtronBean={state.omni.agtronBean} agtronGround={state.omni.agtronGround} onChange={(patch) => dispatch({ type: 'patchOmni', patch })} />}
      {state.step === 'base' && <BaseStep dose={state.base.dose} targetYield={state.base.targetYield} frozen={state.base.frozen} profileId={state.base.profileId} allProfiles={allProfiles} suggestedName={suggestedProfile?.name} onChange={(patch) => dispatch({ type: 'patchBase', patch })} />}
      {state.step === 'start' && estimate && <StartStep estimate={estimate} offset={offset} grinder={grinder} applied={state.appliedWeber !== undefined} />}
      {state.step === 'measure' && <MeasureStep draft={state.measurement} onLoadLatest={() => void loadLatest()} onMeasureTds={() => void measureTdsNow()} onToggleTaste={toggleTaste} onPatch={(patch) => dispatch({ type: 'patchMeasurement', patch })} busy={busy} warnings={measureWarnings} />}
      {state.step === 'correction' && correction && <CorrectionStep correction={correction} offset={offset} plateauFlow={state.measurement.plateauFlow} ey={state.measurement.ey} factors={factors} />}
      {state.step === 'save' && <SaveStep
        name={saveName} allProfiles={allProfiles} favoriteProfileSlots={favoriteProfileSlots} favoriteSlot={state.save.favoriteSlot} savedProfile={savedProfile}
        targetYield={saveTargetYield} temperature={saveTemperature}
        onChangeName={(name) => dispatch({ type: 'patchSave', patch: { newProfileName: name } })} onSelectSlot={(slot) => dispatch({ type: 'patchSave', patch: { favoriteSlot: slot } })}
        onChangeTargetYield={(targetYield) => dispatch({ type: 'patchSave', patch: { targetYield } })} onChangeTemperature={(temperature) => dispatch({ type: 'patchSave', patch: { temperature } })}
      />}
    </div>
    <footer className="nc-footer">
      <div className="nc-footer-secondary">
        {stepIndex > 0 && !savedProfile && <button className="nc-button" type="button" disabled={busy} onClick={() => dispatch({ type: 'setStep', step: WIZARD_STEPS[stepIndex - 1] })}>{t('newCoffee.back')}</button>}
        <button className="nc-button nc-button--danger" type="button" onClick={closeAndDiscard}>{t('newCoffee.discard')}</button>
      </div>
      <div className="nc-footer-primary">
        {state.step === 'bean' && <button className="nc-button nc-button--primary" type="button" disabled={busy || !beanDraftIsComplete(state.bean)} onClick={() => void goToOmni()}>{t('newCoffee.next')}</button>}
        {state.step === 'omni' && <button className="nc-button nc-button--primary" type="button" disabled={busy} onClick={() => void goToBase()}>{t('newCoffee.next')}</button>}
        {state.step === 'base' && <button className="nc-button nc-button--primary" type="button" disabled={busy || !state.base.profileId} onClick={() => void goToStart()}>{t('newCoffee.next')}</button>}
        {state.step === 'start' && <>
          <button className="nc-button nc-button--primary" type="button" disabled={busy || !baseRecord || !grinder} onClick={() => void applyStart()}>{t('newCoffee.start.apply')}</button>
          <button className="nc-button" type="button" disabled={busy || state.appliedWeber === undefined} onClick={() => dispatch({ type: 'setStep', step: 'measure' })}>{t('newCoffee.next')}</button>
        </>}
        {state.step === 'measure' && <button className="nc-button nc-button--primary" type="button" disabled={busy || !state.measurement.shotId} onClick={() => void saveMeasurement()}>{t('newCoffee.measure.save')}</button>}
        {state.step === 'correction' && <>
          <button className="nc-button" type="button" disabled={busy} onClick={() => void anotherShot()}>{t('newCoffee.correction.another')}</button>
          <button className="nc-button nc-button--primary" type="button" disabled={busy} onClick={() => dispatch({ type: 'setStep', step: 'save' })}>{t('newCoffee.correction.done')}</button>
        </>}
        {state.step === 'save' && !savedProfile && <button className="nc-button nc-button--primary" type="button" disabled={busy || !saveName.trim()} onClick={() => void saveAsProfile()}>{t('newCoffee.save.saveProfile')}</button>}
        {state.step === 'save' && savedProfile && <button className="nc-button nc-button--primary" type="button" onClick={onClose}>{t('newCoffee.save.finish')}</button>}
      </div>
    </footer>
  </div>
}

// -- Step components (presentation only; all business logic stays in the orchestrator/domain layer) --

function BeanStep({ bean, onChange }: { bean: BeanDraft; onChange: (patch: Partial<BeanDraft>) => void }) {
  return <section className="nc-panel">
    <h2>{t('newCoffee.step.bean')}</h2>
    <div className="nc-row">
      <div className="nc-field"><label>{t('newCoffee.bean.roaster')}<input type="text" value={bean.roaster} onChange={(event) => onChange({ roaster: event.target.value })} /></label></div>
      <div className="nc-field"><label>{t('newCoffee.bean.name')}<input type="text" value={bean.name} onChange={(event) => onChange({ name: event.target.value })} /></label></div>
    </div>
    <div className="nc-field">
      <label>{t('newCoffee.bean.kind')}
        <select value={bean.kind} onChange={(event) => onChange({ kind: event.target.value as BeanDraft['kind'] })}>
          <option value="singleOrigin">{t('newCoffee.bean.kind.singleOrigin')}</option>
          <option value="blend">{t('newCoffee.bean.kind.blend')}</option>
        </select>
      </label>
    </div>
    <div className="nc-row">
      <div className="nc-field"><label>{t('newCoffee.bean.country')}<input type="text" value={bean.country} onChange={(event) => onChange({ country: event.target.value })} /></label></div>
      <div className="nc-field"><label>{t('newCoffee.bean.region')}<input type="text" value={bean.region} onChange={(event) => onChange({ region: event.target.value })} /></label></div>
    </div>
    <div className="nc-row">
      <div className="nc-field">
        <label>{t('newCoffee.bean.processing')}
          <select value={bean.processing} onChange={(event) => onChange({ processing: event.target.value as ProcessingCode })}>
            <option value="">{t('newCoffee.bean.processing.unset')}</option>
            {PROCESSING_CODES.map((code) => <option key={code} value={code}>{translateKey(PROCESSING_KEY[code])}</option>)}
          </select>
        </label>
      </div>
      <div className="nc-field">
        <label>{t('newCoffee.bean.roastGrade')}
          <select value={bean.roastGrade} onChange={(event) => onChange({ roastGrade: event.target.value as RoastGradeCode })}>
            <option value="">{t('newCoffee.bean.roastGrade.unset')}</option>
            {ROAST_GRADE_CODES.map((code) => <option key={code} value={code}>{translateKey(ROAST_GRADE_KEY[code])}</option>)}
          </select>
        </label>
      </div>
    </div>
    <div className="nc-row">
      <div className="nc-field"><label>{t('newCoffee.bean.roastDate')}<input type="date" value={bean.roastDate} disabled={bean.roastDateUnknown} onChange={(event) => onChange({ roastDate: event.target.value })} /></label></div>
      <label className="nc-checkbox"><input type="checkbox" checked={bean.roastDateUnknown} onChange={(event) => onChange({ roastDateUnknown: event.target.checked })} />{t('newCoffee.bean.roastDateUnknown')}</label>
    </div>
  </section>
}

function OmniStep({ agtronBean, agtronGround, onChange }: { agtronBean?: number; agtronGround?: number; onChange: (patch: { agtronBean?: number; agtronGround?: number }) => void }) {
  return <section className="nc-panel">
    <h2>{t('newCoffee.step.omni')}</h2>
    <p className="nc-hint">{t('newCoffee.omni.hint')}</p>
    <div className="nc-row">
      <div className="nc-field"><label>{t('newCoffee.omni.agtronBean')}<input type="number" step="0.01" value={agtronBean ?? ''} onChange={(event) => onChange({ agtronBean: event.target.value === '' ? undefined : Number(event.target.value) })} /></label></div>
      <div className="nc-field"><label>{t('newCoffee.omni.agtronGround')}<input type="number" step="0.01" value={agtronGround ?? ''} onChange={(event) => onChange({ agtronGround: event.target.value === '' ? undefined : Number(event.target.value) })} /></label></div>
    </div>
  </section>
}

function BaseStep({ dose, targetYield, frozen, profileId, allProfiles, suggestedName, onChange }: {
  dose: number; targetYield: number; frozen: boolean; profileId?: string; allProfiles: BrewProfile[]; suggestedName?: string
  onChange: (patch: { profileId?: string; dose?: number; targetYield?: number; frozen?: boolean }) => void
}) {
  return <section className="nc-panel">
    <h2>{t('newCoffee.step.base')}</h2>
    <div className="nc-field">
      <label>{t('newCoffee.base.profile')}{suggestedName && ` — ${t('newCoffee.base.profileSuggested', { name: suggestedName })}`}
        <select value={profileId ?? ''} onChange={(event) => onChange({ profileId: event.target.value || undefined })}>
          <option value="">{t('newCoffee.base.profilePlaceholder')}</option>
          {allProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
        </select>
      </label>
    </div>
    <div className="nc-row">
      <div className="nc-field"><label>{t('newCoffee.base.dose')}<input type="number" step="0.1" value={dose} onChange={(event) => onChange({ dose: Number(event.target.value) })} /></label></div>
      <div className="nc-field"><label>{t('newCoffee.base.targetYield')}<input type="number" step="0.1" value={targetYield} onChange={(event) => onChange({ targetYield: Number(event.target.value) })} /></label></div>
    </div>
    <label className="nc-checkbox"><input type="checkbox" checked={frozen} onChange={(event) => onChange({ frozen: event.target.checked })} />{t('newCoffee.base.frozen')}</label>
  </section>
}

function StartStep({ estimate, offset, grinder, applied }: { estimate: StartEstimate; offset: number; grinder?: Grinder; applied: boolean }) {
  const ring = weberToRing(estimate.weber, offset)
  const readout = grinderReadout(formatGrinderSetting(ring), offset)
  return <section className="nc-panel">
    <h2>{t('newCoffee.step.start')}</h2>
    <div className="nc-readout"><strong>{localizeDecimalText(readout.value)}</strong>{readout.subtext && <small>{readout.subtext}</small>}</div>
    <p className="nc-hint">{grinder ? t('newCoffee.start.grinder.found') : ''}</p>
    <ul className="nc-terms">
      {estimate.terms.map((term) => <li key={term.id} data-unknown={term.unknown === true}>
        {translateKey(START_TERM_KEY[term.id])}: {formatStartTermValue(term)}
      </li>)}
    </ul>
    {applied && <p className="nc-hint">{t('newCoffee.start.applied')}</p>}
  </section>
}

function MeasureStep({ draft, onLoadLatest, onMeasureTds, onToggleTaste, onPatch, busy, warnings }: {
  draft: WizardState['measurement']
  onLoadLatest: () => void; onMeasureTds: () => void; onToggleTaste: (taste: Taste) => void
  onPatch: (patch: Partial<WizardState['measurement']>) => void; busy: boolean; warnings: readonly string[]
}) {
  const chartPoint = measurementChartPoint(draft)
  return <section className="nc-panel">
    <h2>{t('newCoffee.step.measure')}</h2>
    <button className="nc-button" type="button" disabled={busy} onClick={onLoadLatest}>{t('newCoffee.measure.loadLatest')}</button>
    {!draft.shotId && <p className="nc-hint">{t('newCoffee.measure.waiting')}</p>}
    {draft.shotId && <div className="nc-metric-grid">
      <div><label>{t('newCoffee.measure.time')}</label><strong>{draft.timeSeconds !== undefined ? `${formatDecimal(draft.timeSeconds, 1)} s` : '—'}</strong></div>
      <div><label>{t('newCoffee.measure.plateauFlow')}</label><strong>{draft.plateauFlow !== undefined ? `${formatDecimal(draft.plateauFlow, 2)} ml/s` : '—'}</strong></div>
      <div><label>{t('newCoffee.measure.yield')}</label><strong>{draft.yieldGrams !== undefined ? `${formatDecimal(draft.yieldGrams, 1)} g` : '—'}</strong></div>
    </div>}
    {/* Real ring the pulled shot ran with vs. this wizard's own applied value, staleness, foreign profile
        (device test finding 8): shown right below the metrics, before the measured numbers are entered. */}
    {warnings.map((message, index) => <p key={index} className="nc-hint" role="status">{message}</p>)}
    <label className="nc-checkbox"><input type="checkbox" checked={draft.choked} onChange={(event) => onPatch({ choked: event.target.checked })} />{t('newCoffee.measure.choked')}</label>
    <div className="nc-row">
      <div className="nc-field">
        <label>{t('newCoffee.measure.tds')}
          <input type="number" step="0.01" value={draft.tds ?? ''} onChange={(event) => onPatch({ tds: event.target.value === '' ? undefined : Number(event.target.value) })} />
        </label>
      </div>
      <div className="nc-field"><label>{t('newCoffee.measure.ey')}<input type="text" readOnly value={draft.ey !== undefined ? localizeDecimalText(String(draft.ey)) : '—'} /></label></div>
    </div>
    <button className="nc-button" type="button" disabled={busy} onClick={onMeasureTds}>{t('newCoffee.measure.measureTds')}</button>
    {chartPoint && <BrewingChartResult className="nc-chart-result" pointId={chartPoint.id} tds={chartPoint.tdsPercent} ey={chartPoint.eyPercent} />}
    {draft.tds !== undefined && draft.ey === undefined && <p className="nc-hint">{t('brew.bcc.state.unavailableMissingDoseYield')}</p>}
    {/* Just the section title (device test finding 11): the dose shown here previously ("Geschmack ·
        18 g") described the dose, not the taste, and had no bearing on picking a taste. */}
    <p className="nc-hint">{t('newCoffee.measure.tasteTitle')}</p>
    <div className="nc-taste-grid">
      {TASTE_OPTIONS.map((taste) => <button key={taste} type="button" aria-pressed={draft.tastes.includes(taste)} onClick={() => onToggleTaste(taste)}>{translateKey(TASTE_KEY[taste])}</button>)}
    </div>
  </section>
}

function CorrectionStep({ correction, offset, plateauFlow: measuredFlow, ey, factors }: { correction: Correction; offset: number; plateauFlow?: number; ey?: number; factors: TriageFactors }) {
  const ring = weberToRing(correction.weber, offset)
  const readout = grinderReadout(formatGrinderSetting(ring), offset)
  return <section className="nc-panel">
    <h2>{t('newCoffee.step.correction')}</h2>
    <div className="nc-readout"><strong>{localizeDecimalText(readout.value)}</strong>{readout.subtext && <small>{readout.subtext}</small>}</div>
    <p className="nc-hint">{t('newCoffee.correction.reasoning')}: {correctionReasoningText(correction, { plateauFlow: measuredFlow, ey }, factors)}</p>
  </section>
}

function SaveStep({ name, allProfiles, favoriteProfileSlots, favoriteSlot, savedProfile, targetYield, temperature, onChangeName, onSelectSlot, onChangeTargetYield, onChangeTemperature }: {
  name: string; allProfiles: BrewProfile[]; favoriteProfileSlots: Array<string | null>; favoriteSlot?: number
  savedProfile?: DecaidProfileRecord; targetYield: number; temperature: number
  onChangeName: (name: string) => void; onSelectSlot: (slot: number) => void
  onChangeTargetYield: (targetYield: number) => void; onChangeTemperature: (temperature: number) => void
}) {
  const slotLabel = (profileId: string | null) => {
    if (!profileId) return t('newCoffee.save.favoriteSlot.none')
    const profile = allProfiles.find((candidate) => candidate.id === profileId)
    return t('newCoffee.save.favoriteSlot.occupied', { name: profile?.name ?? profileId })
  }
  return <section className="nc-panel">
    <h2>{t('newCoffee.step.save')}</h2>
    <div className="nc-field"><label>{t('newCoffee.save.name')}<input type="text" placeholder={t('newCoffee.save.namePlaceholder')} value={name} onChange={(event) => onChangeName(event.target.value)} /></label></div>
    {/* Editable, prefilled from step 3/the base profile (device test finding 1c): changing either is how
        a duplicate-content save ("Decaid hat kein eigenes Profil angelegt...") gets resolved. */}
    {!savedProfile && <div className="nc-row">
      <div className="nc-field"><label>{t('newCoffee.base.targetYield')}<input type="number" step="0.1" value={targetYield} onChange={(event) => onChangeTargetYield(Number(event.target.value))} /></label></div>
      <div className="nc-field"><label>{t('newCoffee.save.temperature')}<input type="number" step="0.5" value={temperature} onChange={(event) => onChangeTemperature(Number(event.target.value))} /></label></div>
    </div>}
    {!savedProfile && <div className="nc-field">
      <label>{t('newCoffee.save.favoriteSlot')}</label>
      <div className="nc-favorite-slots">
        {favoriteProfileSlots.map((profileId, index) => <button key={index} type="button" aria-pressed={favoriteSlot === index} onClick={() => onSelectSlot(index)}>{index + 1}. {slotLabel(profileId)}</button>)}
      </div>
    </div>}
    {savedProfile && <p className="nc-hint">{t('newCoffee.save.saved', { name: savedProfile.profile?.title ?? name })}</p>}
  </section>
}

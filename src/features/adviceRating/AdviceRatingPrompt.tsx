import { useEffect, useState } from 'react'
import { getShotHistory } from '../../api/decaid/client.ts'
import type { ShotRecord } from '../../api/decaid/types.ts'
import { activeLanguage, formatDecimal, t } from '../../i18n/index.ts'
import { determineShotIdentity, type ShotIdentity } from '../brew/brewingControlChartHistory.ts'
import { getBeanBatchById, getKaffeeStoreValue, getShotById, updateShot } from '../newCoffee/newCoffeeApi.ts'
import { adviceRatingDecision, previousSameSortShot, type AdviceChange, type AdviceRatingDecision, type StoredAdvice } from './adviceRatingOffer.ts'
import {
  buildAdviceRatingUpdate, dismissAdviceRating, isAdviceRatingDismissed, isValidNote, ratingVocabulary, skinRatingRecord,
  type RatingVocabulary,
} from './adviceRatingStore.ts'
import './adviceRating.css'

/** Earlier pulls looked at for "the previous pull of the same coffee"; Tobs pulls a handful a day. */
const HISTORY_LIMIT = 20
const SAVED_NOTICE_MS = 5000
const NOTES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const FOLLOWED_KEYS = { ja: 'adviceRating.followed.ja', nein: 'adviceRating.followed.nein', unbekannt: 'adviceRating.followed.unbekannt' } as const

type Offer = Extract<AdviceRatingDecision, { offer: true }>

type Phase =
  | { kind: 'offer' }
  | { kind: 'open'; note?: number; terms: string[]; showMore: boolean; error?: string }
  | { kind: 'saving'; note: number; terms: string[]; showMore: boolean }
  | { kind: 'saved' }
  | { kind: 'closed' }

/** Reads everything the decision needs; any failure ends as "no offer" - the live window stays as it is. */
async function loadOffer(shotId: string, signal: AbortSignal): Promise<Offer | undefined> {
  const [current, history] = await Promise.all([getShotById(shotId, signal), getShotHistory(HISTORY_LIMIT, 0)])
  const batches = new Map<string, Promise<string | undefined>>()
  const resolveBeanBatch = (batchId: string, batchSignal: AbortSignal) => {
    if (!batches.has(batchId)) batches.set(batchId, getBeanBatchById(batchId, batchSignal).then((batch) => batch.beanId, () => undefined))
    return batches.get(batchId)!
  }
  const candidates = [current, ...history.items.filter((shot) => shot.id && shot.id !== current.id)]
  const identities = new Map<ShotRecord, ShotIdentity>()
  for (const shot of candidates) identities.set(shot, await determineShotIdentity(shot, resolveBeanBatch, signal))
  const previous = previousSameSortShot(current, history.items, (shot) => identities.get(shot) ?? { kind: 'unknown', heuristic: false })
  const advice = previous?.id ? await getKaffeeStoreValue<StoredAdvice>(`rat:${previous.id}`).catch(() => undefined) : undefined
  const decision = adviceRatingDecision({ current, previous, advice, dismissed: isAdviceRatingDismissed(shotId) })
  return decision.offer ? decision : undefined
}

const weight = (value: number) => formatDecimal(value, Number.isInteger(value) ? 0 : 1)

const changeText = (change: AdviceChange) => change.control === 'mahlgrad'
  ? t('adviceRating.change.mahlgrad', { from: formatDecimal(change.from, 1), to: formatDecimal(change.to, 1) })
  : change.control === 'ertrag'
    ? t('adviceRating.change.ertrag', { from: weight(change.from), to: weight(change.to) })
    : t('adviceRating.change.dosis', { from: weight(change.from), to: weight(change.to) })

/** "Rat war: Mahlgrad um 1 Strich gröber stellen., befolgt: ja (Mahlgrad 0,9 → 1,0)" */
const adviceRatingHint = (offer: Pick<Offer, 'adviceText' | 'followed' | 'change'>) => {
  const followed = t(FOLLOWED_KEYS[offer.followed])
  return `${t('adviceRating.adviceWas', { advice: offer.adviceText })}, ${followed}${offer.change ? ` (${changeText(offer.change)})` : ''}`
}

/**
 * V5: after a correction advice for the previous pull of the same coffee, offers to rate THIS pull once
 * it has ended. Never blocks anything: a small card, "Nicht jetzt" closes it for good for this pull, and
 * nothing renders while loading or when no offer applies.
 */
export function AdviceRatingPrompt({ shotId }: { shotId: string }) {
  const [loaded, setLoaded] = useState<{ shotId: string; offer?: Offer }>()
  const [phase, setPhase] = useState<Phase>({ kind: 'offer' })
  const [vocabulary, setVocabulary] = useState<RatingVocabulary>(() => ratingVocabulary(undefined, activeLanguage() === 'de' ? 'de' : 'en'))

  useEffect(() => {
    const controller = new AbortController()
    void loadOffer(shotId, controller.signal)
      .then((offer) => { if (!controller.signal.aborted) setLoaded({ shotId, offer }) })
      .catch(() => { if (!controller.signal.aborted) setLoaded({ shotId }) })
    return () => controller.abort()
  }, [shotId])

  useEffect(() => {
    if (phase.kind !== 'saved') return
    const timer = window.setTimeout(() => setPhase({ kind: 'closed' }), SAVED_NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [phase.kind])

  const offer = loaded?.shotId === shotId ? loaded.offer : undefined
  if (!offer || phase.kind === 'closed') return null

  const open = () => {
    setPhase({ kind: 'open', terms: [], showMore: false })
    void getKaffeeStoreValue<unknown>('geschmack')
      .then((raw) => setVocabulary(ratingVocabulary(raw, activeLanguage() === 'de' ? 'de' : 'en')))
      .catch(() => undefined)
  }
  const dismiss = () => {
    dismissAdviceRating(shotId)
    setPhase({ kind: 'closed' })
  }
  const save = async (note: number, terms: string[], showMore: boolean) => {
    setPhase({ kind: 'saving', note, terms, showMore })
    try {
      const fresh = await getShotById(shotId)
      if (fresh.id !== undefined && fresh.id !== shotId) throw new Error('shot id mismatch')
      const record = skinRatingRecord({ note, terms, previousShotId: offer.previousShotId, ratId: offer.ratId, followed: offer.followed }, new Date())
      await updateShot(shotId, buildAdviceRatingUpdate(fresh, record))
      setPhase({ kind: 'saved' })
    } catch (error) {
      setPhase({ kind: 'open', note, terms, showMore, error: error instanceof Error ? error.message : String(error) })
    }
  }

  if (phase.kind === 'saved') {
    return <aside className="advice-rating advice-rating--saved" aria-label={t('adviceRating.region')}>
      <p className="advice-rating__notice" role="status">{t('adviceRating.saved')}</p>
    </aside>
  }

  if (phase.kind === 'offer') {
    return <aside className="advice-rating" aria-label={t('adviceRating.region')}>
      <div className="advice-rating__text">
        <p className="advice-rating__prompt">{t('adviceRating.prompt')}</p>
        <p className="advice-rating__hint">{adviceRatingHint(offer)}</p>
      </div>
      <div className="advice-rating__actions">
        <button type="button" className="advice-rating__button advice-rating__button--primary" onClick={open}>{t('adviceRating.rate')}</button>
        <button type="button" className="advice-rating__button" onClick={dismiss}>{t('adviceRating.dismiss')}</button>
      </div>
    </aside>
  }

  const saving = phase.kind === 'saving'
  const toggleTerm = (slug: string) => {
    if (phase.kind !== 'open') return
    setPhase({ ...phase, terms: phase.terms.includes(slug) ? phase.terms.filter((term) => term !== slug) : [...phase.terms, slug] })
  }
  const termChip = (term: { slug: string; label: string }) => <button
    key={term.slug} type="button" aria-pressed={phase.terms.includes(term.slug)} disabled={saving}
    className={`advice-rating__chip${phase.terms.includes(term.slug) ? ' advice-rating__chip--selected' : ''}`}
    onClick={() => toggleTerm(term.slug)}>{term.label}</button>

  return <div className="advice-rating-dialog" role="dialog" aria-modal="true" aria-label={t('adviceRating.region')}>
    <div className="advice-rating-dialog__panel">
      <p className="advice-rating__prompt">{t('adviceRating.prompt')}</p>
      <p className="advice-rating__hint">{adviceRatingHint(offer)}</p>
      <p className="advice-rating-dialog__label">{t('adviceRating.noteLabel')}</p>
      <div className="advice-rating-dialog__notes">
        {NOTES.map((note) => <button
          key={note} type="button" disabled={saving} aria-pressed={phase.note === note} aria-label={t('adviceRating.noteAria', { note: String(note) })}
          className={`advice-rating__note${phase.note === note ? ' advice-rating__note--selected' : ''}`}
          onClick={() => phase.kind === 'open' && setPhase({ ...phase, note, error: undefined })}>{note}</button>)}
      </div>
      <p className="advice-rating-dialog__label">{t('adviceRating.termsLabel')}</p>
      <div className="advice-rating-dialog__terms">{vocabulary.primary.map(termChip)}</div>
      {vocabulary.more.length > 0 && <button type="button" className="advice-rating__more" disabled={saving}
        onClick={() => phase.kind === 'open' && setPhase({ ...phase, showMore: !phase.showMore })}>
        {phase.showMore ? t('adviceRating.fewerTerms') : t('adviceRating.moreTerms')}
      </button>}
      {phase.showMore && <div className="advice-rating-dialog__more">
        {vocabulary.more.map((group) => <div key={group.key} className="advice-rating-dialog__group">
          <p className="advice-rating-dialog__group-label">{group.label}</p>
          <div className="advice-rating-dialog__terms">{group.terms.map(termChip)}</div>
        </div>)}
      </div>}
      {phase.kind === 'open' && phase.error && <p className="advice-rating__error" role="alert">{t('adviceRating.error', { detail: phase.error })}</p>}
      <div className="advice-rating__actions">
        <button type="button" className="advice-rating__button advice-rating__button--primary"
          disabled={saving || phase.note === undefined || !isValidNote(phase.note)}
          onClick={() => phase.note !== undefined && void save(phase.note, phase.terms, phase.showMore)}>
          {saving ? t('adviceRating.saving') : t('adviceRating.save')}
        </button>
        <button type="button" className="advice-rating__button" disabled={saving} onClick={() => setPhase({ kind: 'offer' })}>{t('adviceRating.cancel')}</button>
      </div>
    </div>
  </div>
}

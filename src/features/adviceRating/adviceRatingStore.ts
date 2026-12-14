// Storage side of the V5 rating offer. The skin has no network of its own (decision E1, 21.09.2026), so
// the rating goes where the TDS measurement already goes: onto the Decaid shot, as
// `annotations.extras.kaffee.bewertung`. The kaffee-sync plugin (from 0.4.8) sees the shot update,
// syncs the shot and forwards the rating as `POST /api/bewertung` with `quelle: "skin"`.
import type { ShotAnnotations, ShotRecord } from '../../api/decaid/types.ts'
import type { AdviceFollowed } from './adviceRatingOffer.ts'

/** Shot ids whose offer Tobs closed; one tap is final for that pull. Bounded, newest last. */
export const ADVICE_RATING_DISMISSED_KEY = 'bestpresso-advice-rating-dismissed-v1'
const DISMISSED_LIMIT = 50

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>

const defaultStorage = (): KeyValueStorage | undefined => {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

const readDismissed = (storage: KeyValueStorage | undefined): string[] => {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(ADVICE_RATING_DISMISSED_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

export function isAdviceRatingDismissed(shotId: string, storage = defaultStorage()) {
  return readDismissed(storage).includes(shotId)
}

export function dismissAdviceRating(shotId: string, storage = defaultStorage()) {
  if (!storage || !shotId) return
  const next = [...readDismissed(storage).filter((id) => id !== shotId), shotId].slice(-DISMISSED_LIMIT)
  try {
    storage.setItem(ADVICE_RATING_DISMISSED_KEY, JSON.stringify(next))
  } catch {
    // A full or blocked storage only means the offer may come back after a reload - never an error.
  }
}

/** What Tobs entered plus the context the learning run needs to pair advice and outcome. */
export interface AdviceRatingInputValue {
  note: number
  terms: readonly string[]
  previousShotId: string
  ratId?: number
  followed: AdviceFollowed
}

/** Stored form; field names follow the API (`note_1_10`, `begriffe`) so the plugin forwards them as-is. */
export interface SkinRatingRecord {
  note_1_10: number
  begriffe: string[]
  quelle: 'skin'
  am: string
  rat_bezug_id: string
  rat_id?: number
  befolgt: AdviceFollowed
}

export const isValidNote = (note: number) => Number.isInteger(note) && note >= 1 && note <= 10

export function skinRatingRecord(value: AdviceRatingInputValue, ratedAt: Date): SkinRatingRecord {
  if (!isValidNote(value.note)) throw new RangeError(`note_1_10 must be 1..10, got ${value.note}`)
  return {
    note_1_10: value.note,
    begriffe: [...new Set(value.terms)],
    quelle: 'skin',
    am: ratedAt.toISOString(),
    rat_bezug_id: value.previousShotId,
    ...(value.ratId === undefined ? {} : { rat_id: value.ratId }),
    befolgt: value.followed,
  }
}

/**
 * `PUT /api/v1/shots/{id}` body: the complete, merged annotations (nested `extras` are not guaranteed
 * to merge server-side, same reasoning as `buildLiveTdsUpdate`), with only `extras.kaffee.bewertung`
 * added. TDS, notes, enjoyment and every other kaffee field stay exactly as they were.
 */
export function buildAdviceRatingUpdate(shot: Pick<ShotRecord, 'annotations'>, record: SkinRatingRecord): { annotations: ShotAnnotations } {
  const existing = shot.annotations ?? {}
  const existingExtras = existing.extras ?? {}
  const existingKaffee = existingExtras.kaffee && typeof existingExtras.kaffee === 'object' && !Array.isArray(existingExtras.kaffee)
    ? existingExtras.kaffee as Record<string, unknown> : {}
  return {
    annotations: {
      actualDoseWeight: existing.actualDoseWeight ?? null,
      actualYield: existing.actualYield ?? null,
      drinkTds: existing.drinkTds ?? null,
      drinkEy: existing.drinkEy ?? null,
      enjoyment: existing.enjoyment ?? null,
      espressoNotes: existing.espressoNotes ?? null,
      extras: { ...existingExtras, kaffee: { ...existingKaffee, bewertung: record } },
    },
  }
}

export interface RatingTerm {
  slug: string
  label: string
}

export interface RatingTermGroup {
  key: string
  label: string
  terms: RatingTerm[]
}

export interface RatingVocabulary {
  /** The engine's own fault terms (`kategorie: fehlerbild`) - the ones that steer the advice. */
  primary: RatingTerm[]
  /** Flavour wheel, top two levels per category; shown on demand. */
  more: RatingTermGroup[]
}

/** Used while the plugin has not delivered `kaffee/geschmack` yet; slugs as in `kaffee.geschmack_vokabular`. */
const FALLBACK_PRIMARY: Record<'de' | 'en', RatingTerm[]> = {
  de: [
    { slug: 'sauer', label: 'sauer' }, { slug: 'bitter', label: 'bitter' }, { slug: 'sauer_und_bitter', label: 'sauer und bitter' },
    { slug: 'ausgewogen', label: 'ausgewogen' }, { slug: 'flach', label: 'flach' }, { slug: 'adstringierend', label: 'adstringierend' },
    { slug: 'duenn', label: 'dünn/wässrig' }, { slug: 'stark', label: 'zu stark/schwer' },
  ],
  en: [
    { slug: 'sauer', label: 'sour' }, { slug: 'bitter', label: 'bitter' }, { slug: 'sauer_und_bitter', label: 'sour and bitter' },
    { slug: 'ausgewogen', label: 'balanced' }, { slug: 'flach', label: 'flat' }, { slug: 'adstringierend', label: 'astringent' },
    { slug: 'duenn', label: 'thin/watery' }, { slug: 'stark', label: 'too strong/heavy' },
  ],
}

const FAULT_CATEGORY = 'fehlerbild'
const SLUG = /^[a-z0-9]+(?:_[a-z0-9]+)*$/

interface VocabularyEntry { slug: string; name_de: string | null; name_en: string; kategorie: string; eltern_slug: string | null; ebene: number; sortierung: number }

const vocabularyEntry = (raw: unknown): VocabularyEntry | undefined => {
  if (!raw || typeof raw !== 'object') return undefined
  const entry = raw as Record<string, unknown>
  if (typeof entry.slug !== 'string' || !SLUG.test(entry.slug) || typeof entry.name_en !== 'string' || typeof entry.kategorie !== 'string') return undefined
  if (!Number.isInteger(entry.ebene)) return undefined
  return {
    slug: entry.slug,
    name_de: typeof entry.name_de === 'string' && entry.name_de.trim() ? entry.name_de : null,
    name_en: entry.name_en,
    kategorie: entry.kategorie,
    eltern_slug: typeof entry.eltern_slug === 'string' ? entry.eltern_slug : null,
    ebene: entry.ebene as number,
    sortierung: typeof entry.sortierung === 'number' && Number.isFinite(entry.sortierung) ? entry.sortierung : 0,
  }
}

// Category names in the store are written like slugs ("nussig_kakao"); for the chip they read as words.
const label = (entry: VocabularyEntry, language: 'de' | 'en') =>
  ((language === 'de' ? entry.name_de : null) ?? entry.name_en).replace(/_/g, ' ')

/**
 * Turns the plugin's `kaffee/geschmack` store value into the two chip groups. Anything unreadable falls
 * back to the eight fault terms, so the offer never depends on the vocabulary having arrived.
 */
export function ratingVocabulary(raw: unknown, language: 'de' | 'en'): RatingVocabulary {
  const entries = Array.isArray(raw) ? raw.map(vocabularyEntry).filter((entry): entry is VocabularyEntry => entry !== undefined) : []
  const bySort = (left: VocabularyEntry, right: VocabularyEntry) => left.sortierung - right.sortierung
  const primary = entries.filter((entry) => entry.kategorie === FAULT_CATEGORY).sort(bySort)
    .map((entry) => ({ slug: entry.slug, label: label(entry, language) }))
  if (primary.length === 0) return { primary: FALLBACK_PRIMARY[language], more: [] }
  const roots = entries.filter((entry) => entry.kategorie !== FAULT_CATEGORY && entry.ebene === 0).sort(bySort)
  const more = roots.map((root) => ({
    key: root.slug,
    label: label(root, language),
    terms: [root, ...entries.filter((entry) => entry.ebene === 1 && entry.eltern_slug === root.slug).sort(bySort)]
      .map((entry) => ({ slug: entry.slug, label: label(entry, language) })),
  }))
  return { primary, more }
}

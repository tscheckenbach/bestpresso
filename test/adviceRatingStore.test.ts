import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ADVICE_RATING_DISMISSED_KEY, buildAdviceRatingUpdate, dismissAdviceRating, isAdviceRatingDismissed, ratingVocabulary, skinRatingRecord,
} from '../src/features/adviceRating/adviceRatingStore.ts'

const memoryStorage = () => {
  const data = new Map<string, string>()
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) }, data }
}

test('one dismissal is final for that pull and only that pull', () => {
  const storage = memoryStorage()
  assert.equal(isAdviceRatingDismissed('a', storage), false)
  dismissAdviceRating('a', storage)
  assert.equal(isAdviceRatingDismissed('a', storage), true)
  assert.equal(isAdviceRatingDismissed('b', storage), false)
})

test('the dismissal list stays bounded and survives garbage in storage', () => {
  const storage = memoryStorage()
  storage.setItem(ADVICE_RATING_DISMISSED_KEY, '{kaputt')
  assert.equal(isAdviceRatingDismissed('a', storage), false)
  for (let index = 0; index < 60; index += 1) dismissAdviceRating(`shot-${index}`, storage)
  const stored = JSON.parse(storage.data.get(ADVICE_RATING_DISMISSED_KEY)!)
  assert.equal(stored.length, 50)
  assert.equal(isAdviceRatingDismissed('shot-0', storage), false)
  assert.equal(isAdviceRatingDismissed('shot-59', storage), true)
})

test('record uses the API field names, de-duplicates terms and refuses notes outside 1..10', () => {
  const record = skinRatingRecord({ note: 7, terms: ['bitter', 'bitter', 'stark'], previousShotId: 'prev', ratId: 241, followed: 'ja' }, new Date('2026-10-02T10:40:00Z'))
  assert.deepEqual(record, {
    note_1_10: 7, begriffe: ['bitter', 'stark'], quelle: 'skin', am: '2026-10-02T10:40:00.000Z', rat_bezug_id: 'prev', rat_id: 241, befolgt: 'ja',
  })
  assert.throws(() => skinRatingRecord({ note: 0, terms: [], previousShotId: 'p', followed: 'nein' }, new Date()), RangeError)
  assert.throws(() => skinRatingRecord({ note: 7.5, terms: [], previousShotId: 'p', followed: 'nein' }, new Date()), RangeError)
})

test('shot update adds only extras.kaffee.bewertung and keeps TDS, enjoyment and every kaffee field', () => {
  const record = skinRatingRecord({ note: 6, terms: ['ausgewogen'], previousShotId: 'prev', followed: 'nein' }, new Date('2026-10-02T10:40:00Z'))
  const update = buildAdviceRatingUpdate({
    annotations: { actualDoseWeight: 18, actualYield: 40.3, drinkTds: 10.07, drinkEy: 22.5, enjoyment: 0, extras: { other: 1, kaffee: { tdsAnzahl: 2, tdsGeraet: 'difluid_r2' } } },
  }, record)
  assert.deepEqual(update.annotations, {
    actualDoseWeight: 18, actualYield: 40.3, drinkTds: 10.07, drinkEy: 22.5, enjoyment: 0, espressoNotes: null,
    extras: { other: 1, kaffee: { tdsAnzahl: 2, tdsGeraet: 'difluid_r2', bewertung: record } },
  })
})

test('vocabulary: fault terms first, flavour wheel top levels on demand, fallback without store', () => {
  const store = [
    { slug: 'fruity', name_en: 'fruity', name_de: 'fruchtig', kategorie: 'fruity', eltern_slug: null, ebene: 0, sortierung: 5 },
    { slug: 'berry', name_en: 'berry', name_de: 'Beere', kategorie: 'fruity', eltern_slug: 'fruity', ebene: 1, sortierung: 6 },
    { slug: 'blackberry', name_en: 'blackberry', name_de: 'Brombeere', kategorie: 'fruity', eltern_slug: 'berry', ebene: 2, sortierung: 7 },
    { slug: 'nutty_cocoa', name_en: 'nutty/cocoa', name_de: 'nussig_kakao', kategorie: 'nutty_cocoa', eltern_slug: null, ebene: 0, sortierung: 2 },
    { slug: 'bitter', name_en: 'bitter', name_de: 'bitter', kategorie: 'fehlerbild', eltern_slug: null, ebene: 0, sortierung: 101 },
    { slug: 'sauer', name_en: 'sour', name_de: 'sauer', kategorie: 'fehlerbild', eltern_slug: null, ebene: 0, sortierung: 100 },
    { slug: 'KAPUTT', name_en: 'x', kategorie: 'fehlerbild', ebene: 0 },
  ]
  const de = ratingVocabulary(store, 'de')
  assert.deepEqual(de.primary, [{ slug: 'sauer', label: 'sauer' }, { slug: 'bitter', label: 'bitter' }])
  assert.deepEqual(de.more.map((group) => [group.label, group.terms.map((term) => term.slug)]), [
    ['nussig kakao', ['nutty_cocoa']],
    ['fruchtig', ['fruity', 'berry']],
  ])
  assert.equal(ratingVocabulary(store, 'en').primary[0].label, 'sour')
  const fallback = ratingVocabulary(undefined, 'de')
  assert.equal(fallback.primary.length, 8)
  assert.deepEqual(fallback.more, [])
  assert.ok(fallback.primary.some((term) => term.slug === 'duenn' && term.label === 'dünn/wässrig'))
})

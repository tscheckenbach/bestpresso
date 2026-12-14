import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test, { before } from 'node:test'
import { loadLanguage, setActiveLanguage, t } from '../src/i18n/index.ts'
import {
  LIVE_TDS_NOTICE_DURATION_MS,
  measuredTdsNoticeKey,
  scheduleLiveTdsNoticeHide,
  type LiveTdsNoticeTimers,
} from '../src/features/brew/liveTdsNotice.ts'

before(() => loadLanguage('de'))

test('auto-hide clears only the notice after five seconds and cleans up its timer', () => {
  const phase = { kind: 'error' as const, code: 'saveFailed' as const, tds: 9.52 }
  let noticeVisible = true
  let scheduled: (() => void) | undefined
  let delay = 0
  let cleared: number | undefined
  const timers: LiveTdsNoticeTimers = {
    set: (callback, delayMs) => { scheduled = callback; delay = delayMs; return 17 },
    clear: timer => { cleared = timer },
  }

  const cleanup = scheduleLiveTdsNoticeHide(() => { noticeVisible = false }, timers)
  assert.equal(delay, LIVE_TDS_NOTICE_DURATION_MS)
  scheduled?.()
  assert.equal(noticeVisible, false)
  assert.deepEqual(phase, { kind: 'error', code: 'saveFailed', tds: 9.52 })
  cleanup()
  assert.equal(cleared, 17)
})

test('TDS-06 and TDS-07 keep distinct measured-value messages in German and English', () => {
  assert.equal(measuredTdsNoticeKey('saveFailed'), 'liveTdsNotice.saveFailed')
  assert.equal(measuredTdsNoticeKey('shotMismatch'), 'liveTdsNotice.shotMismatch')
  setActiveLanguage('de', ['de-DE'])
  assert.equal(t('liveTdsNotice.saveFailed'), 'TDS-06 · Gemessen, noch nicht gespeichert — „Erneut versuchen“ speichert diesen Wert nach.')
  assert.equal(t('liveTdsNotice.shotMismatch'), 'TDS-07 · Gemessen, diesem Bezug aber nicht mehr zuzuordnen.')
  setActiveLanguage('en', ['en-US'])
  assert.equal(t('liveTdsNotice.saveFailed'), 'TDS-06 · Measured, not saved yet — “Try again” saves this value.')
  assert.equal(t('liveTdsNotice.shotMismatch'), 'TDS-07 · Measured, but can no longer be matched to this shot.')
})

test('the measured number remains visible when only the transient error notice hides', () => {
  const action = readFileSync(new URL('../src/features/brew/LiveTdsAction.tsx', import.meta.url), 'utf8')
  assert.match(action, /phase\.kind === 'error' && phase\.tds !== undefined && <section className="live-tds-result live-tds-result--measured-error"/)
  assert.match(action, /liveTdsNotice\.measuredValue/)
  assert.match(action, /noticeVisible && <div className="system-messages live-tds-result__notices"/)
  assert.match(action, /scheduleLiveTdsNoticeHide\(\(\) => setNoticeVisible\(false\)\)/)
  assert.doesNotMatch(action, /scheduleLiveTdsNoticeHide\(\(\) => setPhase/)
})

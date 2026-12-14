import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  cancelledLiveTdsRetry, createLiveTdsRunControl, LiveTdsAborted, type LiveTdsRunTimers,
} from '../src/features/brew/liveTdsRetry.ts'

test('cancelling a reconnect wait clears its timer and restores the last error code', async () => {
  let callback: (() => void) | undefined
  const cleared: unknown[] = []
  const timers: LiveTdsRunTimers = {
    set: next => { callback = next; return 23 },
    clear: timer => { cleared.push(timer) },
  }
  const run = createLiveTdsRunControl(timers)
  const waiting = run.sleep(1000)
  run.cancel()
  await assert.rejects(waiting, (error: unknown) => error instanceof LiveTdsAborted)
  assert.equal(run.isActive(), false)
  assert.deepEqual(cleared, [23])
  assert.ok(callback)
  assert.deepEqual(cancelledLiveTdsRetry({ attempt: 2, attempts: 3, reason: 'disconnected', code: 'sensorDisconnected' }), {
    kind: 'error', code: 'sensorDisconnected', detail: undefined, cancelled: true,
  })
})

test('the retry UI offers Cancel and returns its main action label to Measure TDS', () => {
  const action = readFileSync(new URL('../src/features/brew/LiveTdsAction.tsx', import.meta.url), 'utf8')
  assert.match(action, /currentRun\.current\?\.cancel\(\)/)
  assert.match(action, /setPhase\(cancelledLiveTdsRetry\(phase\.retry\)\)/)
  assert.match(action, /phase\.cancelled \? t\('brew\.liveTds\.measure'\) : t\('brew\.liveTds\.retry'\)/)
  assert.match(action, /phase\.kind === 'measuring' && phase\.retry && <button[\s\S]*liveTdsNotice\.cancel/)
})

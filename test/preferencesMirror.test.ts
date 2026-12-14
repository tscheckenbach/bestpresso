import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  BESTPRESSO_PREFERENCES_KEY,
  DEFAULT_BESTPRESSO_PREFERENCES,
  normalizeBestpressoPreferences,
  type BestpressoPreferences,
} from '../src/features/settings/bestpressoPreferences.ts'
import {
  createPreferencesMirror,
  DISPLAY_BRIGHTNESS_STORE_KEY,
  PREFERENCES_STORE_KEY,
} from '../src/features/settings/preferencesMirror.ts'

const API_BASE = 'http://decaid.test/api/v1'
const FIXED_NOW = new Date('2026-09-19T12:34:56.000Z')
const BRIGHTNESS_LOCAL_KEY = 'bestpresso:display-brightness'
const PREFERENCES_EVENT = 'bestpresso:preferences-changed'

interface FetchCall {
  url: string
  init?: RequestInit
}

function jsonResponse(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
}

function fakeStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

function fakeTimers() {
  let nextId = 1
  const pending = new Map<number, () => void>()
  return {
    setTimer: (callback: () => void) => {
      const id = nextId++
      pending.set(id, callback)
      return id
    },
    clearTimer: (id: number) => { pending.delete(id) },
    runAll: () => {
      const callbacks = [...pending.values()]
      pending.clear()
      for (const callback of callbacks) callback()
    },
    size: () => pending.size,
  }
}

function fixture(options: {
  local?: Record<string, string>
  store?: Record<string, unknown>
  failWrites?: boolean
} = {}) {
  const storage = fakeStorage(options.local)
  const store = new Map(Object.entries(options.store ?? {}))
  const calls: FetchCall[] = []
  const events = new EventTarget()
  const applied: BestpressoPreferences[] = []
  const warnings: unknown[] = []
  const timers = fakeTimers()
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const key = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1))
    if (init?.method === 'POST') {
      if (options.failWrites) throw new Error('offline')
      return new Response(null, { status: 204 })
    }
    return store.has(key) ? jsonResponse(store.get(key)) : new Response(null, { status: 404 })
  }
  const mirror = createPreferencesMirror({
    storage,
    fetch,
    now: () => FIXED_NOW,
    apiBase: API_BASE,
    events,
    applyPreferences: (preferences) => { applied.push(preferences) },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    warn: (_message, error) => { warnings.push(error) },
  })
  return { storage, calls, events, applied, warnings, timers, mirror }
}

const postCalls = (calls: FetchCall[]) => calls.filter((call) => call.init?.method === 'POST')
const bodyOf = (call: FetchCall) => JSON.parse(String(call.init?.body)) as Record<string, unknown>
const flushPromises = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

test('boot restores missing local preferences, applies them and dispatches the shared event without echoing', async () => {
  const stored = { ...DEFAULT_BESTPRESSO_PREFERENCES, theme: 'light', brewingChartMode: 'pro', updatedAt: '2026-09-18T00:00:00.000Z' }
  const context = fixture({ store: { [PREFERENCES_STORE_KEY]: stored } })
  const observed: BestpressoPreferences[] = []
  context.events.addEventListener(PREFERENCES_EVENT, (event) => {
    observed.push((event as CustomEvent<BestpressoPreferences>).detail)
  })

  await context.mirror.boot()

  const expected = normalizeBestpressoPreferences(stored)
  assert.deepEqual(JSON.parse(context.storage.values.get(BESTPRESSO_PREFERENCES_KEY)!), expected)
  assert.deepEqual(context.applied, [expected])
  assert.deepEqual(observed, [expected])
  assert.equal(postCalls(context.calls).length, 0, 'a value restored from the store must not be posted back')
})

test('boot treats an existing local preference entry as truth and mirrors it without changing it', async () => {
  const local = JSON.stringify({ ...DEFAULT_BESTPRESSO_PREFERENCES, theme: 'light', grinderOffset: 4.2 })
  const context = fixture({
    local: { [BESTPRESSO_PREFERENCES_KEY]: local },
    store: { [PREFERENCES_STORE_KEY]: { ...DEFAULT_BESTPRESSO_PREFERENCES, theme: 'dark' } },
  })

  await context.mirror.boot()

  assert.equal(context.storage.values.get(BESTPRESSO_PREFERENCES_KEY), local)
  assert.deepEqual(context.applied, [])
  const posts = postCalls(context.calls)
  assert.equal(posts.length, 1)
  assert.match(posts[0].url, new RegExp(`${PREFERENCES_STORE_KEY}$`))
  assert.deepEqual(bodyOf(posts[0]), {
    ...normalizeBestpressoPreferences(JSON.parse(local)),
    updatedAt: FIXED_NOW.toISOString(),
  })
})

test('boot treats store 404 as missing and leaves local state untouched', async () => {
  const context = fixture()
  await context.mirror.boot()
  assert.equal(context.storage.values.size, 0)
  assert.deepEqual(context.applied, [])
  assert.equal(postCalls(context.calls).length, 0)
  assert.deepEqual(context.warnings, [])
})

test('garbage preference data from the store is normalized instead of crashing boot', async () => {
  const context = fixture({ store: { [PREFERENCES_STORE_KEY]: ['not', 'preferences'] } })
  await context.mirror.boot()
  assert.deepEqual(JSON.parse(context.storage.values.get(BESTPRESSO_PREFERENCES_KEY)!), DEFAULT_BESTPRESSO_PREFERENCES)
  assert.deepEqual(context.applied, [DEFAULT_BESTPRESSO_PREFERENCES])
  assert.deepEqual(context.warnings, [])
})

test('three rapid preference events debounce to one POST containing the latest normalized state', async () => {
  const context = fixture()
  await context.mirror.boot()
  const first = normalizeBestpressoPreferences({ theme: 'light' })
  const second = normalizeBestpressoPreferences({ brewingChartMode: 'pro' })
  const latest = normalizeBestpressoPreferences({ brewingChartMode: 'pro', grinderOffset: 3.7, language: 'de' })

  context.events.dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail: first }))
  context.events.dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail: second }))
  context.events.dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail: latest }))

  assert.equal(context.timers.size(), 1)
  assert.equal(postCalls(context.calls).length, 0)
  context.timers.runAll()
  await flushPromises()
  const posts = postCalls(context.calls)
  assert.equal(posts.length, 1)
  assert.deepEqual(bodyOf(posts[0]), { ...latest, updatedAt: FIXED_NOW.toISOString() })
})

test('a new preference event aborts an in-flight mirror write before posting the newer state', async () => {
  const storage = fakeStorage()
  const events = new EventTarget()
  const timers = fakeTimers()
  const calls: FetchCall[] = []
  let finishFirst: (() => void) | null = null
  const fetch = (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (init?.method !== 'POST') return Promise.resolve(new Response(null, { status: 404 }))
    if (!finishFirst) {
      return new Promise<Response>((resolve) => { finishFirst = () => resolve(new Response(null, { status: 204 })) })
    }
    return Promise.resolve(new Response(null, { status: 204 }))
  }
  const mirror = createPreferencesMirror({
    storage,
    fetch,
    now: () => FIXED_NOW,
    apiBase: API_BASE,
    events,
    applyPreferences: () => undefined,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  })
  await mirror.boot()
  events.dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail: { theme: 'light' } }))
  timers.runAll()
  await flushPromises()
  const firstPost = postCalls(calls)[0]
  assert.equal(firstPost.init?.signal?.aborted, false)

  events.dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail: { brewingChartMode: 'pro' } }))
  assert.equal(firstPost.init?.signal?.aborted, true)
  timers.runAll()
  finishFirst?.()
  await flushPromises()
  assert.equal(postCalls(calls).length, 2)
  assert.equal(bodyOf(postCalls(calls)[1]).brewingChartMode, 'pro')
})

test('network failures stay local, do not reject boot and warn at most once', async () => {
  const local = JSON.stringify(normalizeBestpressoPreferences({ theme: 'light' }))
  const context = fixture({
    local: {
      [BESTPRESSO_PREFERENCES_KEY]: local,
      [BRIGHTNESS_LOCAL_KEY]: '43',
    },
    failWrites: true,
  })
  await assert.doesNotReject(context.mirror.boot())
  assert.equal(context.storage.values.get(BESTPRESSO_PREFERENCES_KEY), local)
  assert.equal(context.storage.values.get(BRIGHTNESS_LOCAL_KEY), '43')
  assert.equal(context.warnings.length, 1)
})

test('boot restores brightness and successful local persistence is mirrored fire-and-forget', async () => {
  const context = fixture({ store: { [DISPLAY_BRIGHTNESS_STORE_KEY]: { value: 37, updatedAt: 'old' } } })
  await context.mirror.boot()
  assert.equal(context.storage.values.get(BRIGHTNESS_LOCAL_KEY), '37')
  assert.equal(postCalls(context.calls).length, 0)

  context.storage.setItem(BRIGHTNESS_LOCAL_KEY, '63')
  context.mirror.mirrorDisplayBrightness(63)
  await flushPromises()
  const posts = postCalls(context.calls)
  assert.equal(posts.length, 1)
  assert.match(posts[0].url, new RegExp(`${DISPLAY_BRIGHTNESS_STORE_KEY}$`))
  assert.deepEqual(bodyOf(posts[0]), { value: 63, updatedAt: FIXED_NOW.toISOString() })

  const source = readFileSync(new URL('../src/features/settings/displayBrightness.ts', import.meta.url), 'utf8')
  assert.match(source, /localStorage\.setItem\(KEY, String\(value\)\)[\s\S]*mirrorDisplayBrightness\(value\)/)
})

test('boot mirrors an existing local brightness value and the one-line main hook stays non-blocking', async () => {
  const context = fixture({ local: { [BRIGHTNESS_LOCAL_KEY]: '42' } })
  await context.mirror.boot()
  const posts = postCalls(context.calls)
  assert.equal(posts.length, 1)
  assert.match(posts[0].url, new RegExp(`${DISPLAY_BRIGHTNESS_STORE_KEY}$`))
  assert.deepEqual(bodyOf(posts[0]), { value: 42, updatedAt: FIXED_NOW.toISOString() })
  assert.equal(context.storage.values.get(BRIGHTNESS_LOCAL_KEY), '42')

  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
  assert.match(main, /applyBestpressoPreferences\(\)\nvoid import\('\.\/features\/settings\/preferencesMirror\.ts'\)/)
})

test('invalid stored brightness is ignored and cannot replace the synchronous local read path', async () => {
  for (const value of [-1, 101, 4.5, '60', null, { value: '60' }]) {
    const context = fixture({ store: { [DISPLAY_BRIGHTNESS_STORE_KEY]: value } })
    await context.mirror.boot()
    assert.equal(context.storage.values.has(BRIGHTNESS_LOCAL_KEY), false)
  }
})

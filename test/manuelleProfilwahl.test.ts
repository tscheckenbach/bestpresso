import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { manuelleProfilwahl } from '../src/features/kaffeeKachel/manuelleProfilwahl.ts'

for (const source of ['Home', 'Library']) {
  test(`I2: ${source} selection supersedes an opening after leaving the coffee panel`, async t => {
    let openingPending = true
    let profile = 'Initial'
    const calls: string[] = []
    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname.replace('/api/v1', '')
      calls.push(path)
      if (path === '/plugins/kaffee-sync.reaplugin/nutzer-wahl') {
        openingPending = false
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      assert.equal(path, '/workflow')
      const body = JSON.parse(String(init?.body))
      profile = body.profile.title
      return new Response(JSON.stringify(body))
    })
    await manuelleProfilwahl({ profile: { title: `${source} B`, steps: [] } })
    // The plugin's analysis completes after the panel has gone away.
    if (openingPending) profile = 'Coffee A'
    assert.equal(profile, `${source} B`)
    assert.deepEqual(calls, ['/plugins/kaffee-sync.reaplugin/nutzer-wahl', '/workflow'])
  })
}

for (const mode of ['http', 'network', 'old-plugin', 'queued']) {
  test(`I2: no manual workflow write without a completed cancellation (${mode})`, async t => {
    const calls: string[] = []
    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname
      calls.push(path)
      if (mode === 'network') throw new Error('offline')
      return new Response(JSON.stringify(mode === 'queued' ? { eingereiht: true } : { fehler: 'unavailable' }), {
        status: mode === 'queued' ? 202 : mode === 'old-plugin' ? 404 : 503,
      })
    })
    await assert.rejects(manuelleProfilwahl({ profile: { title: 'Manual', steps: [] } }))
    assert.equal(calls.length, 1)
    assert.match(calls[0], /\/nutzer-wahl$/)
  })
}

test('I2: selection waits for the plugin barrier before writing the workflow', async t => {
  let release: (() => void) | undefined
  let written = false
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith('/nutzer-wahl')) {
      await new Promise<void>(resolve => { release = resolve })
      return new Response('{"ok":true}')
    }
    written = true
    return new Response(String(init?.body))
  })
  const selection = manuelleProfilwahl({ profile: { title: 'B', steps: [] } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(written, false)
  assert.ok(release)
  release()
  await selection
  assert.equal(written, true)
})

test('Home and Library share the coordinated selectProfile path, including reselection', () => {
  const source = readFileSync(new URL('../src/features/brew/useBrewingData.ts', import.meta.url), 'utf8')
  assert.match(source, /await manuelleProfilwahl\(workflowValuesForProfile\(record, profile\)\.patch\)/)
  assert.match(source, /await bestaetigeManuelleProfilwahl\(\)\s+const workflow = await getWorkflow\(\)/)
  for (const file of ['../src/features/brew/BrewingPanel.tsx', '../src/features/profiles/ProfilesPanel.tsx']) {
    assert.match(readFileSync(new URL(file, import.meta.url), 'utf8'), /selectProfile|onSelectProfile/)
  }
})

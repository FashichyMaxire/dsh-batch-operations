import test from 'node:test'
import assert from 'node:assert/strict'
import { compareSemver, bumpBetween, decideUpdate, normalizePolicySettings, summarizeImpact } from '../src/shared/policy.mjs'
import { runPool } from '../src/shared/pool.mjs'
import { evaluateSmartGroup, validateSmartRule, matchesSmartGroup } from '../src/shared/smart-groups.mjs'
import { createStoreService, emptyState, recoverInterrupted } from '../src/host/service.js'

const versions = (...v) => ({ status: 'listed', versions: v.map((version) => ({ version, bundle: true })) })
test('semver ordering covers pre-releases and version bump classes', () => {
  assert.equal(compareSemver('1.2.3', '1.2.3-beta.1'), 1)
  assert.equal(compareSemver('1.2.3-beta.2', '1.2.3-beta.10'), -1)
  assert.equal(compareSemver('not-semver', '1.0.0'), null)
  assert.equal(bumpBetween('1.2.3', '2.0.0'), 'major')
  assert.equal(bumpBetween('1.2.3', '1.3.0'), 'minor')
  assert.equal(bumpBetween('1.2.3-beta.1', '1.2.3'), 'patch')
  assert.equal(bumpBetween('2.0.0', '1.9.0'), null)
})
test('update policies choose only an allowed candidate and never cross a blocked major', () => {
  const list = versions('2.0.0', '1.8.0', '1.7.2')
  assert.equal(decideUpdate(list, { installed: '1.7.0', policy: { maxBump: 'major' } }).target, '2.0.0')
  assert.equal(decideUpdate(list, { installed: '1.7.0', policy: { maxBump: 'minor' } }).target, '1.8.0')
  assert.equal(decideUpdate(list, { installed: '1.7.2', policy: { maxBump: 'patch' } }).target, null)
  assert.equal(decideUpdate(list, { installed: '1.7.2', policy: { maxBump: 'minor' } }).target, '1.8.0')
  assert.equal(decideUpdate(list, { installed: '1.8.0', policy: { maxBump: 'minor' } }).reason, 'major')
  assert.equal(decideUpdate(list, { installed: '1.7.0', policy: { maxBump: 'patch', overrides: { demo: { mode: 'locked', excludedVersions: [] } } }, name: 'demo' }).reason, 'locked')
  assert.equal(decideUpdate(list, { installed: '1.7.0', policy: { maxBump: 'major', overrides: { demo: { mode: 'inherit', excludedVersions: ['2.0.0'] } } }, name: 'demo' }).target, '1.8.0')
  const filtered = decideUpdate(list, { installed: '1.7.0', policy: { maxBump: 'minor' } })
  assert.equal(filtered.reason, 'policy-fallback')
  assert.equal(filtered.skipped.version, '2.0.0')
  assert.equal(filtered.policyBlocked, false)
  assert.equal(summarizeImpact([{ bump: 'major' }, { bump: 'minor' }, { bump: 'minor' }]).minor, 2)
})
test('invalid policy values normalize safely and prereleases are never candidates', () => {
  assert.equal(normalizePolicySettings({ maxBump: 'nonsense' }).maxBump, 'major')
  const list = { status: 'listed', versions: [{ version: '2.0.0-beta.1', bundle: true }, { version: '2.0.0', bundle: true, prerelease: true }, { version: '2.0.0', bundle: true, incompatible: true }, { version: '1.1.0', bundle: true }] }
  assert.equal(decideUpdate(list, { installed: '1.0.0' }).target, '1.1.0')
  assert.equal(decideUpdate(versions('bad'), { installed: '1.0.0' }).reason, 'no-candidate')
  assert.equal(decideUpdate(versions('2.0.0'), { installed: 'unknown' }).reason, 'unparseable')
})
test('bounded pool respects concurrency and preserves input ordering', async () => {
  let running = 0; let peak = 0; let starts = 0
  const result = await runPool([30, 5, 15, 1, 8], async (ms, index) => { running += 1; starts += 1; peak = Math.max(peak, running); await new Promise((resolve) => setTimeout(resolve, ms)); running -= 1; return index * 2 }, { limit: 3 })
  assert.equal(peak, 3); assert.equal(starts, 5); assert.deepEqual(result.results.map((item) => item.value), [0, 2, 4, 6, 8])
})
test('pool stops dispatching after cancellation and settles started work', async () => {
  let cancelled = false, started = 0, settled = 0
  const result = await runPool([1, 2, 3, 4, 5], async () => { started += 1; cancelled = true; await new Promise((r) => setTimeout(r, 10)); settled += 1 }, { limit: 2, isCancelled: () => cancelled })
  assert.equal(started, 1); assert.equal(settled, 1); assert.equal(result.cancelled, true)
})
test('smart groups are AND rules, reject invalid rules, and distinguish unknown updates', () => {
  assert.ok(validateSmartRule({ match: 'all', conditions: [] }))
  assert.ok(validateSmartRule({ match: 'all', conditions: [{ field: 'update', value: 'bogus' }] }))
  assert.equal(validateSmartRule({ match: 'all', conditions: [{ field: 'group', value: 'manual-1' }] }, new Set(['manual-1'])), null)
  const group = { rule: { match: 'all', conditions: [{ field: 'update', value: 'none' }, { field: 'enabled', value: true }] } }
  const bundles = [{ name: 'a', enabled: true }, { name: 'b', enabled: true }, { name: 'c', enabled: true }]
  assert.deepEqual(evaluateSmartGroup(group, bundles, { scanComplete: false }).map((b) => b.name), [])
  assert.deepEqual(evaluateSmartGroup(group, bundles, { scanComplete: true, candidates: ['a'] }).map((b) => b.name), ['b', 'c'])
  assert.equal(matchesSmartGroup({ rule: { match: 'all', conditions: [{ field: 'group', value: 'manual-1' }] } }, { name: 'x' }, { manualGroupIds: new Set(['manual-1']) }), true)
})
test('host service enforces revisions, persists an operation lease, and closes cases', async () => {
  let value = emptyState(); let clock = 1000
  const service = createStoreService({ bootId: value.bootId, read: async () => JSON.parse(JSON.stringify(value)), write: async (next) => { value = JSON.parse(JSON.stringify(next)) }, now: () => clock, id: () => 'testid' })
  await service.boot()
  const first = await service.command({ command: 'ui.set', key: 'dsh-batch-operations:mode', value: 'parallel', expectedRevision: 0 })
  assert.equal(first.state.revision, 1)
  await assert.rejects(() => service.command({ command: 'ui.set', key: 'dsh-batch-operations:mode', value: 'sequential', expectedRevision: 0 }), (e) => e.status === 409 && e.code === 'conflict')
  const begun = await service.command({ command: 'operation.begin', kind: 'disable', name: 'test', ownerId: 'owner', items: [{ name: 'a', before: 'true', after: 'false', action: 'disable' }], expectedRevision: 1 })
  const operationId = begun.result.operationId
  await service.command({ command: 'operation.item', operationId, ownerId: 'owner', index: 0, status: 'failed', error: 'denied', expectedRevision: 2 })
  const finished = await service.command({ command: 'operation.finish', operationId, ownerId: 'owner', status: 'failed', expectedRevision: 3 })
  assert.equal(finished.state.lease, null); assert.equal(finished.state.cases.length, 1)
  await service.command({ command: 'case.resolve', caseId: finished.result.caseId, status: 'resolved', expectedRevision: 4 })
  assert.equal(value.cases[0].status, 'resolved')
})
test('unfinished operations become unknown at boot and require review, never retry', async () => {
  let value = emptyState(); const service = createStoreService({ bootId: value.bootId, read: async () => value, write: async (next) => { value = next } })
  await service.boot()
  const begun = await service.command({ command: 'operation.begin', kind: 'enable', ownerId: 'o', items: [{ name: 'a', action: 'enable' }], expectedRevision: 0 })
  const restarted = createStoreService({ bootId: 'new-boot', read: async () => value, write: async (next) => { value = next }, now: () => 9999999 })
  const booted = await restarted.boot()
  assert.equal(booted.lease, null); assert.equal(booted.cases[0].needsRestart, true)
  assert.equal(booted.history[0].items[0].status, 'unknown')
  assert.equal(booted.bootId, 'new-boot')
})
test('import preview produces a bounded digest and commit replaces only configuration', async () => {
  let value = emptyState(); const service = createStoreService({ bootId: value.bootId, read: async () => value, write: async (next) => { value = next }, id: () => 'token-1', now: () => 1000 })
  await service.boot()
  const preview = await service.previewImport({ formatVersion: 1, config: { ui: { 'dsh-batch-operations:mode': 'sequential', evil: 'drop' }, policy: { maxBump: 'patch', overrides: {} }, smartGroups: [], history: [{ evil: true }] } })
  assert.equal(preview.summary.uiEntries, 1); assert.match(preview.digest, /^[0-9a-f]{16}$/)
  const done = await service.command({ command: 'import.commit', token: 'token-1', expectedRevision: 0 })
  assert.equal(done.state.config.policy.maxBump, 'patch'); assert.equal(done.state.config.ui.evil, undefined); assert.equal(done.state.config.history, undefined)
})

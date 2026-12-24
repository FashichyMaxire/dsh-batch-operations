import test from 'node:test'
import assert from 'node:assert/strict'
import { createStoreService, emptyState, migrateState } from '../src/host/service.js'
import {
  classifyRemovalResult, classifyRestoreResult, createRecycleBinEngine,
} from '../src/host/recycle-bin.js'
import {
  TRASH_RETENTION_MS, classifyRestoreSource, isTrashRecordRestorable, normalizeTrashRecord,
  normalizeTrashState, pruneTrashRecords, restoreSpecFor, searchTrashRecords, trashDaysRemaining,
  trashRecordFromBundle,
} from '../src/shared/recycle-bin.mjs'

const clone = (value) => structuredClone(value)
const START = Date.UTC(2026, 11, 21, 10, 0, 0)
const BOOT = 'boot-recycle-bin-test'

function registryBundle(name = 'sample-tool', version = '1.2.3', extra = {}) {
  return {
    name, version, source: `${name}@${version}`, update: 'registry', enabled: true,
    removable: true, installed: true, availability: 'profile',
    meta: { title: { zh: '示例工具', en: 'Sample Tools' } },
    moduleName: 'sample-module', ...extra,
  }
}

function recordFor(bundle, now = START, extra = {}) {
  const record = trashRecordFromBundle(bundle, { id: `trash-${bundle.name}`, now })
  return normalizeTrashRecord({
    ...record, status: 'available', deletedAt: now, expiresAt: now + TRASH_RETENTION_MS, ...extra,
  })
}

function harness({ bundles = [], now = START } = {}) {
  const clock = { now }
  const initial = emptyState()
  initial.bootId = BOOT
  initial.trash = normalizeTrashState(initial.trash)
  let stored = initial
  let sequence = 0
  const service = createStoreService({
    read: async () => clone(stored), write: async (next) => { stored = clone(next) },
    now: () => clock.now, id: () => `test-${++sequence}`, bootId: BOOT,
  })
  const h = { clock, service, bundles: clone(bundles), calls: [], sequence: () => ++sequence }
  h.manager = {
    async listBundles(options) {
      h.calls.push({ method: 'listBundles', options })
      return { ok: true, value: clone(h.bundles) }
    },
    async removeBundle(name) {
      h.calls.push({ method: 'removeBundle', name })
      const index = h.bundles.findIndex((entry) => entry.name === name)
      if (index >= 0) h.bundles.splice(index, 1)
      return { ok: true, value: { changed: true, application: 'applied', stage: 'remove', target: name } }
    },
    async installBundle(spec, options) {
      h.calls.push({ method: 'installBundle', spec, options: clone(options) })
      const at = spec.lastIndexOf('@')
      const name = spec.slice(0, at)
      const version = spec.slice(at + 1)
      h.bundles.push({ name, version, enabled: options.enabled === true, installed: true, removable: true, availability: 'profile', update: 'registry', source: spec })
      return { ok: true, value: { changed: true, application: 'applied', stage: 'install', target: spec, bundle: name, version } }
    },
  }
  h.engine = createRecycleBinEngine({
    service, manager: h.manager, now: () => clock.now, id: () => `engine-${++sequence}`,
  })
  return h
}

async function seed(h, record) {
  await h.service.mutateTrash((trash) => { trash.records.push(clone(record)) })
}

async function beginDelete(h, name = 'sample-tool', owner = 'manager-test') {
  const answer = await h.service.command({
    command: 'operation.begin', kind: 'delete', name: `删除 ${name}`, ownerId: owner,
    items: [{ name, action: 'delete', before: '1.2.3' }],
  })
  return { owner, operationId: answer.result.operationId }
}

async function finishLease(h, begun) {
  await h.service.command({
    command: 'operation.finish', operationId: begun.operationId, ownerId: begun.owner,
    status: 'completed',
  })
}

const byMethod = (h, method) => h.calls.filter((call) => call.method === method)

test('trash metadata retains localized identity and only exact reconstructable sources', () => {
  const registry = registryBundle()
  const record = recordFor(registry)
  assert.equal(record.display.primary, '示例工具')
  assert.equal(record.display.secondary, 'Sample Tools')
  assert.equal(record.sourceKind, 'registry')
  assert.equal(record.source, undefined)
  assert.equal(record.status, 'available')
  assert.equal(record.expiresAt - record.deletedAt, TRASH_RETENTION_MS)
  assert.equal(restoreSpecFor(record), 'sample-tool@1.2.3')
  assert.equal(isTrashRecordRestorable(record), true)
  for (const query of ['示例工具', 'Sample Tools', 'sample-tool', 'sample-module', '示例 sample']) {
    assert.deepEqual(searchTrashRecords([record], query).map((entry) => entry.id), [record.id], query)
  }
  assert.deepEqual(searchTrashRecords([record], '不存在'), [])
  assert.equal(trashDaysRemaining(record, START), 30)
  assert.equal(trashDaysRemaining(record, START + TRASH_RETENTION_MS - 1), 1)
  assert.equal(trashDaysRemaining(record, START + TRASH_RETENTION_MS), 0)

  const raw = registryBundle('@scope/pinned', '2.0.0', {
    update: 'git', source: 'github:owner/repo#' + 'a'.repeat(40),
  })
  const pinned = recordFor(raw)
  assert.equal(pinned.sourceKind, 'git-pinned')
  assert.equal(restoreSpecFor(pinned), raw.source)
  for (const source of ['github:owner/repo#main', 'github:owner/repo', 'https://example.com/tool.tgz?token=x']) {
    const bundle = registryBundle('unknown-source', '1.0.0', { update: undefined, source })
    // URL source is recognized as a remote archive only if it has no update marker.
    const classified = classifyRestoreSource(bundle)
    if (source.startsWith('https:')) assert.equal(classified.sourceKind, 'remote-tarball')
    else assert.equal(classified.sourceKind, 'unknown')
    if (classified.sourceKind === 'unknown') assert.equal(restoreSpecFor({ ...recordFor(registry), ...classified, name: bundle.name, version: bundle.version, sourceKind: classified.sourceKind, source: classified.source }), null)
  }
  for (const source of [
    'link:C:/plugins/local', 'file:C:/plugins/local', 'C:/plugins/local', '/tmp/plugin',
    'https://user:password@example.com/tool.tgz', 'git+https://token@example.com/repo.git#' + 'b'.repeat(40),
  ]) {
    const bundle = registryBundle('unsafe-source', '1.0.0', { update: undefined, source })
    const classified = classifyRestoreSource(bundle)
    assert.notEqual(classified.sourceKind, 'registry')
    assert.notEqual(classified.sourceKind, 'remote-tarball')
    assert.notEqual(classified.sourceKind, 'git-pinned')
    assert.equal(Boolean(classified.source), false)
  }
  assert.equal(classifyRestoreSource(registryBundle('local', '1.0.0', { update: undefined, source: 'link:C:/x' })).sourceKind, 'local')
  assert.equal(classifyRestoreSource(registryBundle('remote', '1.0.0', { update: undefined, source: 'https://example.com/tool.tgz' })).sourceKind, 'remote-tarball')
  const wire = JSON.stringify(record)
  assert.equal(wire.includes('C:\\\\plugins'), false)
  assert.equal('content' in record || 'archive' in record || 'files' in record, false)
  assert.equal(migrateState({ ...emptyState(), schemaVersion: 2, trash: undefined }).schemaVersion, 4)
  assert.deepEqual(normalizeTrashState(undefined).records, [])
  assert.equal(normalizeTrashRecord({ id: 'bad', name: 'x', status: 'unknown', createdAt: 1 }), null)
})

test('retention removes expired available records but never the in-flight intent', () => {
  const current = recordFor(registryBundle('short-lived'))
  const inFlight = recordFor(registryBundle('restoring'), START, { status: 'restoring' })
  assert.equal(pruneTrashRecords([current], current.expiresAt - 1).length, 1)
  assert.equal(pruneTrashRecords([current], current.expiresAt).length, 0)
  assert.equal(pruneTrashRecords([current, inFlight], current.expiresAt + 1).length, 1)
  assert.equal(pruneTrashRecords([current, inFlight], current.expiresAt + 1)[0].name, 'restoring')
})

test('classification distinguishes definite outcomes from ambiguous manager replies', () => {
  const applied = { changed: true, application: 'applied', stage: 'remove', target: 'x' }
  assert.equal(classifyRemovalResult(applied), 'deleted')
  assert.equal(classifyRemovalResult({ ...applied, application: 'restart-required' }), 'deleted')
  assert.equal(classifyRemovalResult({ ...applied, changed: false }), 'not-deleted')
  for (const application of ['failed', 'cancelled']) {
    assert.equal(classifyRemovalResult({ ...applied, application, error: { message: 'refused' } }), 'not-deleted')
  }
  for (const result of [null, {}, { ...applied, changed: 'yes' }, { ...applied, application: 'overridden' }, { ...applied, error: { message: 'ambiguous' } }]) {
    assert.equal(classifyRemovalResult(result), 'unknown')
  }
  assert.equal(classifyRestoreResult({ ...applied, stage: 'install' }), 'success')
  assert.equal(classifyRestoreResult({ ...applied, application: 'restart-required' }), 'needs-restart')
  assert.equal(classifyRestoreResult({ ...applied, application: 'failed', error: { message: 'build scripts' } }), 'failed')
  assert.equal(classifyRestoreResult({ ...applied, application: 'overridden' }), 'overridden')
  assert.equal(classifyRestoreResult({ ...applied, application: 'applied', error: { message: 'partial' } }), 'unknown')
  assert.equal(classifyRestoreResult({ ...applied, changed: false }), 'unknown')
  assert.equal(classifyRestoreResult(undefined), 'unknown')
})

test('confirmed delete records only metadata, then a manual restore downloads the exact version', async () => {
  const bundle = registryBundle()
  const h = harness({ bundles: [bundle] })
  const lease = await beginDelete(h)
  h.clock.now += 2000
  const raw = await h.engine.deleteBundle(bundle.name, bundle.version, lease.owner)
  assert.equal(classifyRemovalResult(raw), 'deleted')
  let state = await h.service.getState()
  assert.equal(state.trash.records.length, 1)
  const record = state.trash.records[0]
  assert.equal(record.name, bundle.name)
  assert.equal(record.version, bundle.version)
  assert.equal(record.wasEnabled, true)
  assert.equal(record.status, 'available')
  assert.equal(record.deletedAt, START + 2000)
  assert.equal(record.expiresAt, START + 2000 + TRASH_RETENTION_MS)
  assert.equal(record.display.primary, '示例工具')
  assert.equal(record.sourceKind, 'registry')
  assert.equal(record.source, undefined)
  assert.equal(JSON.stringify(state.trash).includes('link:'), false)
  assert.deepEqual(byMethod(h, 'removeBundle'), [{ method: 'removeBundle', name: bundle.name }])
  await finishLease(h, lease)
  assert.equal((await h.service.getState()).lease, null)

  const restored = await h.engine.restore(record.id)
  assert.equal(restored.result.outcome, 'success')
  state = await h.service.getState()
  assert.equal(state.trash.records.length, 0)
  assert.equal(state.lease, null)
  assert.equal(state.history[0].kind, 'trash-restore')
  assert.equal(state.history[0].status, 'completed')
  assert.equal(state.history[0].needsRestart, false)
  assert.equal(state.history[0].items[0].after, bundle.version)
  const call = byMethod(h, 'installBundle')[0]
  assert.equal(call.spec, `${bundle.name}@${bundle.version}`)
  assert.equal(call.options.expected.name, bundle.name)
  assert.equal(call.options.expected.version, bundle.version)
  assert.equal(call.options.enabled, true)
  assert.equal(call.options.saveExact, true)
  assert.equal(call.options.approvedBuilds, undefined)
  assert.equal(call.options.requestId, restored.result.operationId)
  assert.equal(h.bundles[0].version, bundle.version)
})

test('delete revalidates its owner, version and removability before making any write', async () => {
  const bundle = registryBundle()
  const h = harness({ bundles: [bundle] })
  assert.equal(await h.engine.deleteBundle(bundle.name, bundle.version, 'no-lease'), null)
  assert.equal(byMethod(h, 'removeBundle').length, 0)
  const lease = await beginDelete(h)
  assert.equal(await h.engine.deleteBundle(bundle.name, bundle.version, 'another-owner'), null)
  assert.equal(byMethod(h, 'removeBundle').length, 0)
  const stale = await h.engine.deleteBundle(bundle.name, '9.9.9', lease.owner)
  assert.equal(stale.application, 'failed')
  assert.equal(stale.error.code, 'recycle-bin-precheck')
  assert.equal(byMethod(h, 'removeBundle').length, 0)
  assert.equal((await h.service.getState()).trash.records.length, 0)
  h.bundles[0].removable = false
  assert.equal((await h.engine.deleteBundle(bundle.name, bundle.version, lease.owner)).application, 'failed')
  assert.equal(byMethod(h, 'removeBundle').length, 0)
})

test('an explicit rejection removes the pending record and is returned without verification or retry', async () => {
  const bundle = registryBundle()
  const h = harness({ bundles: [bundle] })
  const explicit = { changed: false, application: 'failed', stage: 'remove', target: bundle.name, error: { code: 'operation-error', message: 'refused by Host' } }
  h.manager.removeBundle = async () => { h.calls.push({ method: 'removeBundle' }); return { ok: true, value: explicit } }
  const lease = await beginDelete(h)
  const raw = await h.engine.deleteBundle(bundle.name, bundle.version, lease.owner)
  assert.deepEqual(raw, explicit)
  assert.equal(byMethod(h, 'removeBundle').length, 1)
  assert.equal(byMethod(h, 'listBundles').length, 1)
  assert.equal((await h.service.getState()).trash.records.length, 0)
})

test('ambiguous delete failures reconcile once and never resend the destructive request', async () => {
  const bundle = registryBundle()
  const rejected = harness({ bundles: [bundle] })
  rejected.manager.removeBundle = async () => { rejected.calls.push({ method: 'removeBundle' }); return { ok: false, error: { message: 'transport lost' } } }
  let lease = await beginDelete(rejected)
  assert.equal(await rejected.engine.deleteBundle(bundle.name, bundle.version, lease.owner), null)
  assert.equal(byMethod(rejected, 'removeBundle').length, 1)
  assert.equal(byMethod(rejected, 'listBundles').length, 2)
  assert.equal((await rejected.service.getState()).trash.records.length, 0)

  const removed = harness({ bundles: [bundle] })
  removed.manager.removeBundle = async () => {
    removed.calls.push({ method: 'removeBundle' }); removed.bundles.length = 0; throw new Error('connection reset')
  }
  lease = await beginDelete(removed)
  assert.equal(await removed.engine.deleteBundle(bundle.name, bundle.version, lease.owner), null)
  assert.equal(byMethod(removed, 'removeBundle').length, 1)
  const state = await removed.service.getState()
  assert.equal(state.trash.records.length, 1)
  assert.equal(state.trash.records[0].status, 'available')
  assert.equal(state.trash.records[0].deletedAt, START)

  const unverifiable = harness({ bundles: [bundle] })
  let listCount = 0
  unverifiable.manager.listBundles = async () => {
    listCount += 1
    if (listCount === 1) return { ok: true, value: clone(unverifiable.bundles) }
    throw new Error('inventory offline')
  }
  unverifiable.manager.removeBundle = async () => { unverifiable.calls.push({ method: 'removeBundle' }); throw new Error('connection reset') }
  lease = await beginDelete(unverifiable)
  assert.equal(await unverifiable.engine.deleteBundle(bundle.name, bundle.version, lease.owner), null)
  assert.equal((await unverifiable.service.getState()).trash.records[0].status, 'deleting')
  assert.equal(byMethod(unverifiable, 'removeBundle').length, 1)
})

test('restore reports restart-required from host metadata and opens a restart case', async () => {
  const bundle = registryBundle()
  const h = harness()
  await seed(h, recordFor(bundle))
  h.manager.installBundle = async (spec, options) => {
    h.calls.push({ method: 'installBundle', spec, options: clone(options) })
    h.bundles.push({ name: bundle.name, version: bundle.version, enabled: options.enabled === true, installed: true })
    return { ok: true, value: { changed: true, application: 'restart-required', stage: 'install', target: spec, bundle: bundle.name, version: bundle.version } }
  }
  const answer = await h.engine.restore(recordFor(bundle).id)
  assert.equal(answer.result.outcome, 'needs-restart')
  const state = await h.service.getState()
  assert.equal(state.trash.records.length, 0)
  assert.equal(state.lease, null)
  assert.equal(state.history[0].needsRestart, true)
  assert.equal(state.history[0].status, 'completed')
  assert.equal(state.history[0].items[0].status, 'needs-restart')
  assert.equal(state.cases[0].needsRestart, true)
  assert.equal(state.cases[0].status, 'open')
  assert.equal(h.bundles[0].enabled, true)
})

test('a definite restore failure preserves reasons and approval needs, allowing a later manual retry', async () => {
  const bundle = registryBundle()
  const h = harness()
  const record = recordFor(bundle)
  await seed(h, record)
  const failure = { changed: true, application: 'failed', stage: 'install', target: record.name, error: { message: 'dependency installation failed' }, pendingBuilds: ['esbuild', 'sharp'] }
  let attempts = 0
  h.manager.installBundle = async (spec, options) => {
    h.calls.push({ method: 'installBundle', spec, options })
    attempts += 1
    if (attempts === 1) return { ok: true, value: failure }
    h.bundles.push({ name: bundle.name, version: bundle.version, enabled: options.enabled === true, installed: true })
    return { ok: true, value: { changed: true, application: 'applied', stage: 'install', target: spec } }
  }
  const answer = await h.engine.restore(record.id)
  assert.equal(answer.result.outcome, 'failed')
  let state = await h.service.getState()
  assert.equal(state.trash.records.length, 1)
  const failed = state.trash.records[0]
  assert.equal(failed.status, 'available')
  assert.equal(failed.attempts, 1)
  assert.match(failed.lastError, /dependency installation failed/)
  assert.match(failed.lastError, /esbuild、sharp/)
  assert.deepEqual(failed.pendingBuilds, ['esbuild', 'sharp'])
  assert.equal(state.lease, null)
  assert.equal(state.history[0].status, 'failed')
  assert.equal(state.cases.length, 1)
  assert.equal(answer.result.caseId, state.cases[0].id)
  assert.equal(h.manager.installBundle.length, 2)
  const retried = await h.engine.restore(record.id)
  assert.equal(retried.result.outcome, 'success')
  state = await h.service.getState()
  assert.equal(state.trash.records.length, 0)
  assert.equal(attempts, 2)
})

test('overridden without a verified target is failed; a contradictory success becomes unknown', async () => {
  const bundle = registryBundle()
  const h = harness()
  await seed(h, recordFor(bundle))
  h.manager.installBundle = async (spec) => ({ ok: true, value: { changed: true, application: 'overridden', stage: 'install', target: spec } })
  let answer = await h.engine.restore(recordFor(bundle).id)
  assert.equal(answer.result.outcome, 'failed')
  let state = await h.service.getState()
  assert.equal(state.trash.records[0].status, 'available')
  assert.match(state.trash.records[0].lastError, /未确认安装目标版本/)

  const other = harness()
  const second = recordFor(registryBundle('other-tool'))
  await seed(other, second)
  other.manager.installBundle = async (spec, options) => {
    other.bundles.push({ name: second.name, version: '9.9.9', installed: true, enabled: options.enabled })
    return { ok: true, value: { changed: true, application: 'applied', stage: 'install', target: spec } }
  }
  answer = await other.engine.restore(second.id)
  assert.equal(answer.result.outcome, 'unknown')
  state = await other.service.getState()
  assert.equal(state.trash.records[0].status, 'restore-unknown')
  assert.match(state.trash.records[0].lastError, /未确认目标名称和版本/)
  assert.equal(state.history[0].status, 'unknown')
})

test('a thrown restore becomes recoverable-history unknown, cannot retry, but can be cleared', async () => {
  const bundle = registryBundle()
  const h = harness()
  const record = recordFor(bundle)
  await seed(h, record)
  h.manager.installBundle = async () => { h.calls.push({ method: 'installBundle' }); throw new Error('socket closed while waiting') }
  const answer = await h.engine.restore(record.id)
  assert.equal(answer.result.outcome, 'unknown')
  let state = await h.service.getState()
  assert.equal(state.trash.records[0].status, 'restore-unknown')
  assert.match(state.trash.records[0].lastError, /socket closed/)
  assert.equal(state.trash.records[0].attempts, 1)
  assert.equal(state.lease, null)
  assert.equal(state.cases[0].status, 'open')
  assert.equal(state.history[0].status, 'unknown')
  await assert.rejects(h.engine.restore(record.id), (error) => error.code === 'not-restorable')
  assert.equal(byMethod(h, 'installBundle').length, 1)
  assert.equal((await h.engine.clear(record.id)).result, record.id)
  state = await h.service.getState()
  assert.equal(state.trash.records.length, 0)
})

test('expired records disappear through normal reads without deleting any installed files', async () => {
  const bundle = registryBundle()
  const h = harness({ bundles: [bundle] })
  await seed(h, recordFor(bundle))
  h.clock.now += TRASH_RETENTION_MS - 1
  assert.equal((await h.service.getState()).trash.records.length, 1)
  h.clock.now += 1
  const state = await h.service.getState()
  assert.equal(state.trash.records.length, 0)
  assert.equal(h.bundles.length, 1)
  await assert.rejects(h.engine.restore(recordFor(bundle).id), (error) => error.code === 'missing-record')
  assert.equal(byMethod(h, 'installBundle').length, 0)
})

test('in-flight trash records refuse overlapping clear, restore and other batch work', async () => {
  const h = harness()
  const record = recordFor(registryBundle())
  await seed(h, { ...record, status: 'restoring', attempts: 1 })
  await assert.rejects(h.engine.clear(record.id), (error) => error.code === 'busy')
  await assert.rejects(h.engine.restore(record.id), (error) => error.code === 'busy')
  await assert.rejects(beginDelete(h, 'another'), (error) => error.code === 'busy')
  assert.equal(byMethod(h, 'removeBundle').length, 0)
  assert.equal(byMethod(h, 'installBundle').length, 0)
})

test('boot recovery reconciles interrupted deleting and restoring intents without retrying mutations', async () => {
  const bundle = registryBundle()
  const deleting = harness()
  await seed(deleting, { ...recordFor(bundle), status: 'deleting', deletedAt: null, createdAt: START - 5000, wasEnabled: true })
  await deleting.engine.recoverInterrupted()
  let state = await deleting.service.getState()
  assert.equal(state.trash.records[0].status, 'available')
  assert.equal(state.trash.records[0].deletedAt, START - 5000)
  assert.equal(state.trash.records[0].expiresAt, START - 5000 + TRASH_RETENTION_MS)

  const stillThere = harness({ bundles: [bundle] })
  await seed(stillThere, { ...recordFor(bundle), status: 'deleting', deletedAt: null })
  await stillThere.engine.recoverInterrupted()
  assert.equal((await stillThere.service.getState()).trash.records.length, 0)

  const absent = harness()
  await seed(absent, { ...recordFor(bundle), status: 'restoring', attempts: 1 })
  await absent.engine.recoverInterrupted()
  state = await absent.service.getState()
  assert.equal(state.trash.records[0].status, 'available')
  assert.match(state.trash.records[0].lastError, /DSH 重启中断了恢复/)

  const installed = harness({ bundles: [bundle] })
  await seed(installed, { ...recordFor(bundle), status: 'restoring', attempts: 1 })
  await installed.engine.recoverInterrupted()
  assert.equal((await installed.service.getState()).trash.records.length, 0)

  const conflict = harness({ bundles: [{ ...bundle, version: '1.3.0' }] })
  await seed(conflict, { ...recordFor(bundle), status: 'restoring', attempts: 1 })
  await conflict.engine.recoverInterrupted()
  state = await conflict.service.getState()
  assert.equal(state.trash.records[0].status, 'restore-unknown')
  assert.match(state.trash.records[0].lastError, /存在不同版本/)

  for (const item of [deleting, stillThere, absent, installed, conflict]) {
    assert.equal(item.calls.filter((call) => call.method === 'removeBundle' || call.method === 'installBundle').length, 0)
  }
})

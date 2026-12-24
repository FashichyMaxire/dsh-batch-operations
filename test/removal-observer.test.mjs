import test from 'node:test'
import assert from 'node:assert/strict'
import { createStoreService, emptyState } from '../src/host/service.js'
import { createRecycleBinEngine } from '../src/host/recycle-bin.js'
import { createRemovalObserver, OBSERVATION_GRACE_MS } from '../src/host/removal-observer.js'
import { TRASH_RETENTION_MS, normalizeTrashState } from '../src/shared/recycle-bin.mjs'

const clone = (value) => structuredClone(value)
const START = Date.UTC(2026, 11, 24, 10, 0, 0)
const BOOT = 'boot-removal-observer-test'

function bundle(name = 'sample-tool', version = '1.2.3', extra = {}) {
  return {
    name, version, source: `${name}@${version}`, update: 'registry', enabled: true,
    removable: true, installed: true, availability: 'profile',
    meta: { title: { zh: '示例工具', en: 'Sample Tools' } }, moduleName: 'sample-module', ...extra,
  }
}

function harness({ bundles = [], now = START } = {}) {
  const clock = { now }
  let stored = emptyState()
  stored.bootId = BOOT
  let sequence = 0
  const service = createStoreService({
    read: async () => clone(stored), write: async (next) => { stored = clone(next) },
    now: () => clock.now, id: () => `test-${++sequence}`, bootId: BOOT,
  })
  const h = { clock, service, bundles: clone(bundles), calls: [], listeners: new Set(), scheduled: [] }
  h.manager = {
    async listBundles(options) {
      h.calls.push({ method: 'listBundles', options })
      if (h.failList) throw new Error('清单暂时不可用')
      const names = options?.names ? new Set(options.names) : null
      return { ok: true, value: clone(h.bundles.filter((item) => !names || names.has(item.name))) }
    },
  }
  h.createObserver = async () => {
    if (h.observer) h.observer.dispose()
    h.observer = createRemovalObserver({
      service, manager: h.manager, now: () => clock.now, id: () => `observer-${++sequence}`,
      subscribe: (handler) => { h.listeners.add(handler); return () => h.listeners.delete(handler) },
      schedule: (fn, delay) => { const task = { fn, delay }; h.scheduled.push(task); return task },
      unschedule: (task) => { h.scheduled = h.scheduled.filter((item) => item !== task) },
    })
    await h.observer.start()
    return h.observer
  }
  h.event = (event) => { for (const listener of h.listeners) listener(event) }
  h.remove = async (item, operationId = 'external-remove') => {
    h.event({ id: operationId, reason: 'remove', target: item.name, version: item.version, phase: 'started' })
    h.bundles = h.bundles.filter((entry) => entry.name !== item.name)
    h.event({ id: operationId, reason: 'remove', target: item.name, version: item.version, phase: 'settled' })
    await h.observer.flush()
  }
  h.install = async (item, operationId = 'external-install') => {
    h.event({ id: operationId, reason: 'install', target: item.name, version: item.version, phase: 'started' })
    h.bundles.push(item)
    h.event({ id: operationId, reason: 'install', target: item.name, version: item.version, phase: 'settled' })
    await h.observer.flush()
  }
  h.advance = async (milliseconds) => { clock.now += milliseconds; await h.observer.flush() }
  return h
}

test('observed removal stays pending through the grace period and records only light metadata after confirmation', async () => {
  const item = bundle()
  const h = harness({ bundles: [item] })
  const observer = await h.createObserver()
  assert.equal(h.listeners.size, 1)
  let state = await h.service.getState()
  assert.equal(state.trash.observer.enabled, true)
  assert.equal(state.trash.observer.lastError, null)
  assert.deepEqual(state.trash.pending, [])

  await h.remove(item)
  state = await h.service.getState()
  assert.equal(state.trash.records.length, 0)
  assert.equal(state.trash.pending.length, 1)
  const pending = state.trash.pending[0]
  assert.equal(pending.operationId, 'external-remove')
  assert.equal(pending.captureOrigin, 'observed')
  assert.equal(pending.deletedAt, START)
  assert.equal(pending.dueAt, START + OBSERVATION_GRACE_MS)
  assert.equal(pending.expiresAt, START + TRASH_RETENTION_MS)
  assert.equal(pending.sourceKind, 'registry')
  assert.equal(pending.source, null)
  assert.equal(pending.display.primary, '示例工具')
  assert.deepEqual(h.calls.map((call) => call.method), ['listBundles', 'listBundles'])

  await h.advance(OBSERVATION_GRACE_MS - 1)
  assert.equal((await h.service.getState()).trash.records.length, 0)
  await h.advance(1)
  state = await h.service.getState()
  assert.equal(state.trash.pending.length, 0)
  assert.equal(state.trash.records.length, 1)
  const record = state.trash.records[0]
  assert.equal(record.name, item.name)
  assert.equal(record.version, item.version)
  assert.equal(record.captureOrigin, 'observed')
  assert.equal(record.status, 'available')
  assert.equal(record.deletedAt, START)
  assert.equal(record.sourceKind, 'registry')
  assert.equal(record.wasEnabled, true)
  assert.equal(state.trash.observer.lastConfirmedAt, START + OBSERVATION_GRACE_MS)
  assert.equal(h.calls.every((call) => call.method === 'listBundles'), true, 'the observer never calls remove or install')
  assert.equal(JSON.stringify(record).includes('C:\\\\plugins'), false)
  observer.dispose()
  assert.equal(h.listeners.size, 0)
})

test('an update or quick reinstall reusing the name is not recorded as a deletion', async () => {
  const oldVersion = bundle('upgrade-tool', '1.0.0')
  const newVersion = bundle('upgrade-tool', '2.0.0')
  const sameVersion = bundle('reinstalled-tool', '3.0.0')
  const h = harness({ bundles: [oldVersion, sameVersion] })
  await h.createObserver()

  await h.remove(oldVersion, 'update-remove')
  await h.install(newVersion, 'update-install')
  await h.remove(sameVersion, 'reinstall-remove')
  await h.install(sameVersion, 'reinstall-install')
  assert.equal((await h.service.getState()).trash.pending.length, 2)
  await h.advance(OBSERVATION_GRACE_MS)
  const state = await h.service.getState()
  assert.deepEqual(state.trash.pending, [])
  assert.deepEqual(state.trash.records, [], 'both names still exist, so neither removal was a final deletion')
})

test('a removal that remains installed after failure is discarded rather than shown in the trash', async () => {
  const item = bundle('still-installed')
  const h = harness({ bundles: [item] })
  await h.createObserver()
  h.event({ id: 'failed-remove', reason: 'remove', target: item.name, version: item.version, phase: 'started' })
  h.event({ id: 'failed-remove', reason: 'remove', target: item.name, version: item.version, phase: 'settled' })
  await h.observer.flush()
  assert.equal((await h.service.getState()).trash.pending.length, 1)
  await h.advance(OBSERVATION_GRACE_MS)
  const state = await h.service.getState()
  assert.deepEqual(state.trash.pending, [])
  assert.deepEqual(state.trash.records, [])
})

test('a persisted pending removal is checked again after Host restart without resetting its age', async () => {
  const item = bundle('across-restart')
  const h = harness({ bundles: [item] })
  await h.createObserver()
  await h.remove(item)
  const saved = await h.service.getState()
  const deletedAt = saved.trash.pending[0].deletedAt
  h.observer.dispose()
  h.clock.now += 5000
  await h.createObserver()
  assert.equal((await h.service.getState()).trash.pending.length, 1)
  assert.equal(h.scheduled[0].delay >= OBSERVATION_GRACE_MS, true, 'startup gives a fresh short grace period')
  await h.advance(OBSERVATION_GRACE_MS)
  const state = await h.service.getState()
  assert.equal(state.trash.pending.length, 0)
  assert.equal(state.trash.records.length, 1)
  assert.equal(state.trash.records[0].deletedAt, deletedAt, 'retention starts at the confirmed removal time')
  assert.equal(state.trash.records[0].captureOrigin, 'observed')
})

test('a failed inventory confirmation retains pending data and retries instead of reporting a false deletion', async () => {
  const item = bundle('inventory-unavailable')
  const h = harness({ bundles: [item] })
  await h.createObserver()
  await h.remove(item)
  h.failList = true
  await h.advance(OBSERVATION_GRACE_MS)
  let state = await h.service.getState()
  assert.equal(state.trash.pending.length, 1)
  assert.deepEqual(state.trash.records, [])
  assert.match(state.trash.observer.lastError, /清单暂时不可用/)
  h.failList = false
  await h.observer.flush()
  state = await h.service.getState()
  assert.equal(state.trash.pending.length, 0)
  assert.equal(state.trash.records.length, 1)
  assert.equal(state.trash.observer.lastError, null)
})

test('the recycle-bin own delete keeps one batch-origin record and does not duplicate observer output', async () => {
  const item = bundle('batch-deleted')
  const h = harness({ bundles: [item] })
  const observer = await h.createObserver()
  h.manager.removeBundle = async (name) => {
    h.event({ id: 'batch-remove-event', reason: 'remove', target: name, version: item.version, phase: 'started' })
    h.bundles = h.bundles.filter((entry) => entry.name !== name)
    h.event({ id: 'batch-remove-event', reason: 'remove', target: name, version: item.version, phase: 'settled' })
    return { ok: true, value: { changed: true, application: 'applied', stage: 'remove', target: name } }
  }
  let sequence = 0
  const engine = createRecycleBinEngine({
    service: h.service, manager: h.manager, observer, now: () => h.clock.now, id: () => `engine-${++sequence}`,
  })
  const begun = await h.service.command({
    command: 'operation.begin', kind: 'delete', name: '删除测试', ownerId: 'test-owner',
    items: [{ name: item.name, action: 'delete', before: item.version }],
  })
  const raw = await engine.deleteBundle(item.name, item.version, 'test-owner')
  assert.equal(raw.application, 'applied')
  await observer.flush()
  await h.advance(OBSERVATION_GRACE_MS)
  const state = await h.service.getState()
  assert.equal(state.trash.records.length, 1)
  assert.equal(state.trash.records[0].captureOrigin, 'batch')
  assert.equal(state.trash.records[0].status, 'available')
  assert.deepEqual(state.trash.pending, [])
  assert.ok(begun.result.operationId)
})

test('an unsaved observer record is retried without losing its original deletion time', async () => {
  const item = bundle('save-retry')
  const h = harness({ bundles: [item] })
  await h.createObserver()
  const originalMutate = h.service.mutateTrash
  let attempts = 0
  h.service.mutateTrash = async (...args) => {
    attempts += 1
    // The observation save and the first scheduled retry both fail. The error
    // report can still be persisted, so the observer exposes the failure.
    if (attempts === 1 || attempts === 3) throw new Error('状态写入暂时失败')
    return originalMutate(...args)
  }
  await h.remove(item)
  h.service.mutateTrash = originalMutate
  let state = await h.service.getState()
  assert.equal(attempts, 4)
  assert.deepEqual(state.trash.pending, [], 'the failed write did not pretend to persist the observation')
  assert.match(state.trash.observer.lastError, /状态写入暂时失败/)
  await h.advance(OBSERVATION_GRACE_MS)
  state = await h.service.getState()
  assert.equal(state.trash.records.length, 1)
  assert.equal(state.trash.records[0].deletedAt, START)
  assert.equal(state.trash.observer.lastError, null)
})

test('a delayed or missed own-delete expectation leaves the original batch record in place', async () => {
  const item = bundle('batch-delayed-event')
  const h = harness({ bundles: [item] })
  const observer = await h.createObserver()
  h.manager.removeBundle = async (name) => {
    h.event({ id: 'batch-event-late', reason: 'remove', target: name, version: item.version, phase: 'started' })
    h.bundles = h.bundles.filter((entry) => entry.name !== name)
    h.event({ id: 'batch-event-late', reason: 'remove', target: name, version: item.version, phase: 'settled' })
    return { ok: true, value: { changed: true, application: 'applied', stage: 'remove', target: name } }
  }
  let sequence = 0
  // Deliberately omit the observer here: its event arrives without expectManaged.
  const engine = createRecycleBinEngine({
    service: h.service, manager: h.manager, now: () => h.clock.now, id: () => `delayed-${++sequence}`,
  })
  await h.service.command({
    command: 'operation.begin', kind: 'delete', name: '删除测试', ownerId: 'test-owner',
    items: [{ name: item.name, action: 'delete', before: item.version }],
  })
  const raw = await engine.deleteBundle(item.name, item.version, 'test-owner')
  assert.equal(raw.application, 'applied')
  await observer.flush()
  assert.equal((await h.service.getState()).trash.pending.length, 1)
  await h.advance(OBSERVATION_GRACE_MS)
  const state = await h.service.getState()
  assert.equal(state.trash.records.length, 1)
  assert.equal(state.trash.records[0].captureOrigin, 'batch')
  assert.deepEqual(state.trash.pending, [])
})

test('old recycle-bin state migrates with batch defaults and empty observer state', () => {
  const normalized = normalizeTrashState({ version: 1, records: [{ id: 'legacy', name: 'tool', status: 'available', createdAt: START, deletedAt: START }] })
  assert.equal(normalized.version, 2)
  assert.equal(normalized.records[0].captureOrigin, 'batch')
  assert.deepEqual(normalized.pending, [])
  assert.deepEqual(normalized.observer, { enabled: false, lastEventAt: null, lastConfirmedAt: null, lastError: null })
})

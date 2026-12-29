import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseManual } from '../scripts/manual.mjs'

let definition
globalThis.window = {
  __ModuleLoader__: {
    load(next) {
      definition = next
    },
  },
}

await import(pathToFileURL(path.resolve(import.meta.dirname, '..', 'client.js')).href)

const fakeReact = {
  Fragment: 'Fragment',
  createElement(type, props, ...children) {
    return {
      type,
      props: {
        ...(props || {}),
        children: children.length <= 1 ? children[0] : children,
      },
    }
  },
  useState() {
    return [undefined, () => {}]
  },
  useEffect() {},
  useRef(initial) {
    return { current: initial }
  },
}

const plugin = definition.factory((name) => {
  if (name === 'react') return fakeReact
  throw new Error(`unexpected client dependency: ${name}`)
})

const {
  createBatchEngine,
  updateCandidate,
  classifyUpdateResult,
  classifyAutoEnableResult,
  unwrapRemote,
  readStoredMode,
  rememberMode,
  MODE_STORAGE_KEY,
  readStoredCheckMode,
  rememberCheckMode,
  CHECK_MODE_STORAGE_KEY,
  readStoredAutoEnableCompatible,
  rememberAutoEnableCompatible,
  AUTO_ENABLE_STORAGE_KEY,
  DEFAULT_AUTO_ENABLE_COMPATIBLE,
  SNAPSHOT_STORAGE_KEY,
  normalizeSnapshot,
  readStoredSnapshot,
  writeStoredSnapshot,
  incompatibilityGroups,
  classifyDisableResult,
  BatchUpdateView,
  DisableReport,
  createManagementEngine,
  bundleEligibility,
  normalizeManagedBundles,
  classifyManagedBundle,
  groupManagedBundles,
  managedSectionsForView,
  visibleBundlesForView,
  suggestionsForView,
  nativeDetailEligible,
  detailDestination,
  NATIVE_HIDDEN_BUNDLES,
  NATIVE_DESKTOP_ONLY_BUNDLES,
  classifyChangeResult,
  BatchOperationsView,
  BatchManagementView,
  LocalBundleDetail,
  PluginName,
  createCustomGroupStore,
  createFoldStore,
  buildManagedSections,
  suggestManagedItems,
  customGroupNamesFor,
  customGroupReminders,
  CUSTOM_GROUPS_STORAGE_KEY,
  FOLDED_GROUPS_STORAGE_KEY,
  WORKBENCH_FOLDS_STORAGE_KEY,
  DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
  Hub,
  MAX_CUSTOM_GROUPS,
  MAX_GROUP_MEMBERS,
  MANUAL_DATA,
  GUIDES,
  guideById,
  firstVisibleGuideTarget,
  searchManual,
  manualExcerpt,
  HELP_CSS,
  RecycleBinPanel,
  RecycleBinIndicator,
  TrashConfirmDialog,
  RECYCLE_BIN_CSS,
} = plugin.__testing

const flush = () => new Promise((resolve) => setImmediate(resolve))
const REGISTRY = 'https://registry.npmjs.org/'

function sequentialEngine(options) {
  const engine = createBatchEngine(options)
  assert.equal(engine.setMode('sequential'), true)
  return engine
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function collectText(node, out = []) {
  if (node == null || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out)
    return out
  }
  if (typeof node === 'object' && node.props) {
    if (typeof node.type === 'function') return collectText(node.type(node.props), out)
    if (node.type !== 'style') collectText(node.props.children, out)
  }
  return out
}

function renderView(engine) {
  const original = fakeReact.useState
  fakeReact.useState = (initial) => [typeof initial === 'function' ? initial() : initial, () => {}]
  try {
    return BatchUpdateView({ engine })
  } finally {
    fakeReact.useState = original
  }
}

function findNode(node, predicate) {
  if (node == null || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findNode(child, predicate)
      if (found) return found
    }
    return null
  }
  if (typeof node === 'object' && node.props) {
    if (typeof node.type === 'function') return findNode(node.type(node.props), predicate)
    if (node.type === 'style') return null
    if (predicate(node)) return node
    return findNode(node.props.children, predicate)
  }
  return null
}

function stable(version, extra = {}) {
  return {
    version,
    bundle: true,
    prerelease: false,
    incompatible: undefined,
    deprecated: undefined,
    ...extra,
  }
}

function listed(versions, options = {}) {
  return {
    status: 'listed',
    installed: options.installed ?? '1.0.0',
    registry: 'registry' in options ? options.registry : REGISTRY,
    versions,
  }
}

function registryBundle(name) {
  return { name, version: '1.0.0', update: 'registry' }
}

function incompatibleBundle(name, options = {}) {
  const {
    version = '1.0.0',
    enabled = true,
    runtimeVersion = '1.2.0',
    requirements = { 'engines.dsh': '>=2.0.0' },
    readOnlyReason,
    code = 'incompatible-version',
  } = options
  const bundle = {
    name,
    version,
    enabled,
    error: {
      code,
      incompatible: [{ name, version, runtimeVersion, requirements }],
    },
  }
  if (readOnlyReason !== undefined) bundle.readOnlyReason = readOnlyReason
  return bundle
}

function success() {
  return { step: 'install', result: { application: 'applied' } }
}

function remoteOk(value) {
  return { ok: true, value }
}

function remoteFail(message, code = 'transport') {
  return { ok: false, error: { code, message } }
}

function asRemoteEnvelope(value) {
  return value && typeof value === 'object' && typeof value.ok === 'boolean'
    ? value
    : remoteOk(value)
}

function harness({ bundles, versions, updateBundle, setBundleEnabled } = {}) {
  const calls = { listBundles: 0, listVersions: [], updateBundle: [], setBundleEnabled: [] }
  let bundleSource = bundles ?? []
  const manager = {
    async listBundles(options) {
      calls.listBundles += 1
      assert.deepEqual(options, {})
      if (typeof bundleSource === 'function') return asRemoteEnvelope(await bundleSource())
      return remoteOk(bundleSource)
    },
    async listVersions(name, options) {
      calls.listVersions.push({ name, options })
      const answer = typeof versions === 'function' ? versions(name) : versions?.[name]
      if (answer instanceof Error) throw answer
      const value = typeof answer === 'function' ? await answer(name) : await answer
      return asRemoteEnvelope(value)
    },
    async updateBundle(name, version, options) {
      calls.updateBundle.push({ name, version, options })
      if (updateBundle) return asRemoteEnvelope(await updateBundle(name, version, options))
      return remoteOk(success())
    },
    async setBundleEnabled(name, enabled) {
      calls.setBundleEnabled.push({ name, enabled })
      if (setBundleEnabled) return asRemoteEnvelope(await setBundleEnabled(name, enabled))
      return remoteOk({ application: 'applied', changed: true, enabled })
    },
  }
  return {
    calls,
    setBundles(next) {
      bundleSource = next
    },
    manager,
  }
}

test('unwrapRemote consumes generated Remote envelopes, preserves raw payloads, and rejects failed envelopes', async () => {
  const payload = listed([stable('2.0.0')])
  assert.equal(unwrapRemote(remoteOk(payload)), payload)
  assert.equal(unwrapRemote(payload), payload)
  assert.equal(unwrapRemote(undefined), undefined)
  assert.throws(
    () => unwrapRemote(remoteFail('rate limited', 'registry-refused')),
    (error) => error instanceof Error && error.message === 'registry-refused：rate limited',
  )
})

test('updateCandidate picks the newest stable, compatible, non-deprecated bundle and skips blocked versions', () => {
  const versions = [
    stable('5.0.0', { incompatible: { reason: 'needs newer DSH' } }),
    stable('4.0.0', { deprecated: { reason: 'old' } }),
    stable('3.0.0', { prerelease: true }),
    stable('2.0.0', { bundle: false }),
    stable('1.5.0'),
    stable('1.4.0'),
  ]
  assert.equal(updateCandidate(listed(versions)).version, '1.5.0')
  assert.equal(updateCandidate(listed([stable('1.0.0', { incompatible: {} })])), undefined)
  assert.equal(updateCandidate(listed([stable('1.0.0', { bundle: false })])), undefined)
  assert.equal(updateCandidate(listed([])), undefined)
  assert.equal(updateCandidate({ status: 'refused' }), undefined)
})

test('scan checks only registry bundles except itself, in order, and defaults every candidate to selected', async () => {
  const { manager, calls } = harness({
    bundles: [
      registryBundle('zeta'),
      { name: 'git-plugin', version: '1.0.0', update: 'git' },
      { ...registryBundle('dsh-batch-operations'), version: '0.1.0' },
      registryBundle('alpha'),
    ],
    versions: {
      zeta: listed([stable('2.0.0')], { installed: '1.0.0' }),
      alpha: listed([stable('3.0.0')], {
        installed: '2.0.0',
        registry: 'https://mirror.example.test/npm',
      }),
    },
  })
  const transitions = []
  const engine = createBatchEngine({ manager, now: () => 42 })
  engine.subscribe(() => transitions.push(engine.getState().scan.phase))

  await engine.scan()
  const state = engine.getState()
  assert.deepEqual(calls.listVersions.map((call) => call.name), ['zeta', 'alpha'])
  assert.deepEqual(state.scan.skipped, [])
  assert.deepEqual(state.scan.failures, [])
  assert.equal(state.scan.phase, 'done')
  assert.equal(state.scan.checkedAt, 42)
  assert.deepEqual(
    state.candidates.map(({ name, current, target, registry }) => ({ name, current, target, registry })),
    [
      { name: 'zeta', current: '1.0.0', target: '2.0.0', registry: REGISTRY },
      {
        name: 'alpha',
        current: '2.0.0',
        target: '3.0.0',
        registry: 'https://mirror.example.test/npm',
      },
    ],
  )
  assert.deepEqual([...state.selected], ['zeta', 'alpha'])
  assert.ok(transitions.includes('checking'))

  assert.equal(engine.toggle('zeta', false), true)
  assert.deepEqual([...engine.getState().selected], ['alpha'])
  engine.selectNone()
  assert.equal(engine.getState().selected.size, 0)
  assert.equal(engine.toggle('missing', true), false)
  engine.selectAll()
  assert.deepEqual([...engine.getState().selected], ['zeta', 'alpha'])
  assert.equal(calls.updateBundle.length, 0)
})

test('startBatch updates only selected candidates, waits for each promise, and preserves choices after recheck', async () => {
  const names = ['a', 'b', 'c', 'd']
  const pending = []
  let active = 0
  let maxActive = 0
  const { manager, calls } = harness({
    bundles: names.map(registryBundle),
    versions: Object.fromEntries(names.map((name) => [name, listed([stable('2.0.0')])])),
    updateBundle(name) {
      active += 1
      maxActive = Math.max(maxActive, active)
      const gate = deferred()
      pending.push({ name, gate })
      return gate.promise.finally(() => {
        active -= 1
      })
    },
  })
  let requestSequence = 0
  const engine = sequentialEngine({
    manager,
    createRequestId: () => `request-${++requestSequence}`,
  })
  await engine.scan()
  engine.toggle('a', false)
  engine.toggle('d', false)
  assert.deepEqual([...engine.getState().selected], ['b', 'c'])

  const batchPromise = engine.startBatch()
  assert.equal(await engine.startBatch(), null)
  await flush()
  assert.deepEqual(calls.updateBundle.map((call) => call.name), ['b'])
  assert.equal(pending.length, 1)
  assert.equal(engine.getState().batch.phase, 'running')
  assert.equal(engine.getState().batch.items[0].status, 'updating')

  const selectedDuringRun = [...engine.getState().selected]
  engine.selectAll()
  engine.selectNone()
  engine.toggle('a', true)
  assert.deepEqual([...engine.getState().selected], selectedDuringRun)
  assert.equal(await engine.scan(), null)

  pending[0].gate.resolve(success())
  await flush()
  assert.deepEqual(calls.updateBundle.map((call) => call.name), ['b', 'c'])
  assert.equal(pending.length, 2)
  assert.equal(maxActive, 1)
  assert.deepEqual(calls.updateBundle[0].options, {
    registry: REGISTRY,
    requestId: 'request-1',
  })
  assert.equal(calls.updateBundle[0].version, '2.0.0')
  assert.deepEqual(calls.updateBundle[1].options, {
    registry: REGISTRY,
    requestId: 'request-2',
  })

  pending[1].gate.resolve(success())
  await batchPromise
  assert.equal(maxActive, 1)
  assert.deepEqual(calls.updateBundle.map((call) => call.name), ['b', 'c'])
  assert.equal(calls.listVersions.length, 8, 'initial check plus one final recheck')
  assert.equal(calls.updateBundle.length, 2)
  const state = engine.getState()
  assert.equal(state.scan.phase, 'done')
  assert.equal(state.batch.phase, 'complete')
  assert.deepEqual(state.batch.items.map((item) => item.status), ['updated', 'updated'])
  assert.deepEqual([...state.selected], ['b', 'c'])
  assert.equal(state.candidates.length, 4)
})

test('update modes default to parallel, reject invalid or unchanged switches, and stay fixed during a run', async () => {
  const gate = deferred()
  const { manager } = harness({
    bundles: [registryBundle('a')],
    versions: { a: listed([stable('2.0.0')]) },
    updateBundle: async () => gate.promise,
  })
  const engine = createBatchEngine({ manager })
  assert.equal(engine.getState().mode, 'parallel')
  assert.equal(engine.getState().parallelLimit, 3)
  assert.equal(engine.setMode('invalid'), false)
  assert.equal(engine.setMode('parallel'), false)
  assert.equal(engine.setMode('sequential'), true)
  assert.equal(engine.getState().mode, 'sequential')
  assert.equal(engine.setMode('parallel'), true)

  const fallback = createBatchEngine({ manager, mode: 'invalid', parallelLimit: 0 })
  assert.equal(fallback.getState().mode, 'parallel')
  assert.equal(fallback.getState().parallelLimit, 1)

  await engine.scan()
  const run = engine.startBatch()
  await flush()
  assert.equal(engine.setMode('sequential'), false)
  assert.equal(engine.getState().mode, 'parallel')
  assert.equal(engine.getState().batch.mode, 'parallel')
  gate.resolve(success())
  await run
  assert.equal(engine.getState().batch.phase, 'complete')
  assert.equal(engine.setMode('sequential'), true)
  assert.equal(engine.getState().mode, 'sequential')
})

test('parallel mode starts up to three selected items, refills freed slots in order, and rechecks once', async () => {
  const names = ['a', 'b', 'c', 'd', 'e']
  const pending = []
  let active = 0
  let maxActive = 0
  const { manager, calls } = harness({
    bundles: names.map(registryBundle),
    versions: Object.fromEntries(names.map((name) => [name, listed([stable('2.0.0')])])),
    updateBundle(name) {
      active += 1
      maxActive = Math.max(maxActive, active)
      const gate = deferred()
      pending.push({ name, gate })
      return gate.promise.finally(() => {
        active -= 1
      })
    },
  })
  let requestSequence = 0
  const engine = createBatchEngine({
    manager,
    createRequestId: () => `request-${++requestSequence}`,
  })
  await engine.scan()
  const run = engine.startBatch()
  assert.equal(await engine.startBatch(), null)
  await flush()

  assert.deepEqual(calls.updateBundle.map((call) => call.name), ['a', 'b', 'c'])
  assert.equal(maxActive, 3)
  assert.deepEqual(
    engine.getState().batch.items.map((item) => item.status),
    ['updating', 'updating', 'updating', 'pending', 'pending'],
  )
  assert.equal(engine.getState().batch.mode, 'parallel')

  pending[0].gate.resolve(success())
  await flush()
  assert.deepEqual(calls.updateBundle.map((call) => call.name), ['a', 'b', 'c', 'd'])
  assert.deepEqual(
    engine.getState().batch.items.map((item) => item.status),
    ['updated', 'updating', 'updating', 'updating', 'pending'],
  )
  assert.equal(maxActive, 3)

  pending[2].gate.resolve(success())
  await flush()
  assert.deepEqual(calls.updateBundle.map((call) => call.name), ['a', 'b', 'c', 'd', 'e'])
  assert.deepEqual(
    engine.getState().batch.items.map((item) => item.status),
    ['updated', 'updating', 'updated', 'updating', 'updating'],
  )
  assert.equal(maxActive, 3)

  pending[3].gate.resolve(success())
  await flush()
  assert.deepEqual(
    engine.getState().batch.items.map((item) => item.status),
    ['updated', 'updating', 'updated', 'updated', 'updating'],
  )

  pending[1].gate.resolve(success())
  pending[4].gate.resolve(success())
  await run
  const state = engine.getState()
  assert.equal(maxActive, 3)
  assert.equal(calls.updateBundle.length, 5)
  assert.deepEqual(calls.updateBundle.map((call) => call.name), names)
  assert.deepEqual(
    calls.updateBundle.map((call) => call.options.requestId),
    ['request-1', 'request-2', 'request-3', 'request-4', 'request-5'],
  )
  assert.equal(calls.listVersions.length, 10, 'initial check plus one final recheck')
  assert.equal(calls.listBundles, 2)
  assert.equal(state.batch.phase, 'complete')
  assert.deepEqual(state.batch.items.map((item) => item.status), Array(5).fill('updated'))
})

test('resolved per-plugin failures do not stop parallel workers from refilling slots', async () => {
  const names = ['a', 'b', 'c', 'd']
  const pending = []
  let active = 0
  let maxActive = 0
  const { manager, calls } = harness({
    bundles: names.map(registryBundle),
    versions: Object.fromEntries(names.map((name) => [name, listed([stable('2.0.0')])])),
    updateBundle(name) {
      active += 1
      maxActive = Math.max(maxActive, active)
      const gate = deferred()
      pending.push({ name, gate })
      return gate.promise.finally(() => {
        active -= 1
      })
    },
  })
  const engine = createBatchEngine({ manager, parallelLimit: 2 })
  await engine.scan()
  const run = engine.startBatch()
  await flush()
  assert.deepEqual(pending.map((entry) => entry.name), ['a', 'b'])

  pending[0].gate.resolve({ step: 'check', result: { code: 'not-publishable' } })
  await flush()
  assert.deepEqual(calls.updateBundle.map((call) => call.name), ['a', 'b', 'c'])
  assert.deepEqual(
    engine.getState().batch.items.map((item) => item.status),
    ['rejected', 'updating', 'updating', 'pending'],
  )

  pending[2].gate.resolve({
    step: 'install',
    result: { application: 'failed', error: { code: 'install' } },
    restore: { application: 'applied' },
  })
  await flush()
  assert.deepEqual(calls.updateBundle.map((call) => call.name), ['a', 'b', 'c', 'd'])
  assert.deepEqual(
    engine.getState().batch.items.map((item) => item.status),
    ['rejected', 'updating', 'restored', 'updating'],
  )

  pending[1].gate.resolve(success())
  pending[3].gate.resolve({
    step: 'install',
    result: { application: 'restart-required', restartReason: 'no-hmr' },
  })
  await run
  const state = engine.getState()
  assert.equal(maxActive, 2)
  assert.equal(calls.listVersions.length, 8)
  assert.equal(state.batch.phase, 'complete')
  assert.deepEqual(
    state.batch.items.map((item) => item.status),
    ['rejected', 'updated', 'restored', 'restart'],
  )
})

for (const [label, fail, detailPattern] of [
  ['a thrown error', (gate) => gate.reject(new Error('connection lost')), /connection lost/],
  [
    'a failed Remote envelope',
    (gate) => gate.resolve(remoteFail('connection lost', 'host-unreachable')),
    /host-unreachable：connection lost/,
  ],
]) {
  test(`parallel ${label} stops launching, lets in-flight items settle, then interrupts without rechecking`, async () => {
    const names = ['a', 'b', 'c', 'd', 'e']
    const pending = []
    let active = 0
    const { manager, calls } = harness({
      bundles: names.map(registryBundle),
      versions: Object.fromEntries(names.map((name) => [name, listed([stable('2.0.0')])])),
      updateBundle(name) {
        active += 1
        const gate = deferred()
        pending.push({ name, gate })
        return gate.promise.finally(() => {
          active -= 1
        })
      },
    })
    const engine = createBatchEngine({ manager })
    await engine.scan()
    const run = engine.startBatch()
    await flush()
    assert.deepEqual(calls.updateBundle.map((call) => call.name), ['a', 'b', 'c'])
    assert.equal(active, 3)

    fail(pending[1].gate)
    await flush()
    let state = engine.getState()
    assert.deepEqual(calls.updateBundle.map((call) => call.name), ['a', 'b', 'c'])
    assert.equal(active, 2)
    assert.equal(state.batch.phase, 'running')
    assert.deepEqual(
      state.batch.items.map((item) => item.status),
      ['updating', 'unknown', 'updating', 'pending', 'pending'],
    )
    assert.match(state.batch.items[1].detail, detailPattern)

    pending[0].gate.resolve(success())
    await flush()
    state = engine.getState()
    assert.deepEqual(calls.updateBundle.map((call) => call.name), ['a', 'b', 'c'])
    assert.equal(state.batch.phase, 'running', 'must wait for the other in-flight item')
    assert.deepEqual(
      state.batch.items.map((item) => item.status),
      ['updated', 'unknown', 'updating', 'pending', 'pending'],
    )

    pending[2].gate.resolve(success())
    await run
    state = engine.getState()
    assert.equal(active, 0)
    assert.deepEqual(calls.updateBundle.map((call) => call.name), ['a', 'b', 'c'])
    assert.equal(calls.listVersions.length, 5, 'no automatic recheck after a transport failure')
    assert.equal(calls.listBundles, 1)
    assert.equal(state.batch.phase, 'interrupted')
    assert.deepEqual(
      state.batch.items.map((item) => item.status),
      ['updated', 'unknown', 'updated', 'pending', 'pending'],
    )
    assert.deepEqual(state.candidates, [])
    assert.equal(state.selected.size, 0)
  })
}

test('stored update mode falls back safely and preference writes are best effort', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const data = new Map()
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem(key) {
          return data.get(key) ?? null
        },
        setItem(key, value) {
          data.set(key, String(value))
        },
      },
    })
    assert.equal(readStoredMode(), 'parallel')
    assert.equal(rememberMode('sequential'), true)
    assert.equal(data.get(MODE_STORAGE_KEY), 'sequential')
    assert.equal(readStoredMode(), 'sequential')
    data.set(MODE_STORAGE_KEY, 'invalid')
    assert.equal(readStoredMode(), 'parallel')
    assert.equal(rememberMode('invalid'), false)

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem() {
          throw new Error('storage unavailable')
        },
        setItem() {
          throw new Error('storage unavailable')
        },
      },
    })
    assert.equal(readStoredMode(), 'parallel')
    assert.equal(rememberMode('sequential'), false)
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  }
})

test('recheck keeps an unchecked candidate unchecked and defaults a newly appearing candidate to checked', async () => {
  const { manager, setBundles } = harness({
    bundles: [registryBundle('a'), registryBundle('b')],
    versions: {
      a: listed([stable('2.0.0')]),
      b: listed([stable('2.0.0')]),
      c: listed([stable('2.0.0')]),
    },
  })
  const engine = sequentialEngine({ manager })
  await engine.scan()
  engine.toggle('b', false)
  setBundles([registryBundle('a'), registryBundle('b'), registryBundle('c')])
  await engine.scan()
  assert.deepEqual([...engine.getState().selected], ['a', 'c'])
})

test('classifyUpdateResult covers applied, restart, refusal, restoration, approval and manual recovery', () => {
  assert.equal(classifyUpdateResult(success()).status, 'updated')
  assert.equal(
    classifyUpdateResult({
      step: 'install',
      result: { application: 'restart-required', restartReason: 'no-hmr' },
    }).status,
    'restart',
  )
  assert.equal(
    classifyUpdateResult({ step: 'check', result: { code: 'target-incompatible' } }).status,
    'rejected',
  )
  assert.equal(
    classifyUpdateResult({ step: 'remove', result: { code: 'remove-failed' } }).status,
    'remove-failed',
  )
  assert.equal(
    classifyUpdateResult({
      step: 'install',
      result: { application: 'failed', error: { code: 'install-error', message: 'boom' } },
      restore: { application: 'applied' },
    }).status,
    'restored',
  )
  assert.equal(
    classifyUpdateResult({
      step: 'install',
      result: { application: 'failed', error: { code: 'install-error' } },
      restore: { application: 'failed', error: { code: 'restore-error' } },
    }).status,
    'manual',
  )
  const approval = classifyUpdateResult({
    step: 'install',
    result: {
      application: 'failed',
      error: { code: 'build-scripts-blocked' },
      pendingBuilds: ['esbuild', 'sharp'],
    },
  })
  assert.equal(approval.status, 'approval')
  assert.deepEqual(approval.pendingBuilds, ['esbuild', 'sharp'])
  assert.match(approval.detail, /esbuild/)
  assert.equal(
    classifyUpdateResult({
      step: 'install',
      result: { application: 'cancelled', error: { code: 'cancelled' } },
    }).status,
    'failed',
  )
  assert.equal(classifyUpdateResult(undefined).status, 'unknown')
  assert.equal(classifyUpdateResult({ step: 'unexpected' }).status, 'unknown')
})

test('resolved per-plugin failures are reported and do not block later queued items', async () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f']
  const answers = {
    a: { step: 'check', result: { code: 'not-publishable' } },
    b: {
      step: 'install',
      result: { application: 'failed', error: { code: 'blocked' }, pendingBuilds: ['sharp'] },
    },
    c: {
      step: 'install',
      result: { application: 'failed', error: { code: 'install' } },
      restore: { application: 'applied' },
    },
    d: {
      step: 'install',
      result: { application: 'failed', error: { code: 'install' } },
      restore: { application: 'failed', error: { code: 'restore' } },
    },
    e: {
      step: 'install',
      result: { application: 'restart-required', restartReason: 'no-hmr' },
    },
    f: success(),
  }
  const { manager, calls } = harness({
    bundles: names.map(registryBundle),
    versions: Object.fromEntries(names.map((name) => [name, listed([stable('2.0.0')])])),
    updateBundle: async (name) => answers[name],
  })
  const engine = sequentialEngine({ manager })
  await engine.scan()
  await engine.startBatch()
  const state = engine.getState()
  assert.deepEqual(calls.updateBundle.map((call) => call.name), names)
  assert.deepEqual(
    state.batch.items.map((item) => item.status),
    ['rejected', 'approval', 'restored', 'manual', 'restart', 'updated'],
  )
  assert.deepEqual(state.batch.items[1].pendingBuilds, ['sharp'])
  assert.equal(state.batch.phase, 'complete')
  assert.equal(state.scan.phase, 'done')
  assert.match(state.batch.items[2].detail, /已恢复旧版/)
  assert.match(state.batch.items[3].detail, /恢复旧版也失败/)
})

test('a rejected updateBundle request marks the current item unknown, stops the queue and disables stale choices', async () => {
  const names = ['a', 'b', 'c']
  const { manager, calls } = harness({
    bundles: names.map(registryBundle),
    versions: Object.fromEntries(names.map((name) => [name, listed([stable('2.0.0')])])),
    updateBundle: async (name) => {
      if (name === 'b') throw new Error('connection lost')
      return success()
    },
  })
  const engine = sequentialEngine({ manager })
  await engine.scan()
  await engine.startBatch()
  const state = engine.getState()
  assert.deepEqual(calls.updateBundle.map((call) => call.name), ['a', 'b'])
  assert.equal(calls.listVersions.length, 3, 'no auto recheck after a transport failure')
  assert.equal(state.batch.phase, 'interrupted')
  assert.deepEqual(state.batch.items.map((item) => item.status), ['updated', 'unknown', 'pending'])
  assert.match(state.batch.items[1].detail, /connection lost/)
  assert.deepEqual(state.candidates, [])
  assert.equal(state.selected.size, 0)
  assert.equal(state.scan.phase, 'done')
})

test('a failed updateBundle Remote envelope marks the current item unknown, stops the queue and disables stale choices', async () => {
  const names = ['a', 'b', 'c']
  const { manager, calls } = harness({
    bundles: names.map(registryBundle),
    versions: Object.fromEntries(names.map((name) => [name, listed([stable('2.0.0')])])),
    updateBundle: async (name) => {
      if (name === 'b') return remoteFail('connection lost', 'host-unreachable')
      return success()
    },
  })
  const engine = sequentialEngine({ manager })
  await engine.scan()
  await engine.startBatch()
  const state = engine.getState()
  assert.deepEqual(calls.updateBundle.map((call) => call.name), ['a', 'b'])
  assert.equal(calls.listVersions.length, 3, 'no auto recheck after a lost Remote answer')
  assert.equal(state.batch.phase, 'interrupted')
  assert.deepEqual(state.batch.items.map((item) => item.status), ['updated', 'unknown', 'pending'])
  assert.match(state.batch.items[1].detail, /host-unreachable：connection lost/)
  assert.deepEqual(state.candidates, [])
  assert.equal(state.selected.size, 0)
  assert.equal(state.scan.phase, 'done')
})

test('partial version-query failures are surfaced while confirmed candidates stay actionable', async () => {
  const { manager } = harness({
    bundles: [registryBundle('a'), registryBundle('b')],
    versions: {
      a: new Error('network timeout'),
      b: listed([stable('2.0.0')]),
    },
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  const state = engine.getState()
  assert.equal(state.scan.phase, 'done')
  assert.equal(state.scan.failures.length, 1)
  assert.equal(state.scan.failures[0].name, 'a')
  assert.match(state.scan.failures[0].reason, /network timeout/)
  assert.deepEqual(state.candidates.map((candidate) => candidate.name), ['b'])
  assert.deepEqual([...state.selected], ['b'])
})

test('a failed listVersions Remote envelope is reported as a failed query while other candidates stay actionable', async () => {
  const { manager } = harness({
    bundles: [registryBundle('a'), registryBundle('b')],
    versions: {
      a: remoteFail('network timeout', 'host-unreachable'),
      b: listed([stable('2.0.0')]),
    },
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  const state = engine.getState()
  assert.equal(state.scan.phase, 'done')
  assert.equal(state.scan.failures.length, 1)
  assert.equal(state.scan.failures[0].name, 'a')
  assert.match(state.scan.failures[0].reason, /host-unreachable：network timeout/)
  assert.deepEqual(state.candidates.map((candidate) => candidate.name), ['b'])
  assert.deepEqual([...state.selected], ['b'])
})

test('a refused version list is reported as a failed query, not as up to date', async () => {
  const { manager } = harness({
    bundles: [registryBundle('a')],
    versions: {
      a: { status: 'refused', problem: 'registry-refused', reason: 'rate limited' },
    },
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  const state = engine.getState()
  assert.equal(state.candidates.length, 0)
  assert.equal(state.scan.skipped.length, 0)
  assert.equal(state.scan.failures.length, 1)
  assert.match(state.scan.failures[0].reason, /rate limited/)
})

test('a failed bundle list becomes an error state and a zero-selection batch makes no Host call', async () => {
  const { manager, calls } = harness({
    bundles: [registryBundle('a')],
    versions: { a: listed([stable('2.0.0')]) },
    updateBundle: async () => {
      throw new Error('must not be called')
    },
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  engine.selectNone()
  assert.equal(await engine.startBatch(), null)
  assert.equal(calls.updateBundle.length, 0)

  const { manager: broken, calls: brokenCalls } = harness({
    bundles: () => {
      throw new Error('bundle list unavailable')
    },
  })
  const second = createBatchEngine({ manager: broken, now: () => 99 })
  await second.scan()
  const state = second.getState()
  assert.equal(state.scan.phase, 'error')
  assert.match(state.scan.error, /bundle list unavailable/)
  assert.equal(state.candidates.length, 0)
  assert.equal(brokenCalls.updateBundle.length, 0)
})

test('a failed listBundles Remote envelope becomes an error state', async () => {
  const { manager, calls } = harness({
    bundles: async () => remoteFail('manager offline', 'unavailable'),
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  const state = engine.getState()
  assert.equal(state.scan.phase, 'error')
  assert.match(state.scan.error, /unavailable：manager offline/)
  assert.equal(state.candidates.length, 0)
  assert.equal(calls.listVersions.length, 0)
  assert.equal(calls.updateBundle.length, 0)
})

test('plugins with only prereleases, deprecated bundles or an unavailable stable bundle are skipped', async () => {
  const { manager } = harness({
    bundles: ['pre', 'dep', 'nobundle', 'current'].map(registryBundle),
    versions: {
      pre: listed([stable('2.0.0', { prerelease: true })]),
      dep: listed([stable('2.0.0', { deprecated: { reason: 'old' } })]),
      nobundle: listed([stable('2.0.0', { bundle: false })]),
      current: listed([]),
    },
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  const state = engine.getState()
  assert.equal(state.candidates.length, 0)
  assert.deepEqual(state.scan.skipped.map((entry) => entry.name), ['pre', 'dep', 'nobundle', 'current'])
  assert.match(state.scan.skipped.find((entry) => entry.name === 'pre').reason, /预发布/)
})

test('incompatibilityGroups uses package-level diagnoses and separates active, protected and disabled bundles', () => {
  const active = incompatibleBundle('needs-newer', {
    version: '2.0.0',
    runtimeVersion: '1.2.0',
    requirements: { 'engines.dsh': '>=3.0.0', optional: null },
  })
  const groups = incompatibilityGroups([
    active,
    incompatibleBundle('needs-newer', { version: '9.9.9' }),
    incompatibleBundle('protected', { readOnlyReason: 'managed by workspace policy' }),
    incompatibleBundle('already-off', { enabled: false, readOnlyReason: 'also locked' }),
    { ...incompatibleBundle('not-enabled'), enabled: undefined },
    { ...incompatibleBundle('wrong-error'), error: { code: 'network-error', message: 'offline' } },
    { ...registryBundle('ordinary'), enabled: true },
    null,
    { name: '', error: { code: 'incompatible-version' } },
  ])
  assert.deepEqual(groups.active.map((item) => item.name), ['needs-newer'])
  assert.deepEqual(groups.protected.map((item) => item.name), ['protected'])
  assert.deepEqual(groups.disabled.map((item) => item.name), ['already-off', 'not-enabled'])
  assert.deepEqual(groups.active[0].issues, [
    {
      name: 'needs-newer',
      version: '2.0.0',
      runtimeVersion: '1.2.0',
      requirements: [{ requirement: 'engines.dsh', value: '>=3.0.0' }],
    },
  ])
  assert.deepEqual(incompatibilityGroups(undefined), { active: [], protected: [], disabled: [] })
})

test('classifyDisableResult reports only explicit host outcomes and treats malformed or ambiguous answers as unknown', () => {
  assert.deepEqual(classifyDisableResult({ application: 'applied' }), {
    status: 'disabled',
    detail: '已停用',
  })
  const restart = classifyDisableResult({ application: 'restart-required', restartReason: 'no-hmr' })
  assert.equal(restart.status, 'restart')
  assert.match(restart.detail, /no-hmr/)
  assert.equal(classifyDisableResult({ application: 'failed', error: { code: 'write' } }).status, 'failed')
  assert.equal(classifyDisableResult({ application: 'overridden', error: 'higher layer wins' }).status, 'overridden')
  assert.equal(classifyDisableResult({ application: 'cancelled', error: 'user cancelled' }).status, 'cancelled')
  assert.equal(classifyDisableResult(null).status, 'unknown')
  assert.equal(classifyDisableResult([]).status, 'unknown')
  assert.equal(classifyDisableResult({ application: 'unexpected' }).status, 'unknown')
  assert.equal(classifyDisableResult({ application: 'applied', error: { code: 'odd' } }).status, 'unknown')
  assert.equal(classifyDisableResult({ application: 'restart-required', error: 'odd' }).status, 'unknown')
})

test('scan keeps update candidates working while reporting enabled incompatible packages separately', async () => {
  const { manager, calls } = harness({
    bundles: [
      incompatibleBundle('blocked'),
      registryBundle('updatable'),
      incompatibleBundle('blocked-off', { enabled: false }),
    ],
    versions: { updatable: listed([stable('2.0.0')]) },
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  const state = engine.getState()
  assert.deepEqual(state.incompatible.active.map((item) => item.name), ['blocked'])
  assert.deepEqual(state.incompatible.disabled.map((item) => item.name), ['blocked-off'])
  assert.deepEqual(state.candidates.map((item) => item.name), ['updatable'])
  assert.deepEqual([...state.selected], ['updatable'])
  assert.deepEqual(calls.listVersions.map((call) => call.name), ['updatable'])
})

test('disableIncompatible runs one target at a time, freezes other work, continues explicit failures, and refreshes the final list', async () => {
  const names = ['a', 'b', 'c']
  let bundles = [...names.map((name) => incompatibleBundle(name)), registryBundle('updatable')]
  const pending = []
  let active = 0
  let maxActive = 0
  const { manager, calls } = harness({
    bundles: () => bundles,
    versions: { updatable: listed([stable('2.0.0')]) },
    setBundleEnabled(name) {
      active += 1
      maxActive = Math.max(maxActive, active)
      const gate = deferred()
      pending.push({ name, gate })
      return gate.promise
        .then((answer) => {
          if (answer.application === 'applied' || answer.application === 'restart-required') {
            bundles = bundles.map((bundle) => (bundle.name === name ? { ...bundle, enabled: false } : bundle))
          }
          return answer
        })
        .finally(() => {
          active -= 1
        })
    },
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  const run = engine.disableIncompatible()
  assert.equal(await engine.disableIncompatible(), null)
  assert.equal(await engine.scan(), null, 'recheck is locked while disabling')
  assert.equal(await engine.startBatch(), null, 'batch updates are locked while disabling')
  assert.equal(engine.setMode('sequential'), false, 'update mode is frozen while disabling')
  engine.selectNone()
  assert.deepEqual([...engine.getState().selected], ['updatable'], 'selections are frozen while disabling')
  await flush()
  assert.deepEqual(calls.setBundleEnabled, [{ name: 'a', enabled: false }])
  assert.equal(maxActive, 1)
  assert.equal(engine.getState().disable.phase, 'running')
  assert.deepEqual(engine.getState().disable.items.map((item) => item.status), ['disabling', 'pending', 'pending'])

  pending[0].gate.resolve({ application: 'applied', changed: true, enabled: false })
  await flush()
  assert.deepEqual(calls.setBundleEnabled.map((call) => call.name), ['a', 'b'])
  assert.equal(maxActive, 1)
  assert.deepEqual(engine.getState().disable.items.map((item) => item.status), ['disabled', 'disabling', 'pending'])
  assert.deepEqual(engine.getState().incompatible.active.map((item) => item.name), ['b', 'c'])

  pending[1].gate.resolve({ application: 'restart-required', restartReason: 'no-hmr' })
  await flush()
  assert.deepEqual(calls.setBundleEnabled.map((call) => call.name), ['a', 'b', 'c'])
  assert.equal(maxActive, 1)
  assert.deepEqual(engine.getState().disable.items.map((item) => item.status), ['disabled', 'restart', 'disabling'])

  pending[2].gate.resolve({ application: 'failed', error: { code: 'write', message: 'read only' } })
  await run
  const state = engine.getState()
  assert.equal(maxActive, 1)
  assert.deepEqual(calls.setBundleEnabled.map((call) => call.name), ['a', 'b', 'c'])
  assert.ok(calls.setBundleEnabled.every((call) => call.enabled === false))
  assert.deepEqual(state.disable.items.map((item) => item.status), ['disabled', 'restart', 'failed'])
  assert.match(state.disable.items[2].detail, /read only/)
  assert.equal(state.disable.phase, 'complete')
  assert.equal(state.disable.refreshError, null)
  assert.equal(state.scan.phase, 'done')
  assert.deepEqual(state.incompatible.active.map((item) => item.name), ['c'], 'only the explicitly failed target stays active')
  assert.deepEqual(state.incompatible.disabled.map((item) => item.name), ['a', 'b'])
  assert.deepEqual(state.candidates.map((item) => item.name), ['updatable'])
  assert.equal(calls.listBundles, 5, 'initial scan, three preflight reads, one final scan')
  assert.equal(calls.listVersions.length, 2, 'final candidate scan runs once')
})

test('disableIncompatible revalidates every target and skips packages that became disabled, protected or compatible', async () => {
  let bundles = ['a', 'b', 'c'].map((name) => incompatibleBundle(name))
  const firstGate = deferred()
  const { manager, calls } = harness({
    bundles: () => bundles,
    setBundleEnabled: async (name, enabled) => {
      if (name === 'a') await firstGate.promise
      bundles = bundles.map((bundle) => (bundle.name === name ? { ...bundle, enabled: false } : bundle))
      return { application: 'applied', changed: true, enabled }
    },
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  const run = engine.disableIncompatible()
  await flush()
  assert.deepEqual(calls.setBundleEnabled.map((call) => call.name), ['a'])

  bundles = bundles.map((bundle) => {
    if (bundle.name === 'b') return { ...registryBundle('b'), enabled: true }
    if (bundle.name === 'c') return { ...bundle, readOnlyReason: 'managed by policy' }
    return bundle
  })
  firstGate.resolve()
  await run
  const state = engine.getState()
  assert.deepEqual(calls.setBundleEnabled.map((call) => call.name), ['a'], 'stale targets never reach the mutator')
  assert.deepEqual(state.disable.items.map((item) => item.status), ['disabled', 'skipped', 'skipped'])
  assert.match(state.disable.items[1].detail, /不再需要停用/)
  assert.match(state.disable.items[2].detail, /受保护/)
  assert.equal(state.disable.phase, 'complete')
  assert.deepEqual(state.incompatible.active, [])
  assert.deepEqual(state.incompatible.protected.map((item) => item.name), ['c'])
})

test('explicit failed, overridden and cancelled disable outcomes are recorded and later targets still run', async () => {
  const names = ['overridden', 'cancelled', 'failed', 'restart']
  const { manager, calls } = harness({
    bundles: names.map((name) => incompatibleBundle(name)),
    setBundleEnabled: async (name) => ({
      overridden: { application: 'overridden', error: { code: 'override', message: 'managed by policy' } },
      cancelled: { application: 'cancelled', error: { code: 'cancelled', message: 'cancelled by host' } },
      failed: { application: 'failed', error: { code: 'write-failed', message: 'disk full' } },
      restart: { application: 'restart-required', restartReason: 'host restart required' },
    })[name],
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  await engine.disableIncompatible()
  const state = engine.getState()
  assert.deepEqual(calls.setBundleEnabled.map((call) => call.name), names)
  assert.deepEqual(
    state.disable.items.map((item) => item.status),
    ['overridden', 'cancelled', 'failed', 'restart'],
  )
  assert.match(state.disable.items[0].detail, /更高层配置/)
  assert.match(state.disable.items[1].detail, /cancelled by host/)
  assert.match(state.disable.items[2].detail, /disk full/)
  assert.match(state.disable.items[3].detail, /host restart required/)
  assert.equal(state.disable.phase, 'complete')
})

for (const [label, fail, detailPattern] of [
  ['a thrown error', () => Promise.reject(new Error('connection lost')), /connection lost/],
  ['a failed Remote envelope', () => remoteFail('connection lost', 'host-unreachable'), /host-unreachable：connection lost/],
  ['a malformed result', () => ({ application: 'unexpected' }), /无法识别/],
]) {
  test(`disable ${label} marks the current item unknown, stops later targets, and does not retry`, async () => {
    const { manager, calls } = harness({
      bundles: ['a', 'b', 'c'].map((name) => incompatibleBundle(name)),
      setBundleEnabled: async (name) => {
        if (name === 'a') return { application: 'applied', changed: true, enabled: false }
        return fail()
      },
    })
    const engine = createBatchEngine({ manager })
    await engine.scan()
    await engine.disableIncompatible()
    const state = engine.getState()
    assert.deepEqual(calls.setBundleEnabled.map((call) => call.name), ['a', 'b'])
    assert.equal(state.disable.phase, 'interrupted')
    assert.deepEqual(state.disable.items.map((item) => item.status), ['disabled', 'unknown', 'unprocessed'])
    assert.match(state.disable.items[1].detail, detailPattern)
    assert.match(state.disable.stopReason, detailPattern)
    assert.equal(state.disable.refreshError, null)
    assert.equal(state.scan.phase, 'done', 'a read-only final refresh is still attempted')
  })
}

test('a failed preflight list stops before any disable request and marks every target unprocessed', async () => {
  let reads = 0
  const { manager, calls } = harness({
    bundles: () => {
      reads += 1
      if (reads === 2) throw new Error('fresh list unavailable')
      return ['a', 'b'].map((name) => incompatibleBundle(name))
    },
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  await engine.disableIncompatible()
  const state = engine.getState()
  assert.equal(calls.setBundleEnabled.length, 0)
  assert.equal(state.disable.phase, 'interrupted')
  assert.deepEqual(state.disable.items.map((item) => item.status), ['unprocessed', 'unprocessed'])
  assert.match(state.disable.items[0].detail, /fresh list unavailable/)
  assert.match(state.disable.stopReason, /未发送停用请求/)
  assert.equal(state.scan.phase, 'done')
})

test('a failed final refresh keeps the disable report and surfaces the refresh error', async () => {
  let reads = 0
  const { manager, calls } = harness({
    bundles: () => {
      reads += 1
      if (reads === 3) throw new Error('final refresh unavailable')
      return [incompatibleBundle('a')]
    },
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  await engine.disableIncompatible()
  const state = engine.getState()
  assert.deepEqual(calls.setBundleEnabled, [{ name: 'a', enabled: false }])
  assert.equal(state.disable.phase, 'complete')
  assert.deepEqual(state.disable.items.map((item) => item.status), ['disabled'])
  assert.match(state.disable.refreshError, /final refresh unavailable/)
  assert.equal(state.scan.phase, 'error')
  assert.deepEqual(state.incompatible, { active: [], protected: [], disabled: [] })
})

test('a running batch update blocks disableIncompatible until it finishes', async () => {
  const gate = deferred()
  const { manager, calls } = harness({
    bundles: [incompatibleBundle('blocked'), registryBundle('a')],
    versions: { a: listed([stable('2.0.0')]) },
    updateBundle: async () => gate.promise,
  })
  const engine = sequentialEngine({ manager })
  await engine.scan()
  const run = engine.startBatch()
  await flush()
  assert.equal(engine.getState().batch.phase, 'running')
  assert.equal(await engine.disableIncompatible(), null)
  assert.equal(calls.setBundleEnabled.length, 0)
  assert.equal(engine.setMode('parallel'), false, 'update mode remains frozen during updates')
  gate.resolve(success())
  await run
  assert.equal(engine.getState().batch.phase, 'complete')
  assert.equal(calls.setBundleEnabled.length, 0)
})

test('BatchUpdateView renders the compatibility action, unmet requirements, protected packages, disabled history and unknown state', async () => {
  const { manager } = harness({
    bundles: [
      incompatibleBundle('needs-newer', {
        version: '2.0.0',
        runtimeVersion: '1.2.0',
        requirements: { 'engines.dsh': '>=3.0.0' },
      }),
      incompatibleBundle('locked', { readOnlyReason: 'managed by policy' }),
      incompatibleBundle('old-off', { enabled: false }),
    ],
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  let tree = renderView(engine)
  let text = collectText(tree).join(' ')
  assert.match(text, /版本兼容性/)
  assert.match(text, /检测到 1 个仍启用的不兼容插件/)
  assert.match(text, /另有 1 个不兼容插件受保护/)
  assert.match(text, /停用 1 个不兼容插件/)
  assert.match(text, /needs-newer/)
  assert.match(text, /要求 engines\.dsh >=3\.0\.0 · 当前 DSH 1\.2\.0/)
  assert.match(text, /locked/)
  assert.match(text, /受保护，需手动处理/)
  assert.match(text, /此前已停用的不兼容插件 \(1\)/)
  assert.match(text, /old-off/)
  const action = findNode(tree, (node) => node.type === 'button' && String(node.props.children).includes('停用 1 个不兼容插件'))
  assert.ok(action)
  assert.equal(action.props.disabled, false)

  const broken = createBatchEngine({
    manager: {
      async listBundles() {
        return remoteFail('offline', 'unavailable')
      },
    },
  })
  await broken.scan()
  tree = renderView(broken)
  text = collectText(tree).join(' ')
  assert.match(text, /无法确认不兼容插件状态/)
  assert.doesNotMatch(text, /当前没有仍需停用的不兼容插件/)
  assert.equal(
    findNode(tree, (node) => node.type === 'button' && String(node.props.children).includes('停用')),
    null,
    'no disable action is offered when the inventory could not be read',
  )
})

test('BatchUpdateView shows sequential disable progress and DisableReport renders outcomes, warnings and refresh failure', async () => {
  const firstGate = deferred()
  const { manager } = harness({
    bundles: [incompatibleBundle('first'), incompatibleBundle('second')],
    setBundleEnabled: async (name, enabled) => {
      if (name === 'first') await firstGate.promise
      return { application: 'applied', changed: true, enabled }
    },
  })
  const engine = createBatchEngine({ manager })
  await engine.scan()
  const run = engine.disableIncompatible()
  await flush()
  let tree = renderView(engine)
  let text = collectText(tree).join(' ')
  assert.match(text, /正在逐个停用 1 \/ 2：first/)
  assert.match(text, /正在停用…/)
  const frozenAction = findNode(tree, (node) => node.type === 'button' && String(node.props.children).includes('正在停用'))
  assert.ok(frozenAction)
  assert.equal(frozenAction.props.disabled, true)
  firstGate.resolve()
  await run

  const reportTree = DisableReport({
    report: {
      phase: 'interrupted',
      items: [
        { name: 'a', version: '1.0.0', status: 'disabled', detail: '已停用' },
        { name: 'b', version: '1.0.0', status: 'unknown', detail: '请求中断，停用结果未知：connection lost' },
        { name: 'c', version: '1.0.0', status: 'unprocessed', detail: '前一项结果未知，已停止处理后续项' },
        { name: 'd', version: '1.0.0', status: 'restart', detail: '停用选择已保存，需要重启 DSH 后生效' },
      ],
      stopReason: '请求中断，停用结果未知：connection lost',
      refreshError: 'final refresh unavailable',
    },
  })
  text = collectText(reportTree).join(' ')
  assert.match(text, /停用不兼容插件已中断/)
  assert.match(text, /已停用 1/)
  assert.match(text, /已保存、待重启 1/)
  assert.match(text, /结果未知 1/)
  assert.match(text, /未处理 1/)
  assert.match(text, /停用请求中断或响应无法确认/)
  assert.match(text, /connection lost/)
  assert.match(text, /最后一次刷新失败/)
  assert.match(text, /final refresh unavailable/)
})

function installMemoryStorage(seed = {}) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const data = new Map(Object.entries(seed))
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem(key) {
        return data.has(key) ? String(data.get(key)) : null
      },
      setItem(key, value) {
        data.set(key, String(value))
      },
      removeItem(key) {
        data.delete(key)
      },
    },
  })
  return {
    data,
    restore() {
      if (original) Object.defineProperty(globalThis, 'localStorage', original)
      else delete globalThis.localStorage
    },
  }
}

test('check schedule preference defaults to on-enter, persists separately and tolerates invalid or unavailable storage', () => {
  const storage = installMemoryStorage()
  try {
    assert.equal(readStoredCheckMode(), 'on-enter')
    assert.equal(CHECK_MODE_STORAGE_KEY.includes('check-mode'), true)
    assert.equal(rememberCheckMode('manual'), true)
    assert.equal(storage.data.get(CHECK_MODE_STORAGE_KEY), 'manual')
    assert.equal(readStoredCheckMode(), 'manual')
    assert.equal(storage.data.has(MODE_STORAGE_KEY), false, 'check schedule is independent from update mode')
    storage.data.set(MODE_STORAGE_KEY, 'sequential')
    assert.equal(readStoredCheckMode(), 'manual')
    assert.equal(rememberCheckMode('sometimes'), false)
    storage.data.set(CHECK_MODE_STORAGE_KEY, '{invalid')
    assert.equal(readStoredCheckMode(), 'on-enter')
    storage.data.delete(CHECK_MODE_STORAGE_KEY)
    assert.equal(rememberCheckMode('on-enter'), true)
    assert.equal(readStoredCheckMode(), 'on-enter')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem() {
          throw new Error('storage disabled')
        },
        setItem() {
          throw new Error('quota')
        },
      },
    })
    assert.equal(readStoredCheckMode(), 'on-enter')
    assert.equal(rememberCheckMode('manual'), false)
  } finally {
    storage.restore()
  }
})

test('enterPage checks on every automatic visit, reuses in-flight work and never scans for manual mode', async () => {
  const gate = deferred()
  let first = true
  const { manager, calls } = harness({
    bundles: async () => {
      if (first) {
        first = false
        await gate.promise
      }
      return [registryBundle('a'), registryBundle('b')]
    },
    versions: {
      a: listed([stable('2.0.0')]),
      b: listed([stable('2.0.0')]),
    },
  })
  const engine = createBatchEngine({ manager })
  assert.equal(engine.getState().checkMode, 'on-enter')
  const one = engine.enterPage()
  const two = engine.enterPage()
  assert.equal(one, two)
  await flush()
  assert.equal(calls.listBundles, 1)
  assert.equal(engine.getState().scan.phase, 'checking')
  gate.resolve()
  await one
  assert.equal(engine.getState().scan.phase, 'done')
  assert.equal(engine.getState().candidates.length, 2)
  assert.equal(engine.toggle('a', false), true)

  await engine.enterPage()
  assert.equal(calls.listBundles, 2)
  assert.equal(calls.listVersions.length, 4)
  assert.deepEqual([...engine.getState().selected], ['b'])

  const manualHarness = harness({
    bundles: [registryBundle('c')],
    versions: { c: listed([stable('2.0.0')]) },
  })
  const manual = createBatchEngine({ manager: manualHarness.manager, checkMode: 'manual' })
  await manual.enterPage()
  assert.equal(manualHarness.calls.listBundles, 0)
  assert.equal(manual.getState().scan.phase, 'idle')
  await manual.scan()
  assert.equal(manualHarness.calls.listBundles, 1)
  assert.equal(manual.getState().scan.phase, 'done')
})

test('setCheckMode switches immediately and does not cancel an in-flight check', async () => {
  const gate = deferred()
  let first = true
  const { manager, calls } = harness({
    bundles: async () => {
      if (first) {
        first = false
        await gate.promise
      }
      return [registryBundle('a')]
    },
    versions: { a: listed([stable('2.0.0')]) },
  })
  const engine = createBatchEngine({ manager, checkMode: 'manual' })
  assert.equal(engine.setCheckMode('invalid'), false)
  assert.equal(engine.setCheckMode('manual'), false)
  assert.equal(engine.setCheckMode('on-enter'), true)
  const inFlight = engine.scan()
  assert.equal(engine.getState().scan.phase, 'checking')
  await flush()
  assert.equal(calls.listBundles, 1)

  assert.equal(engine.setCheckMode('manual'), true)
  assert.equal(engine.getState().checkMode, 'manual')
  assert.equal(engine.getState().scan.phase, 'checking')
  gate.resolve()
  await inFlight
  assert.equal(engine.getState().scan.phase, 'done')
  assert.equal(engine.getState().candidates.length, 1)
  await engine.enterPage()
  assert.equal(calls.listBundles, 1, 'manual visits leave the completed result untouched')

  assert.equal(engine.setCheckMode('on-enter'), true)
  await engine.scan()
  assert.equal(calls.listBundles, 2)
  assert.equal(engine.getState().scan.phase, 'done')
})

test('update and disable batches freeze the check schedule', async () => {
  const updateGate = deferred()
  const updating = harness({
    bundles: [registryBundle('a')],
    versions: { a: listed([stable('2.0.0')]) },
    updateBundle: async () => {
      await updateGate.promise
      return success()
    },
  })
  const updateEngine = createBatchEngine({ manager: updating.manager })
  await updateEngine.scan()
  const updateRun = updateEngine.startBatch()
  await flush()
  assert.equal(updateEngine.getState().batch.phase, 'running')
  assert.equal(updateEngine.setCheckMode('manual'), false)
  assert.equal(updateEngine.getState().checkMode, 'on-enter')
  updateGate.resolve()
  await updateRun

  const disableGate = deferred()
  const disabling = harness({
    bundles: [incompatibleBundle('bad')],
    setBundleEnabled: async (name, enabled) => {
      await disableGate.promise
      return { application: 'applied', changed: true, enabled }
    },
  })
  const disableEngine = createBatchEngine({ manager: disabling.manager })
  await disableEngine.scan()
  const disableRun = disableEngine.disableIncompatible()
  await flush()
  assert.equal(disableEngine.getState().disable.phase, 'running')
  assert.equal(disableEngine.setCheckMode('manual'), false)
  assert.equal(disableEngine.getState().checkMode, 'on-enter')
  disableGate.resolve()
  await disableRun
})

test('manual checks retain validated candidates, selection, incompatibilities and timestamp across engines', async () => {
  const storage = installMemoryStorage()
  try {
    const bundles = [
      registryBundle('a'),
      registryBundle('b'),
      incompatibleBundle('needs-newer', {
        version: '2.0.0',
        runtimeVersion: '1.2.0',
        requirements: { 'engines.dsh': '>=3.0.0' },
      }),
      incompatibleBundle('locked', { readOnlyReason: 'managed by policy' }),
      incompatibleBundle('old-off', { enabled: false }),
    ]
    const h = harness({
      bundles,
      versions: { a: listed([stable('2.0.0')]), b: listed([stable('2.0.0')]) },
    })
    const engine = createBatchEngine({
      manager: h.manager,
      now: () => 1000,
      checkMode: 'manual',
      initialSnapshot: readStoredSnapshot(),
      onPersist: writeStoredSnapshot,
    })
    assert.equal(engine.getState().persistError, null)
    await engine.enterPage()
    assert.equal(h.calls.listBundles, 0)
    await engine.scan()
    assert.equal(engine.getState().persistError, null)
    let snapshot = readStoredSnapshot()
    assert.ok(snapshot)
    assert.equal(snapshot.scan.phase, 'done')
    assert.equal(snapshot.scan.checkedAt, 1000)
    assert.equal(snapshot.scan.total, 2)
    assert.deepEqual(snapshot.candidates.map((candidate) => candidate.name), ['a', 'b'])
    assert.deepEqual(snapshot.selected, ['a', 'b'])
    assert.deepEqual(snapshot.incompatible.active.map((item) => item.name), ['needs-newer'])
    assert.deepEqual(snapshot.incompatible.protected.map((item) => item.name), ['locked'])
    assert.deepEqual(snapshot.incompatible.disabled.map((item) => item.name), ['old-off'])

    assert.equal(engine.toggle('a', false), true)
    snapshot = readStoredSnapshot()
    assert.deepEqual(snapshot.selected, ['b'])

    const fresh = harness({
      bundles,
      versions: { a: listed([stable('2.0.0')]), b: listed([stable('2.0.0')]) },
    })
    const restored = createBatchEngine({
      manager: fresh.manager,
      checkMode: 'manual',
      initialSnapshot: readStoredSnapshot(),
    })
    const state = restored.getState()
    assert.equal(state.scan.phase, 'done')
    assert.equal(state.scan.checkedAt, 1000)
    assert.deepEqual(state.candidates.map((candidate) => candidate.name), ['a', 'b'])
    assert.deepEqual([...state.selected], ['b'])
    assert.deepEqual(state.incompatible, snapshot.incompatible)
    assert.equal(state.persistError, null)
    await restored.enterPage()
    assert.equal(fresh.calls.listBundles, 0)
    await restored.scan()
    assert.equal(fresh.calls.listBundles, 1)
    assert.deepEqual([...restored.getState().selected], ['b'])
  } finally {
    storage.restore()
  }
})

test('failed checks persist as terminal snapshots and corrupt or older payloads are ignored', async () => {
  const storage = installMemoryStorage()
  try {
    const broken = createBatchEngine({
      manager: {
        async listBundles() {
          return remoteFail('offline', 'unavailable')
        },
      },
      now: () => 777,
      checkMode: 'manual',
      onPersist: writeStoredSnapshot,
    })
    await broken.scan()
    const failed = readStoredSnapshot()
    assert.ok(failed)
    assert.equal(failed.scan.phase, 'error')
    assert.equal(failed.scan.checkedAt, 777)
    assert.match(failed.scan.error, /offline/)
    const restored = createBatchEngine({ manager: {}, initialSnapshot: failed })
    assert.equal(restored.getState().scan.phase, 'error')

    let saved
    const source = harness({
      bundles: [registryBundle('a'), registryBundle('b')],
      versions: { a: listed([stable('2.0.0')]), b: listed([stable('2.0.0')]) },
    })
    const validEngine = createBatchEngine({
      manager: source.manager,
      now: () => 123,
      onPersist: (snapshot) => {
        saved = snapshot
        return true
      },
    })
    await validEngine.scan()
    const valid = structuredClone(saved)
    assert.ok(normalizeSnapshot(valid))
    assert.equal(normalizeSnapshot({ ...valid, extra: 'ignored' }).extra, undefined)
    assert.equal(normalizeSnapshot({ ...valid, selected: ['ghost', 'a', 'a'] }).selected.join(','), 'a')
    assert.equal(normalizeSnapshot({ ...valid, selected: ['ghost'] }).selected.length, 0)

    const badChecks = [
      { ...valid, version: 0 },
      { ...valid, version: 2 },
      { ...valid, scan: { ...valid.scan, phase: 'checking' } },
      { ...valid, scan: { ...valid.scan, phase: 'running' } },
      { ...valid, candidates: undefined },
      { ...valid, selected: undefined },
      { ...valid, incompatible: undefined },
      { ...valid, candidates: [{ ...valid.candidates[0], registry: {} }, valid.candidates[1]] },
    ]
    for (const bad of badChecks) assert.equal(normalizeSnapshot(bad), null)

    storage.data.set(SNAPSHOT_STORAGE_KEY, '{broken json')
    assert.equal(readStoredSnapshot(), null)
    storage.data.delete(SNAPSHOT_STORAGE_KEY)
    storage.data.set(SNAPSHOT_STORAGE_KEY, JSON.stringify(valid))
    assert.ok(readStoredSnapshot())
    storage.data.set(SNAPSHOT_STORAGE_KEY, JSON.stringify({ ...valid, version: 2 }))
    assert.equal(readStoredSnapshot(), null)

    const noThrow = createBatchEngine({ manager: source.manager, initialSnapshot: { ...valid, version: 0 } })
    assert.equal(noThrow.getState().scan.phase, 'idle')
    assert.deepEqual(noThrow.getState().candidates, [])
  } finally {
    storage.restore()
  }
})

test('save failures keep the current result usable, expose a warning and clear after a later successful save', async () => {
  const storage = installMemoryStorage()
  try {
    const { manager } = harness({
      bundles: [registryBundle('a')],
      versions: { a: listed([stable('2.0.0')]) },
    })
    const engine = createBatchEngine({ manager, onPersist: writeStoredSnapshot })
    const originalSetItem = globalThis.localStorage.setItem
    globalThis.localStorage.setItem = () => {
      throw new Error('quota exceeded')
    }
    await engine.scan()
    assert.equal(engine.getState().scan.phase, 'done')
    assert.equal(engine.getState().candidates.length, 1)
    assert.match(engine.getState().persistError, /无法保存到本地/)
    assert.match(collectText(renderView(engine)).join(' '), /检查结果无法保存到本地/)
    assert.equal(engine.toggle('a', false), true)
    assert.equal(engine.getState().selected.size, 0)

    globalThis.localStorage.setItem = originalSetItem
    let allowSave = false
    const attempts = []
    const engine2 = createBatchEngine({
      manager,
      onPersist: (snapshot) => {
        attempts.push(snapshot)
        if (!allowSave) throw new Error('disk unavailable')
        return true
      },
    })
    await engine2.scan()
    assert.match(engine2.getState().persistError, /无法保存到本地/)
    assert.equal(engine2.toggle('a', false), true)
    assert.equal(engine2.getState().selected.size, 0)
    allowSave = true
    engine2.selectAll()
    assert.equal(engine2.getState().persistError, null)
    assert.deepEqual(attempts.at(-1).selected, ['a'])
  } finally {
    storage.restore()
  }
})

test('manual schedule still refreshes and persists after an update batch or incompatible disable', async () => {
  let updated = false
  let clock = 1000
  const h = harness({
    bundles: [registryBundle('a')],
    versions: {
      a: () => listed(updated ? [] : [stable('2.0.0')], { installed: updated ? '2.0.0' : '1.0.0' }),
    },
    updateBundle: async () => {
      updated = true
      return success()
    },
  })
  const saved = []
  const engine = createBatchEngine({
    manager: h.manager,
    checkMode: 'manual',
    now: () => (clock += 100),
    onPersist: (snapshot) => {
      saved.push(snapshot)
      return true
    },
  })
  await engine.enterPage()
  assert.equal(h.calls.listBundles, 0)
  await engine.scan()
  assert.equal(saved.length, 1)
  assert.deepEqual(saved[0].selected, ['a'])
  await engine.startBatch()
  assert.equal(h.calls.updateBundle.length, 1)
  assert.equal(h.calls.listBundles, 2)
  assert.equal(engine.getState().scan.phase, 'done')
  assert.equal(engine.getState().candidates.length, 0)
  assert.equal(saved.length, 2)
  assert.deepEqual(saved.at(-1).candidates, [])

  let bundles = [incompatibleBundle('bad', { version: '2.0.0' })]
  const hd = harness({
    bundles: () => bundles,
    setBundleEnabled: async (name, enabled) => {
      bundles = bundles.map((bundle) => (bundle.name === name ? { ...bundle, enabled } : bundle))
      return { application: 'applied', changed: true, enabled }
    },
  })
  const snapshots = []
  const disableEngine = createBatchEngine({
    manager: hd.manager,
    checkMode: 'manual',
    now: () => (clock += 100),
    onPersist: (snapshot) => {
      snapshots.push(snapshot)
      return true
    },
  })
  await disableEngine.scan()
  assert.equal(snapshots.length, 1)
  assert.equal(disableEngine.getState().incompatible.active.length, 1)
  await disableEngine.enterPage()
  assert.equal(hd.calls.listBundles, 1)
  const report = await disableEngine.disableIncompatible()
  assert.equal(report.items[0].status, 'disabled')
  assert.equal(hd.calls.setBundleEnabled.length, 1)
  assert.equal(hd.calls.listBundles, 3, 'initial scan, disable preflight and final refresh')
  assert.equal(snapshots.length, 2)
  assert.equal(snapshots.at(-1).incompatible.active.length, 0)
  assert.equal(snapshots.at(-1).incompatible.disabled.length, 1)
  assert.deepEqual(snapshots.at(-1).candidates, [])
})

test('restored incompatibility results are only a cache and disabling revalidates with the Host', async () => {
  const original = harness({ bundles: [incompatibleBundle('bad')] })
  let saved
  const first = createBatchEngine({
    manager: original.manager,
    now: () => 50,
    onPersist: (snapshot) => {
      saved = snapshot
      return true
    },
  })
  await first.scan()
  assert.equal(first.getState().incompatible.active.length, 1)

  const fresh = harness({ bundles: [incompatibleBundle('bad', { enabled: false })] })
  const restored = createBatchEngine({
    manager: fresh.manager,
    checkMode: 'manual',
    initialSnapshot: saved,
  })
  assert.equal(restored.getState().incompatible.active.length, 1)
  assert.equal(restored.getState().scan.phase, 'done')
  const report = await restored.disableIncompatible()
  assert.equal(report.items[0].status, 'skipped')
  assert.equal(fresh.calls.setBundleEnabled.length, 0)
  assert.equal(fresh.calls.listBundles, 2)
  assert.equal(restored.getState().incompatible.active.length, 0)
})

test('BatchUpdateView renders both check schedules, manual empty guidance and the stale timestamped result', async () => {
  const h = harness({
    bundles: [registryBundle('a')],
    versions: { a: listed([stable('2.0.0')]) },
  })
  const empty = createBatchEngine({ manager: h.manager, checkMode: 'manual' })
  let tree = renderView(empty)
  let text = collectText(tree).join(' ')
  assert.match(text, /检查方式/)
  assert.match(text, /每次进入「批量更新」时检查插件状态/)
  assert.match(text, /保留最近一次页面结果，手动检查插件状态/)
  assert.match(text, /尚未检查插件状态/)
  const emptyManual = findNode(tree, (node) => node.type === 'input' && node.props.name === 'dshbu-check-mode' && node.props.value === 'manual')
  const emptyAuto = findNode(tree, (node) => node.type === 'input' && node.props.name === 'dshbu-check-mode' && node.props.value === 'on-enter')
  assert.equal(emptyManual.props.checked, true)
  assert.equal(emptyAuto.props.checked, false)
  const checkButton = findNode(tree, (node) => node.type === 'button' && String(node.props.children).includes('检查插件状态'))
  assert.ok(checkButton)
  assert.equal(checkButton.props.disabled, false)

  const retained = createBatchEngine({
    manager: h.manager,
    now: () => Date.UTC(2026, 11, 16, 14, 30),
    checkMode: 'manual',
    onPersist: () => true,
  })
  await retained.scan()
  tree = renderView(retained)
  text = collectText(tree).join(' ')
  assert.match(text, /上次检查：/)
  assert.match(text, /这是保留的结果，可能已过期/)
  assert.match(text, /a/)
  assert.doesNotMatch(text, /尚未检查插件状态/)
  const manual = findNode(tree, (node) => node.type === 'input' && node.props.name === 'dshbu-check-mode' && node.props.value === 'manual')
  const auto = findNode(tree, (node) => node.type === 'input' && node.props.name === 'dshbu-check-mode' && node.props.value === 'on-enter')
  assert.equal(manual.props.checked, true)
  assert.equal(auto.props.checked, false)
})

function managed(name, extra = {}) {
  return {
    name,
    version: '1.0.0',
    enabled: true,
    availability: 'available',
    removable: true,
    readOnlyReason: null,
    error: null,
    ...extra,
  }
}

function managementHarness({ bundles = [], setBundleEnabled, removeBundle, listBundles } = {}) {
  let source = bundles
  const fns = { setBundleEnabled, removeBundle, listBundles }
  const calls = { listBundles: 0, setBundleEnabled: [], removeBundle: [] }
  const manager = {
    async listBundles(options) {
      calls.listBundles += 1
      assert.deepEqual(options, {})
      if (fns.listBundles) return asRemoteEnvelope(await fns.listBundles())
      return remoteOk(typeof source === 'function' ? await source() : source)
    },
    async setBundleEnabled(name, enabled) {
      calls.setBundleEnabled.push({ name, enabled })
      if (fns.setBundleEnabled) return asRemoteEnvelope(await fns.setBundleEnabled(name, enabled))
      return remoteOk({ application: 'applied', changed: true, enabled })
    },
    async removeBundle(name) {
      calls.removeBundle.push(name)
      if (fns.removeBundle) return asRemoteEnvelope(await fns.removeBundle(name))
      return remoteOk({ application: 'applied', changed: true })
    },
  }
  return {
    calls,
    fns,
    manager,
    setBundles(next) {
      source = next
    },
  }
}

function renderManagement(engine, props = {}) {
  const original = fakeReact.useState
  fakeReact.useState = (initial) => [typeof initial === 'function' ? initial() : initial, () => {}]
  try {
    return BatchManagementView({ engine, active: false, ...props })
  } finally {
    fakeReact.useState = original
  }
}

function renderManagementWithState(engine, stateByCall, props = {}) {
  const original = fakeReact.useState
  let call = 0
  fakeReact.useState = (initial) => {
    const index = call++
    const value = Object.prototype.hasOwnProperty.call(stateByCall, index)
      ? stateByCall[index]
      : typeof initial === 'function'
        ? initial()
        : initial
    return [value, () => {}]
  }
  try {
    return BatchManagementView({ engine, active: false, ...props })
  } finally {
    fakeReact.useState = original
  }
}

function staticHooksText(node) {
  const original = fakeReact.useState
  fakeReact.useState = (initial) => [typeof initial === 'function' ? initial() : initial, () => {}]
  try {
    return collectText(node).join(' ')
  } finally {
    fakeReact.useState = original
  }
}

test('managed bundle normalization, self/protected/missing/error eligibility, search and suggestions', async () => {
  const raw = [
    managed('@scope/alpha', { moduleName: 'dsh-alpha', enabled: false }),
    managed('beta-tool', { enabled: true, removable: false }),
    managed('broken', { enabled: true, error: { code: 'boom' } }),
    managed('dsh-batch-operations'),
    managed('missing-source', { availability: 'missing', enabled: false, removable: false }),
    managed('protected', { readOnlyReason: 'distribution package' }),
    managed('duplicate'),
    managed('duplicate', { version: '9.9.9' }),
    { enabled: true },
    null,
  ]
  const normalized = normalizeManagedBundles(raw)
  assert.deepEqual(normalized.map((bundle) => bundle.name), [
    '@scope/alpha',
    'beta-tool',
    'broken',
    'dsh-batch-operations',
    'missing-source',
    'protected',
    'duplicate',
  ])
  assert.equal(normalized[0].moduleName, 'dsh-alpha')
  assert.equal(bundleEligibility(normalized[0]).canEnable, true)
  assert.equal(bundleEligibility(normalized[1]).canDisable, true)
  assert.equal(bundleEligibility(normalized[1]).canDelete, false)
  assert.equal(bundleEligibility(normalized[2]).canDisable, true)
  assert.equal(bundleEligibility(normalized[2]).canEnable, false)
  assert.equal(bundleEligibility(normalized[3]).selectable, false)
  assert.equal(bundleEligibility(normalized[3]).isSelf, true)
  assert.equal(bundleEligibility(normalized[4]).canEnable, false)
  assert.equal(bundleEligibility(normalized[4]).missing, true)
  assert.equal(bundleEligibility(normalized[5]).selectable, false)
  assert.equal(bundleEligibility(normalized[5]).readOnly, true)

  const h = managementHarness({ bundles: raw })
  const engine = createManagementEngine({ manager: h.manager, now: () => 123456 })
  assert.equal(await engine.refresh(), true)
  assert.equal(engine.getState().bundles.length, 7)
  assert.equal(engine.getState().loadedAt, 123456)
  const text = (node) => collectText(node).join(' ')
  assert.match(text(renderManagement(engine)), /全选当前结果/)
  assert.deepEqual(engine.visibleBundles().map((bundle) => bundle.name).slice(0, 2), ['@scope/alpha', 'beta-tool'])

  assert.equal(engine.setQuery('SCOPE ALPHA'), true)
  assert.deepEqual(engine.visibleBundles().map((bundle) => bundle.name), ['@scope/alpha'])
  assert.deepEqual(engine.suggestions(), [{ kind: 'plugin', value: '@scope/alpha' }])
  assert.equal(engine.setQuery('dsh-alpha'), true)
  assert.deepEqual(engine.visibleBundles().map((bundle) => bundle.name), ['@scope/alpha'])
  assert.equal(engine.toggle('@scope/alpha', true), true)
  assert.equal(engine.setQuery('no-such-bundle'), true)
  assert.equal(engine.visibleBundles().length, 0)
  assert.deepEqual(Array.from(engine.getState().selected), ['@scope/alpha'])
  assert.equal(engine.selectNone(), true)
  assert.equal(engine.setQuery(''), true)

  assert.equal(engine.toggle('dsh-batch-operations', true), false)
  assert.equal(engine.toggle('protected', true), false)
  assert.equal(engine.toggle('missing-source', true), false)
  assert.equal(engine.toggle('@scope/alpha', true), true)
  assert.equal(engine.toggle('beta-tool', true), true)
  assert.equal(engine.selectAllVisible(), true)
  assert.deepEqual(Array.from(engine.getState().selected), ['@scope/alpha', 'beta-tool', 'broken', 'duplicate'])
  assert.equal(engine.selectAllVisible(), false)
  assert.equal(engine.setQuery('beta'), true)
  assert.equal(engine.selectNone(), true)
  assert.equal(engine.selectAllVisible(), true)
  assert.deepEqual(Array.from(engine.getState().selected), ['beta-tool'])
})

test('classifyChangeResult reports only explicit host outcomes and treats conflicts or malformed answers as unknown', () => {
  assert.equal(classifyChangeResult('disable', { application: 'applied', changed: true }).status, 'done')
  assert.equal(classifyChangeResult('enable', { application: 'applied', changed: false }).status, 'unchanged')
  assert.equal(classifyChangeResult('delete', { application: 'applied' }).status, 'done')
  assert.equal(classifyChangeResult('disable', { application: 'restart-required', restartReason: 'host reload' }).status, 'restart')
  assert.equal(classifyChangeResult('enable', { application: 'failed', error: { message: 'no' } }).status, 'failed')
  assert.equal(classifyChangeResult('disable', { application: 'overridden', error: 'managed by policy' }).status, 'overridden')
  assert.equal(classifyChangeResult('delete', { application: 'cancelled', error: 'user cancelled' }).status, 'cancelled')
  assert.equal(classifyChangeResult('disable', { application: 'applied', error: { message: 'conflict' } }).status, 'unknown')
  assert.equal(classifyChangeResult('disable', { application: 'mystery' }).status, 'unknown')
  assert.equal(classifyChangeResult('disable', null).status, 'unknown')
  assert.equal(classifyChangeResult('disable', []).status, 'unknown')
})

test('management enable and disable run serially, skip ineligible targets, continue explicit failures, and refresh', async () => {
  const h = managementHarness({
    bundles: [],
    setBundleEnabled: async (name, enabled) => {
      if (name === 'alpha') return { application: 'applied', changed: true, enabled }
      if (name === 'beta') return remoteFail('host busy', 'busy')
      if (name === 'gamma') return { application: 'failed', error: { message: 'protected by policy' } }
      if (name === 'delta') return { application: 'overridden', error: 'higher layer wins' }
      if (name === 'epsilon') return { application: 'cancelled', error: 'cancelled by host' }
      if (name === 'zeta') return { application: 'restart-required', restartReason: 'module reload' }
      if (name === 'eta') return { application: 'applied', changed: false }
      return { application: 'applied', changed: true, enabled }
    },
  })
  h.setBundles([
    managed('alpha'),
    managed('beta'),
    managed('gamma'),
    managed('delta'),
    managed('epsilon'),
    managed('zeta'),
    managed('eta'),
    managed('self', { name: 'dsh-batch-operations' }),
    managed('protected', { readOnlyReason: 'pinned' }),
  ])
  const engine = createManagementEngine({ manager: h.manager, now: () => 42 })
  await engine.refresh()
  engine.toggle('alpha', true)
  engine.toggle('beta', true)
  engine.toggle('gamma', true)
  engine.toggle('delta', true)
  engine.toggle('epsilon', true)
  engine.toggle('zeta', true)
  engine.toggle('eta', true)
  const listCallsBefore = h.calls.setBundleEnabled.length
  const states = []
  engine.subscribe(() => {
    const report = engine.getState().report
    if (report) states.push(report.items.map((item) => item.status).join(','))
  })
  const result = await engine.startAction('disable')
  assert.equal(h.calls.setBundleEnabled.length, 7)
  assert.deepEqual(h.calls.setBundleEnabled.map((call) => call.name), ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta'])
  assert.equal(h.calls.setBundleEnabled.every((call) => call.enabled === false), true)
  assert.deepEqual(result.items.map((item) => item.status), ['done', 'failed', 'failed', 'overridden', 'cancelled', 'restart', 'unchanged'])
  assert.equal(result.phase, 'complete')
  assert.equal(result.items.find((item) => item.name === 'beta').detail.includes('host busy'), true)
  assert.equal(engine.getState().selected.size, 0)
  assert.equal(engine.isBusy(), false)
  assert.equal(h.calls.listBundles, 2)
  assert.equal(states.some((entry) => entry.startsWith('working')), true)
  assert.equal(engine.getState().report.phase, 'complete')
  assert.equal(h.calls.setBundleEnabled.length - listCallsBefore, 7)

  h.setBundles([
    managed('alpha', { enabled: false }),
    managed('beta', { enabled: false }),
    managed('gamma'),
    managed('delta'),
    managed('epsilon'),
    managed('zeta', { enabled: false }),
    managed('eta'),
  ])
  assert.equal(await engine.refresh(), true)
  assert.equal(engine.getState().selected.size, 0)
  engine.toggle('alpha', true)
  engine.toggle('beta', true)
  engine.toggle('zeta', true)
  assert.deepEqual(engine.eligibleSelected('enable').map((bundle) => bundle.name), ['alpha', 'beta', 'zeta'])
  h.fns.setBundleEnabled = async (name, enabled) => {
    if (name === 'zeta') return remoteFail('source missing', 'not-found')
    return { application: 'applied', changed: true, enabled }
  }
  const enabled = await engine.startAction('enable')
  assert.deepEqual(enabled.items.map((item) => item.name), ['alpha', 'beta', 'zeta'])
  assert.deepEqual(enabled.items.map((item) => item.status), ['done', 'done', 'failed'])
  assert.equal(h.calls.setBundleEnabled.at(-3).name, 'alpha')
  assert.equal(h.calls.setBundleEnabled.at(-1).enabled, true)
})

test('management thrown or malformed answers stop later targets as unknown; an explicit failed envelope is recorded and continues', async () => {
  for (const mode of ['throw', 'malformed']) {
    const h = managementHarness({ bundles: [managed('alpha'), managed('beta'), managed('gamma')] })
    const engine = createManagementEngine({ manager: h.manager, now: () => 77 })
    await engine.refresh()
    engine.selectAllVisible()
    h.fns.setBundleEnabled = async (name, enabled) => {
      if (name === 'alpha') return { application: 'applied', changed: true, enabled }
      if (mode === 'throw') throw new Error('socket closed')
      if (mode === 'remote-failure') return remoteFail('timeout', 'transport')
      return { surprise: true }
    }
    const report = await engine.startAction('disable')
    assert.equal(report.phase, 'interrupted', mode)
    assert.deepEqual(h.calls.setBundleEnabled.map((call) => call.name), ['alpha', 'beta'], mode)
    assert.deepEqual(report.items.map((item) => item.status), ['done', 'unknown', 'unprocessed'], mode)
    assert.equal(report.items[2].detail.includes('停止处理后续项'), true, mode)
    assert.notEqual(report.stopReason, null, mode)
    assert.equal(engine.getState().selected.size, 0, mode)
    assert.equal(engine.isBusy(), false, mode)
  }
  const h = managementHarness({ bundles: [managed('alpha', { enabled: false }), managed('beta', { enabled: false }), managed('gamma', { enabled: false })] })
  const engine = createManagementEngine({ manager: h.manager, now: () => 78 })
  await engine.refresh()
  engine.selectAllVisible()
  h.fns.setBundleEnabled = async (name, enabled) => {
    if (name === 'beta') return remoteFail('host refused', 'refused')
    return { application: 'applied', changed: true, enabled }
  }
  const report = await engine.startAction('enable')
  assert.equal(report.phase, 'complete')
  assert.deepEqual(h.calls.setBundleEnabled.map((call) => call.name), ['alpha', 'beta', 'gamma'])
  assert.deepEqual(report.items.map((item) => item.status), ['done', 'failed', 'done'])
  assert.match(report.items[1].detail, /host refused/)
})

test('management final refresh failure keeps the completed report and exposes refreshError', async () => {
  const h = managementHarness({ bundles: [managed('alpha'), managed('beta')] })
  const engine = createManagementEngine({ manager: h.manager, now: () => 88 })
  await engine.refresh()
  engine.selectAllVisible()
  let listCount = 0
  h.fns.listBundles = async () => {
    listCount += 1
    if (listCount === 1) throw new Error('refresh offline')
    return remoteOk(engine.getState().bundles)
  }
  const report = await engine.startAction('disable')
  // The stub above returns a Remote envelope through asRemoteEnvelope, which is already unwrapped by the harness.
  assert.equal(report.items.every((item) => item.status === 'done'), true)
  assert.equal(report.phase, 'complete')
  assert.equal(report.refreshError.includes('refresh offline'), true)
  assert.equal(engine.getState().phase, 'error')
  assert.equal(engine.getState().report.items.length, 2)
})

test('delete requires confirmation, revalidates versions and eligibility, and never sends unconfirmed deletion', async () => {
  const h = managementHarness({
    bundles: [managed('alpha'), managed('beta'), managed('pinned', { readOnlyReason: 'built in' }), managed('dsh-batch-operations', { name: 'dsh-batch-operations' })],
  })
  const engine = createManagementEngine({ manager: h.manager, now: () => 99 })
  await engine.refresh()
  engine.toggle('alpha', true)
  engine.toggle('beta', true)
  engine.toggle('pinned', true)
  assert.equal(engine.toggle('dsh-batch-operations', true), false)
  assert.deepEqual(engine.eligibleSelected('delete').map((bundle) => bundle.name), ['alpha', 'beta'])
  assert.equal(engine.requestDelete(), true)
  assert.equal(engine.getState().confirmDelete.phase, 'ready')
  assert.equal(h.calls.removeBundle.length, 0)
  assert.equal(engine.cancelDelete(), true)
  assert.equal(engine.getState().confirmDelete, null)
  assert.equal(engine.requestDelete(), true)
  assert.equal(h.calls.removeBundle.length, 0)

  // First confirmation sees a version drift for alpha; nothing may be deleted until the new targets are confirmed.
  h.setBundles([managed('alpha', { version: '2.0.0' }), managed('beta')])
  assert.equal(await engine.confirmDelete(), null)
  assert.equal(h.calls.removeBundle.length, 0)
  assert.equal(engine.getState().confirmDelete.phase, 'stale')
  assert.deepEqual(engine.getState().confirmDelete.targets, [
    {
      name: 'alpha',
      version: '2.0.0',
      display: { primary: 'alpha', secondary: null, localized: false },
    },
    {
      name: 'beta',
      version: '1.0.0',
      display: { primary: 'beta', secondary: null, localized: false },
    },
  ])
  assert.deepEqual(Array.from(engine.getState().selected), ['alpha', 'beta'])

  h.fns.removeBundle = async (name) => {
    if (name === 'alpha') return { application: 'applied', changed: true }
    return { application: 'failed', error: 'cannot remove' }
  }
  const source = [managed('alpha', { version: '2.0.0' }), managed('beta')]
  h.fns.listBundles = async () => source
  const report = await engine.confirmDelete()
  assert.deepEqual(h.calls.removeBundle, ['alpha', 'beta'])
  assert.equal(report.phase, 'complete')
  assert.deepEqual(report.items.map((item) => item.status), ['done', 'failed'])
  assert.equal(engine.getState().confirmDelete, null)
  assert.equal(engine.getState().selected.size, 0)
})

test('delete preflight failure and stale-empty targets cancel safely without remove requests', async () => {
  const h = managementHarness({ bundles: [managed('alpha'), managed('beta')] })
  const engine = createManagementEngine({ manager: h.manager, now: () => 100 })
  await engine.refresh()
  engine.selectAllVisible()
  engine.requestDelete()
  h.fns.listBundles = async () => {
    throw new Error('cannot verify')
  }
  assert.equal(await engine.confirmDelete(), null)
  assert.equal(engine.getState().confirmDelete.phase, 'error')
  assert.match(engine.getState().confirmDelete.error, /cannot verify/)
  assert.equal(h.calls.removeBundle.length, 0)
  assert.equal(engine.cancelDelete(), true)

  h.fns.listBundles = async () => [managed('alpha', { enabled: false, removable: false }), managed('beta', { readOnlyReason: 'now pinned' })]
  engine.requestDelete()
  assert.equal(engine.getState().confirmDelete.targets.length, 2)
  assert.equal(await engine.confirmDelete(), null)
  assert.equal(h.calls.removeBundle.length, 0)
  assert.equal(engine.getState().confirmDelete, null)
  assert.equal(engine.getState().report.phase, 'cancelled')
  assert.deepEqual(engine.getState().report.items.map((item) => item.status), ['skipped', 'skipped'])
})

test('update and management engines mutually block work through non-recursive internal-busy callbacks', async () => {
  const updateHost = harness({
    bundles: [registryBundle('alpha')],
    versions: { alpha: listed([stable('2.0.0')]) },
  })
  let updateEngine = null
  let managementEngine = null
  updateEngine = createBatchEngine({
    manager: updateHost.manager,
    externallyBusy: () => Boolean(managementEngine?.isInternallyBusy()),
  })
  managementEngine = createManagementEngine({
    manager: updateHost.manager,
    now: () => 111,
    externallyBusy: () => Boolean(updateEngine?.isInternallyBusy()),
  })
  const scan = updateEngine.scan()
  assert.equal(updateEngine.isBusy(), true)
  assert.equal(await managementEngine.refresh(), null)
  assert.equal(managementEngine.isBusy(), true)
  await scan
  assert.equal(updateEngine.isBusy(), false)
  assert.equal(await managementEngine.enterPage(), true)

  const gate = deferred()
  let alpha = { ...registryBundle('alpha'), enabled: true, availability: 'available', removable: true }
  updateHost.manager.listBundles = async () => remoteOk([alpha])
  updateHost.manager.setBundleEnabled = async (name, enabled) => {
    await gate.promise
    alpha = { ...alpha, enabled }
    return remoteOk({ application: 'applied', changed: true, enabled })
  }
  await managementEngine.refresh()
  managementEngine.toggle('alpha', true)
  const action = managementEngine.startAction('disable')
  assert.equal(managementEngine.isInternallyBusy(), true)
  assert.equal(updateEngine.setMode('sequential'), false)
  assert.equal(updateEngine.setCheckMode('manual'), false)
  assert.equal(await updateEngine.scan(), null)
  gate.resolve()
  await action
  assert.equal(managementEngine.isBusy(), false)
  assert.equal(updateEngine.setMode('sequential'), true)
})

test('management grouping mirrors built-in, experimental and community bundles and keeps native detail exclusions', () => {
  const raw = [
    managed('@deepseek-ai/dsh-base', {
      official: true,
      optional: false,
      installed: false,
      enabled: true,
      description: 'Core runtime',
      source: 'bundled:base',
      rows: [
        { rowId: 'core', moduleName: '@deepseek-ai/dsh-core', enabled: true },
        { rowId: 'spare', moduleName: '@deepseek-ai/dsh-spare', enabled: false },
        { rowId: 'real-host-row', moduleName: '@deepseek-ai/dsh-real', entryId: 'include:real-host-row' },
      ],
    }),
    managed('@deepseek-ai/dsh-timeline', {
      official: true,
      optional: true,
      installed: false,
      enabled: false,
      listedByDefault: false,
      description: 'Timeline view',
    }),
    managed('@deepseek-ai/dsh-subagent-codex', {
      official: true,
      optional: false,
      installed: false,
      enabled: false,
      availability: 'missing',
      error: { code: 'registry-missing' },
    }),
    managed('community-plugin', {
      availability: 'profile',
      installed: true,
      description: 'A linked community plugin',
      source: 'link:C:/plugins/community',
    }),
    managed('@deepseek-ai/dsh-office-frame-forwarding-bundle', {
      official: true,
      optional: true,
      installed: false,
      enabled: false,
      listedByDefault: true,
    }),
    managed('@deepseek-ai/dsh-experimental-tool-worktree', {
      official: true,
      optional: true,
      installed: true,
      enabled: true,
    }),
    managed('ordinary-external', { availability: 'installation', installed: false, official: false }),
  ]
  const normalized = normalizeManagedBundles(raw)
  const byName = new Map(normalized.map((bundle) => [bundle.name, bundle]))
  assert.equal(byName.get('@deepseek-ai/dsh-base').description, 'Core runtime')
  assert.equal(byName.get('@deepseek-ai/dsh-base').rows.length, 3)
  assert.deepEqual(byName.get('@deepseek-ai/dsh-base').rows[0], {
    rowId: 'core',
    moduleName: '@deepseek-ai/dsh-core',
    enabled: true,
  })
  assert.deepEqual(byName.get('@deepseek-ai/dsh-base').rows[2], {
    rowId: 'real-host-row',
    moduleName: '@deepseek-ai/dsh-real',
    enabled: null,
  })
  assert.equal(byName.get('community-plugin').installed, true)
  assert.equal(byName.get('community-plugin').source, 'link:C:/plugins/community')

  assert.equal(classifyManagedBundle(byName.get('@deepseek-ai/dsh-base')), 'builtin')
  assert.equal(classifyManagedBundle(byName.get('@deepseek-ai/dsh-timeline')), 'experimental')
  assert.equal(classifyManagedBundle(byName.get('community-plugin')), 'community')
  assert.equal(classifyManagedBundle(byName.get('ordinary-external')), 'builtin')

  const grouped = groupManagedBundles(normalized)
  assert.deepEqual(grouped.map((group) => [group.id, group.bundles.length]), [
    ['builtin', 3],
    ['experimental', 3],
    ['community', 1],
  ])
  const searched = groupManagedBundles(normalized, 'community-plugin')
  assert.deepEqual(searched.map((group) => group.bundles.map((bundle) => bundle.name)), [[], [], ['community-plugin']])

  assert.equal(NATIVE_HIDDEN_BUNDLES.size, 11)
  assert.equal(nativeDetailEligible(byName.get('@deepseek-ai/dsh-base'), true), false)
  assert.equal(nativeDetailEligible(byName.get('@deepseek-ai/dsh-experimental-tool-worktree'), true), false)
  assert.equal(nativeDetailEligible(byName.get('@deepseek-ai/dsh-timeline'), true), false)
  assert.equal(nativeDetailEligible({ ...byName.get('@deepseek-ai/dsh-timeline'), enabled: true }, false), true)
  assert.equal(nativeDetailEligible(byName.get('@deepseek-ai/dsh-subagent-codex'), true), true)
  assert.equal(nativeDetailEligible(byName.get('community-plugin'), true), true)
  assert.equal(nativeDetailEligible(byName.get('ordinary-external'), true), false)
  assert.equal(nativeDetailEligible(byName.get('@deepseek-ai/dsh-office-frame-forwarding-bundle'), false), false)
  assert.equal(nativeDetailEligible(byName.get('@deepseek-ai/dsh-office-frame-forwarding-bundle'), true), true)
  assert.equal(NATIVE_DESKTOP_ONLY_BUNDLES.has('@deepseek-ai/dsh-office-frame-forwarding-bundle'), true)
  assert.equal(
    nativeDetailEligible(
      { ...byName.get('@deepseek-ai/dsh-timeline'), listedByDefault: false, rows: [{ enabled: true }] },
      true,
    ),
    true,
  )
  assert.equal(detailDestination(byName.get('@deepseek-ai/dsh-base'), true, true), 'local')
  assert.equal(detailDestination(byName.get('community-plugin'), false, true), 'local')
  assert.equal(detailDestination(byName.get('community-plugin'), true, true), 'native')
})

test('local management details are read-only, survive refresh, close explicitly and never expose modify controls', async () => {
  const raw = [
    managed('@deepseek-ai/dsh-base', {
      official: true,
      installed: false,
      version: '0.3.0-rc.3',
      description: 'Core runtime\nwith multiple lines',
      rows: [
        { rowId: 'core', moduleName: '@deepseek-ai/dsh-core', enabled: true },
        { rowId: 'spare', moduleName: '@deepseek-ai/dsh-spare', enabled: false },
      ],
    }),
    managed('@deepseek-ai/dsh-web-app', { official: true, installed: false }),
  ]
  const h = managementHarness({ bundles: raw })
  let locked = false
  const engine = createManagementEngine({ manager: h.manager, externallyBusy: () => locked })
  assert.equal(engine.openDetail('@deepseek-ai/dsh-base'), false)
  await engine.refresh()
  assert.equal(engine.openDetail('not-listed'), false)
  locked = true
  assert.equal(engine.openDetail('@deepseek-ai/dsh-base'), false)
  locked = false
  assert.equal(engine.openDetail('@deepseek-ai/dsh-base'), true)
  assert.equal(engine.openDetail('@deepseek-ai/dsh-base'), false)
  assert.equal(engine.getState().detailName, '@deepseek-ai/dsh-base')
  assert.equal(engine.isInternallyBusy(), false)
  assert.equal(await engine.refresh(), true)
  assert.equal(engine.getState().detailName, '@deepseek-ai/dsh-base')

  const tree = renderManagement(engine)
  const text = collectText(tree).join(' ')
  assert.match(text, /插件详情/)
  assert.match(text, /该内置组件没有 DSH 原生详情页/)
  assert.match(text, /@deepseek-ai\/dsh-core/)
  assert.match(text, /@deepseek-ai\/dsh-spare/)
  assert.match(text, /Core runtime/)
  assert.match(text, /已启用/)
  assert.match(text, /已停用/)
  assert.equal(findNode(tree, (node) => node.type === 'input'), null)
  assert.equal(findNode(tree, (node) => node.props?.role === 'tab'), null)
  assert.equal(text.includes('启用所选'), false)
  assert.equal(text.includes('删除所选'), false)
  const back = findNode(
    tree,
    (node) => node.type === 'button' && collectText(node).join(' ').includes('返回批量管理'),
  )
  assert.ok(back)
  back.props.onClick()
  assert.equal(engine.getState().detailName, null)
  assert.equal(engine.closeDetail(), false)

  engine.openDetail('@deepseek-ai/dsh-base')
  h.setBundles([raw[1]])
  await engine.refresh()
  assert.equal(engine.getState().detailName, null)
  assert.equal(renderManagement(engine).props?.['data-dsh-batch-operations'], 'manage')
})

test('management cards are grouped, open eligible bundles in native details, and fall back locally for hidden or failed navigation', async () => {
  const raw = [
    managed('@deepseek-ai/dsh-base', { official: true, installed: false, version: '0.4.0', description: 'Core' }),
    managed('@deepseek-ai/dsh-timeline', {
      official: true,
      optional: true,
      installed: false,
      enabled: true,
      description: 'Timeline experiment',
    }),
    managed('community-plugin', {
      availability: 'profile',
      installed: true,
      description: 'Community tool',
      source: 'link:C:/tools/community',
    }),
  ]
  const h = managementHarness({ bundles: raw })
  const engine = createManagementEngine({ manager: h.manager })
  await engine.refresh()
  const opened = []
  const openPackage = (name) => opened.push(name)
  let tree = renderManagement(engine, { openPackage })
  const text = collectText(tree).join(' ')
  assert.match(text, /内置插件/)
  assert.match(text, /实验性插件/)
  assert.match(text, /社区插件/)
  assert.match(text, /Core/)
  assert.match(text, /Timeline experiment/)
  assert.match(text, /Community tool/)
  assert.match(text, /查看详情/)
  assert.deepEqual(
    ['builtin', 'experimental', 'community'].map(
      (id) => findNode(tree, (node) => node.props?.['data-dshbo-group'] === id)?.props?.['data-dshbo-group'],
    ),
    ['builtin', 'experimental', 'community'],
  )
  const card = (current, name) => findNode(current, (node) => node.props?.['data-dshbo-plugin'] === name)
  const openButton = (current, name) =>
    findNode(card(current, name), (node) => node.type === 'button' && /查看 .* 的详情/.test(node.props?.['aria-label'] || ''))

  openButton(tree, '@deepseek-ai/dsh-base').props.onClick()
  assert.deepEqual(opened, [])
  assert.equal(engine.getState().detailName, '@deepseek-ai/dsh-base')
  assert.match(collectText(renderManagement(engine, { openPackage })).join(' '), /随 DSH 安装提供/)
  engine.closeDetail()

  tree = renderManagement(engine, { openPackage })
  openButton(tree, '@deepseek-ai/dsh-timeline').props.onClick()
  assert.deepEqual(opened, ['@deepseek-ai/dsh-timeline'])
  assert.equal(engine.getState().detailName, null)
  openButton(tree, 'community-plugin').props.onClick()
  assert.deepEqual(opened, ['@deepseek-ai/dsh-timeline', 'community-plugin'])
  assert.equal(engine.getState().detailName, null)

  tree = renderManagement(engine)
  openButton(tree, '@deepseek-ai/dsh-timeline').props.onClick()
  assert.equal(engine.getState().detailName, '@deepseek-ai/dsh-timeline')
  engine.closeDetail()

  const failing = () => {
    throw new Error('slot unavailable')
  }
  tree = renderManagement(engine, { openPackage: failing })
  openButton(tree, 'community-plugin').props.onClick()
  assert.equal(engine.getState().detailName, 'community-plugin')
  assert.ok(LocalBundleDetail)
})

test('unified shell remembers the active subpage when native details unmount and remount it', async () => {
  const registrations = []
  const ctx = {
    remote: { pluginManager: managementHarness({ bundles: [] }).manager },
    slots: {
      inject(name, callback) {
        callback()
      },
      register(options, component) {
        registrations.push({ options, component })
      },
    },
  }
  plugin.apply(ctx)
  const openPackage = () => {}
  const first = registrations[0].component({ openPackage })
  assert.equal(first.type, BatchOperationsView)
  assert.equal(first.props.initialTab, 'update')
  assert.equal(first.props.openPackage, openPackage)
  first.props.onTabChange('manage')
  const reopened = registrations[0].component({ openPackage })
  assert.equal(reopened.props.initialTab, 'manage')
  assert.equal(reopened.props.openPackage, openPackage)
  first.props.onTabChange('workbench')
  assert.equal(registrations[0].component({ openPackage }).props.initialTab, 'workbench')
  first.props.onTabChange('manage')
  const original = fakeReact.useState
  fakeReact.useState = (initial) => [typeof initial === 'function' ? initial() : initial, () => {}]
  try {
    const tree = BatchOperationsView(reopened.props)
    const panels = []
    const visit = (node) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) return node.forEach(visit)
      if (node.props?.role === 'tabpanel') panels.push(node.props)
      if (typeof node.type === 'function') visit(node.type(node.props))
      else visit(node.props?.children)
    }
    visit(tree)
    assert.deepEqual(panels.map((panel) => ({ id: panel.id, hidden: panel.hidden })), [
      { id: 'dshbo-panel-update', hidden: true },
      { id: 'dshbo-panel-manage', hidden: false },
      { id: 'dshbo-panel-trash', hidden: true },
      { id: 'dshbo-panel-workbench', hidden: true },
    ])
  } finally {
    fakeReact.useState = original
  }
  reopened.props.onTabChange('unexpected')
  assert.equal(registrations[0].component({ openPackage }).props.initialTab, 'update')
})

test('unified tab registers one plugins.tab slot named 批量操作 and shell renders both sub-tabs', async () => {
  const registrations = []
  const ctx = {
    remote: { pluginManager: managementHarness().manager },
    slots: {
      inject(name, callback) {
        assert.equal(name, 'plugins.tab')
        callback()
      },
      register(options, component) {
        registrations.push({ options, component })
      },
    },
  }
  plugin.apply(ctx)
  assert.equal(registrations.length, 1)
  assert.deepEqual({ ...registrations[0].options, id: 'renamed-for-test' }, {
    name: 'plugins.tab',
    id: 'renamed-for-test',
    order: 20,
    label: '批量操作',
  })
  assert.equal(registrations[0].options.id, 'dsh-batch-operations:tab')

  const updateHost = harness({ bundles: [] })
  const managementHost = managementHarness({ bundles: [managed('alpha')] })
  const updateEngine = createBatchEngine({ manager: updateHost.manager })
  const managementEngine = createManagementEngine({ manager: managementHost.manager })
  await managementEngine.refresh()
  const original = fakeReact.useState
  fakeReact.useState = (initial) => [typeof initial === 'function' ? initial() : initial, () => {}]
  let tree
  try {
    tree = BatchOperationsView({ updateEngine, managementEngine })
    const text = collectText(tree).join(' ')
    assert.match(text, /批量操作/)
    assert.match(text, /批量更新/)
    assert.match(text, /批量管理/)
    const tabs = []
    const visit = (node) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) {
        node.forEach(visit)
        return
      }
      if (node.props?.role === 'tab') tabs.push(node)
      if (typeof node.type === 'function') visit(node.type(node.props))
      else visit(node.props?.children)
    }
    visit(tree)
    assert.deepEqual(tabs.map((tab) => collectText(tab).join('').trim()), ['批量更新', '批量管理'])
    const panels = []
    const visitPanels = (node) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) return node.forEach(visitPanels)
      if (node.props?.role === 'tabpanel') panels.push(node.props)
      if (typeof node.type === 'function') visitPanels(node.type(node.props))
      else visitPanels(node.props?.children)
    }
    visitPanels(tree)
    assert.equal(panels.length, 2)
    assert.equal(panels[0].hidden, false)
    assert.equal(panels[1].hidden, true)
    assert.equal(registrations[0].component().type, BatchOperationsView)
  } finally {
    fakeReact.useState = original
  }
})

class MemoryStorage {
  constructor() {
    this.data = new Map()
  }
  getItem(key) {
    return this.data.has(key) ? this.data.get(key) : null
  }
  setItem(key, value) {
    this.data.set(key, String(value))
  }
  removeItem(key) {
    this.data.delete(key)
  }
}

test('custom group store validates names and descriptions, supports many-to-many membership, and reloads from storage', () => {
  const storage = new MemoryStorage()
  let sequence = 0
  const makeStore = () => createCustomGroupStore({ storage, now: () => 4321, createId: () => `test-${++sequence}` })
  const store = makeStore()
  assert.deepEqual(store.getState().groups, [])
  assert.equal(store.createGroup('', '').code, 'name-required')
  assert.equal(store.createGroup('x'.repeat(41)).code, 'name-too-long')
  assert.equal(store.createGroup('正常组', 'y'.repeat(201)).code, 'description-too-long')
  assert.equal(store.createGroup('内置插件').code, 'name-reserved')

  const daily = store.createGroup('  日常   工具  ', '  常用插件  ')
  assert.equal(daily.ok, true)
  assert.equal(daily.group.name, '日常 工具')
  assert.equal(daily.group.description, '常用插件')
  assert.equal(store.createGroup('日常 工具').code, 'name-duplicate')
  const migration = store.createGroup('待迁移')
  assert.equal(migration.ok, true)
  assert.equal(store.createGroup('x'.repeat(40)).ok, true)
  assert.equal(store.createGroup('X'.repeat(40)).code, 'name-duplicate', 'case-insensitive duplicate for ASCII names')

  const allowedNames = new Set(['alpha', 'beta', 'gamma'])
  assert.equal(store.setMember(daily.id, 'alpha', true, { allowedNames }).changed, true)
  assert.equal(store.setMember(daily.id, 'beta', true, { allowedNames }).changed, true)
  assert.equal(store.setMember(daily.id, 'alpha', true, { allowedNames }).changed, false)
  assert.equal(store.setMember(migration.id, 'alpha', true, { allowedNames }).changed, true)
  assert.equal(store.setMember(migration.id, 'gamma', true, { allowedNames }).changed, true)
  assert.equal(store.setMember(migration.id, 'outsider', true, { allowedNames }).code, 'member-invalid')
  assert.deepEqual(store.groupsFor('alpha').map((group) => group.id), [daily.id, migration.id])
  assert.deepEqual(store.groupNamesFor('alpha'), ['日常 工具', '待迁移'])
  assert.deepEqual(store.groupNamesFor('beta'), ['日常 工具'])
  assert.deepEqual(store.groupNamesFor('gamma'), ['待迁移'])

  assert.equal(store.setMember(daily.id, 'beta', false).changed, true)
  assert.equal(store.groupsFor('beta').length, 0)
  assert.equal(store.updateGroup(daily.id, { name: '待迁移' }).code, 'name-duplicate')
  assert.equal(store.updateGroup(daily.id, { name: '常用工具', description: '更新后的简介' }).ok, true)
  assert.equal(store.getGroup(daily.id).name, '常用工具')

  const reloaded = makeStore()
  assert.deepEqual(reloaded.getState().groups.map((group) => group.name), ['常用工具', '待迁移', 'x'.repeat(40)])
  assert.deepEqual(reloaded.groupNamesFor('alpha'), ['常用工具', '待迁移'])
  assert.equal(reloaded.deleteGroup(migration.id).ok, true)
  assert.deepEqual(reloaded.groupsFor('alpha').map((group) => group.name), ['常用工具'])
  assert.equal(reloaded.removeFromAll('alpha').changed, true)
  assert.deepEqual(reloaded.getGroup(daily.id).members, [])
  const persisted = JSON.parse(storage.getItem(CUSTOM_GROUPS_STORAGE_KEY))
  assert.equal(persisted.version, 1)
  assert.deepEqual(persisted.groups.find((group) => group.id === daily.id).members, [])
})

test('custom group store enforces capacity limits and refuses persistence without claiming success', () => {
  const storage = new MemoryStorage()
  let sequence = 0
  const store = createCustomGroupStore({ storage, createId: () => `capacity-${++sequence}` })
  const limited = store.createGroup('大组')
  const members = Array.from({ length: MAX_GROUP_MEMBERS }, (_, index) => `plugin-${index}`)
  for (const name of members) {
    assert.equal(store.setMember(limited.id, name, true).changed, true)
  }
  assert.equal(store.setMember(limited.id, 'overflow', true).code, 'member-limit')
  assert.equal(store.getGroup(limited.id).members.length, MAX_GROUP_MEMBERS)
  for (let index = 1; index < MAX_CUSTOM_GROUPS; index += 1) {
    assert.equal(store.createGroup(`组 ${index}`).ok, true)
  }
  assert.equal(store.createGroup('超出上限').code, 'group-limit')
  assert.equal(store.getState().groups.length, MAX_CUSTOM_GROUPS)

  const brokenStorage = {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota exceeded')
    },
  }
  const failing = createCustomGroupStore({ storage: brokenStorage })
  const failed = failing.createGroup('无法保存')
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'storage-write-failed')
  assert.deepEqual(failing.getState().groups, [])
  assert.equal(failing.getState().persistError.code, 'storage-write-failed')

  const corruptStorage = new MemoryStorage()
  corruptStorage.setItem(CUSTOM_GROUPS_STORAGE_KEY, '{broken')
  const corrupt = createCustomGroupStore({ storage: corruptStorage })
  assert.equal(corrupt.getState().loadError.code, 'storage-read-failed')
  assert.deepEqual(corrupt.getState().groups, [])
  const unavailable = createCustomGroupStore({ storage: null })
  assert.equal(unavailable.createGroup('离线').code, 'storage-unavailable')
  assert.deepEqual(unavailable.getState().groups, [])
})

test('fold persistence prunes stale entries and survives reloads', () => {
  const storage = new MemoryStorage()
  const folds = createFoldStore({ storage })
  assert.equal(folds.toggle('canonical:community'), true)
  assert.equal(folds.setCollapsed('custom:g1', true), true)
  assert.equal(folds.setCollapsed('custom:g1', true), false)
  assert.equal(folds.isCollapsed('custom:g1'), true)
  const reloaded = createFoldStore({ storage })
  assert.equal(reloaded.isCollapsed('canonical:community'), true)
  assert.equal(reloaded.isCollapsed('custom:g1'), true)
  assert.equal(reloaded.prune(['custom:g2']), true)
  assert.deepEqual(JSON.parse(storage.getItem(FOLDED_GROUPS_STORAGE_KEY)), [])
  const ephemeral = createFoldStore({ storage: null })
  assert.equal(ephemeral.toggle('canonical:builtin'), true)
  assert.equal(ephemeral.isCollapsed('canonical:builtin'), true)
  assert.equal(ephemeral.getState().persistError.code, 'storage-unavailable')
})

test('custom sections allow overlapping membership, missing-member placeholders, grouped search, and group suggestions', () => {
  const bundles = [
    managed('alpha', { availability: 'profile', installed: true, moduleName: 'dsh-alpha' }),
    managed('beta', { availability: 'profile', installed: true }),
    managed('gamma', { availability: 'profile', installed: true }),
    managed('@deepseek-ai/dsh-base', { official: true }),
  ]
  const groups = [
    { id: 'g1', name: '日常工具', description: '', members: ['alpha', 'beta', 'missing-one'], createdAt: 0 },
    { id: 'g2', name: 'alpha 归档', description: '', members: ['alpha', 'gamma'], createdAt: 0 },
    { id: 'g3', name: '空分组', description: '', members: [], createdAt: 0 },
  ]
  const all = buildManagedSections(bundles, groups, '')
  assert.deepEqual(all.filter((section) => section.custom).map((section) => section.group.id), ['g1', 'g2', 'g3'])
  const daily = all.find((section) => section.custom && section.group.id === 'g1')
  assert.deepEqual(daily.bundles.map((bundle) => bundle.name), ['alpha', 'beta', 'missing-one'])
  assert.equal(daily.bundles[2].placeholder, true)
  assert.equal(daily.bundles[2].availability, 'missing')
  assert.deepEqual(all.find((section) => section.custom && section.group.id === 'g2').bundles.map((bundle) => bundle.name), ['alpha', 'gamma'])
  assert.deepEqual(customGroupNamesFor(groups, 'alpha'), ['日常工具', 'alpha 归档'])
  assert.deepEqual(
    customGroupReminders(groups, [{ name: 'alpha' }, { name: 'gamma' }, { name: 'unrelated' }]),
    [
      { id: 'g1', name: '日常工具', count: 1 },
      { id: 'g2', name: 'alpha 归档', count: 2 },
      { id: 'g3', name: '空分组', count: 0 },
    ],
  )
  const alphaOnly = buildManagedSections(bundles, groups, 'alpha')
  assert.deepEqual(alphaOnly.filter((section) => section.custom).map((section) => section.group.id), ['g1', 'g2'])
  assert.deepEqual(alphaOnly.filter((section) => section.custom).map((section) => section.bundles.map((bundle) => bundle.name)), [
    ['alpha'],
    ['alpha', 'gamma'],
  ])
  const byGroupName = buildManagedSections(bundles, groups, '日常')
  assert.deepEqual(byGroupName.filter((section) => section.custom).map((section) => section.group.id), ['g1'])
  assert.equal(byGroupName.find((section) => section.custom).bundles.length, 3)
  const emptyByName = buildManagedSections(bundles, groups, '空分组')
  assert.deepEqual(emptyByName.filter((section) => section.custom).map((section) => section.group.id), ['g3'])
  assert.equal(emptyByName.find((section) => section.custom).bundles.length, 0)
  const suggestions = suggestManagedItems(groups, bundles, 'alpha', 8)
  assert.deepEqual(suggestions.slice(0, 2), [
    { value: 'alpha 归档', kind: 'group', id: 'g2' },
    { value: 'alpha', kind: 'plugin' },
  ])
})

test('custom group create, member and delete dialogs render in their intended state', async () => {
  const bundles = [managed('alpha', { availability: 'profile', installed: true, removable: true })]
  const engine = createManagementEngine({
    manager: managementHarness({ bundles }).manager,
    groupStorage: new MemoryStorage(),
    foldStorage: new MemoryStorage(),
  })
  assert.equal(await engine.refresh(), true)
  assert.equal(engine.setManageView('groups'), true)
  const created = engine.createCustomGroup('日常', '常用')
  assert.equal(created.ok, true)
  engine.setQuery('日常')
  const searchText = staticHooksText(renderManagement(engine))
  assert.match(searchText, /日常/)
  assert.match(searchText, /这个组没有匹配当前搜索的插件/)
  assert.doesNotMatch(searchText, /没有匹配的插件/)
  engine.setQuery('')

  const createText = staticHooksText(renderManagementWithState(engine, { 3: { mode: 'create' } }))
  assert.match(createText, /新建自定义组/)
  assert.match(createText, /创建分组/)
  const membersText = staticHooksText(renderManagementWithState(engine, { 4: created.id }))
  assert.match(membersText, /管理「日常」的插件/)
  assert.match(membersText, /alpha/)
  const deleteText = staticHooksText(renderManagementWithState(engine, { 5: created.id }))
  assert.match(deleteText, /确认删除自定义组「日常」/)
  assert.match(deleteText, /删除这个分组/)
})

test('management engine keeps many-to-many custom groups separate from bundle changes and narrows group actions', async () => {
  const community = (name, extra = {}) =>
    managed(name, { availability: 'profile', installed: true, removable: true, ...extra })
  const raw = [
    community('alpha'),
    community('beta', { enabled: false }),
    community('gamma'),
    managed('@deepseek-ai/dsh-base', { official: true }),
    managed('@deepseek-ai/dsh-experimental-x', { official: true, optional: true }),
    community('broken', { enabled: true, error: { code: 'boom' } }),
  ]
  const h = managementHarness({ bundles: raw })
  const groupStorage = new MemoryStorage()
  const foldStorage = new MemoryStorage()
  const engine = createManagementEngine({ manager: h.manager, groupStorage, foldStorage, now: () => 9000 })
  assert.equal(await engine.refresh(), true)
  assert.deepEqual(engine.eligibleCommunityMembers().map((bundle) => bundle.name), ['alpha', 'beta', 'gamma'])
  const first = engine.createCustomGroup('日常', '常用')
  assert.equal(first.ok, true)
  const second = engine.createCustomGroup('备用')
  assert.equal(second.ok, true)
  assert.equal(engine.setCustomGroupMember(first.id, 'alpha', true).ok, true)
  assert.equal(engine.setCustomGroupMember(first.id, 'beta', true).ok, true)
  assert.equal(engine.setCustomGroupMember(second.id, 'alpha', true).ok, true)
  assert.equal(engine.setCustomGroupMember(second.id, 'gamma', true).ok, true)
  assert.equal(engine.setCustomGroupMember(second.id, '@deepseek-ai/dsh-base', true).code, 'member-invalid')
  assert.equal(engine.setCustomGroupMember(second.id, '@deepseek-ai/dsh-experimental-x', true).code, 'member-invalid')
  assert.equal(engine.setCustomGroupMember(second.id, 'broken', true).code, 'member-invalid')
  assert.equal(h.calls.setBundleEnabled.length + h.calls.removeBundle.length, 0)
  assert.deepEqual(engine.getState().customGroups.map((group) => group.members), [['alpha', 'beta'], ['alpha', 'gamma']])
  const sections = buildManagedSections(engine.getState().bundles, engine.getState().customGroups, '')
  assert.equal(sections.filter((section) => section.custom).length, 2)
  assert.equal(sections.find((section) => section.custom && section.group.id === second.id).bundles.length, 2)

  assert.equal(engine.selectGroup(`custom:${first.id}`, true), true)
  assert.deepEqual([...engine.getState().selected].sort(), ['alpha', 'beta'])
  assert.equal(engine.selectGroup(`custom:${second.id}`, true), true)
  assert.deepEqual([...engine.getState().selected].sort(), ['alpha', 'beta', 'gamma'])
  assert.equal(engine.selectGroup(`custom:${first.id}`, false), true)
  assert.deepEqual([...engine.getState().selected], ['gamma'])
  assert.equal(engine.toggle('alpha', true), true)
  assert.deepEqual(engine.eligibleSelected('disable', `custom:${second.id}`).map((bundle) => bundle.name), ['alpha', 'gamma'])
  assert.equal(engine.toggle('alpha', false), true)

  assert.equal(engine.toggleGroupFold(`custom:${first.id}`), true)
  assert.equal(engine.isGroupCollapsed(`custom:${first.id}`), true)
  assert.equal(engine.toggleGroupFold(`custom:${second.id}`), true)
  engine.setQuery('alpha')
  assert.equal(engine.isGroupCollapsed(`custom:${first.id}`), true, 'search preserves the saved fold state')
  assert.equal(engine.toggleGroupFold(`custom:${first.id}`), true, 'fold controls remain usable while searching')
  assert.equal(engine.isGroupCollapsed(`custom:${first.id}`), false)
  assert.equal(engine.toggleGroupFold(`custom:${first.id}`), true)
  assert.equal(engine.isGroupCollapsed(`custom:${first.id}`), true)
  engine.setQuery('')
  assert.equal(engine.isGroupCollapsed(`custom:${first.id}`), true)
  assert.equal(engine.deleteCustomGroup(first.id).ok, true)
  assert.equal(engine.getState().customGroups.some((group) => group.id === first.id), false)
  assert.deepEqual(engine.getState().customGroups.find((group) => group.id === second.id).members, ['alpha', 'gamma'])
  assert.equal(engine.isGroupCollapsed(`custom:${first.id}`), false)
  assert.equal(h.calls.setBundleEnabled.length + h.calls.removeBundle.length, 0, 'group metadata never issues bundle mutations')
  assert.equal(engine.requestDelete(`custom:${second.id}`), true)
  assert.deepEqual(engine.getState().confirmDelete.targets.map((target) => target.name), ['gamma'])
  assert.equal(engine.cancelDelete(), true)

  const persisted = JSON.parse(groupStorage.getItem(CUSTOM_GROUPS_STORAGE_KEY))
  assert.deepEqual(persisted.groups.map((group) => group.name), ['备用'])
  assert.equal(engine.setCustomGroupMember(second.id, 'gamma', false).ok, true)
  assert.deepEqual(engine.getState().customGroups[0].members, ['alpha'])
  assert.equal(engine.createCustomGroup('').code, 'name-required')
})

test('shared custom groups reactively annotate update candidates and scope selection and batches', async () => {
  const names = ['alpha', 'beta', 'gamma']
  const updateHost = harness({
    bundles: names.map(registryBundle),
    versions: Object.fromEntries(names.map((name) => [name, listed([stable('2.0.0')])])),
  })
  const storage = new MemoryStorage()
  let sequence = 0
  const groups = createCustomGroupStore({
    storage,
    createId: () => `shared-${++sequence}`,
  })
  const updateEngine = createBatchEngine({
    manager: updateHost.manager,
    now: () => 100,
    groupStore: groups,
    getCustomGroupNames: (name) => groups.groupNamesFor(name),
    resolveScope: (scope) => {
      if (!scope.startsWith('custom:')) return []
      return groups.getGroup(scope.slice('custom:'.length))?.members ?? []
    },
  })
  const first = groups.createGroup('常用')
  const second = groups.createGroup('待升级')
  groups.setMember(first.id, 'alpha', true)
  groups.setMember(first.id, 'beta', true)
  groups.setMember(second.id, 'beta', true)
  groups.setMember(second.id, 'gamma', true)
  await updateEngine.scan()
  assert.deepEqual(updateEngine.getState().candidates.map((candidate) => candidate.name), ['alpha', 'beta', 'gamma'])
  const initialText = collectText(renderView(updateEngine)).join(' ')
  assert.match(initialText, /常用/)
  assert.match(initialText, /待升级/)
  assert.equal(updateEngine.selectScope(`custom:${first.id}`, false), true)
  assert.deepEqual([...updateEngine.getState().selected], ['gamma'])
  assert.equal(updateEngine.selectScope(`custom:${second.id}`, true), true)
  assert.deepEqual([...updateEngine.getState().selected].sort(), ['beta', 'gamma'])
  const batch = await updateEngine.startBatch(`custom:${second.id}`)
  assert.deepEqual(updateHost.calls.updateBundle.map((call) => call.name), ['beta', 'gamma'])
  assert.deepEqual(batch.items.map((item) => item.customGroupNames), [['常用', '待升级'], ['待升级']])
  assert.equal(groups.updateGroup(first.id, { name: '日常常用' }).ok, true)
  assert.equal(updateEngine.getState().customGroups.find((group) => group.id === first.id).name, '日常常用')
  const text = collectText(renderView(updateEngine)).join(' ')
  assert.match(text, /日常常用/)
  assert.match(text, /待升级/)
})

test('group selection and group-scoped actions only cover members visible under the current search', async () => {
  const raw = ['alpha', 'beta', 'gamma'].map((name) =>
    managed(name, { availability: 'profile', installed: true, removable: true }),
  )
  const h = managementHarness({ bundles: raw })
  const engine = createManagementEngine({
    manager: h.manager,
    groupStorage: new MemoryStorage(),
    foldStorage: new MemoryStorage(),
  })
  assert.equal(await engine.refresh(), true)
  const group = engine.createCustomGroup('日常')
  assert.equal(group.ok, true)
  const scope = `custom:${group.id}`
  for (const name of ['alpha', 'beta', 'gamma']) {
    assert.equal(engine.setCustomGroupMember(group.id, name, true).ok, true)
  }

  engine.setQuery('alpha')
  const alphaOnly = buildManagedSections(engine.getState().bundles, engine.getState().customGroups, 'alpha')
  assert.deepEqual(alphaOnly.find((section) => section.id === scope).bundles.map((bundle) => bundle.name), ['alpha'])
  assert.equal(engine.selectGroup(scope, true), true)
  assert.deepEqual([...engine.getState().selected], ['alpha'])
  assert.equal(engine.selectGroup(scope, true), false)
  assert.deepEqual(engine.eligibleSelected('disable', scope).map((bundle) => bundle.name), ['alpha'])

  engine.setQuery('')
  assert.equal(engine.toggle('beta', true), true)
  engine.setQuery('alpha')
  assert.deepEqual(engine.eligibleSelected('disable', scope).map((bundle) => bundle.name), ['alpha'], 'hidden selected members are excluded from group actions')
  assert.equal(engine.selectGroup(scope, false), true)
  assert.deepEqual([...engine.getState().selected], ['beta'], 'unselecting visible members keeps hidden selections intact')

  engine.setQuery('日常')
  const groupNameMatch = buildManagedSections(engine.getState().bundles, engine.getState().customGroups, '日常')
  assert.deepEqual(groupNameMatch.find((section) => section.id === scope).bundles.map((bundle) => bundle.name), ['alpha', 'beta', 'gamma'])
  assert.equal(engine.selectGroup(scope, true), true)
  assert.deepEqual([...engine.getState().selected].sort(), ['alpha', 'beta', 'gamma'])

  engine.setQuery('gamma')
  assert.equal(engine.selectGroup(scope, false), true)
  assert.deepEqual([...engine.getState().selected].sort(), ['alpha', 'beta'])
  assert.equal(h.calls.setBundleEnabled.length + h.calls.removeBundle.length, 0)
})

test('group headers render explicit fold and select-all controls, and folded lists really hide via CSS', async () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /\.dshbu-list\[hidden\]\s*\{[^}]*display\s*:\s*none\s*!important/, 'hidden group bodies must override display:flex')

  const bundles = ['alpha', 'beta'].map((name) =>
    managed(name, { availability: 'profile', installed: true, removable: true }),
  )
  const engine = createManagementEngine({
    manager: managementHarness({ bundles }).manager,
    groupStorage: new MemoryStorage(),
    foldStorage: new MemoryStorage(),
  })
  assert.equal(await engine.refresh(), true)
  assert.equal(engine.setManageView('groups'), true)
  const group = engine.createCustomGroup('常用')
  const scope = `custom:${group.id}`
  assert.equal(engine.setCustomGroupMember(group.id, 'alpha', true).ok, true)
  assert.equal(engine.setCustomGroupMember(group.id, 'beta', true).ok, true)

  let tree = renderManagement(engine)
  let body = findNode(tree, (node) => node.props.id === `dshbo-group-body-${scope}`)
  let fold = findNode(tree, (node) => node.type === 'button' && node.props['aria-controls'] === `dshbo-group-body-${scope}`)
  let select = findNode(tree, (node) => node.type === 'input' && node.props.name === `dshbo-group-select-${scope}`)
  assert.equal(body.props.hidden, false)
  assert.equal(fold.props.disabled, false)
  assert.equal(fold.props['aria-expanded'], true)
  assert.match(collectText(fold).join(' '), /折叠/)
  assert.equal(select.props.disabled, false)
  let text = collectText(tree).join(' ')
  assert.match(text, /全选本组/)
  assert.match(text, /折叠/)
  assert.equal(engine.selectGroup(scope, true), true)
  tree = renderManagement(engine)
  assert.match(collectText(tree).join(' '), /取消本组全选/)

  assert.equal(engine.toggleGroupFold(scope), true)
  tree = renderManagement(engine)
  body = findNode(tree, (node) => node.props.id === `dshbo-group-body-${scope}`)
  fold = findNode(tree, (node) => node.type === 'button' && node.props['aria-controls'] === `dshbo-group-body-${scope}`)
  assert.equal(body.props.hidden, true)
  assert.equal(fold.props['aria-expanded'], false)
  assert.equal(fold.props['aria-label'], '展开分组 常用')
  assert.match(collectText(fold).join(' '), /展开/)
})

test('v2 Host bridge queues a UI write and a following command without deadlocking', async () => {
  const { createBridge } = plugin.__testing
  let revision = 0
  let config = { ui: {}, policy: { maxBump: 'major', overrides: {} }, smartGroups: [], preferences: {} }
  const state = () => ({ revision, config, history: [], cases: [] })
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (_url, options = {}) => {
    if (options.method === 'POST') {
      const command = JSON.parse(options.body)
      assert.equal(command.expectedRevision, revision)
      if (command.command === 'ui.set') { config = { ...config, ui: { ...config.ui, [command.key]: command.value } }; revision += 1 }
      if (command.command === 'config.merge') { config = { ...config, policy: { ...config.policy, ...command.patch.policy } }; revision += 1 }
      return { ok: true, status: 200, json: async () => ({ ok: true, state: state(), result: {} }) }
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, value: state() }) }
  }
  try {
    const bridge = createBridge()
    await bridge.load()
    bridge.setUi('dsh-batch-operations:update-mode', 'sequential')
    const completion = bridge.command({ command: 'config.merge', patch: { policy: { maxBump: 'patch' } } })
    await Promise.race([completion, new Promise((_, reject) => setTimeout(() => reject(new Error('bridge deadlock')), 1000))])
    assert.equal(bridge.getState().revision, 2)
    assert.equal(bridge.getState().config.policy.maxBump, 'patch')
    assert.equal(bridge.getState().config.ui['dsh-batch-operations:update-mode'], 'sequential')
  } finally { globalThis.fetch = originalFetch }
})

test('v2 update journal records per-item failures and restart-required outcomes', async () => {
  const { instrumentUpdateEngine } = plugin.__testing
  const calls = []
  const bridge = {
    begin: async (kind, name, items) => { calls.push(['begin', kind, items]); return 'op-update' },
    item: async (...args) => { calls.push(['item', ...args]) },
    heartbeat: async () => {},
    finish: async (...args) => { calls.push(['finish', ...args]) },
  }
  let state = { batch: null }
  const listeners = new Set()
  const engine = {
    getState: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    async startBatch() {
      state = { batch: { phase: 'running', items: [{ name: 'one', from: '1.0.0', to: '1.1.0', status: 'updating' }, { name: 'two', from: '2.0.0', to: '3.0.0', status: 'pending' }] } }
      for (const listener of listeners) listener()
      state = { batch: { phase: 'complete', items: [{ name: 'one', from: '1.0.0', to: '1.1.0', status: 'failed', detail: 'denied' }, { name: 'two', from: '2.0.0', to: '3.0.0', status: 'restart', detail: 'restart DSH' }] } }
      for (const listener of listeners) listener()
      return state.batch
    },
  }
  instrumentUpdateEngine(engine, bridge)
  await engine.startBatch()
  assert.equal(calls.find((call) => call[0] === 'begin')[1], 'update')
  assert.ok(calls.some((call) => call[0] === 'item' && call[1] === 'op-update' && call[2] === 0 && call[3].status === 'failed' && call[3].error === 'denied'))
  assert.ok(calls.some((call) => call[0] === 'item' && call[1] === 'op-update' && call[2] === 1 && call[3].status === 'needs-restart'))
  assert.deepEqual(calls.find((call) => call[0] === 'finish').slice(1), ['op-update', { status: 'partial', needsRestart: true, error: '' }])
})

test('v2 management journal marks an unconfirmed delete cancellation instead of a sent request', async () => {
  const { instrumentManagementEngine } = plugin.__testing
  const calls = []
  const bridge = {
    begin: async (kind, name, items) => { calls.push(['begin', kind, items]); return 'op-delete' },
    item: async (...args) => { calls.push(['item', ...args]) }, heartbeat: async () => {},
    finish: async (...args) => { calls.push(['finish', ...args]) },
  }
  const engine = {
    isBusy: () => false,
    getState: () => ({ phase: 'ready', report: null, confirmDelete: { phase: 'ready', targets: [{ name: 'demo', version: '1.0.0' }] } }),
    confirmDelete: async () => null,
    startAction: () => null,
  }
  instrumentManagementEngine(engine, bridge)
  assert.equal(await engine.confirmDelete(), null)
  assert.equal(calls.find((call) => call[0] === 'begin')[1], 'delete')
  assert.equal(calls.find((call) => call[0] === 'finish')[2].status, 'cancelled')
})

test('built-in manual compiles the complete current guide into safe, searchable sections', () => {
  const source = readFileSync(path.resolve(import.meta.dirname, '..', 'docs', '用户手册.md'), 'utf8')
  const parsed = parseManual(source)
  assert.deepEqual(parsed, MANUAL_DATA)
  assert.equal(MANUAL_DATA.title, '批量操作插件用户手册')
  assert.ok(MANUAL_DATA.sections.length >= 25)
  assert.ok(MANUAL_DATA.sections.some((section) => section.title.includes('内置用户手册与操作指导')))
  assert.equal(new Set(MANUAL_DATA.sections.map((section) => section.id)).size, MANUAL_DATA.sections.length)
  for (const href of MANUAL_DATA.links.filter((link) => link.startsWith('#'))) {
    assert.ok(MANUAL_DATA.sections.some((section) => section.id === href.slice(1)), `missing manual anchor ${href}`)
  }
  // Parent sections are readable end-to-end, and their search text includes child steps.
  const update = MANUAL_DATA.sections.find((section) => section.id === 'batch-update')
  assert.equal(update.level, 2)
  assert.match(update.plain, /并行更新/)
  const serialized = JSON.stringify(MANUAL_DATA)
  assert.doesNotMatch(serialized, /<script|javascript:|onerror\s*=|onclick\s*=/i)
  assert.ok(HELP_CSS.includes('.dshbo-help-drawer'))
})

test('manual parser rejects unsafe HTML, broken anchors, duplicate anchors and unsupported links', () => {
  assert.throws(() => parseManual('# 标题\n\n## 章节\n\n<script>alert(1)</script>'), /只允许/)
  assert.throws(() => parseManual('# 标题\n\n## 章节\n\n[坏链接](#missing)'), /不存在的锚点/)
  assert.throws(() => parseManual('# 标题\n\n<a id="same"></a>\n## 一\n\n<a id="same"></a>\n## 二'), /锚点重复/)
  assert.throws(() => parseManual('# 标题\n\n## 章节\n\n[文件](file:///etc/passwd)'), /协议不受支持/)
  assert.throws(() => parseManual('# 标题\n\n## 章节\n\na <img src=x onerror=alert(1)>'), /格式不支持|只允许/)
  assert.equal(parseManual('# 标题\n\n## 第一节\n\n正文').sections.length, 1)
})

test('manual search supports Chinese terms, multi-keyword AND results and relevant excerpts', () => {
  const deleted = searchManual('删除')
  assert.ok(deleted.length >= 2)
  assert.ok(deleted.some((section) => section.title.includes('启用、停用与删除')))
  const both = searchManual('删除 确认')
  assert.ok(both.length >= 1)
  assert.ok(both.every((section) => /删除/.test(section.plain) && /确认/.test(section.plain)))
  assert.equal(searchManual('不存在的帮助关键词xyz').length, 0)
  assert.equal(searchManual('  ').length, MANUAL_DATA.sections.length)
  const section = searchManual('停止检查').find((item) => item.plain.includes('停止检查'))
  const excerpt = manualExcerpt(section, '停止检查', 65)
  assert.match(excerpt, /停止检查/)
  assert.ok(excerpt.length <= 67)
})

test('visual guides are read-only scenarios whose targets all exist in the rendered UI sources', () => {
  assert.deepEqual(GUIDES.map((guide) => guide.id), ['update', 'incompatible', 'repair', 'recycle', 'manage', 'custom-groups', 'workbench'])
  const sources = ['legacy.js', 'index.js', 'repair-ui.js', 'recycle-bin-ui.js'].map((name) => readFileSync(path.resolve(import.meta.dirname, '..', 'src', 'client', name), 'utf8')).join('\n')
  const marker = /(?:'data-dshbo-guide'|data-dshbo-guide)\s*:\s*['"]([a-z0-9-]+)['"]/g
  const targets = new Set(Array.from(sources.matchAll(marker), (match) => match[1]))
  for (const guide of GUIDES) {
    assert.equal(guideById(guide.id), guide)
    assert.ok(guide.steps.length >= 3)
    for (const step of guide.steps) {
      assert.ok(targets.has(step.target), `guide target missing in UI: ${guide.id}/${step.target}`)
      assert.ok([undefined, null, 'update', 'manage', 'workbench', 'trash'].includes(step.tab))
      assert.ok(step.title && step.body)
      // Steps contain explanatory copy only; there is deliberately no action/onClick/handler data.
      assert.deepEqual(Object.keys(step).sort(), ['body', 'note', 'tab', 'manageView', 'target', 'title'].filter((key) => key in step).sort())
      if (step.manageView !== undefined) assert.ok(['list', 'groups'].includes(step.manageView))
    }
  }
  assert.equal(guideById('unknown'), null)
  assert.deepEqual(guideById('manage').steps.map((step) => step.manageView), ['list', 'list', 'list', 'list', 'list'])
  assert.deepEqual(guideById('custom-groups').steps.map((step) => step.manageView), ['groups', 'groups', 'groups', 'groups'])
  assert.ok(guideById('custom-groups').steps.every((step) => step.tab === 'manage'))
  assert.ok(guideById('workbench').steps.every((step) => step.tab === 'workbench'))
  assert.equal(guideById('repair').badge, '2.6–2.10')
  assert.equal(guideById('recycle').badge, '2.8–2.9')
  assert.deepEqual(guideById('update').steps.map((step) => step.target), ['update-pane', 'update-check-mode', 'update-check', 'update-mode', 'update-auto-enable', 'update-toolbar'])
  assert.match(guideById('update').steps.find((step) => step.target === 'update-auto-enable').body, /默认关闭[\s\S]*重新启用/)
  assert.match(guideById('repair').steps[0].body, /点击标题行可折叠或展开[\s\S]*共用 Host 保存的偏好/)
  assert.match(guideById('repair').steps[0].note, /临时展开[\s\S]*恢复为原来的折叠状态/)
  assert.deepEqual(guideById('repair').steps.map((step) => step.target), ['repair-panel', 'repair-strategy', 'repair-candidates', 'repair-run', 'repair-outcome'])
  assert.deepEqual(guideById('recycle').steps.map((step) => step.target), ['recycle-overview', 'recycle-observer', 'recycle-search', 'recycle-records', 'recycle-actions'])
  assert.ok(guideById('repair').steps.every((step) => step.tab === 'workbench' && step.manageView === undefined))
  assert.ok(guideById('recycle').steps.every((step) => step.tab === 'trash' && step.manageView === undefined))
})

test('visual guide progress does not write to plugin-manager or execute confirmation callbacks', () => {
  const helper = readFileSync(path.resolve(import.meta.dirname, '..', 'src', 'client', 'help.js'), 'utf8')
  assert.match(helper, /scrollIntoView\?\./)
  assert.match(helper, /onPreviewTab/)
  assert.match(helper, /onPreviewView/)
  assert.match(helper, /step\.manageView/)
  assert.doesNotMatch(helper, /updateBundle|setBundleEnabled|removeBundle|confirmDelete|\.click\(/)
  for (const guide of GUIDES) {
    for (const step of guide.steps) {
      assert.equal(typeof step.action, 'undefined')
      assert.equal(typeof step.onClick, 'undefined')
    }
  }
})

test('help overlays leave room for the DSH window caption and floating controls', () => {
  const drawerRule = HELP_CSS.match(/\.dshbo-help-drawer\{([^}]+)\}/)?.[1] || ''
  assert.ok(drawerRule, 'help drawer CSS rule should exist')
  assert.match(drawerRule, /top:max\(52px,calc\(env\(titlebar-area-height,0px\) \+ 12px\)\)/)
  assert.match(drawerRule, /border-top-left-radius:16px/)
  assert.match(drawerRule, /background-color:var\(--dsw-alias-button-elevated-fill,#fff\)/)
  assert.match(drawerRule, /background-image:linear-gradient\(var\(--dsw-alias-bg-base,transparent\)/)

  const popoverRule = HELP_CSS.match(/\.dshbo-guide-popover\{([^}]+)\}/)?.[1] || ''
  assert.ok(popoverRule, 'guide popover CSS rule should exist')
  assert.match(popoverRule, /right:max\(24px,calc\(env\(safe-area-inset-right,0px\) \+ 136px\)\)/)
  assert.match(popoverRule, /width:min\(450px,calc\(100vw - 172px\)\)/)
  assert.match(popoverRule, /background-color:var\(--dsw-alias-button-elevated-fill,#fff\)/)
  assert.match(popoverRule, /background-image:linear-gradient\(var\(--dsw-alias-bg-base,transparent\)/)

  const narrowRule = HELP_CSS.slice(HELP_CSS.indexOf('@media (max-width:700px)'))
  assert.match(narrowRule, /bottom:calc\(162px \+ env\(safe-area-inset-bottom,0px\)\)/)
  assert.match(narrowRule, /max-height:min\(56vh,550px\)/)
})

test('guide target lookup skips hidden duplicate panes instead of treating a real target as missing', () => {
  const node = (width, height) => ({ getBoundingClientRect: () => ({ width, height }) })
  const hidden = node(0, 0)
  const visible = node(888, 280)
  assert.equal(firstVisibleGuideTarget([hidden, visible]), visible)
  assert.equal(firstVisibleGuideTarget([{ getBoundingClientRect: () => { throw new Error('during layout') } }, visible]), visible)
  assert.equal(firstVisibleGuideTarget([hidden]), null)
  assert.equal(firstVisibleGuideTarget(undefined), null)
})

test('management list and groups views keep separate queries while selection stays shared', async () => {
  const bundles = [
    managed('core-one', {
      official: true,
      optional: false,
      availability: 'installation',
      installed: false,
      listedByDefault: false,
      removable: false,
    }),
    managed('exp-one', {
      official: true,
      optional: true,
      availability: 'installation',
      installed: false,
      enabled: false,
      listedByDefault: true,
      removable: false,
    }),
    managed('comm-one', { official: false, optional: false, availability: 'profile', installed: true, listedByDefault: true }),
    managed('comm-two', { official: false, optional: false, availability: 'profile', installed: true, listedByDefault: true }),
    managed('dsh-batch-operations', {
      official: false,
      optional: false,
      availability: 'profile',
      installed: true,
      listedByDefault: true,
    }),
  ]
  const host = managementHarness({ bundles })
  const storage = new MemoryStorage()
  let serial = 0
  const groupStore = createCustomGroupStore({ storage, now: () => 42, createId: () => `view-${++serial}` })
  const engine = createManagementEngine({ manager: host.manager, groupStore, now: () => 1000 })
  assert.equal(engine.getState().manageView, 'list')
  assert.equal(engine.setManageView('all'), false)
  assert.equal(engine.getState().manageView, 'list')
  await engine.refresh()

  let state = engine.getState()
  const sourceSections = managedSectionsForView('list', state.bundles, state.customGroups, '')
  assert.deepEqual(sourceSections.map((section) => section.id), ['builtin', 'experimental', 'community'])
  assert.ok(sourceSections.every((section) => section.custom === false))
  assert.deepEqual(sourceSections.map((section) => section.bundles.map((bundle) => bundle.name)), [
    ['core-one'],
    ['exp-one'],
    ['comm-one', 'comm-two', 'dsh-batch-operations'],
  ])
  assert.deepEqual(managedSectionsForView('groups', state.bundles, state.customGroups, ''), [])
  assert.deepEqual(visibleBundlesForView('groups', state.bundles, state.customGroups, ''), [])

  let tree = renderManagement(engine)
  let text = collectText(tree).join(' ')
  assert.match(text, /列表只按插件来源/)
  assert.match(text, /内置插件/)
  assert.match(text, /实验性插件/)
  assert.match(text, /社区插件/)
  assert.doesNotMatch(text, /还没有自定义组/)
  assert.ok(findNode(tree, (node) => node.props?.['data-dshbo-guide'] === 'manage-groups'))
  const viewButton = (label) =>
    findNode(tree, (node) => node.type === 'button' && collectText(node).join('').trim() === label)
  assert.equal(viewButton('列表').props['aria-pressed'], true)
  assert.equal(viewButton('分组').props['aria-pressed'], false)
  assert.deepEqual(suggestionsForView('list', state.customGroups, state.bundles, 'comm').map((item) => item.value), [
    'comm-one',
    'comm-two',
  ])
  assert.equal(suggestionsForView('list', state.customGroups, state.bundles, '   ').length, 0)
  assert.equal(engine.setQuery('comm'), true)
  assert.deepEqual(visibleBundlesForView('list', state.bundles, state.customGroups, 'comm').map((bundle) => bundle.name), [
    'comm-one',
    'comm-two',
  ])

  assert.equal(engine.setManageView('groups'), true)
  assert.equal(engine.getState().query, '')
  tree = renderManagement(engine)
  text = collectText(tree).join(' ')
  assert.match(text, /分组只显示自定义组/)
  assert.match(text, /还没有自定义组/)
  assert.ok(findNode(tree, (node) => node.props?.['data-dshbo-guide'] === 'manage-groups-list'))
  assert.equal(viewButton('列表').props['aria-pressed'], false)
  assert.equal(viewButton('分组').props['aria-pressed'], true)
  assert.equal(findNode(tree, (node) => node.type === 'button' && collectText(node).join('').trim() === '新建自定义组') != null, true)

  const office = engine.createCustomGroup('Office', '工作')
  const lab = engine.createCustomGroup('Lab')
  assert.equal(office.ok, true)
  assert.equal(lab.ok, true)
  assert.equal(engine.setCustomGroupMember(office.id, 'exp-one', true).ok, false)
  assert.equal(engine.setCustomGroupMember(office.id, 'comm-one', true).ok, true)
  assert.equal(engine.setCustomGroupMember(office.id, 'comm-two', true).ok, true)
  assert.equal(engine.setCustomGroupMember(lab.id, 'comm-two', true).ok, true)
  state = engine.getState()
  const groupSections = managedSectionsForView('groups', state.bundles, state.customGroups, '')
  assert.deepEqual(groupSections.map((section) => section.id), [`custom:${office.id}`, `custom:${lab.id}`])
  assert.ok(groupSections.every((section) => section.custom === true))
  assert.deepEqual(groupSections.map((section) => section.bundles.map((bundle) => bundle.name)), [
    ['comm-one', 'comm-two'],
    ['comm-two'],
  ])
  assert.deepEqual(visibleBundlesForView('groups', state.bundles, state.customGroups, '').map((bundle) => bundle.name), [
    'comm-one',
    'comm-two',
  ])
  assert.deepEqual(
    suggestionsForView('groups', state.customGroups, state.bundles, 'off').map((item) => [item.kind, item.value]),
    [['group', 'Office']],
  )
  assert.deepEqual(suggestionsForView('groups', state.customGroups, state.bundles, 'comm').map((item) => item.value), [
    'comm-one',
    'comm-two',
  ])
  assert.deepEqual(suggestionsForView('list', state.customGroups, state.bundles, 'off').map((item) => item.value), [])

  assert.equal(engine.setQuery('comm-one'), true)
  assert.deepEqual(visibleBundlesForView('groups', state.bundles, state.customGroups, 'comm-one').map((bundle) => bundle.name), [
    'comm-one',
  ])
  assert.equal(engine.toggle('comm-one', true), true)
  assert.equal(engine.setQuery('comm-two'), true)
  state = engine.getState()
  assert.deepEqual(engine.visibleBundles().map((bundle) => bundle.name), ['comm-two'])
  assert.deepEqual(Array.from(state.selected), ['comm-one'])
  assert.match(collectText(renderManagement(engine)).join(' '), /其中 1 个已选插件不在当前搜索结果中/)

  assert.equal(engine.selectAllVisible(), true)
  assert.deepEqual(Array.from(engine.getState().selected).sort(), ['comm-one', 'comm-two'])
  assert.equal(engine.setManageView('list'), true)
  assert.equal(engine.getState().query, 'comm')
  assert.deepEqual(engine.visibleBundles().map((bundle) => bundle.name), ['comm-one', 'comm-two'])
  assert.deepEqual(Array.from(engine.getState().selected).sort(), ['comm-one', 'comm-two'])
  assert.deepEqual(engine.getState().manageQueries, { list: 'comm', groups: 'comm-two' })

  assert.equal(engine.setManageView('groups'), true)
  assert.equal(engine.getState().query, 'comm-two')
  assert.equal(engine.selectNone(), true)
  assert.equal(engine.getState().selected.size, 0)
})

test('guide previews of management views do not alter stored view, queries or selection', async () => {
  const bundles = [
    managed('alpha', { official: false, optional: false, availability: 'profile', installed: true, listedByDefault: true }),
    managed('beta', { official: false, optional: false, availability: 'profile', installed: true, listedByDefault: true }),
  ]
  const host = managementHarness({ bundles })
  const storage = new MemoryStorage()
  let serial = 0
  const groupStore = createCustomGroupStore({ storage, now: () => 42, createId: () => `preview-${++serial}` })
  const engine = createManagementEngine({ manager: host.manager, groupStore, now: () => 1000 })
  await engine.refresh()
  const office = engine.createCustomGroup('Office')
  assert.equal(office.ok, true)
  assert.equal(engine.setCustomGroupMember(office.id, 'alpha', true).ok, true)
  assert.equal(engine.setQuery('alpha'), true)
  assert.equal(engine.toggle('alpha', true), true)

  let tree = renderManagement(engine, { previewView: 'groups' })
  let text = collectText(tree).join(' ')
  assert.match(text, /分组只显示自定义组/)
  assert.match(text, /Office/)
  assert.ok(findNode(tree, (node) => node.props?.['data-dshbo-guide'] === 'manage-groups-list'))
  assert.equal(findNode(tree, (node) => node.props?.['data-dshbo-guide'] === 'manage-groups'), null)
  assert.equal(engine.getState().manageView, 'list')
  assert.equal(engine.getState().query, 'alpha')
  assert.deepEqual(engine.getState().manageQueries, { list: 'alpha', groups: '' })
  assert.deepEqual(Array.from(engine.getState().selected), ['alpha'])

  assert.equal(engine.setManageView('groups'), true)
  assert.equal(engine.setQuery('Office'), true)
  assert.equal(engine.toggle('beta', true), true)
  tree = renderManagement(engine, { previewView: 'list' })
  text = collectText(tree).join(' ')
  assert.match(text, /列表只按插件来源/)
  assert.match(text, /alpha/)
  assert.doesNotMatch(text, /beta/)
  assert.ok(findNode(tree, (node) => node.props?.['data-dshbo-guide'] === 'manage-groups'))
  assert.equal(findNode(tree, (node) => node.props?.['data-dshbo-guide'] === 'manage-groups-list'), null)
  assert.equal(engine.getState().manageView, 'groups')
  assert.equal(engine.getState().query, 'Office')
  assert.deepEqual(engine.getState().manageQueries, { list: 'alpha', groups: 'Office' })
  assert.deepEqual(Array.from(engine.getState().selected).sort(), ['alpha', 'beta'])

  tree = renderManagement(engine, { previewView: 'unknown' })
  assert.match(collectText(tree).join(' '), /分组只显示自定义组/)
  assert.equal(engine.getState().manageView, 'groups')
})

test('workbench is its own top-level tab, remains mounted while hidden and can navigate', async () => {
  const updateEngine = createBatchEngine({ manager: harness({ bundles: [] }).manager })
  const managementEngine = createManagementEngine({ manager: managementHarness({ bundles: [] }).manager })
  function WorkbenchStub({ onShowTab }) {
    return fakeReact.createElement('div', { 'data-workbench-stub': true }, '独立工作台内容')
  }
  const changes = []
  const original = fakeReact.useState
  try {
  fakeReact.useState = (initial) => [typeof initial === 'function' ? initial() : initial, () => {}]
  let tree
    tree = BatchOperationsView({
      updateEngine,
      managementEngine,
      initialTab: 'workbench',
      onTabChange: (id) => changes.push(id),
      extension: WorkbenchStub,
    })
  const tabs = []
  const panels = []
  const visit = (node) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach(visit)
      return
    }
    if (node.props?.role === 'tab') tabs.push(node)
    if (node.props?.role === 'tabpanel') panels.push(node.props)
    if (typeof node.type === 'function') visit(node.type(node.props))
    else visit(node.props?.children)
  }
  visit(tree)
  assert.deepEqual(tabs.map((tab) => collectText(tab).join('').trim()), ['批量更新', '批量管理', '策略与安全工作台'])
  assert.deepEqual(panels.map((panel) => ({ id: panel.id, hidden: panel.hidden })), [
    { id: 'dshbo-panel-update', hidden: true },
    { id: 'dshbo-panel-manage', hidden: true },
    { id: 'dshbo-panel-workbench', hidden: false },
  ])
  assert.match(collectText(panels[2].children).join(' '), /独立工作台内容/)
  const findExtension = (node) => {
    if (!node || typeof node !== 'object') return null
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = findExtension(child)
        if (found) return found
      }
      return null
    }
    if (node.type === WorkbenchStub) return node
    return findExtension(typeof node.type === 'function' ? node.type(node.props) : node.props?.children)
  }
  const extension = findExtension(panels[2].children)
  assert.equal(typeof extension.props.onShowTab, 'function')
  extension.props.onShowTab('manage')
  extension.props.onShowTab('workbench')
  assert.deepEqual(changes, ['manage', 'workbench'])
  const workbenchTab = tabs.find((tab) => tab.props.id === 'dshbo-tab-workbench')
  workbenchTab.props.onClick()
  assert.equal(changes[changes.length - 1], 'workbench')

  const plain = BatchOperationsView({ updateEngine, managementEngine, initialTab: 'workbench' })
  const plainTabs = []
  const visitTabs = (node) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(visitTabs)
    if (node.props?.role === 'tab') plainTabs.push(node)
    if (typeof node.type === 'function') visitTabs(node.type(node.props))
    else visitTabs(node.props?.children)
  }
  visitTabs(plain)
  assert.deepEqual(plainTabs.map((tab) => collectText(tab).join('').trim()), ['批量更新', '批量管理'])
  assert.equal(plainTabs[0].props['aria-selected'], true)
  } finally {
    fakeReact.useState = original
  }
})

test('single-plugin enable and disable touch only that bundle and keep current selection', async () => {
  let source = [
    managed('alpha', { enabled: true, official: false, availability: 'profile', installed: true }),
    managed('beta', { enabled: false, official: false, availability: 'profile', installed: true }),
    managed('gamma', { enabled: true, official: false, availability: 'profile', installed: true }),
  ]
  const h = managementHarness({
    listBundles: () => source,
    setBundleEnabled(name, enabled) {
      source = source.map((bundle) => (bundle.name === name ? { ...bundle, enabled } : bundle))
      return { application: 'applied', changed: true, stage: 'enable', target: name, enabled }
    },
  })
  const engine = createManagementEngine({ manager: h.manager })
  await engine.refresh()
  engine.toggle('gamma', true)
  assert.deepEqual([...engine.getState().selected], ['gamma'])

  const offReport = await engine.startBundleToggle('alpha')
  assert.equal(offReport.action, 'disable')
  assert.equal(offReport.single, true)
  assert.equal(offReport.phase, 'complete')
  assert.equal(offReport.items.length, 1)
  assert.equal(offReport.items[0].status, 'done')
  assert.deepEqual([...engine.getState().selected], ['gamma'])
  assert.equal(engine.getState().detailName, null)

  const onReport = await engine.startBundleToggle('beta')
  assert.equal(onReport.action, 'enable')
  assert.equal(onReport.single, true)
  assert.equal(onReport.phase, 'complete')
  assert.equal(onReport.items[0].status, 'done')
  assert.deepEqual([...engine.getState().selected], ['gamma'])
  assert.equal(engine.getState().bundles.find((bundle) => bundle.name === 'gamma').enabled, true)
  assert.deepEqual(h.calls.setBundleEnabled, [
    { name: 'alpha', enabled: false },
    { name: 'beta', enabled: true },
  ])
})

test('single-plugin toggle refuses ineligible or overlapping calls before sending an RPC', async () => {
  const gate = deferred()
  const h = managementHarness({
    bundles: [
      managed('running', { enabled: true, official: false, availability: 'profile', installed: true }),
      managed('waiting', { enabled: false, official: false, availability: 'profile', installed: true }),
      managed('protected', { enabled: true, official: false, availability: 'profile', installed: true, readOnlyReason: 'management-required' }),
      managed('broken', { enabled: false, official: false, availability: 'profile', installed: true, error: { code: 'incompatible-version', message: 'incompatible' } }),
    ],
    async setBundleEnabled(name, enabled) {
      await gate.promise
      return { application: 'applied', changed: true, stage: 'enable', target: name, enabled }
    },
  })
  const engine = createManagementEngine({ manager: h.manager })
  await engine.refresh()
  assert.equal(engine.startBundleToggle('protected'), null)
  assert.equal(engine.startBundleToggle('broken'), null)
  assert.equal(engine.startBundleToggle('missing'), null)
  assert.equal(h.calls.setBundleEnabled.length, 0)

  const pending = engine.startBundleToggle('running')
  assert.ok(pending)
  assert.equal(engine.isBusy(), true)
  assert.equal(engine.startBundleToggle('waiting'), null)
  assert.equal(h.calls.setBundleEnabled.length, 1)
  gate.resolve()
  const report = await pending
  assert.equal(report.single, true)
  assert.equal(report.items[0].status, 'done')
})

test('single-plugin failures keep selection; explicit refusal completes and thrown transport interrupts', async () => {
  const bundle = managed('alpha', { enabled: true, official: false, availability: 'profile', installed: true })
  const failedHistory = managementHarness({
    bundles: [bundle],
    setBundleEnabled: async () => remoteFail('permission denied', 'operation-error'),
  })
  const failedEngine = createManagementEngine({ manager: failedHistory.manager })
  await failedEngine.refresh()
  failedEngine.toggle('alpha', true)
  const refused = await failedEngine.startBundleToggle('alpha')
  assert.equal(refused.single, true)
  assert.equal(refused.phase, 'complete')
  assert.equal(refused.items[0].status, 'failed')
  assert.deepEqual([...failedEngine.getState().selected], ['alpha'])
  assert.equal(failedHistory.calls.setBundleEnabled.length, 1)

  const thrownHistory = managementHarness({
    bundles: [bundle],
    setBundleEnabled: async () => {
      throw new Error('connection lost')
    },
  })
  const thrownEngine = createManagementEngine({ manager: thrownHistory.manager })
  await thrownEngine.refresh()
  thrownEngine.toggle('alpha', true)
  const interrupted = await thrownEngine.startBundleToggle('alpha')
  assert.equal(interrupted.single, true)
  assert.equal(interrupted.phase, 'interrupted')
  assert.equal(interrupted.items[0].status, 'unknown')
  assert.deepEqual([...thrownEngine.getState().selected], ['alpha'])
  assert.equal(thrownHistory.calls.setBundleEnabled.length, 1)
})

test('single-plugin journal records the named target and blocks overlapping starts while begin is pending', async () => {
  const { instrumentManagementEngine } = plugin.__testing
  const gate = deferred()
  const calls = { begin: [], item: [], finish: [] }
  const h = managementHarness({
    bundles: [
      managed('alpha', { enabled: true, official: false, availability: 'profile', installed: true }),
      managed('beta', { enabled: false, official: false, availability: 'profile', installed: true }),
    ],
  })
  const engine = createManagementEngine({ manager: h.manager })
  await engine.refresh()
  const bridge = {
    async begin(...args) {
      calls.begin.push(args)
      await gate.promise
      return 'single-op'
    },
    async item(...args) {
      calls.item.push(args)
    },
    async heartbeat() {},
    async finish(...args) {
      calls.finish.push(args)
    },
  }
  instrumentManagementEngine(engine, bridge)
  const first = engine.startBundleToggle('alpha')
  assert.ok(first)
  assert.equal(engine.startAction('enable'), null)
  assert.equal(engine.startBundleToggle('beta'), null)
  gate.resolve()
  const report = await first
  assert.equal(report.single, true)
  assert.equal(calls.begin.length, 1)
  assert.equal(calls.begin[0][0], 'disable')
  assert.equal(calls.begin[0][1], '停用 1 个插件')
  assert.deepEqual(calls.begin[0][2], [{ name: 'alpha', before: 'true', after: 'false', action: 'disable' }])
  assert.equal(calls.finish.length, 1)
  assert.equal(calls.finish[0][0], 'single-op')
  assert.equal(calls.finish[0][1].status, 'completed')
  assert.equal(calls.finish[0][1].needsRestart, false)
  assert.equal(h.calls.setBundleEnabled.length, 1)
})

test('management cards use labels for selection and separate, enlarged detail and single-plugin buttons', async () => {
  const bundles = [
    managed('enabled-one', { enabled: true, official: false, availability: 'profile', installed: true }),
    managed('disabled-one', { enabled: false, official: false, availability: 'profile', installed: true }),
    managed('protected-one', { enabled: true, official: false, availability: 'profile', installed: true, readOnlyReason: 'management-required' }),
  ]
  const h = managementHarness({ bundles })
  const engine = createManagementEngine({ manager: h.manager })
  await engine.refresh()
  const opened = []
  const started = []
  engine.startBundleToggle = (name) => {
    started.push(name)
    return Promise.resolve(null)
  }
  const tree = renderManagement(engine, { openPackage: (name) => opened.push(name) })
  const card = (name) => findNode(tree, (node) => node.props?.['data-dshbo-plugin'] === name)
  const button = (target, pattern) =>
    findNode(target, (node) => node.type === 'button' && pattern.test(node.props?.['aria-label'] || ''))

  const enabled = card('enabled-one')
  const select = findNode(enabled, (node) => node.type === 'label' && /dshbo-plugin-select/.test(node.props?.className || ''))
  assert.ok(select)
  assert.equal(select.props.onClick, undefined)
  assert.equal(findNode(select, (node) => node.type === 'button'), null)
  const checkbox = findNode(select, (node) => node.type === 'input' && node.props?.type === 'checkbox')
  assert.ok(checkbox)
  checkbox.props.onChange({ target: { checked: true } })
  assert.deepEqual([...engine.getState().selected], ['enabled-one'])
  assert.deepEqual(opened, [])
  assert.equal(engine.getState().detailName, null)

  const details = button(enabled, /^查看 .* 的详情$/)
  assert.ok(details)
  assert.match(details.props.className, /dshbo-plugin-details/)
  const arrow = findNode(details, (node) => node.props?.className === 'dshbo-action-icon')
  assert.equal(collectText(arrow).join(''), '→')
  details.props.onClick()
  assert.deepEqual(opened, ['enabled-one'])

  const off = button(enabled, /^停用插件 enabled-one$/)
  assert.equal(off.props.disabled, false)
  assert.equal(collectText(off).join('').trim(), '停用此插件')
  off.props.onClick()
  assert.deepEqual(started, ['enabled-one'])

  const on = button(card('disabled-one'), /^启用插件 disabled-one$/)
  assert.equal(on.props.disabled, false)
  assert.equal(collectText(on).join('').trim(), '启用此插件')
  on.props.onClick()
  assert.deepEqual(started, ['enabled-one', 'disabled-one'])

  const locked = card('protected-one')
  const lockedSelect = findNode(locked, (node) => node.type === 'label')
  assert.match(lockedSelect.props.className, /dshbo-plugin-select-disabled/)
  assert.equal(findNode(lockedSelect, (node) => node.props?.type === 'checkbox').props.disabled, true)
  assert.equal(button(locked, /^查看 .* 的详情$/).props.disabled, false)
  const blocked = button(locked, /^停用插件 protected-one$/)
  assert.equal(blocked.props.disabled, true)
  assert.match(blocked.props.title, /受保护/)
  blocked.props.onClick()
  assert.deepEqual(started, ['enabled-one', 'disabled-one'])

  const source = readFileSync(path.resolve(import.meta.dirname, '..', 'src', 'client', 'legacy.js'), 'utf8')
  assert.ok(source.includes('.dshbo-plugin-action{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:34px;padding:6px 10px;border:1px solid var(--dshbu-border);border-radius:8px;background:transparent;color:var(--dshbu-text);font:inherit;font-size:13px;line-height:1.25;font-weight:600;white-space:nowrap;cursor:pointer'))
  assert.match(source, /\.dshbo-action-icon\{[^}]*font-size:17px/)
  assert.match(source, /\.dshbo-badges \.dshbu-badge\{[^}]*font-size:12\.5px[^}]*padding:4px 9px/)
  assert.doesNotMatch(source, /\.dshbo-plugin-open|\.dshbo-plugin-hint\{display:none/)
  assert.match(source, /@media \(max-width:640px\)\{[^\n]*\.dshbo-plugin-actions\{[^}]*flex-direction:row[^}]*\}/)
})

test('PluginName renders a localized primary label with a smaller secondary label but keeps the raw identity', () => {
  const tree = PluginName({
    plugin: { name: 'better-sidebar', meta: { title: { en: 'Better Sidebar', zh: '更好的侧边栏' } } },
  })
  assert.equal(tree.type, 'span')
  assert.equal(tree.props.className, 'dshbu-plugin-name')
  assert.equal(tree.props.title, '更好的侧边栏 · Better Sidebar · better-sidebar')
  assert.equal(tree.props['aria-label'], tree.props.title)
  assert.equal(tree.props.children.length, 2)
  assert.equal(tree.props.children[0].props.className, 'dshbu-name dshbu-name-primary')
  assert.equal(collectText(tree.props.children[0]).join(''), '更好的侧边栏')
  assert.equal(tree.props.children[1].props.className, 'dshbu-name-secondary')
  assert.equal(tree.props.children[1].props.lang, 'en')
  assert.equal(collectText(tree.props.children[1]).join(''), 'Better Sidebar')

  const raw = PluginName({ name: 'dsh-free-search' })
  assert.equal(raw.props.children.length, 2)
  assert.equal(raw.props.children[1], null)
  assert.equal(collectText(raw.props.children[0]).join(''), 'dsh-free-search')
  assert.equal(raw.props.title, 'dsh-free-search')
})

test('update scan keeps localized labels for candidates, skipped entries, failures and incompatibilities', async () => {
  const mk = (name, title, extra = {}) => ({
    ...registryBundle(name),
    meta: { title },
    ...extra,
  })
  const bundles = [
    mk('alpha', { en: 'Alpha Tool', zh: '阿尔法工具' }),
    mk('beta', { en: 'Beta Tool' }),
    mk('old', { en: 'Old Tool', zh: '旧工具' }),
    mk('failed', { en: 'Failed Tool', zh: '失败工具' }),
    {
      ...registryBundle('broken'),
      update: undefined,
      enabled: true,
      meta: { title: { en: 'Broken Tool', zh: '损坏工具' } },
      error: {
        code: 'incompatible-version',
        incompatible: [{ name: 'broken', version: '1.0.0', runtimeVersion: '0.3.0', requirements: { dsh: '>=9' } }],
      },
    },
  ]
  const { manager } = harness({
    bundles,
    versions: {
      alpha: listed([stable('2.0.0')]),
      beta: listed([stable('3.0.0')]),
      old: listed([stable('2.0.0', { deprecated: 'replaced' })]),
      failed: { status: 'refused', problem: 'not-found', reason: 'not found' },
    },
  })
  let persisted
  const engine = createBatchEngine({
    manager,
    onPersist: (value) => {
      persisted = value
      return true
    },
  })
  await engine.scan()
  const state = engine.getState()
  assert.deepEqual(
    state.candidates.map((candidate) => candidate.name),
    ['alpha', 'beta'],
  )
  assert.deepEqual(state.candidates[0].display, {
    primary: '阿尔法工具',
    secondary: 'Alpha Tool',
    localized: true,
  })
  assert.deepEqual(state.candidates[1].display, {
    primary: 'Beta Tool',
    secondary: null,
    localized: true,
  })
  assert.deepEqual(state.scan.skipped[0].display, {
    primary: '旧工具',
    secondary: 'Old Tool',
    localized: true,
  })
  assert.deepEqual(state.scan.failures[0].display, {
    primary: '失败工具',
    secondary: 'Failed Tool',
    localized: true,
  })
  assert.deepEqual(state.incompatible.active[0].display, {
    primary: '损坏工具',
    secondary: 'Broken Tool',
    localized: true,
  })
  assert.equal(state.scan.currentDisplay, '')

  const tree = renderView(engine)
  const nameNode = findNode(
    tree,
    (node) => node.props?.title === '阿尔法工具 · Alpha Tool · alpha',
  )
  assert.ok(nameNode)
  const primary = findNode(
    nameNode,
    (node) => typeof node.props?.className === 'string' && node.props.className.includes('dshbu-name-primary'),
  )
  assert.equal(collectText(primary).join(''), '阿尔法工具')
  assert.match(collectText(nameNode).join(' '), /Alpha Tool/)
  assert.match(
    findNode(
      tree,
      (node) =>
        node.type === 'input' &&
        node.props.type === 'checkbox' &&
        /阿尔法工具/.test(node.props['aria-label'] || ''),
    ).props['aria-label'],
    /阿尔法工具 · Alpha Tool · alpha/,
  )

  const restored = normalizeSnapshot(persisted)
  assert.deepEqual(restored.candidates[0].display, state.candidates[0].display)
  const legacy = {
    ...persisted,
    candidates: persisted.candidates.map(({ display, ...candidate }) => candidate),
  }
  assert.deepEqual(normalizeSnapshot(legacy).candidates[0].display, {
    primary: 'alpha',
    secondary: null,
    localized: false,
  })
})

test('checking progress shows the localized title with its English name and keeps raw names for state', async () => {
  const gate = deferred()
  const info = {
    ...registryBundle('alpha'),
    meta: { title: { en: 'Alpha Tool', zh: '阿尔法工具' } },
  }
  const { manager } = harness({
    bundles: [info],
    versions: { alpha: () => gate.promise },
  })
  const engine = createBatchEngine({ manager })
  const running = engine.scan()
  await flush()
  const state = engine.getState()
  assert.equal(state.scan.phase, 'checking')
  assert.equal(state.scan.current, 'alpha')
  assert.deepEqual(state.scan.currentDisplay, {
    primary: '阿尔法工具',
    secondary: 'Alpha Tool',
    localized: true,
  })
  assert.match(collectText(renderView(engine)).join(' '), /正在检查 1 \/ 1：阿尔法工具 \(Alpha Tool\)/)
  gate.resolve(listed([stable('2.0.0')]))
  await running
  assert.equal(engine.getState().candidates[0].name, 'alpha')
  assert.equal(engine.getState().scan.currentDisplay, '')
})

test('management search, suggestions and custom groups match Chinese, English, raw package and module names', async () => {
  const h = managementHarness({
    bundles: [
      managed('@scope/alpha', {
        moduleName: 'alpha-module',
        meta: { title: { en: 'Alpha Tool', zh: '阿尔法工具' } },
      }),
      managed('beta-raw', { meta: { title: { en: 'Beta Utility' } } }),
      managed('gamma-raw'),
    ],
  })
  const engine = createManagementEngine({ manager: h.manager })
  await engine.refresh()
  const bundles = engine.getState().bundles
  assert.deepEqual(bundles[0].display, {
    primary: '阿尔法工具',
    secondary: 'Alpha Tool',
    localized: true,
  })
  assert.deepEqual(bundles[1].display, { primary: 'Beta Utility', secondary: null, localized: true })
  assert.deepEqual(bundles[2].display, { primary: 'gamma-raw', secondary: null, localized: false })

  for (const query of ['阿尔法', 'alpha tool', 'ALPHA', '@scope/alpha', 'scope/alpha', 'alpha-module', '阿尔法 alpha']) {
    engine.setQuery(query)
    assert.deepEqual(engine.visibleBundles().map((bundle) => bundle.name), ['@scope/alpha'], query)
    assert.deepEqual(engine.suggestions(), [{ kind: 'plugin', value: '@scope/alpha' }], query)
  }
  engine.setQuery('工具 beta')
  assert.equal(engine.visibleBundles().length, 0)
  engine.setQuery('beta utility')
  assert.deepEqual(engine.visibleBundles().map((bundle) => bundle.name), ['beta-raw'])
  engine.setQuery('beta-raw')
  assert.deepEqual(engine.visibleBundles().map((bundle) => bundle.name), ['beta-raw'])
  engine.setQuery('gamma')
  assert.deepEqual(engine.visibleBundles().map((bundle) => bundle.name), ['gamma-raw'])

  engine.setQuery('阿尔法')
  const tree = renderManagement(engine)
  const nameNode = findNode(tree, (node) => node.props?.className === 'dshbu-plugin-name')
  assert.equal(nameNode.props.title, '阿尔法工具 · Alpha Tool · @scope/alpha')
  assert.equal(
    collectText(
      findNode(nameNode, (node) => typeof node.props?.className === 'string' && node.props.className.includes('dshbu-name-primary')),
    ).join(''),
    '阿尔法工具',
  )
  assert.equal(
    collectText(findNode(nameNode, (node) => node.props?.className === 'dshbu-name-secondary')).join(''),
    'Alpha Tool',
  )

  const withSuggestions = renderManagementWithState(engine, { 1: true, 2: -1 })
  const option = findNode(withSuggestions, (node) => node.type === 'li' && node.props?.role === 'option')
  assert.ok(option)
  const optionText = collectText(option).join(' ')
  assert.match(optionText, /阿尔法工具/)
  assert.match(optionText, /Alpha Tool/)
  assert.doesNotMatch(optionText, /@scope\/alpha/)
  assert.match(option.props.className, /dshbo-suggestion/)

  const groups = [{ id: 'favorites', name: '常用', description: '', members: ['@scope/alpha'] }]
  const sections = buildManagedSections(bundles, groups, 'alpha tool')
  assert.deepEqual(sections.find((section) => section.custom).bundles.map((bundle) => bundle.name), ['@scope/alpha'])
  assert.deepEqual(
    suggestionsForView('groups', groups, bundles, '阿尔法').map((item) => [item.kind, item.value]),
    [['plugin', '@scope/alpha']],
  )
})

test('workbench fold preferences use their own key, default to the original open sections, and survive reloads', () => {
  const storage = new MemoryStorage()
  const folds = createFoldStore({
    storage,
    storageKey: WORKBENCH_FOLDS_STORAGE_KEY,
    defaultCollapsed: DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
  })
  assert.deepEqual([...folds.getState().collapsed].sort(), ['backup', 'history', 'inbox'])
  for (const id of ['policy', 'workflow', 'smart']) assert.equal(folds.isCollapsed(id), false)
  for (const id of ['history', 'inbox', 'backup']) assert.equal(folds.isCollapsed(id), true)
  assert.equal(storage.getItem(WORKBENCH_FOLDS_STORAGE_KEY), null, 'defaults do not issue a write on first view')
  assert.equal(storage.getItem(FOLDED_GROUPS_STORAGE_KEY), null, 'workbench preferences never use the management fold key')

  assert.equal(folds.setCollapsed('history', false), true)
  assert.equal(folds.setCollapsed('history', false), false)
  assert.equal(folds.setCollapsed('policy', true), true)
  assert.equal(folds.isCollapsed('history'), false)
  assert.equal(folds.isCollapsed('policy'), true)
  assert.deepEqual(new Set(JSON.parse(storage.getItem(WORKBENCH_FOLDS_STORAGE_KEY))), new Set(['inbox', 'backup', 'policy']))

  const reloaded = createFoldStore({
    storage,
    storageKey: WORKBENCH_FOLDS_STORAGE_KEY,
    defaultCollapsed: DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
  })
  assert.equal(reloaded.isCollapsed('policy'), true)
  assert.equal(reloaded.isCollapsed('history'), false, 'an explicitly expanded default stays expanded')
  assert.equal(reloaded.isCollapsed('inbox'), true)
  assert.equal(reloaded.isCollapsed('backup'), true)
  assert.equal(reloaded.isCollapsed('workflow'), false)

  const corruptStorage = new MemoryStorage()
  corruptStorage.setItem(WORKBENCH_FOLDS_STORAGE_KEY, '{broken')
  const corrupt = createFoldStore({
    storage: corruptStorage,
    storageKey: WORKBENCH_FOLDS_STORAGE_KEY,
    defaultCollapsed: DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
  })
  assert.deepEqual([...corrupt.getState().collapsed].sort(), ['backup', 'history', 'inbox'])
  const evicted = createFoldStore({
    storage: null,
    storageKey: WORKBENCH_FOLDS_STORAGE_KEY,
    defaultCollapsed: DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
  })
  assert.equal(evicted.toggle('smart'), true)
  assert.equal(evicted.isCollapsed('smart'), true)
  assert.equal(evicted.getState().persistError.code, 'storage-unavailable')
})

function renderHubTree(props) {
  const original = fakeReact.useSyncExternalStore
  fakeReact.useSyncExternalStore = (_subscribe, getSnapshot) => getSnapshot()
  try {
    return Hub(props)
  } finally {
    if (original === undefined) delete fakeReact.useSyncExternalStore
    else fakeReact.useSyncExternalStore = original
  }
}

test('workbench details are controlled by persisted folds and guide previews do not rewrite preferences', () => {
  const storage = new MemoryStorage()
  const workbenchStore = createFoldStore({
    storage,
    storageKey: WORKBENCH_FOLDS_STORAGE_KEY,
    defaultCollapsed: DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
  })
  const snapshot = {
    revision: 1,
    config: { policy: { maxBump: 'major', overrides: {} }, smartGroups: [], ui: {}, preferences: {} },
    history: [],
    cases: [],
  }
  const bridge = { subscribe: () => () => {}, getState: () => snapshot, command: async () => ({}), load: async () => {} }
  const updateEngine = {
    getState: () => ({ scan: { phase: 'idle' }, candidates: [], selected: new Set(), incompatible: { active: [], protected: [] } }),
    isBusy: () => false,
  }
  const managementEngine = { getState: () => ({ bundles: [], customGroups: [] }), isBusy: () => false }
  const props = { bridge, updateEngine, managementEngine, policyDecisions: new Map(), foldStore: workbenchStore }
  const details = (tree, id) => findNode(tree, (node) => node.type === 'details' && node.props?.['data-dshbo-fold'] === id)
  const isOpen = (tree, id) => details(tree, id).props.open
  let tree = renderHubTree(props)
  assert.deepEqual(['policy', 'workflow', 'smart', 'history', 'inbox', 'backup'].map((id) => isOpen(tree, id)), [true, true, true, false, false, false])

  details(tree, 'history').props.onToggle({ currentTarget: { open: true } })
  assert.equal(workbenchStore.isCollapsed('history'), false)
  assert.equal(storage.getItem(WORKBENCH_FOLDS_STORAGE_KEY), JSON.stringify(['inbox', 'backup']))
  tree = renderHubTree(props)
  assert.equal(isOpen(tree, 'history'), true)
  details(tree, 'policy').props.onToggle({ currentTarget: { open: false } })
  assert.equal(workbenchStore.isCollapsed('policy'), true)
  tree = renderHubTree(props)
  assert.equal(isOpen(tree, 'policy'), false)

  // A guide opens a collapsed section for its current step only. This does
  // not save an expansion or trigger a preference write.
  const before = storage.getItem(WORKBENCH_FOLDS_STORAGE_KEY)
  tree = renderHubTree({ ...props, guideSection: 'backup' })
  assert.equal(isOpen(tree, 'backup'), true)
  details(tree, 'backup').props.onToggle({ currentTarget: { open: false } })
  assert.equal(workbenchStore.isCollapsed('backup'), true)
  assert.equal(storage.getItem(WORKBENCH_FOLDS_STORAGE_KEY), before)
  tree = renderHubTree({ ...props, guideSection: null })
  assert.equal(isOpen(tree, 'backup'), false)
  assert.equal(workbenchStore.isCollapsed('policy'), true)
  assert.equal(workbenchStore.isCollapsed('history'), false)
  tree = renderHubTree({ ...props, foldStore: null })
  assert.equal(isOpen(tree, 'policy'), true, 'the old uncontrolled default remains a safe fallback')
})

test('management group folds and custom group memberships survive an engine reload', async () => {
  const storage = new MemoryStorage()
  const raw = ['alpha', 'beta'].map((name) =>
    managed(name, { availability: 'profile', installed: true, removable: true }),
  )
  const first = createManagementEngine({
    manager: managementHarness({ bundles: raw }).manager,
    groupStorage: storage,
    foldStorage: storage,
  })
  assert.equal(await first.refresh(), true)
  assert.equal(first.toggleGroupFold('community'), true)
  assert.equal(first.toggleGroupFold('builtin'), true)
  const group = first.createCustomGroup('常用')
  assert.equal(group.ok, true)
  const scope = `custom:${group.id}`
  assert.equal(first.setCustomGroupMember(group.id, 'alpha', true).ok, true)
  assert.equal(first.toggleGroupFold(scope), true)
  assert.equal(storage.getItem(WORKBENCH_FOLDS_STORAGE_KEY), null, 'management folds do not touch workbench preferences')

  const second = createManagementEngine({
    manager: managementHarness({ bundles: raw }).manager,
    groupStorage: storage,
    foldStorage: storage,
  })
  assert.equal(await second.refresh(), true)
  assert.equal(second.isGroupCollapsed('community'), true)
  assert.equal(second.isGroupCollapsed('builtin'), true)
  assert.equal(second.isGroupCollapsed(scope), true)
  assert.equal(second.isGroupCollapsed('experimental'), false)
  assert.deepEqual(second.getState().customGroups.map((item) => [item.name, item.members]), [['常用', ['alpha']]])
  assert.deepEqual([...second.getState().selected], [])
  assert.deepEqual(JSON.parse(storage.getItem(FOLDED_GROUPS_STORAGE_KEY)).sort(), ['builtin', 'community', scope].sort())
})

function trashUiRecord(extra = {}) {
  return {
    id: 'trash-ui-1',
    name: 'dsh-sample-tool',
    version: '2.4.1',
    display: { primary: '示例工具', secondary: 'Sample Tool' },
    status: 'available',
    wasEnabled: true,
    sourceKind: 'registry',
    attempts: 0,
    deletedAt: 1700000000000,
    createdAt: 1700000000000,
    expiresAt: Date.now() + 25 * 86_400_000,
    ...extra,
  }
}

function renderRecyclePanel({ snapshot, query = '', pendingState = null, active = true, load = () => Promise.resolve() }) {
  const originalUseState = fakeReact.useState
  const originalUseRef = fakeReact.useRef
  let stateIndex = 0
  const states = [0, query, pendingState, false, null, null]
  fakeReact.useRef = (initial) => ({ current: initial })
  fakeReact.useState = (initial) => [states[stateIndex++], () => {}]
  try {
    const bridge = { getState: () => snapshot, subscribe: () => () => {}, load, restoreTrash: async () => {}, clearTrash: async () => {} }
    return RecycleBinPanel({ bridge, active })
  } finally {
    fakeReact.useState = originalUseState
    if (originalUseRef === undefined) delete fakeReact.useRef
    else fakeReact.useRef = originalUseRef
  }
}

test('recycle bin tab renders retention, source actions, expiry warnings and localized search', () => {
  const record = trashUiRecord()
  const expired = trashUiRecord({ id: 'trash-expired', name: 'expired-plugin', expiresAt: Date.now() - 1 })
  const local = trashUiRecord({ id: 'trash-local', name: 'linked-plugin', sourceKind: 'local', display: { primary: 'linked-plugin', secondary: '' } })
  const stale = trashUiRecord({
    id: 'trash-unknown', name: 'broken-restore', status: 'restore-unknown', lastError: '版本不一致',
    display: { primary: '损坏工具', secondary: 'Broken Tool' },
  })
  const bridgeSnapshot = { offline: false, lease: null, repair: null, trash: { records: [record, expired, local, stale] } }
  let tree = renderRecyclePanel({ snapshot: bridgeSnapshot })
  let text = collectText(tree).join(' ')
  assert.match(text, /插件回收站/)
  assert.match(text, /不保存任何插件源文件或安装包/)
  assert.match(text, /示例工具/)
  assert.match(text, /Sample Tool/)
  assert.match(text, /剩余 25 天/)
  assert.match(text, /本地来源，回收站未保存源文件，不能重新下载/)
  assert.match(text, /上次恢复未确认/)
  assert.ok(!text.includes('expired-plugin'), 'expired records are not shown')
  assert.ok(RECYCLE_BIN_CSS.includes('.dshrb-dialog'))
  assert.ok(RECYCLE_BIN_CSS.includes('focus-visible'))

  tree = renderRecyclePanel({ snapshot: bridgeSnapshot, query: 'Sample Tool' })
  text = collectText(tree).join(' ')
  assert.match(text, /当前显示 1 \/ 3 条记录/)
  assert.match(text, /示例工具/)
  assert.ok(!text.includes('linked-plugin'))
  tree = renderRecyclePanel({ snapshot: bridgeSnapshot, query: '不存在的名字' })
  assert.match(collectText(tree).join(' '), /没有匹配的删除记录/)
})

test('new tutorial targets stay available for empty recycle results and repair panels without a completed repair', () => {
  let tree = renderRecyclePanel({ snapshot: { offline: false, lease: null, repair: null, trash: { records: [], pending: [], observer: { enabled: true, lastCheckedAt: 1, lastError: null } } } })
  for (const target of ['recycle-overview', 'recycle-observer', 'recycle-search', 'recycle-records', 'recycle-actions']) {
    const node = findNode(tree, (candidate) => candidate.props?.['data-dshbo-guide'] === target)
    assert.ok(node, `empty recycle bin exposes ${target}`)
  }
  assert.match(collectText(tree).join(' '), /「恢复插件」.*重新下载.*「清除记录」只删除/)
  assert.match(collectText(tree).join(' '), /自动记录已开启/)

  const state = { offline: false, repair: { config: { officialFirst: true, aiEnabled: true }, active: null, jobs: [] } }
  const bridge = {
    getState: () => state, subscribe: () => () => {},
    command: async () => {}, startRepair: async () => {}, cancelRepair: async () => {}, rollbackRepair: async () => {},
  }
  const updater = {
    subscribe: () => () => {}, isBusy: () => false,
    getState: () => ({ incompatible: { active: [], disabled: [] }, scan: { phase: 'done' }, mode: 'parallel', batch: null, disable: null }),
  }
  const originalStore = fakeReact.useSyncExternalStore
  fakeReact.useSyncExternalStore = (_subscribe, get) => get()
  try {
    const { RepairPanel, createRepairUiStore } = plugin.__testing
    tree = RepairPanel({ bridge, updateEngine: updater, managementEngine: { isBusy: () => false }, uiStore: createRepairUiStore(), always: true })
    for (const target of ['repair-panel', 'repair-strategy', 'repair-candidates', 'repair-outcome']) {
      assert.ok(findNode(tree, (candidate) => candidate.props?.['data-dshbo-guide'] === target), `idle repair panel exposes ${target}`)
    }
    assert.match(collectText(findNode(tree, (candidate) => candidate.props?.['data-dshbo-guide'] === 'repair-outcome')).join(' '), /AI 修复成功后的手动回退入口会显示在这里/)
  } finally {
    if (originalStore === undefined) delete fakeReact.useSyncExternalStore
    else fakeReact.useSyncExternalStore = originalStore
  }
})

test('recycle bin distinguishes offline and active-operation lock notices without hiding records', () => {
  const record = trashUiRecord()
  let text = collectText(renderRecyclePanel({ snapshot: { offline: true, trash: { records: [record] } } })).join(' ')
  assert.match(text, /Host 状态服务暂时不可用/)
  assert.match(text, /不会把离线误解为空回收站/)
  text = collectText(renderRecyclePanel({ snapshot: { offline: false, lease: { kind: 'update' }, trash: { records: [record] } } })).join(' ')
  assert.match(text, /有其他批量操作正在进行/)
  text = collectText(renderRecyclePanel({ snapshot: { trash: { records: [{ ...record, status: 'restoring' }] } } })).join(' ')
  assert.match(text, /回收站正在处理/)
  assert.match(text, /正在恢复/)
})

test('trash confirmation defaults to cancel, supports Escape and backdrop, and confirms only once', () => {
  const originalUseRef = fakeReact.useRef
  const originalUseEffect = fakeReact.useEffect
  const originalAdd = globalThis.addEventListener
  const originalRemove = globalThis.removeEventListener
  let focusCount = 0
  let added
  let removed
  let effectCleanup
  globalThis.addEventListener = (type, fn) => { if (type === 'keydown') added = fn }
  globalThis.removeEventListener = (type, fn) => { if (type === 'keydown') removed = fn }
  fakeReact.useRef = (initial) => ({ current: initial === null ? { focus: () => { focusCount += 1 } } : initial })
  fakeReact.useEffect = (fn) => { effectCleanup = fn() }
  try {
    const record = trashUiRecord()
    let cancels = 0
    let confirms = 0
    const render = (pending, busy = false) => TrashConfirmDialog({
      pending, record, busy, error: null,
      onCancel: () => { cancels += 1 }, onConfirm: () => { confirms += 1 },
    })
    let tree = render('restore')
    let text = collectText(tree).join(' ')
    assert.match(text, /恢复这个插件/)
    assert.match(text, /示例工具/)
    assert.match(text, /v2\.4\.1/)
    assert.match(text, /注册表精确版本重新下载/)
    assert.match(text, /不会自动批准脚本，也不会自动重启/)
    const cancel = findNode(tree, (node) => node.type === 'button' && collectText(node).join('') === '取消')
    assert.equal(typeof cancel.props.ref.current.focus, 'function')
    effectCleanup()
    assert.equal(focusCount, 1, 'the initial focus is moved to Cancel')
    let prevented = false
    added({ key: 'Escape', preventDefault: () => { prevented = true } })
    assert.equal(prevented, true)
    assert.equal(cancels, 1)
    const overlay = tree
    overlay.props.onMouseDown({ target: overlay, currentTarget: overlay })
    assert.equal(cancels, 2)
    findNode(tree, (node) => node.type === 'button' && collectText(node).join('') === '确认恢复').props.onClick()
    assert.equal(confirms, 1)
    assert.equal(removed, added)

    tree = render('clear')
    text = collectText(tree).join(' ')
    assert.match(text, /清除这条回收站记录/)
    assert.match(text, /不会卸载或再次删除当前已安装的插件/)
    findNode(tree, (node) => node.type === 'button' && collectText(node).join('') === '确认清除').props.onClick()
    assert.equal(confirms, 2)
    tree = render('clear', true)
    const confirm = findNode(tree, (node) => node.type === 'button' && collectText(node).join('') === '正在处理…')
    assert.equal(confirm.props.disabled, true)
    tree.props.onMouseDown({ target: tree, currentTarget: tree })
    assert.equal(cancels, 2, 'busy dialogs ignore both backdrop and Escape')
    let busyPrevented = false
    added({ key: 'Escape', preventDefault: () => { busyPrevented = true } })
    assert.equal(busyPrevented, false)
    assert.equal(cancels, 2, 'busy dialogs ignore Escape as well as backdrop')
  } finally {
    fakeReact.useRef = originalUseRef
    fakeReact.useEffect = originalUseEffect
    globalThis.addEventListener = originalAdd
    globalThis.removeEventListener = originalRemove
  }
})

test('the pending restore confirmation keeps the user choices separate from action dispatch', () => {
  const record = trashUiRecord()
  const tree = renderRecyclePanel({ snapshot: { trash: { records: [record] } }, pendingState: { kind: 'restore', id: record.id } })
  const text = collectText(tree).join(' ')
  assert.match(text, /恢复这个插件/)
  assert.match(text, /删除前的启用状态是「启用」/)
  // No buttons or interactions have been invoked by rendering the modal.
  assert.match(text, /取消/)
  assert.match(text, /确认恢复/)
  assert.equal(typeof RecycleBinIndicator, 'function')
})

test('recycle bin renders observer confirmation, error and pending states without presenting them as records', () => {
  const observed = trashUiRecord({ id: 'trash-observed', captureOrigin: 'observed', display: { primary: '自动记录工具', secondary: 'Observed Tool' } })
  const pending = trashUiRecord({ id: 'trash-pending', name: 'pending-tool', display: { primary: '等待确认工具', secondary: 'Pending Tool' } })
  let tree = renderRecyclePanel({ snapshot: { offline: false, lease: null, repair: null, trash: {
    records: [observed], pending: [pending],
    observer: { enabled: true, lastConfirmedAt: Date.now(), lastError: null },
  } } })
  let text = collectText(tree).join(' ')
  assert.match(text, /自动记录已开启 · 正在确认 1 项最近删除/)
  assert.match(text, /自动记录 · DSH 页面或插件市场/)
  assert.match(text, /自动记录工具/)
  assert.equal(findNode(tree, (node) => node.props?.['data-trash-origin'] === 'observed') !== null, true)
  assert.ok(!text.includes('等待确认工具'), 'an unconfirmed removal is not displayed as an available recycle record')
  assert.ok(!text.includes('回收站是空的'))

  tree = renderRecyclePanel({ snapshot: { trash: { records: [], pending: [pending], observer: {
    enabled: true, lastConfirmedAt: null, lastError: '插件清单暂时不可用',
  } } } })
  text = collectText(tree).join(' ')
  assert.match(text, /正在确认最近删除的插件/)
  assert.match(text, /最近一次核对未成功：插件清单暂时不可用。记录保留，等待下次核对/)
  assert.ok(!text.includes('回收站是空的'))

  text = collectText(renderRecyclePanel({ snapshot: { trash: {
    records: [], pending: [], observer: { enabled: false, lastConfirmedAt: null, lastError: null },
  } } })).join(' ')
  assert.match(text, /自动记录当前未启用/)
  assert.match(text, /回收站是空的/)
  assert.ok(RECYCLE_BIN_CSS.includes('.dshrb-observer-dot-pending'))
  assert.ok(RECYCLE_BIN_CSS.includes('.dshrb-origin-badge'))
})

test('recycle bin polls while its tab is active and stops the timer when hidden or unmounted', () => {
  const originalEffect = fakeReact.useEffect
  const originalInterval = globalThis.setInterval
  const originalClear = globalThis.clearInterval
  let effectCleanup = null
  let scheduled = null
  let intervalMs = 0
  let intervalRegistrations = 0
  let cleared = 0
  let loads = 0
  fakeReact.useEffect = (fn) => { effectCleanup = fn() }
  globalThis.setInterval = (fn, ms) => { scheduled = fn; intervalMs = ms; intervalRegistrations += 1; return 77 }
  globalThis.clearInterval = (id) => { if (id === 77) cleared += 1 }
  try {
    const snapshot = { trash: { records: [], pending: [], observer: { enabled: true } } }
    renderRecyclePanel({ snapshot, load: () => { loads += 1; return Promise.resolve() } })
    assert.equal(loads, 1, 'opening the bin immediately reads the Host snapshot')
    assert.equal(intervalMs, 2500, 'automatic tab polling stays intentionally light')
    assert.equal(typeof scheduled, 'function')
    scheduled()
    assert.equal(loads, 2)
    assert.equal(typeof effectCleanup, 'function')
    effectCleanup()
    assert.equal(cleared, 1)

    fakeReact.useEffect = (fn) => fn()
    const hidden = renderRecyclePanel({ snapshot, active: false })
    assert.equal(hidden.props.className, 'dshrb-root')
    assert.equal(intervalRegistrations, 1, 'the inactive tab did not replace the previous subscription with another timer')
    assert.equal(intervalMs, 2500, 'the inactive tab did not replace the previous subscription with another timer')
  } finally {
    fakeReact.useEffect = originalEffect
    globalThis.setInterval = originalInterval
    globalThis.clearInterval = originalClear
  }
})

function stoppedIncompatibleUpdate(name, version = '1.0.0') {
  return {
    ...incompatibleBundle(name, { version, enabled: false }),
    update: 'registry',
    availability: 'profile',
    installed: true,
  }
}

function compatibleUpdateVersions(names) {
  return Object.fromEntries(names.map((name) => [
    name,
    listed([stable('2.0.0')], { installed: '1.0.0' }),
  ]))
}

test('auto-enable after a compatible update is opt-in and preserves update-before-enable order', async () => {
  const pluginName = 'previously-incompatible-update'
  const order = []
  const h = harness({
    bundles: [stoppedIncompatibleUpdate(pluginName)],
    versions: compatibleUpdateVersions([pluginName]),
    updateBundle: async (name) => {
      order.push(`update:${name}`)
      return success()
    },
    setBundleEnabled: async (name, enabled) => {
      order.push(`enable:${name}:${enabled}`)
      return { application: 'applied', changed: true, enabled }
    },
  })
  const engine = sequentialEngine({ manager: h.manager })
  await engine.scan()
  let state = engine.getState()
  assert.equal(state.autoEnableCompatible, false)
  assert.equal(state.incompatible.disabled[0].name, pluginName)
  assert.equal(state.incompatible.disabled[0].autoEnableEligible, true)

  await engine.startBatch()
  state = engine.getState()
  assert.equal(state.batch.phase, 'complete')
  assert.equal(state.batch.items[0].status, 'updated')
  assert.equal(state.batch.items[0].autoEnableStatus, null)
  assert.deepEqual(order, [`update:${pluginName}`])
  assert.equal(h.calls.setBundleEnabled.length, 0)

  assert.equal(engine.setAutoEnableCompatible('true'), false)
  assert.equal(engine.setAutoEnableCompatible(true), true)
  assert.equal(engine.setAutoEnableCompatible(true), false)
  order.length = 0
  await engine.startBatch()
  state = engine.getState()
  assert.equal(state.batch.phase, 'complete')
  assert.equal(state.batch.autoEnableCompatible, true)
  assert.equal(state.batch.items[0].status, 'updated')
  assert.equal(state.batch.items[0].autoEnableStatus, 'done')
  assert.deepEqual(order, [`update:${pluginName}`, `enable:${pluginName}:true`])
  assert.deepEqual(h.calls.setBundleEnabled, [{ name: pluginName, enabled: true }])
})

test('auto-enable applies only to candidates that were disabled and incompatible before the batch', async () => {
  const bundles = [
    stoppedIncompatibleUpdate('disabled-incompatible'),
    {
      ...incompatibleBundle('already-enabled', { enabled: true }),
      update: 'registry',
      availability: 'profile',
    },
    { ...registryBundle('ordinary-disabled'), enabled: false, availability: 'profile' },
    {
      ...incompatibleBundle('disabled-protected', { enabled: false, readOnlyReason: 'management-required' }),
      update: 'registry',
      availability: 'installation',
    },
  ]
  const h = harness({
    bundles,
    versions: compatibleUpdateVersions(bundles.map((bundle) => bundle.name)),
    updateBundle: async () => success(),
    setBundleEnabled: async (name, enabled) => ({ application: 'applied', changed: true, enabled }),
  })
  const engine = sequentialEngine({ manager: h.manager, autoEnableCompatible: true })
  await engine.scan()
  const state = engine.getState()
  assert.deepEqual(state.candidates.map((candidate) => candidate.name), bundles.map((bundle) => bundle.name))
  const disabled = Object.fromEntries(state.incompatible.disabled.map((item) => [item.name, item.autoEnableEligible]))
  assert.equal(disabled['disabled-incompatible'], true)
  assert.equal(disabled['ordinary-disabled'], undefined, 'ordinary disabled bundles without an incompatibility diagnosis are not candidates')
  assert.equal(disabled['disabled-protected'], false)

  await engine.startBatch()
  const result = engine.getState().batch
  assert.equal(result.phase, 'complete')
  assert.equal(result.autoEnableCompatible, true)
  assert.equal(result.items.length, 4)
  assert.deepEqual(h.calls.updateBundle.map((call) => call.name), bundles.map((bundle) => bundle.name))
  assert.deepEqual(h.calls.setBundleEnabled, [{ name: 'disabled-incompatible', enabled: true }])
  const byName = Object.fromEntries(result.items.map((item) => [item.name, item]))
  assert.equal(byName['disabled-incompatible'].autoEnableStatus, 'done')
  assert.equal(byName['already-enabled'].autoEnableStatus, null)
  assert.equal(byName['ordinary-disabled'].autoEnableStatus, null)
  assert.equal(byName['disabled-protected'].autoEnableStatus, null)
})

test('a known auto-enable failure is reported per item without stopping subsequent updates', async () => {
  const names = ['first-auto-enable', 'second-auto-enable']
  const order = []
  let enableCalls = 0
  const h = harness({
    bundles: names.map((name) => stoppedIncompatibleUpdate(name)),
    versions: compatibleUpdateVersions(names),
    updateBundle: async (name) => {
      order.push(`update:${name}`)
      return success()
    },
    setBundleEnabled: async (name, enabled) => {
      order.push(`enable:${name}:${enabled}`)
      enableCalls += 1
      if (enableCalls === 1) {
        return {
          application: 'failed',
          changed: false,
          enabled: false,
          error: { code: 'unexpected-package', diagnostic: 'Host refused to enable' },
        }
      }
      return { application: 'applied', changed: true, enabled }
    },
  })
  const engine = sequentialEngine({ manager: h.manager, autoEnableCompatible: true })
  await engine.scan()
  await engine.startBatch()
  const state = engine.getState()
  const first = state.batch.items[0].name
  const second = state.batch.items[1].name
  assert.deepEqual(order, [`update:${first}`, `enable:${first}:true`, `update:${second}`, `enable:${second}:true`])
  assert.equal(state.batch.phase, 'complete')
  assert.equal(state.batch.items[0].status, 'updated')
  assert.equal(state.batch.items[0].autoEnableStatus, 'failed')
  assert.match(state.batch.items[0].autoEnableDetail, /unexpected-package/)
  assert.equal(state.batch.items[1].status, 'updated')
  assert.equal(state.batch.items[1].autoEnableStatus, 'done')
})

test('unknown auto-enable outcomes stop later sequential updates without retrying or rechecking', async () => {
  for (const mode of ['throw', 'envelope', 'malformed']) {
    const names = ['first-auto-enable', 'second-auto-enable']
    const h = harness({
      bundles: names.map((name) => stoppedIncompatibleUpdate(name)),
      versions: compatibleUpdateVersions(names),
      updateBundle: async () => success(),
      setBundleEnabled: async () => {
        if (mode === 'throw') throw new Error('connection lost')
        if (mode === 'envelope') return remoteFail('connection lost')
        return {}
      },
    })
    const engine = sequentialEngine({ manager: h.manager, autoEnableCompatible: true })
    await engine.scan()
    await engine.startBatch()
    const state = engine.getState()
    assert.equal(h.calls.updateBundle.length, 1, `${mode}: later update was not dispatched`)
    assert.equal(h.calls.setBundleEnabled.length, 1, `${mode}: auto-enable was not retried`)
    assert.equal(h.calls.listVersions.length, 2, `${mode}: initial scan only; interrupted batch did not recheck`)
    assert.equal(state.batch.phase, 'interrupted')
    assert.equal(state.batch.items[0].status, 'updated')
    assert.equal(state.batch.items[0].autoEnableStatus, 'unknown')
    assert.match(state.batch.items[0].autoEnableDetail, /自动启用结果未知/)
    assert.equal(state.batch.items[1].status, 'pending')
    assert.equal(state.batch.items[1].autoEnableStatus, 'skipped')
    assert.equal(state.candidates.length, 0)
    assert.equal(state.selected.size, 0)
  }
})

test('auto-enable classification preserves no-op and restart-required outcomes', async () => {
  assert.equal(classifyAutoEnableResult({ application: 'applied', changed: true }).status, 'done')
  assert.equal(classifyAutoEnableResult({ application: 'applied', changed: false }).status, 'unchanged')
  assert.equal(classifyAutoEnableResult({ application: 'restart-required' }).status, 'restart')
  assert.equal(classifyAutoEnableResult({ application: 'overridden' }).status, 'overridden')
  assert.equal(classifyAutoEnableResult({ application: 'cancelled' }).status, 'cancelled')
  assert.equal(classifyAutoEnableResult({}).status, 'unknown')

  const names = ['auto-restart', 'auto-unchanged']
  let index = 0
  const h = harness({
    bundles: names.map((name) => stoppedIncompatibleUpdate(name)),
    versions: compatibleUpdateVersions(names),
    updateBundle: async () => success(),
    setBundleEnabled: async () => (++index === 1
      ? { application: 'restart-required', changed: true, restartReason: 'host reload' }
      : { application: 'applied', changed: false, enabled: true }),
  })
  const engine = sequentialEngine({ manager: h.manager, autoEnableCompatible: true })
  await engine.scan()
  await engine.startBatch()
  const batch = engine.getState().batch
  assert.deepEqual(batch.items.map((item) => item.autoEnableStatus), ['restart', 'unchanged'])
  assert.deepEqual(batch.items.map((item) => item.status), ['updated', 'updated'])
})

test('auto-enable preference defaults off, persists separately and tolerates unavailable storage', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const data = new Map()
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem(key) { return data.get(key) ?? null },
        setItem(key, value) { data.set(key, String(value)) },
      },
    })
    assert.equal(DEFAULT_AUTO_ENABLE_COMPATIBLE, false)
    assert.equal(AUTO_ENABLE_STORAGE_KEY, 'dsh-batch-operations:auto-enable-compatible')
    assert.equal(readStoredAutoEnableCompatible(), false)
    data.set(AUTO_ENABLE_STORAGE_KEY, 'not-a-boolean')
    assert.equal(readStoredAutoEnableCompatible(), false)
    assert.equal(rememberAutoEnableCompatible('true'), false)
    assert.equal(rememberAutoEnableCompatible(false), true)
    assert.equal(readStoredAutoEnableCompatible(), false)
    assert.equal(rememberAutoEnableCompatible(true), true)
    assert.equal(data.get(AUTO_ENABLE_STORAGE_KEY), 'true')
    assert.equal(readStoredAutoEnableCompatible(), true)

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem() { throw new Error('storage unavailable') },
        setItem() { throw new Error('storage unavailable') },
      },
    })
    assert.equal(readStoredAutoEnableCompatible(), false)
    assert.equal(rememberAutoEnableCompatible(true), false)
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  }
})

test('BatchUpdateView exposes the opt-in auto-enable checkbox, matched count, and per-item auto-enable result', async () => {
  const pluginName = 'previously-incompatible-update'
  const h = harness({
    bundles: [stoppedIncompatibleUpdate(pluginName)],
    versions: compatibleUpdateVersions([pluginName]),
    updateBundle: async () => success(),
    setBundleEnabled: async (name, enabled) => ({ application: 'applied', changed: true, enabled }),
  })
  const engine = sequentialEngine({ manager: h.manager })
  await engine.scan()
  let tree = renderView(engine)
  let checkbox = findNode(tree, (node) => node.type === 'input' && node.props.name === 'dshbu-auto-enable')
  assert.equal(checkbox.props.checked, false)
  assert.equal(checkbox.props.disabled, false)
  assert.equal(checkbox.props['aria-label'], '更新后自动启用')
  assert.match(collectText(tree).join(' '), /可选，默认关闭/)
  checkbox.props.onChange({ target: { checked: true } })
  assert.equal(engine.getState().autoEnableCompatible, true)
  await engine.startBatch()
  tree = renderView(engine)
  checkbox = findNode(tree, (node) => node.type === 'input' && node.props.name === 'dshbu-auto-enable')
  assert.equal(checkbox.props.checked, true)
  const text = collectText(tree).join(' ')
  assert.match(text, /自动启用成功 1/)
  assert.match(text, /已自动启用/)
  assert.match(text, /更新后已自动启用/)
})

test('v2 update journal carries auto-enable progress, failures and restart-required results', async () => {
  const { instrumentUpdateEngine } = plugin.__testing
  const calls = []
  const bridge = {
    begin: async (...args) => { calls.push(['begin', ...args]); return 'op-auto-update' },
    item: async (...args) => { calls.push(['item', ...args]) },
    heartbeat: async () => {},
    finish: async (...args) => { calls.push(['finish', ...args]) },
  }
  let state = { batch: null }
  const listeners = new Set()
  const engine = {
    getState: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    async startBatch() {
      state = { batch: { phase: 'running', items: [
        { name: 'one', from: '1.0.0', to: '2.0.0', status: 'updated', detail: '更新成功', autoEnableStatus: 'enabling' },
        { name: 'two', from: '1.0.0', to: '2.0.0', status: 'pending', autoEnableStatus: 'pending' },
      ] } }
      for (const listener of listeners) listener()
      await new Promise((resolve) => setImmediate(resolve))
      state = { batch: { phase: 'complete', items: [
        { name: 'one', from: '1.0.0', to: '2.0.0', status: 'updated', detail: '更新成功', autoEnableStatus: 'failed', autoEnableDetail: '自动启用失败：Host refused' },
        { name: 'two', from: '1.0.0', to: '2.0.0', status: 'updated', detail: '更新成功', autoEnableStatus: 'restart', autoEnableDetail: '自动启用已保存，需重启' },
      ] } }
      for (const listener of listeners) listener()
      return state.batch
    },
  }
  instrumentUpdateEngine(engine, bridge)
  await engine.startBatch()
  assert.ok(calls.some((call) => call[0] === 'item' && call[2] === 0 && call[3].status === 'running'), 'updated is not finalized while auto-enable is still running')
  assert.ok(calls.some((call) => call[0] === 'item' && call[2] === 0 && call[3].status === 'failed' && /自动启用失败/.test(call[3].error)))
  assert.ok(calls.some((call) => call[0] === 'item' && call[2] === 1 && call[3].status === 'needs-restart'))
  const finished = calls.find((call) => call[0] === 'finish')
  assert.deepEqual(finished[2], { status: 'partial', needsRestart: true, error: '部分插件更新成功，但自动启用未成功。' })
})

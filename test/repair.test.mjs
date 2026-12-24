import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStoreService, emptyState } from '../src/host/service.js'
import { classifyOfficialUpdate, createConfiguredModel, createRepairEngine, resolveRepairPaths } from '../src/host/repair.js'
import { normalizeRepairConfig, satisfiesRuntime, repairEligibility } from '../src/shared/compat-repair.mjs'

const RUNTIME = '0.3.0-rc.3'
const NAME = 'broken-plugin'
const originalPackage = `${JSON.stringify({ name: NAME, version: '1.0.0', type: 'module', engines: { dsh: '>=9.0.0' } }, null, 2)}\n`
const originalCode = 'export const loads = true\n'

async function waitForJob(service, timeout = 4000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const state = await service.getState()
    if (!state.repair.active && state.repair.jobs.length) return state
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('repair job did not finish')
}

async function fixture(t, options = {}) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-repair-test-'))
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  const profileDir = path.join(base, 'profile')
  const backupRoot = path.join(base, 'backups')
  const root = path.join(profileDir, 'node_modules', NAME)
  await fs.mkdir(root, { recursive: true })
  await fs.writeFile(path.join(root, 'package.json'), originalPackage)
  await fs.writeFile(path.join(root, 'index.js'), originalCode)
  const row = { rowId: NAME, moduleName: NAME, entryId: `include:${NAME}` }
  const bundle = {
    name: NAME, official: false, availability: 'profile', installed: true, enabled: true, version: '1.0.0', removable: true,
    rows: [row], error: { code: 'incompatible-version', message: 'requires newer DSH', incompatible: [{ name: NAME, version: '1.0.0', runtimeVersion: RUNTIME, requirements: { 'engines.dsh': '>=9.0.0' } }] },
  }
  if (options.enabled === false) { bundle.enabled = false; bundle.rows = [] }
  const packages = [bundle, ...(options.extraBundles || [])]
  const state = { bundle, packages, calls: [], modelCalls: [] }
  const currentBundle = () => state.packages.find((entry) => entry.name === NAME) || state.bundle
  let stored = emptyState()
  stored.repair.config = { officialFirst: true, aiEnabled: true, allowPrereleaseVersion: options.allowPrerelease === true }
  const service = createStoreService({ bootId: stored.bootId, read: async () => stored, write: async (next) => { stored = next } })
  await service.boot()
  const manager = {
    async listBundles() { state.calls.push(['listBundles']); return { ok: true, value: structuredClone(state.packages) } },
    async listVersions(name, args) {
      state.calls.push(['listVersions', name, args])
      if (state.listVersions) return structuredClone(await state.listVersions(name))
      return { ok: true, value: { status: 'listed', installed: '1.0.0', registry: 'npm', attempts: [], versions: [] } }
    },
    async setBundleEnabled(name, enabled) {
      state.calls.push(['setBundleEnabled', name, enabled])
      const target = name === NAME ? state.bundle : state.packages.find((entry) => entry.name === name)
      if (!target) return { ok: false, error: { message: 'not found' } }
      let compatible = true
      if (name === NAME) {
        try { compatible = satisfiesRuntime(RUNTIME, JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).engines?.dsh) } catch { compatible = false }
      }
      target.enabled = enabled
      target.rows = enabled && compatible ? [row] : []
      if (enabled && compatible) delete target.error
      return { ok: true, value: { changed: true, application: 'applied', stage: 'enable', target: name, enabled } }
    },
    async updateBundle(name, version, args) {
      state.calls.push(['updateBundle', name, version, args])
      if (state.updateBundle) return state.updateBundle(name, version, args)
      const target = name === NAME ? state.bundle : state.packages.find((entry) => entry.name === name)
      target.version = version
      target.enabled = true
      delete target.error
      target.rows = [row]
      return {
        ok: true,
        value: {
          from: '1.0.0', to: version, step: 'install',
          result: { changed: true, application: 'applied', stage: 'install', target: name, version },
        },
      }
    },
  }
  const engine = createRepairEngine({ service, manager, profileDir, backupRoot, modelCall: async (prompt) => { state.modelCalls.push(prompt); return options.model(prompt) } })
  return { base, root, profileDir, backupRoot, service, manager, state, engine }
}

function goodModel() {
  const pkg = JSON.parse(originalPackage)
  pkg.engines.dsh = '>=0.3.0-rc.1'
  return async () => ({ provider: 'configured', model: 'default', text: JSON.stringify({ summary: 'declare current runtime', edits: [{ path: 'package.json', content: `${JSON.stringify(pkg, null, 2)}\n` }] }) })
}

test('repair paths prefer the launcher-provided profile context over process environment', () => {
  const runtime = { dir: path.join(os.tmpdir(), 'dsh-runtime-context', 'profiles', 'desktop'), home: path.join(os.tmpdir(), 'dsh-runtime-context') }
  const staleEnv = { DSH_PROFILE_DIR: path.join(os.tmpdir(), 'stale-env', 'profiles', 'desktop'), DSH_HOME: path.join(os.tmpdir(), 'stale-env') }
  assert.deepEqual(resolveRepairPaths(staleEnv, runtime), {
    profileDir: path.resolve(runtime.dir),
    backupRoot: path.join(path.resolve(runtime.home), 'plugin-repair-backups', 'dsh-batch-operations'),
  })
})

test('repair paths keep the environment fallback and never invent a profile location', () => {
  const env = { DSH_PROFILE_DIR: path.join(os.tmpdir(), 'dsh-env-only', 'profiles', 'desktop'), DSH_HOME: path.join(os.tmpdir(), 'dsh-env-only') }
  assert.deepEqual(resolveRepairPaths(env), {
    profileDir: path.resolve(env.DSH_PROFILE_DIR),
    backupRoot: path.join(path.resolve(env.DSH_HOME), 'plugin-repair-backups', 'dsh-batch-operations'),
  })
  assert.deepEqual(resolveRepairPaths({}), { profileDir: '', backupRoot: '' })
})

test('missing profile location is a definite local failure before any plugin write or model call', async (t) => {
  const f = await fixture(t, { model: async () => { throw new Error('must not run') } })
  const engine = createRepairEngine({
    service: f.service, manager: f.manager, profileDir: '', backupRoot: '',
    modelCall: async () => { throw new Error('must not run') },
  })
  await engine.start({ names: [NAME], config: { officialFirst: false, aiEnabled: true } })
  const state = await waitForJob(f.service)
  const item = state.repair.jobs[0].items[0]
  assert.equal(item.status, 'failed')
  assert.match(item.detail, /无法确定当前 DSH profile 或备份目录/)
  assert.equal(f.state.modelCalls.length, 0)
  assert.equal(f.state.calls.some((call) => call[0] === 'setBundleEnabled' || call[0] === 'updateBundle'), false)
  assert.equal(await fs.readFile(path.join(f.root, 'package.json'), 'utf8'), originalPackage)
  assert.equal(await fs.readFile(path.join(f.root, 'index.js'), 'utf8'), originalCode)
})

test('configured default model is prepared once with matching config and must finish cleanly', async () => {
  const calls = []
  const ctx = {
    get(name) {
      if (name === 'llm') return {
        async prepareCall(config) { calls.push(['prepare', config]); return { config: { ...config, maxTokens: 6000, adapterDefaults: { temperature: 0.2 } }, stream(options) { calls.push(['stream', options]); return (async function* () { yield { type: 'text-delta', text: '{"edits":[]}' }; yield { type: 'finish', reason: { kind: 'stop' } } })() } } },
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'deepseek', model: 'configured-default' }) }
    },
  }
  const call = createConfiguredModel(ctx)
  const answer = await call('repair this', { maxTokens: 6000 })
  assert.equal(answer.text, '{"edits":[]}')
  assert.equal(answer.model, 'configured-default')
  assert.equal(calls[0][1].maxTokens, 6000)
  assert.equal(calls[1][1].provider, 'deepseek')
  assert.equal(calls[1][1].model, 'configured-default')
  assert.equal(calls[1][1].adapterDefaults.temperature, 0.2)

  const abortedCtx = { get(name) { if (name === 'llm') return { async prepareCall(config) { return { config, stream() { return (async function* () { yield { type: 'text-delta', text: '{"edits":[]}' }; yield { type: 'finish', reason: { kind: 'aborted' } } })() } } } }; if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'p', model: 'm' }) } } }
  await assert.rejects(() => createConfiguredModel(abortedCtx)('x'), /模型调用未完成：aborted/)
})

test('repair uses an official compatible update first and does not call the model', async (t) => {
  const f = await fixture(t, { model: async () => { throw new Error('must not run') } })
  f.state.listVersions = async () => ({ status: 'listed', installed: '1.0.0', registry: 'npm', attempts: [], versions: [{ version: '1.1.0-beta.1', bundle: true, prerelease: true }, { version: '1.2.0', bundle: true, tags: [] }] })
  await f.engine.start({ names: [NAME], config: { allowPrereleaseVersion: false } })
  const state = await waitForJob(f.service)
  const job = state.repair.jobs[0]
  assert.equal(job.items[0].status, 'official-updated')
  assert.equal(f.state.bundle.version, '1.2.0')
  assert.equal(f.state.modelCalls.length, 0)
  assert.equal(f.state.calls.filter((call) => call[0] === 'updateBundle').length, 1)
  assert.equal(state.history[0].kind, 'repair')
  assert.equal(state.history[0].items[0].before, '1.0.0')
  assert.equal(state.history[0].items[0].after, '1.2.0')
})

test('prerelease official candidates require explicit opt-in', async (t) => {
  const f = await fixture(t, { model: goodModel(), allowPrerelease: true })
  f.state.listVersions = async () => ({ status: 'listed', installed: '1.0.0', registry: 'npm', attempts: [], versions: [{ version: '1.0.1-beta.1', bundle: true, prerelease: true }] })
  await f.engine.start({ names: [NAME], config: { allowPrereleaseVersion: true } })
  const state = await waitForJob(f.service)
  assert.equal(state.repair.jobs[0].items[0].status, 'official-updated')
  assert.equal(f.state.modelCalls.length, 0)
})

test('official update failure keeps the original disabled and never falls back to the model', async (t) => {
  const f = await fixture(t, { model: async () => { throw new Error('must not run') } })
  f.state.listVersions = async () => ({ status: 'listed', installed: '1.0.0', registry: 'npm', attempts: [], versions: [{ version: '1.2.0', bundle: true }] })
  f.state.updateBundle = async () => ({
    ok: true,
    value: {
      from: '1.0.0', to: '1.2.0', step: 'install',
      result: { changed: false, application: 'failed', stage: 'install', target: NAME, error: { message: 'registry failed' } },
    },
  })
  await f.engine.start({ names: [NAME], config: {} })
  const state = await waitForJob(f.service)
  const item = state.repair.jobs[0].items[0]
  assert.equal(item.status, 'official-failed')
  assert.equal(f.state.bundle.enabled, false)
  assert.equal(f.state.modelCalls.length, 0)
  assert.match(item.detail, /已保持停用/)
})

test('an uncertain official version lookup refuses to start a paid model repair', async (t) => {
  const f = await fixture(t, { model: async () => { throw new Error('must not run') } })
  f.state.listVersions = async () => ({ status: 'refused', problem: 'network', reason: 'registry offline', attempts: [] })
  await f.engine.start({ names: [NAME], config: {} })
  const state = await waitForJob(f.service)
  const item = state.repair.jobs[0].items[0]
  assert.equal(item.status, 'failed')
  assert.equal(f.state.modelCalls.length, 0)
  assert.match(item.detail, /未调用模型/)
})

test('a deterministic non-registry result allows repair but never overwrites a later official release', async (t) => {
  const f = await fixture(t, { model: goodModel() })
  f.state.listVersions = async () => ({ status: 'refused', problem: 'not-updatable', reason: 'linked package', attempts: [] })
  await f.engine.start({ names: [NAME], config: {} })
  const state = await waitForJob(f.service)
  assert.equal(state.repair.jobs[0].items[0].status, 'ai-repaired')
  assert.equal(f.state.bundle.enabled, true)
  assert.equal(f.state.modelCalls.length, 1)
})

test('successful repaired files are reloaded and verified using the configured model', async (t) => {
  const f = await fixture(t, { model: goodModel() })
  await f.engine.start({ names: [NAME], config: {} })
  const state = await waitForJob(f.service)
  const job = state.repair.jobs[0]
  assert.equal(job.status, 'completed')
  assert.equal(job.items[0].status, 'ai-repaired')
  assert.equal(job.items[0].version, '1.0.0')
  assert.match(job.items[0].modelRoute, /configured\/default/)
  assert.deepEqual(job.items[0].changedPaths, ['package.json'])
  assert.equal(f.state.bundle.enabled, true)
  assert.equal(f.state.bundle.error, undefined)
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.root, 'package.json'), 'utf8')).engines, { dsh: '>=0.3.0-rc.1' })
  assert.equal(await fs.readFile(path.join(f.root, 'index.js'), 'utf8'), originalCode)
  assert.equal(state.repair.config.aiEnabled, true)
})

test('model or validation failure restores byte-identical original files and keeps it disabled', async (t) => {
  const f = await fixture(t, { model: async () => { throw new Error('model offline') } })
  await f.engine.start({ names: [NAME], config: {} })
  const state = await waitForJob(f.service)
  const item = state.repair.jobs[0].items[0]
  assert.equal(item.status, 'ai-failed')
  assert.equal(f.state.bundle.enabled, false)
  assert.equal(await fs.readFile(path.join(f.root, 'package.json'), 'utf8'), originalPackage)
  assert.equal(await fs.readFile(path.join(f.root, 'index.js'), 'utf8'), originalCode)
  assert.match(item.detail, /已恢复原版本并确认停用/)
  assert.equal(state.cases.length, 1)
  assert.equal(state.cases[0].kind, 'repair')
})

test('rejected risky proposal rolls back and continues to the next selected plugin', async (t) => {
  const other = { name: 'other-plugin', official: false, availability: 'profile', installed: true, enabled: false, version: '1.0.0', removable: true, rows: [], error: { code: 'incompatible-version', message: 'off', incompatible: [{ runtimeVersion: RUNTIME }] } }
  const f = await fixture(t, { extraBundles: [other], model: async () => ({ provider: 'p', model: 'm', text: JSON.stringify({ summary: 'bad', edits: [{ path: '../escape.js', content: 'x' }] }) }) })
  // Make the second target enabled and eligible: it should still get a turn after a resolved failure of the first.
  other.enabled = true
  await f.engine.start({ names: [NAME, 'other-plugin'], config: {} })
  const state = await waitForJob(f.service)
  const items = state.repair.jobs[0].items
  assert.equal(items[0].status, 'ai-failed')
  assert.equal(items[1].status, 'failed')
  assert.notEqual(items[1].status, 'unprocessed')
  assert.match(items[1].detail, /无法安全定位插件目录/)
  assert.equal(f.state.modelCalls.length, 1)
  assert.equal(await fs.readFile(path.join(f.root, 'package.json'), 'utf8'), originalPackage)
})

test('the plugin cannot select itself for AI repair', async (t) => {
  const self = { name: 'dsh-batch-operations', official: false, availability: 'profile', installed: true, enabled: true, version: '2.5.0', rows: [], error: { code: 'incompatible-version', message: 'no', incompatible: [{ runtimeVersion: RUNTIME }] } }
  const f = await fixture(t, { extraBundles: [self], model: async () => { throw new Error('must not run') } })
  await f.engine.start({ names: ['dsh-batch-operations'], config: {} })
  const state = await waitForJob(f.service)
  assert.equal(state.repair.jobs[0].items[0].status, 'failed')
  assert.match(state.repair.jobs[0].items[0].detail, /自身/)
  assert.equal(f.state.modelCalls.length, 0)
})

test('config updates are validated and cannot inject arbitrary fields', async () => {
  const value = emptyState()
  const service = createStoreService({ bootId: value.bootId, read: async () => value, write: async (next) => { Object.assign(value, next) } })
  await service.boot()
  const updated = await service.command({ command: 'repair.update', patch: { aiEnabled: false, allowPrereleaseVersion: true, evil: 'ignored' }, expectedRevision: 0 })
  assert.deepEqual(updated.result, { officialFirst: true, aiEnabled: false, allowPrereleaseVersion: true })
})

test('official update outcomes require the real PluginUpdateResult envelope', () => {
  const change = (application, changed = true) => ({ application, changed, stage: 'install', target: NAME })
  assert.deepEqual(classifyOfficialUpdate({ step: 'install', result: change('applied'), from: '1.0.0', to: '1.2.0' }), { kind: 'updated' })
  assert.equal(classifyOfficialUpdate({ step: 'install', result: change('restart-required') }).kind, 'needs-restart')
  assert.equal(classifyOfficialUpdate(change('applied')).kind, 'unknown')
  assert.equal(classifyOfficialUpdate({ step: 'install', result: change('applied', false) }).kind, 'failed')
  assert.equal(classifyOfficialUpdate({ step: 'check', result: { ...change('failed', false), error: { message: 'not compatible' } } }).kind, 'failed')
  assert.equal(classifyOfficialUpdate({ step: 'remove', result: change('failed', false) }).kind, 'failed')
  assert.equal(classifyOfficialUpdate({ step: 'install', result: change('overridden') }).kind, 'failed')
  assert.equal(classifyOfficialUpdate({ step: 'install', result: change('restart-required', false) }).kind, 'failed')
  assert.equal(classifyOfficialUpdate({ step: 'install', result: change('failed', false), restore: change('applied') }).kind, 'failed')
  assert.equal(classifyOfficialUpdate({ step: 'install', result: change('failed', false), restore: change('failed', false) }).kind, 'manual')
  assert.equal(classifyOfficialUpdate({ step: 'install', result: change('failed', false), restore: { application: 'applied', changed: false } }).kind, 'manual')
  assert.equal(classifyOfficialUpdate({ step: 'unknown', result: change('applied') }).kind, 'unknown')
})

test('an official update that only installs another version is not reported as updated', async (t) => {
  const f = await fixture(t, { model: async () => { throw new Error('must not run') } })
  f.state.listVersions = async () => ({ status: 'listed', installed: '1.0.0', registry: 'npm', attempts: [], versions: [{ version: '1.2.0', bundle: true }] })
  f.state.updateBundle = async () => ({ ok: true, value: { from: '1.0.0', to: '1.2.0', step: 'install', result: { changed: true, application: 'applied', stage: 'install', target: NAME } } })
  await f.engine.start({ names: [NAME], config: {} })
  const state = await waitForJob(f.service)
  const item = state.repair.jobs[0].items[0]
  assert.equal(item.status, 'official-failed')
  assert.equal(f.state.bundle.enabled, false)
  assert.match(item.detail, /实际版本或兼容性复核未通过/)
  assert.equal(f.state.modelCalls.length, 0)
})

test('failed official restore is unknown, does not dispatch later items, and never calls the model', async (t) => {
  const other = { name: 'other-plugin', official: false, availability: 'profile', installed: true, enabled: true, version: '1.0.0', removable: true, rows: [], error: { code: 'incompatible-version', message: 'off', incompatible: [{ runtimeVersion: RUNTIME }] } }
  const f = await fixture(t, { extraBundles: [other], model: async () => { throw new Error('must not run') } })
  f.state.listVersions = async () => ({ status: 'listed', installed: '1.0.0', registry: 'npm', attempts: [], versions: [{ version: '1.2.0', bundle: true }] })
  f.state.updateBundle = async () => ({
    ok: true,
    value: {
      from: '1.0.0', to: '1.2.0', step: 'install',
      result: { changed: true, application: 'failed', stage: 'install', target: NAME, error: { message: 'target broken' } },
      restore: { changed: false, application: 'failed', stage: 'install', target: NAME, error: { message: 'restore broken' } },
    },
  })
  await f.engine.start({ names: [NAME, 'other-plugin'], config: {} })
  const state = await waitForJob(f.service)
  const items = state.repair.jobs[0].items
  assert.equal(items[0].status, 'unknown')
  assert.match(items[0].detail, /恢复旧版本也未成功/)
  assert.equal(items[1].status, 'unprocessed')
  assert.equal(f.state.bundle.enabled, false)
  assert.equal(f.state.modelCalls.length, 0)
})

test('official restart-required result is tracked as needing restart', async (t) => {
  const f = await fixture(t, { model: async () => { throw new Error('must not run') } })
  f.state.listVersions = async () => ({ status: 'listed', installed: '1.0.0', registry: 'npm', attempts: [], versions: [{ version: '1.2.0', bundle: true }] })
  f.state.updateBundle = async () => ({
    ok: true,
    value: { from: '1.0.0', to: '1.2.0', step: 'install', result: { changed: true, application: 'restart-required', restartReason: 'no-hmr', stage: 'install', target: NAME } },
  })
  await f.engine.start({ names: [NAME], config: {} })
  const state = await waitForJob(f.service)
  assert.equal(state.repair.jobs[0].items[0].status, 'needs-restart')
  assert.equal(state.repair.jobs[0].needsRestart, true)
  assert.equal(state.cases.length, 1)
  assert.equal(f.state.modelCalls.length, 0)
})

test('repair eligibility includes disabled third-party incompatible bundles but not protected or official ones', () => {
  const base = { official: false, availability: 'profile', installed: true, enabled: false, rows: [], error: { code: 'incompatible-version', incompatible: [{ runtimeVersion: RUNTIME }] } }
  assert.equal(repairEligibility(base, RUNTIME).eligible, true)
  assert.equal(repairEligibility({ ...base, enabled: true }, RUNTIME).eligible, true)
  assert.equal(repairEligibility({ ...base, readOnlyReason: 'management-required' }, RUNTIME).eligible, false)
  assert.equal(repairEligibility({ ...base, official: true }, RUNTIME).eligible, false)
  assert.equal(repairEligibility({ ...base, availability: 'installation' }, RUNTIME).eligible, false)
  assert.equal(repairEligibility({ ...base, error: { code: 'other' } }, RUNTIME).eligible, false)
})

test('AI-first mode skips official version lookup and repairs a disabled incompatible plugin before enabling it', async (t) => {
  const f = await fixture(t, { enabled: false, model: goodModel() })
  await f.engine.start({ names: [NAME], config: { officialFirst: false, aiEnabled: true } })
  const state = await waitForJob(f.service)
  const job = state.repair.jobs[0]
  assert.equal(job.officialFirst, false)
  assert.equal(job.allowAi, true)
  assert.equal(job.items[0].status, 'ai-repaired')
  assert.equal(f.state.bundle.enabled, true)
  assert.equal(f.state.bundle.error, undefined)
  assert.equal(f.state.bundle.rows.length, 1)
  assert.equal(f.state.modelCalls.length, 1)
  assert.equal(f.state.calls.filter((call) => call[0] === 'listVersions').length, 0)
  assert.equal(f.state.calls.filter((call) => call[0] === 'updateBundle').length, 0)
})

test('official-first repair updates a disabled incompatible plugin without invoking the model', async (t) => {
  const f = await fixture(t, { enabled: false, model: async () => { throw new Error('must not run') } })
  f.state.listVersions = async () => ({ status: 'listed', installed: '1.0.0', registry: 'npm', attempts: [], versions: [{ version: '1.2.0', bundle: true }] })
  await f.engine.start({ names: [NAME], config: { officialFirst: true, aiEnabled: true } })
  const state = await waitForJob(f.service)
  assert.equal(state.repair.jobs[0].items[0].status, 'official-updated')
  assert.equal(f.state.bundle.version, '1.2.0')
  assert.equal(f.state.bundle.enabled, true)
  assert.equal(f.state.bundle.rows.length, 1)
  assert.equal(f.state.modelCalls.length, 0)
})

test('a failed re-enable for a disabled repaired plugin restores the original files and keeps it disabled', async (t) => {
  const f = await fixture(t, { enabled: false, model: goodModel() })
  const originalSetBundleEnabled = f.manager.setBundleEnabled
  f.manager.setBundleEnabled = async (name, enabled) => {
    if (name === NAME && enabled) return { ok: true, value: { changed: false, application: 'failed', stage: 'enable', target: name, error: { message: 'cannot enable' } } }
    return originalSetBundleEnabled(name, enabled)
  }
  await f.engine.start({ names: [NAME], config: { officialFirst: false, aiEnabled: true } })
  const state = await waitForJob(f.service)
  const item = state.repair.jobs[0].items[0]
  assert.equal(item.status, 'ai-failed')
  assert.equal(f.state.bundle.enabled, false)
  assert.equal(f.state.modelCalls.length, 1)
  assert.match(item.detail, /验证失败|回退|恢复原版本/)
  assert.equal(await fs.readFile(path.join(f.root, 'package.json'), 'utf8'), originalPackage)
  assert.equal(await fs.readFile(path.join(f.root, 'index.js'), 'utf8'), originalCode)
})

test('manual rollback restores a repaired plugin byte-for-byte, leaves it disabled and records history', async (t) => {
  const f = await fixture(t, { enabled: false, model: goodModel() })
  await f.engine.start({ names: [NAME], config: { officialFirst: false, aiEnabled: true } })
  let state = await waitForJob(f.service)
  const repairJob = state.repair.jobs[0]
  assert.equal(repairJob.items[0].status, 'ai-repaired')
  assert.equal(f.state.bundle.enabled, true)
  await f.engine.rollback({ jobId: repairJob.id, name: NAME })
  state = await waitForJob(f.service)
  const job = state.repair.jobs.find((entry) => entry.kind === 'repair-rollback')
  assert.ok(job)
  assert.equal(job.items[0].status, 'rolled-back')
  assert.equal(job.targetJobId, repairJob.id)
  assert.equal(f.state.bundle.enabled, false)
  assert.equal(await fs.readFile(path.join(f.root, 'package.json'), 'utf8'), originalPackage)
  assert.equal(await fs.readFile(path.join(f.root, 'index.js'), 'utf8'), originalCode)
  assert.equal(state.history[0].kind, 'repair-rollback')
  assert.equal(state.history[0].items[0].before, '1.0.0')
})

test('manual rollback refuses to overwrite files that changed after repair', async (t) => {
  const f = await fixture(t, { model: goodModel() })
  await f.engine.start({ names: [NAME], config: { officialFirst: false, aiEnabled: true } })
  let state = await waitForJob(f.service)
  const repairJob = state.repair.jobs[0]
  const changed = `${originalCode}// user change\n`
  await fs.writeFile(path.join(f.root, 'index.js'), changed)
  await assert.rejects(() => f.engine.rollback({ jobId: repairJob.id, name: NAME }), /无法安全回退|已变化/u)
  state = await f.service.getState()
  assert.equal(await fs.readFile(path.join(f.root, 'index.js'), 'utf8'), changed)
  assert.equal(f.state.bundle.enabled, true)
  assert.equal(state.history[0].kind, 'repair')
})

test('official-only normalization always keeps official updates enabled', () => {
  assert.deepEqual(normalizeRepairConfig({ officialFirst: false, aiEnabled: false }), {
    officialFirst: true, aiEnabled: false, allowPrereleaseVersion: false,
  })
  assert.deepEqual(normalizeRepairConfig({ officialFirst: false, aiEnabled: true }), {
    officialFirst: false, aiEnabled: true, allowPrereleaseVersion: false,
  })
  assert.deepEqual(normalizeRepairConfig({ officialFirst: true, aiEnabled: true }), {
    officialFirst: true, aiEnabled: true, allowPrereleaseVersion: false,
  })
})

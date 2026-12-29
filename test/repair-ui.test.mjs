import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

let definition
const confirmations = []
const fakeReact = {
  Fragment: 'Fragment',
  createElement(type, props, ...children) {
    return { type, props: { ...(props || {}), children: children.length <= 1 ? children[0] : children } }
  },
  useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
  useEffect() {},
  useSyncExternalStore(subscribe, get) { return get() },
}
globalThis.window = {
  __ModuleLoader__: { load(next) { definition = next } },
  confirm(message) { confirmations.push(message); return true },
}
await import(pathToFileURL(path.resolve(import.meta.dirname, '..', 'client.js')).href)
const plugin = definition.factory((name) => {
  if (name === 'react') return fakeReact
  throw new Error(`unexpected client dependency: ${name}`)
})
const {
  RepairPanel, createRepairUiStore, repairStrategyOf, repairCandidatesOf, createFoldStore,
  WORKBENCH_FOLDS_STORAGE_KEY, DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
} = plugin.__testing

const flush = () => new Promise((resolve) => setImmediate(resolve))
function textOf(node, out = []) {
  if (node == null || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') out.push(String(node))
  else if (Array.isArray(node)) for (const child of node) textOf(child, out)
  else if (typeof node === 'object') {
    if (typeof node.type === 'function') textOf(node.type(node.props), out)
    else if (node.type !== 'style') textOf(node.props.children, out)
  }
  return out
}
function allNodes(node, out = []) {
  if (node == null || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const child of node) allNodes(child, out); return out }
  if (typeof node !== 'object') return out
  out.push(node)
  if (typeof node.type === 'function') allNodes(node.type(node.props), out)
  else allNodes(node.props.children, out)
  return out
}
function setup(config = {}) {
  const state = {
    offline: false,
    repair: { config: { officialFirst: true, aiEnabled: true, allowPrereleaseVersion: false, ...config }, active: null, jobs: [] },
  }
  const calls = { command: [], start: [], cancel: [], rollback: [] }
  const bridge = {
    subscribe: () => () => {}, getState: () => state,
    async command(body) { calls.command.push(body) },
    async startRepair(names, cfg) { calls.start.push({ names, cfg }) },
    async cancelRepair(jobId) { calls.cancel.push(jobId) },
    async rollbackRepair(jobId, name) { calls.rollback.push({ jobId, name }) },
  }
  const incompatible = {
    active: [
      { name: 'official-incompatible', repairEligible: false, issues: [] },
      { name: 'broken-plugin', version: '1.2.3', repairEligible: true, issues: [{ requirements: [{ requirement: 'engines.dsh', value: '>=9' }] }] },
    ],
    disabled: [
      { name: 'broken-plugin', version: '1.2.3', repairEligible: true, issues: [] },
      { name: 'stopped-eligible', version: '2.0.0', repairEligible: true, issues: [] },
      { name: 'stopped-not-repairable', repairEligible: false, issues: [] },
    ],
  }
  const updateState = { incompatible, scan: { phase: 'done' }, mode: 'parallel', batch: null, disable: null }
  const updater = { subscribe: () => () => {}, getState: () => updateState, isBusy: () => false }
  const uiStore = createRepairUiStore()
  const render = (extra = {}) => RepairPanel({ bridge, updateEngine: updater, managementEngine: { isBusy: () => false }, uiStore, ...extra })
  return { state, calls, uiStore, render }
}

test('repair UI offers three explicit strategies and maps saved configuration both ways', () => {
  assert.equal(repairStrategyOf({ officialFirst: true, aiEnabled: true }), 'official-first')
  assert.equal(repairStrategyOf({ officialFirst: false, aiEnabled: true }), 'ai-only')
  assert.equal(repairStrategyOf({ officialFirst: false, aiEnabled: false }), 'official-only')
  const page = setup().render({ always: true, showAdvanced: true })
  const choice = allNodes(page).find((node) => node.type === 'select')
  assert.equal(choice.props['aria-label'], '兼容调整处理方式')
  assert.deepEqual(choice.props.children.map((option) => option.props.value), ['official-first', 'ai-only', 'official-only'])
  const text = textOf(page).join(' ')
  assert.match(text, /因不兼容而停用的第三方插件也会列出/)
  assert.match(text, /可显式回退到修复前的原版本/)
  assert.match(text, /明确声明兼容的预发布版本/)
})

test('repair candidates include enabled and previously disabled eligible third-party plugins only', () => {
  const { render, uiStore: store } = setup()
  const candidates = repairCandidatesOf({ active: [], disabled: [] })
  assert.deepEqual(candidates, [])
  store.selectAll(['broken-plugin', 'stopped-eligible'])
  const page = render()
  const checkboxes = allNodes(page).filter((node) => node.type === 'input')
  assert.deepEqual(checkboxes.map((input) => input.props['aria-label']), [
    '选择 broken-plugin 进行兼容调整', '选择 stopped-eligible 进行兼容调整',
  ])
  assert.equal(checkboxes[0].props.checked, true)
  assert.match(textOf(page).join(' '), /stopped-eligible.*已停用，成功后请求启用/)
  assert.match(textOf(page).join(' '), /一键兼容调整 \(2\)/)
  store.selectNone()
})

test('the repair confirmation explains disabled targets and sends the chosen strategy', async () => {
  const { render, uiStore, calls } = setup({ officialFirst: false, aiEnabled: true })
  uiStore.selectAll(['stopped-eligible'])
  const page = render({ always: true })
  const start = allNodes(page).find((node) => node.type === 'button' && textOf(node).join('') === '一键兼容调整 (1)')
  assert.equal(start.props.disabled, false)
  confirmations.length = 0
  start.props.onClick()
  await flush()
  assert.equal(confirmations.length, 1)
  assert.match(confirmations[0], /直接调用当前 DSH 默认模型/)
  assert.match(confirmations[0], /跳过官方版本查询/)
  assert.match(confirmations[0], /1 个此前已被停用；成功后仍会重新启用并验证/)
  assert.match(confirmations[0], /成功后可手动回退/)
  assert.deepEqual(calls.start, [{ names: ['stopped-eligible'], cfg: { officialFirst: false, aiEnabled: true, allowPrereleaseVersion: false } }])
})

test('repair strategy control saves only the three compatibility settings', async () => {
  const { render, calls } = setup()
  const page = render({ always: true })
  const choice = allNodes(page).find((node) => node.type === 'select')
  choice.props.onChange({ target: { value: 'official-only' } })
  await flush()
  assert.deepEqual(calls.command, [{ command: 'repair.update', patch: { officialFirst: true, aiEnabled: false } }])
})

test('rollback is explicit per repaired plugin, excludes already rolled back jobs, and cancels without a request', async () => {
  const { render, calls, state } = setup()
  const job = {
    id: 'repair-1', finishedAt: 1000,
    items: [
      { name: 'repaired-plugin', version: '1.0.0', status: 'ai-repaired' },
      { name: 'already-rolled-back', version: '1.0.0', status: 'ai-repaired', rollbackStatus: 'rolled-back' },
      { name: 'official-plugin', version: '2.0.0', status: 'official-updated' },
    ],
  }
  state.repair.jobs = [job]
  const page = render({ always: true })
  const buttons = allNodes(page).filter((node) => node.type === 'button' && textOf(node).join('').startsWith('回退到修复前版本'))
  assert.equal(buttons.length, 1)
  assert.match(textOf(buttons[0]).join(''), /repaired-plugin/)
  confirmations.length = 0
  buttons[0].props.onClick()
  await flush()
  assert.equal(confirmations.length, 1)
  assert.match(confirmations[0], /先停用「repaired-plugin」/)
  assert.match(confirmations[0], /逐字节校验/)
  assert.match(confirmations[0], /保持停用/)
  assert.match(confirmations[0], /继续回退/)
  assert.deepEqual(calls.rollback, [{ jobId: 'repair-1', name: 'repaired-plugin' }])
  const originalConfirm = window.confirm
  window.confirm = () => false
  try {
    const next = render({ always: true })
    allNodes(next).find((node) => node.type === 'button' && textOf(node).join('').startsWith('回退到修复前版本')).props.onClick()
    await flush()
    assert.deepEqual(calls.rollback, [{ jobId: 'repair-1', name: 'repaired-plugin' }])
  } finally { window.confirm = originalConfirm }
})

test('AI compatibility section is collapsed by real details/summary and remembers its state separately', () => {
  const data = new Map()
  const storage = {
    getItem(key) { return data.get(key) ?? null },
    setItem(key, value) { data.set(key, String(value)) },
  }
  const foldStore = createFoldStore({
    storage,
    storageKey: WORKBENCH_FOLDS_STORAGE_KEY,
    defaultCollapsed: DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
  })
  const { render, state } = setup()
  state.repair.jobs = [{ id: 'repair-1', items: [{ name: 'repaired-plugin', status: 'ai-repaired' }] }]
  let page = render({ foldStore })
  const read = (tree) => {
    const details = allNodes(tree).find((node) => node.type === 'details')
    const summary = allNodes(tree).find((node) => node.type === 'summary')
    const section = allNodes(tree).find((node) => node.props?.['data-dshbo-ai-repair'] === 'panel')
    return { details, summary, section }
  }
  let view = read(page)
  assert.equal(view.details.props.open, true)
  assert.equal(view.section.props['data-dshbo-fold'], 'repair')
  assert.equal(view.section.props['data-dshbo-fold-open'], 'true')
  assert.equal(view.summary.props.title, '收起 AI 兼容调整')
  assert.match(textOf(view.summary).join(' '), /AI 兼容调整/)

  view.details.props.onToggle({ currentTarget: { open: false } })
  assert.equal(foldStore.isCollapsed('repair'), true)
  assert.deepEqual(
    JSON.parse(data.get('dsh-batch-operations:workbench-folds:v1')),
    [...DEFAULT_COLLAPSED_WORKBENCH_FOLDS, 'repair'],
  )
  page = render({ foldStore })
  view = read(page)
  assert.equal(view.details.props.open, false)
  assert.equal(view.section.props['data-dshbo-fold-open'], 'false')
  assert.equal(view.summary.props.title, '展开 AI 兼容调整')
  assert.match(textOf(page).join(' '), /回退到修复前版本/, 'hidden content remains in the collapsed section')

  const reopened = createFoldStore({
    storage,
    storageKey: WORKBENCH_FOLDS_STORAGE_KEY,
    defaultCollapsed: DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
  })
  page = render({ foldStore: reopened })
  assert.equal(read(page).details.props.open, false, 'the preference survives a new store instance for the same browser profile')
  read(page).details.props.onToggle({ currentTarget: { open: true } })
  assert.equal(reopened.isCollapsed('repair'), false)
  page = render({ foldStore: reopened })
  assert.equal(read(page).details.props.open, true)
})

test('a guide highlights the AI section by forcing it open without changing the saved fold preference', () => {
  const data = new Map()
  const foldStore = createFoldStore({
    storage: {
      getItem(key) { return data.get(key) ?? null },
      setItem(key, value) { data.set(key, String(value)) },
    },
    storageKey: WORKBENCH_FOLDS_STORAGE_KEY,
    defaultCollapsed: DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
  })
  foldStore.setCollapsed('repair', true)
  const { render } = setup()
  let page = render({ foldStore, forceOpen: true })
  const view = () => ({
    details: allNodes(page).find((node) => node.type === 'details'),
    summary: allNodes(page).find((node) => node.type === 'summary'),
  })
  assert.equal(view().details.props.open, true)
  assert.equal(foldStore.isCollapsed('repair'), true)
  let prevented = false
  view().summary.props.onClick({ preventDefault() { prevented = true } })
  assert.equal(prevented, true)
  view().details.props.onToggle({ currentTarget: { open: false } })
  assert.equal(foldStore.isCollapsed('repair'), true)
  assert.equal(view().details.props.open, true, 'guide stays open while it is active')

  page = render({ foldStore })
  assert.equal(view().details.props.open, false, 'leaving the guide restores the saved collapsed state')
  assert.equal(foldStore.isCollapsed('repair'), true)
})

import React from 'react'
import { createLegacyPlugin } from './legacy.js'
import { decideUpdate, parseSemver, bumpBetween } from '../shared/policy.mjs'
import { normalizeSmartGroups, validateSmartRule, evaluateSmartGroup, SMART_FIELDS } from '../shared/smart-groups.mjs'
import { RepairPanel, createRepairUiStore, repairStrategyOf, repairCandidatesOf } from './repair-ui.js'
import { RECYCLE_BIN_CSS, RecycleBinIndicator, RecycleBinPanel, TrashConfirmDialog } from './recycle-bin-ui.js'

const h = React.createElement
const { useEffect, useMemo, useRef, useState } = React
const API = '/api/dsh-batch-operations/'
const emptyUi = { config: { ui: {}, policy: { maxBump: 'major', overrides: {} }, smartGroups: [], preferences: {} }, history: [], cases: [], revision: 0 }

export function createBridge() {
  let state = { ...emptyUi, offline: false, loading: true }
  const listeners = new Set()
  const ownerId = `page-${Date.now()}-${Math.random().toString(36).slice(2)}`
  let queue = Promise.resolve()
  const publish = (next) => { state = next; for (const fn of listeners) { try { fn() } catch {} } }
  let repairTimer = null
  let lastRepairId = null
  let repairFinished = null
  function receive(next) {
    const activeId = next.repair?.active?.id || null
    const previous = lastRepairId
    publish({ ...next, loading: false, offline: false })
    lastRepairId = activeId
    const trashActive = next.trash?.records?.some((record) => ['restoring', 'deleting'].includes(record.status))
    if (activeId || trashActive) {
      if (!repairTimer) repairTimer = setInterval(() => { void load() }, 650)
    } else if (repairTimer) {
      clearInterval(repairTimer); repairTimer = null
      if (previous) { try { repairFinished?.(next) } catch {} }
    }
  }
  async function request(path, options = {}) {
    const response = await fetch(API + path, { credentials: 'same-origin', ...options, headers: { ...(options.body ? { 'content-type': 'application/json', 'x-dsh-batch-operations': '1' } : {}), ...(options.headers || {}) } })
    const body = await response.json().catch(() => ({}))
    if (!response.ok || !body.ok) { const error = new Error(body?.error?.message || `HTTP ${response.status}`); error.code = body?.error?.code; error.status = response.status; if (body.state) publish({ ...body.state, loading: false, offline: false }); throw error }
    return body
  }
  async function load() {
    try { const body = await request('state'); receive(body.value) } catch (error) { publish({ ...state, loading: false, offline: true, error: error.message }) }
  }
  function enqueue(task) {
    const result = queue.then(task, task)
    queue = result.then(() => undefined, () => undefined)
    return result
  }
  async function sendCommand(command) {
    if (state.offline) throw new Error('Host 状态服务不可用，暂不能保存操作记录')
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const body = await request('command', { method: 'POST', body: JSON.stringify({ ...command, expectedRevision: state.revision }) })
        receive(body.state)
        return body.result
      } catch (error) {
        if (error.status === 409 && attempt === 0 && error.code === 'conflict') continue
        throw error
      }
    }
  }
  function command(command) { return enqueue(() => sendCommand(command)) }
  return {
    ownerId, load, command, getState: () => state, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    // Queue the Host write directly. Calling command() from inside a queue
    // callback would wait on its own promise and deadlock every later command.
    setUi: (key, value) => { if (!key.startsWith('dsh-batch-operations:')) return; enqueue(() => sendCommand({ command: 'ui.set', key, value })).catch(() => load()) },
    async begin(kind, name, items) { return (await command({ command: 'operation.begin', kind, name, items, ownerId })).operationId },
    item(operationId, index, patch) { return command({ command: 'operation.item', operationId, ownerId, index, ...patch }) },
    heartbeat(operationId) { return command({ command: 'operation.heartbeat', operationId, ownerId }) },
    finish(operationId, patch) { return command({ command: 'operation.finish', operationId, ownerId, ...patch }) },
    async startRepair(names, config) { return enqueue(async () => { const body = await request('repair/start', { method: 'POST', body: JSON.stringify({ names, config, ownerId }) }); receive(body.state); return body }) },
    async cancelRepair(jobId) { return enqueue(async () => { const body = await request('repair/cancel', { method: 'POST', body: JSON.stringify({ jobId }) }); await load(); return body }) },
    async rollbackRepair(jobId, name) { return enqueue(async () => { const body = await request('repair/rollback', { method: 'POST', body: JSON.stringify({ jobId, name, ownerId }) }); receive(body.state); return body }) },
    async deleteBundle(name, version) {
      return enqueue(async () => {
        const body = await request('trash/delete', { method: 'POST', body: JSON.stringify({ name, expectedVersion: version || '', ownerId }) })
        receive(body.state)
        return { ok: true, value: body.value }
      })
    },
    async restoreTrash(id) { return enqueue(async () => { const body = await request('trash/restore', { method: 'POST', body: JSON.stringify({ id, ownerId }) }); receive(body.state); return body }) },
    async clearTrash(id) { return enqueue(async () => { const body = await request('trash/clear', { method: 'POST', body: JSON.stringify({ id }) }); receive(body.state); return body }) },
    setRepairFinished(fn) { repairFinished = fn },
  }
}
function mirrorStorage(base, bridge, source) {
  return {
    getItem: (key) => source(key),
    setItem: (key, value) => { base.setItem(key, value); bridge.setUi(key, String(value)) },
    removeItem: (key) => { base.removeItem(key); bridge.setUi(key, null) },
  }
}
function unwrap(answer) { if (!answer || typeof answer !== 'object' || typeof answer.ok !== 'boolean') return answer; if (answer.ok) return answer.value; throw new Error(String(answer.error?.message || answer.error || 'Host 返回失败')) }

function instrumentUpdateEngine(engine, bridge) {
  if (!engine || engine.__batchOpsInstrumented) return
  engine.__batchOpsInstrumented = true
  const original = engine.startBatch.bind(engine)
  engine.startBatch = async (...args) => {
    const promise = original(...args)
    const first = engine.getState().batch
    if (!first || !Array.isArray(first.items) || !first.items.length) return promise
    let operationId = null
    let previous = []
    let unsubscribe = () => {}
    try {
      operationId = await bridge.begin('update', `更新 ${first.items.length} 个插件`, first.items.map((item) => ({ name: item.name, before: item.from, after: item.to, action: 'update' })))
      const heartbeat = setInterval(() => { void bridge.heartbeat(operationId).catch(() => {}) }, 4 * 60_000)
      const sync = () => {
        const batch = engine.getState().batch
        if (!batch || !Array.isArray(batch.items)) return
        for (let index = 0; index < batch.items.length; index += 1) {
          const item = batch.items[index]
          const key = `${item.status}|${item.detail || ''}|${item.autoEnableStatus || ''}|${item.autoEnableDetail || ''}`
          if (previous[index] === key) continue
          previous[index] = key
          const map = { updating: 'running', updated: 'done', done: 'done', failed: 'failed', unknown: 'unknown', restart: 'needs-restart', cancelled: 'skipped', skipped: 'skipped', unprocessed: 'unknown' }
          let status = map[item.status]
          if (!status) continue
          const autoStatus = item.autoEnableStatus
          const autoPending = item.status === 'updated' && ['pending', 'enabling'].includes(autoStatus)
          const autoIssue = ['failed', 'overridden', 'cancelled'].includes(autoStatus)
          const autoUnknown = autoStatus === 'unknown'
          if (autoPending) status = 'running'
          else if (autoUnknown) status = 'unknown'
          else if (autoIssue) status = 'failed'
          else if (autoStatus === 'restart' && status === 'done') status = 'needs-restart'
          const parts = [item.detail, item.autoEnableDetail].filter(Boolean)
          void bridge.item(operationId, index, { status, error: parts.join('；') }).catch(() => {})
        }
      }
      unsubscribe = engine.subscribe(sync)
      sync()
      var stopHeartbeat = () => clearInterval(heartbeat)
    } catch {}
    const result = await promise
    unsubscribe()
    if (typeof stopHeartbeat === 'function') stopHeartbeat()
    if (operationId) {
      try {
        const items = result?.items || []
        const autoUnknown = items.some((item) => item.autoEnableStatus === 'unknown')
        const autoFailed = items.some((item) => ['failed', 'overridden', 'cancelled'].includes(item.autoEnableStatus))
        const failed = items.some((item) => ['failed', 'unknown'].includes(item.status))
          || autoFailed || autoUnknown
        const needsRestart = items.some((item) => item.status === 'restart' || item.autoEnableStatus === 'restart')
        const error = result?.phase === 'interrupted'
          ? '批量更新被中断，后续项目未处理'
          : autoUnknown
            ? '部分插件更新成功，但自动启用结果未知，未自动重试。'
            : autoFailed
              ? '部分插件更新成功，但自动启用未成功。'
              : ''
        await bridge.finish(operationId, {
          status: result?.phase === 'complete' ? (autoUnknown ? 'unknown' : failed ? 'partial' : 'completed') : 'unknown',
          needsRestart,
          error,
        })
      } catch {}
    }
    return result
  }
}

/** Journal the compatibility cleanup, whose report uses its own status names. */
function instrumentDisableIncompatible(engine, bridge) {
  if (!engine || engine.__batchOpsDisableInstrumented) return
  engine.__batchOpsDisableInstrumented = true
  const original = engine.disableIncompatible.bind(engine)
  engine.disableIncompatible = async (...args) => {
    const first = engine.getState().incompatible?.active || []
    if (!first.length || engine.isBusy() || engine.getState().scan?.phase !== 'done') return original(...args)
    const chosen = first.map((item) => ({ name: item.name, version: item.version }))
    let operationId = null
    let stopHeartbeat = () => {}
    let unsubscribe = () => {}
    let previous = []
    try {
      operationId = await bridge.begin('disable', `停用 ${chosen.length} 个不兼容插件`, chosen.map((item) => ({ name: item.name, before: item.version || '启用', after: '停用', action: 'disable' })))
      const heartbeat = setInterval(() => { void bridge.heartbeat(operationId).catch(() => {}) }, 4 * 60_000)
      stopHeartbeat = () => clearInterval(heartbeat)
      const sync = () => {
        const report = engine.getState().disable
        if (!report || !Array.isArray(report.items)) return
        for (let index = 0; index < report.items.length; index += 1) {
          const item = report.items[index]
          const key = `${item.status}|${item.detail || ''}`
          if (previous[index] === key) continue
          previous[index] = key
          const map = { disabling: 'running', disabled: 'done', restart: 'needs-restart', failed: 'failed', skipped: 'skipped', unknown: 'unknown', unprocessed: 'unknown', pending: 'pending' }
          if (map[item.status]) void bridge.item(operationId, index, { status: map[item.status], error: item.detail || '' }).catch(() => {})
        }
      }
      unsubscribe = engine.subscribe(sync)
      sync()
    } catch {}
    const report = await original(...args)
    unsubscribe(); stopHeartbeat()
    if (operationId) {
      try {
        const items = report?.items || []
        const unknown = report?.phase !== 'complete' || items.some((item) => ['unknown', 'unprocessed'].includes(item.status))
        const bad = items.some((item) => item.status === 'failed')
        const needsRestart = items.some((item) => item.status === 'restart')
        await bridge.finish(operationId, { status: unknown ? 'unknown' : bad ? 'partial' : 'completed', needsRestart, error: report?.stopReason || (unknown ? '停用流程被中断，后续项未处理' : bad ? '部分不兼容插件停用失败' : '') })
      } catch {}
    }
    return report
  }
}

/** Keep the durable operation ledger in step with the serial batch manager. */
function instrumentManagementEngine(engine, bridge) {
  if (!engine || engine.__batchOpsJournaled) return
  engine.__batchOpsJournaled = true
  const startAction = engine.startAction.bind(engine)
  const confirmDelete = engine.confirmDelete.bind(engine)
  let starting = false
  async function journal(kind, chosen, scopeName, run) {
    let id = null
    let stopHeartbeat = () => {}
    let unsubscribe = () => {}
    let previous = []
    try {
      id = await bridge.begin(kind, scopeName, chosen.map((bundle) => ({ name: bundle.name, before: kind === 'delete' ? String(bundle.version || '') : String(Boolean(bundle.enabled)), after: kind === 'delete' ? '已删除' : String(kind === 'enable'), action: kind })))
      const heartbeat = setInterval(() => { void bridge.heartbeat(id).catch(() => {}) }, 4 * 60_000)
      stopHeartbeat = () => clearInterval(heartbeat)
      const sync = () => {
        const report = engine.getState().report
        if (!report || !Array.isArray(report.items) || report.action !== kind) return
        for (let index = 0; index < report.items.length; index += 1) {
          const item = report.items[index]
          const key = `${item.status}|${item.detail || ''}`
          if (previous[index] === key) continue
          previous[index] = key
          const map = { working: 'running', done: 'done', unchanged: 'skipped', failed: 'failed', cancelled: 'failed', overridden: 'failed', unknown: 'unknown', restart: 'needs-restart', unprocessed: 'unknown', pending: 'pending', skipped: 'skipped' }
          if (map[item.status]) void bridge.item(id, index, { status: map[item.status], error: item.detail || '' }).catch(() => {})
        }
      }
      unsubscribe = engine.subscribe(sync)
      sync()
    } catch {}
    const report = await run()
    unsubscribe(); stopHeartbeat()
    if (id) {
      try {
        const items = report?.items || []
        if (!report) {
          await bridge.finish(id, { status: 'cancelled', needsRestart: false, error: '操作未进入执行阶段或删除前复核发生变化，请查看确认状态；未发送本次未确认的请求。' })
          return report
        }
        const bad = items.some((item) => ['failed', 'unknown', 'unprocessed'].includes(item.status))
        const unknown = report?.phase === 'interrupted' || items.some((item) => item.status === 'unknown') || report?.phase === 'cancelled'
        const status = unknown ? 'unknown' : report?.phase === 'complete' ? (bad ? 'partial' : 'completed') : 'unknown'
        await bridge.finish(id, { status, needsRestart: items.some((item) => item.status === 'restart'), error: report?.stopReason || (unknown ? '操作结果未知或被中断，未自动重试。' : bad ? '部分项目失败。' : '') })
      } catch {}
    }
    return report
  }
  engine.startAction = (action, scope = null) => {
    if (starting) return null
    if (engine.isBusy() || engine.getState().phase !== 'ready' || !['enable', 'disable'].includes(action)) return startAction(action, scope)
    const chosen = engine.eligibleSelected(action, scope)
    if (!chosen.length) return startAction(action, scope)
    starting = true
    return journal(action, chosen, action === 'enable' ? `启用 ${chosen.length} 个插件` : `停用 ${chosen.length} 个插件`, () => startAction(action, scope)).finally(() => { starting = false })
  }
  const startBundleToggle = typeof engine.startBundleToggle === 'function' ? engine.startBundleToggle.bind(engine) : null
  if (startBundleToggle) {
    engine.startBundleToggle = (name) => {
      if (starting || engine.isBusy() || engine.getState().phase !== 'ready') return null
      const bundle = engine.getState().bundles.find((entry) => entry.name === name)
      if (!bundle) return null
      const kind = bundle.enabled ? 'disable' : 'enable'
      const eligibility = legacyTemplate.__testing.bundleEligibility(bundle)
      if (kind === 'enable' ? !eligibility.canEnable : !eligibility.canDisable) return null
      starting = true
      return journal(kind, [bundle], kind === 'enable' ? '启用 1 个插件' : '停用 1 个插件', () => startBundleToggle(name)).finally(() => { starting = false })
    }
  }
  engine.confirmDelete = async () => {
    if (starting) return null
    if (engine.isBusy() || engine.getState().confirmDelete?.phase !== 'ready') return confirmDelete()
    const dialog = engine.getState().confirmDelete
    const chosen = (dialog.targets || []).map((target) => ({ ...target, enabled: true, version: target.version }))
    // Delete is sent only after its own confirmation dialog accepted; journal the confirmed transaction around the manager call.
    starting = true
    try {
      return await journal('delete', chosen, `删除 ${chosen.length} 个插件`, () => confirmDelete())
    } finally {
      starting = false
    }
  }
}

const NOOP_FOLD_STATE = { collapsed: new Set() }
const NOOP_FOLD_STORE = { subscribe: () => () => {}, getState: () => NOOP_FOLD_STATE }
function Hub({ bridge, updateEngine, managementEngine, policyDecisions, onShowTab, foldStore = null, guideSection = null, repairUi = null }) {
  const snapshot = React.useSyncExternalStore(bridge.subscribe, bridge.getState, bridge.getState)
  const activeFoldStore = foldStore || NOOP_FOLD_STORE
  const folded = React.useSyncExternalStore(activeFoldStore.subscribe, activeFoldStore.getState, activeFoldStore.getState)
  const [message, setMessage] = useState('')
  const [ruleField, setRuleField] = useState('update')
  const [ruleValue, setRuleValue] = useState('available')
  const [groupName, setGroupName] = useState('')
  const [fileName, setFileName] = useState('')
  const [importFile, setImportFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [overrideTarget, setOverrideTarget] = useState('')
  const [overrideMode, setOverrideMode] = useState('inherit')
  const [overrideExcluded, setOverrideExcluded] = useState('')
  const [workflowPreview, setWorkflowPreview] = useState(null)
  const [workflowResult, setWorkflowResult] = useState('')
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyStatus, setHistoryStatus] = useState('all')
  const scan = updateEngine.getState().scan
  const updateCandidates = updateEngine.getState().candidates || []
  const bundles = managementEngine?.getState?.().bundles || []
  const policy = snapshot.config.policy || { maxBump: 'major', overrides: {} }
  const smartGroups = normalizeSmartGroups(snapshot.config.smartGroups)
  async function run(task, ok = '已保存') { setBusy(true); setMessage(''); try { const value = await task(); setMessage(ok); return value } catch (error) { setMessage(`失败：${error.message}`) } finally { setBusy(false) } }
  async function savePolicy(patch) { await run(async () => { await bridge.command({ command: 'config.merge', patch: { policy: patch } }); if (!updateEngine.isBusy() && !managementEngine.isBusy()) await updateEngine.scan() }, '更新策略已保存并重新检查候选') }
  async function saveGroups(next) { await run(() => bridge.command({ command: 'config.merge', patch: { smartGroups: next } }), '智能组已保存') }
  function addSmartGroup() {
    const value = ruleField === 'enabled' || ruleField === 'error' ? ruleValue === 'true' : ruleValue
    const rule = { match: 'all', conditions: [{ field: ruleField, value }] }
    const invalid = validateSmartRule(rule)
    if (invalid) return setMessage(invalid)
    if (!groupName.trim()) return setMessage('请输入智能组名称')
    const group = { id: `smart-${Date.now()}`, name: groupName.trim(), description: '', kind: 'smart', rule, color: 'blue', order: smartGroups.length, createdAt: Date.now(), updatedAt: Date.now() }
    void saveGroups([...smartGroups, group]).then(() => setGroupName(''))
  }
  async function exportConfig() {
    const data = { formatVersion: 1, exportedAt: new Date().toISOString(), config: snapshot.config }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `dsh-batch-operations-${new Date().toISOString().slice(0, 10)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); setMessage('配置备份已导出（不包含历史）')
  }
  async function previewImport() {
    if (!importFile) return setMessage('请选择 JSON 备份文件')
    await run(async () => {
      const raw = JSON.parse(await importFile.text())
      const response = await fetch(API + 'import-preview', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-dsh-batch-operations': '1' }, body: JSON.stringify(raw) })
      const body = await response.json(); if (!body.ok) throw new Error(body?.error?.message || '预览失败')
      setPreview(body.value)
    }, '导入预览已生成')
  }
  async function commitImport() {
    if (!preview) return
    if (!window.confirm(`将覆盖策略、智能组和页面偏好。历史与问题记录保留。摘要 ${preview.digest}。确认导入？`)) return
    await run(async () => { await bridge.command({ command: 'import.commit', token: preview.token }); setPreview(null); setMessage('导入成功，请刷新页面使旧版分组与设置全部生效') }, '导入成功')
  }
  async function saveOverride(remove = false) {
    if (!overrideTarget) return setMessage('请先选择要设置策略的插件')
    const overrides = { ...(policy.overrides || {}) }
    if (remove) delete overrides[overrideTarget]
    else overrides[overrideTarget] = { mode: overrideMode, excludedVersions: overrideExcluded.split(/[\s,，]+/).map((v) => v.trim()).filter(Boolean), updatedAt: Date.now() }
    await savePolicy({ ...policy, overrides })
  }
  function previewWorkflow() {
    if (busy || updateEngine.isBusy() || managementEngine.isBusy()) return setMessage('有操作正在进行，请完成后再预览维护流程')
    const state = updateEngine.getState()
    if (state.scan?.phase !== 'done') return setMessage('请先完成插件状态检查，再预览维护流程')
    const active = (state.incompatible?.active || []).map((item) => item.name)
    const updates = state.candidates.filter((candidate) => state.selected.has(candidate.name)).map((candidate) => ({ name: candidate.name, from: candidate.current, to: candidate.target }))
    const protectedIncompatible = (state.incompatible?.protected || []).map((item) => item.name)
    setWorkflowResult('')
    setWorkflowPreview({ active, updates, protectedIncompatible, createdAt: Date.now() })
    return setMessage('维护流程预览已生成；只有点击“确认执行维护流程”后才会停用或更新')
  }
  async function executeWorkflow() {
    const plan = workflowPreview
    if (!plan || busy) return
    if (updateEngine.isBusy() || managementEngine.isBusy()) return setMessage('有操作正在进行，已取消本次维护流程预览')
    if (!window.confirm(`将先停用 ${plan.active.length} 个不兼容插件，再更新 ${plan.updates.length} 个已勾选插件。不会删除插件，也不会自动重启 DSH。继续？`)) return
    setBusy(true); setWorkflowPreview(null); setWorkflowResult('')
    const steps = []
    try {
      if (plan.active.length) {
        const disabled = await updateEngine.disableIncompatible()
        if (!disabled || disabled.phase !== 'complete') { const result = `维护流程已停止：不兼容插件停用阶段未正常完成（${disabled?.phase || '无结果'}）。未继续更新插件。`; setWorkflowResult(result); setMessage(result); return }
        steps.push(`不兼容停用 ${disabled.items.length} 项：${disabled.items.filter((item) => ['disabled', 'restart'].includes(item.status)).length} 项已接受，${disabled.items.filter((item) => ['failed', 'unknown', 'unprocessed'].includes(item.status)).length} 项需查看报告`)
      } else steps.push('无不兼容插件需要停用')
      if (plan.updates.length) {
        const updated = await updateEngine.startBatch()
        const items = updated?.items || []
        const bad = items.filter((item) => ['failed', 'unknown', 'unprocessed', 'approval', 'manual', 'restored'].includes(item.status)).length
        steps.push(`更新阶段处理 ${items.length} 项：${bad} 项需查看报告或跟进`)
        if (updated?.phase !== 'complete') steps.push('更新阶段被中断；未自动重试后续请求')
      } else steps.push('没有勾选的更新候选')
      const protectedText = plan.protectedIncompatible.length ? `；受保护的不兼容插件未自动停用：${plan.protectedIncompatible.join('、')}` : ''
      const result = `${steps.join('；')}${protectedText}。流程不会自动重启 DSH；需要重启的项目已保留在问题收件箱。`
      setWorkflowResult(result); setMessage('维护流程结束')
    } catch (error) { const result = `维护流程中断：${error.message}。不会自动重试，请查看运行历史和问题收件箱。`; setWorkflowResult(result); setMessage(result) }
    finally { setBusy(false) }
  }
  async function undo(operation) {
    const reversible = operation.items?.filter((item) => ['enable', 'disable'].includes(item.action) && item.status === 'done' && item.before && item.after && item.before !== item.after)
    if (!reversible?.length) return setMessage('该操作没有可自动撤销的启用/停用项；插件版本更新或删除需要手动处理')
    if (updateEngine.isBusy() || managementEngine.isBusy()) return setMessage('有操作正在进行，请完成后再撤销')
    setBusy(true); let id
    try {
      await managementEngine.refresh()
      if (managementEngine.getState().phase !== 'ready') throw new Error('无法重新核对插件列表，取消撤销')
      const fresh = new Map(managementEngine.getState().bundles.map((bundle) => [bundle.name, bundle]))
      const plan = reversible.map((item) => {
        const desired = item.before === 'true'
        const bundle = fresh.get(item.name)
        const eligibility = bundle ? legacyTemplate.__testing.bundleEligibility(bundle) : null
        const allowed = Boolean(bundle && eligibility && (desired ? eligibility.canEnable : eligibility.canDisable))
        return { name: item.name, desired, bundle, allowed, reason: !bundle ? '插件已不在当前列表' : !eligibility ? '无法复核资格' : desired ? '当前不可启用（受保护、缺失、有错误或状态未满足）' : '当前不可停用（受保护或状态未满足）' }
      })
      const actionable = plan.filter((item) => item.allowed)
      if (!actionable.length) { setMessage('当前没有满足条件、仍可安全撤销的项目'); return }
      if (!window.confirm(`已复核当前状态。将反向处理 ${actionable.length} 项，其余不可操作项只记入历史跳过。继续？`)) return
      id = await bridge.begin('undo', `撤销：${operation.name}`, plan.map((item) => ({ name: item.name, before: String(Boolean(item.bundle?.enabled)), after: String(item.desired), action: item.desired ? 'enable' : 'disable' })))
      let stopped = false
      const outcomes = []
      const record = async (index, patch) => { outcomes.push(patch.status); await bridge.item(id, index, patch) }
      for (let index = 0; index < plan.length; index += 1) {
        const item = plan[index]
        if (!item.allowed) { await record(index, { status: 'skipped', error: item.reason }); continue }
        if (stopped) { await record(index, { status: 'unknown', error: '前一项结果未知，已停止发送后续撤销' }); continue }
        if (item.bundle.enabled === item.desired) { await record(index, { status: 'skipped', error: '当前已是目标状态，无需调用 Host' }); continue }
        await record(index, { status: 'running' })
        try {
          const result = await bridgeManagerCall(bridge, item.name, item.desired)
          const application = result?.application
          if (application === 'applied' && result?.error == null) {
            await record(index, { status: result.changed === false ? 'skipped' : 'done' })
          } else if (application === 'restart-required' && result?.error == null) {
            await record(index, { status: 'needs-restart' })
          } else if (['failed', 'cancelled', 'overridden'].includes(application)) {
            await record(index, { status: 'failed', error: String(result?.error?.message || result?.error || application) })
          } else {
            stopped = true
            await record(index, { status: 'unknown', error: 'Host 返回了无法确认的撤销结果' })
          }
        } catch (error) { stopped = true; await record(index, { status: 'unknown', error: error.message }) }
      }
      const hasUnknown = outcomes.includes('unknown')
      const hasFailed = outcomes.includes('failed')
      await bridge.finish(id, { status: hasUnknown ? 'unknown' : hasFailed ? 'partial' : 'completed', needsRestart: outcomes.includes('needs-restart'), error: hasUnknown ? '撤销被中断或结果未知，未自动重试。' : hasFailed ? '部分撤销项被 Host 拒绝，其余已按安全规则处理。' : '' })
      await managementEngine.refresh()
      setMessage('撤销结果已记入历史；版本更新与删除仍需手动处理')
    } catch (error) { setMessage(`失败：${error.message}`); if (id) await bridge.finish(id, { status: 'unknown', error: error.message }).catch(() => {}) }
    setBusy(false)
  }
  useEffect(() => { if (!bridge.getState().loading) bridge.load() }, [])
  const candidates = updateCandidates.map((b) => b.name || b.title).filter(Boolean)
  const scanComplete = scan?.phase === 'done'
  const skippedNames = (scan?.skipped || []).map((item) => item.name)
  const policyBlocked = skippedNames.filter((name) => { const decision = policyDecisions.get(name); return Boolean(decision && (decision.policyBlocked || decision.reason === 'locked')) })
  const scanFailures = (scan?.failures || []).map((item) => item.name)
  const impact = updateCandidates.reduce((counts, candidate) => { const bump = bumpBetween(parseSemver(String(candidate.current)), parseSemver(String(candidate.target))); if (counts[bump] !== undefined) counts[bump] += 1; return counts }, { major: 0, minor: 0, patch: 0 })
  const overrideEntries = Object.entries(policy.overrides || {})
  const visibleHistory = snapshot.history.filter((operation) => {
    if (historyStatus !== 'all' && operation.status !== historyStatus) return false
    const query = historyQuery.trim().toLowerCase()
    if (!query) return true
    const haystack = [operation.name, operation.kind, operation.status, operation.error, ...(operation.items || []).map((item) => `${item.name} ${item.status} ${item.error || ''}`)].join(' ').toLowerCase()
    return query.split(/\s+/).every((token) => haystack.includes(token))
  })
  const style = { margin: '8px auto 0', maxWidth: 1040, fontSize: 13 }
  const button = { padding: '6px 10px', borderRadius: 7, border: '1px solid rgba(0,0,0,.15)', background: 'transparent', cursor: 'pointer', margin: '2px' }
  function foldProps(id, initiallyOpen = false) {
    if (!foldStore) return { 'data-dshbo-fold': id, open: initiallyOpen }
    return {
      'data-dshbo-fold': id,
      open: guideSection === id || !folded.collapsed.has(id),
      onToggle: (event) => {
        if (guideSection === id) return
        foldStore.setCollapsed(id, !event.currentTarget.open)
      },
    }
  }
  return h('section', { style, 'aria-label': '批量操作高级中心' },
    h('h3', { style: { margin: '0 0 4px', fontSize: 18 } }, '策略与安全工作台'),
    h('p', { style: { opacity: .72, margin: '0 0 8px' } }, `Host 持久化修订 ${snapshot.revision}${snapshot.offline ? ' · 离线（仅旧版本地功能可用）' : ''} · 启动 #${snapshot.bootCount || 1}`),
    message ? h('div', { role: 'status', style: { padding: '7px 10px', background: 'rgba(36,123,191,.1)', borderRadius: 7, marginBottom: 8 } }, message) : null,
    repairUi ? h(RepairPanel, { bridge, updateEngine, managementEngine, uiStore: repairUi, always: true, showAdvanced: true, foldStore, forceOpen: guideSection === 'repair' }) : null,
    h('details', foldProps('policy', true), h('summary', { style: { cursor: 'pointer', fontWeight: 600 }, 'data-dshbo-guide': 'workbench-policy' }, '更新策略'),
      h('div', { style: { padding: '8px 0' } }, '自动选择的最高跨度为：', ['major', 'minor', 'patch'].map((mode) => h('button', { key: mode, style: { ...button, fontWeight: policy.maxBump === mode ? 700 : 400 }, disabled: busy, onClick: () => savePolicy({ ...policy, maxBump: mode }) }, mode === 'major' ? '重大/全部' : mode === 'minor' ? '次版本及补丁' : '仅补丁'))),
      h('p', { style: { opacity: .7, margin: '4px 0' } }, '默认 major。major 不跳过破坏性大版本；minor 仅在同主版本内；patch 仅补丁。预发布与不兼容版本始终跳过，策略限制的候选不会自动安装。'),
      scanComplete ? h('p', null, `本次检查选出的更新候选：重大 ${impact.major}，次版本 ${impact.minor}，补丁 ${impact.patch}；被策略限制 ${policyBlocked.length}。${policyBlocked.length ? `（${policyBlocked.slice(0, 8).join('、')}${policyBlocked.length > 8 ? '…' : ''}）` : ''}`) : null,
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', padding: '8px 0' } },
        h('select', { 'aria-label': '单项策略插件', value: overrideTarget, disabled: busy, onChange: (e) => setOverrideTarget(e.target.value), style: button },
          h('option', { value: '' }, '选择单个插件…'), bundles.map((bundle) => h('option', { key: bundle.name, value: bundle.name }, bundle.name))),
        h('select', { 'aria-label': '单项策略模式', value: overrideMode, disabled: busy || !overrideTarget, onChange: (e) => setOverrideMode(e.target.value), style: button }, ['inherit', 'major', 'minor', 'patch', 'locked'].map((mode) => h('option', { key: mode, value: mode }, { inherit: '继承全局', major: '允许全部稳定版', minor: '仅同主版本', patch: '仅补丁', locked: '锁定不更新' }[mode]))),
        h('input', { 'aria-label': '排除指定版本', value: overrideExcluded, disabled: busy || !overrideTarget, placeholder: '排除版本，用逗号分隔', onChange: (e) => setOverrideExcluded(e.target.value), style: { ...button, cursor: 'text', minWidth: 170 } }),
        h('button', { style: button, disabled: busy || !overrideTarget, onClick: () => saveOverride(false) }, '保存单项策略'),
        policy.overrides?.[overrideTarget] ? h('button', { style: button, disabled: busy, onClick: () => saveOverride(true) }, '移除该覆盖') : null
      ),
      overrideEntries.length ? h('div', { style: { paddingBottom: 6 } }, overrideEntries.map(([name, item]) => h('div', { key: name, style: { padding: '3px 0' } }, h('code', null, `${name} → ${item.mode}${item.excludedVersions?.length ? `；排除 ${item.excludedVersions.join(', ')}` : ''}`)))) : null
    ),
    h('details', foldProps('workflow', true), h('summary', { style: { cursor: 'pointer', fontWeight: 600 }, 'data-dshbo-guide': 'workbench-workflow' }, '安全维护流程'),
      h('p', { style: { margin: '8px 0 4px' } }, '先检查候选，再依次执行：停用已确认的不兼容插件 → 更新已勾选且通过策略的候选 → 汇总重启提示。不会删除插件，不会自动批准构建脚本，也不会自动重启。'),
      h('button', { style: button, disabled: busy, onClick: previewWorkflow }, '预览维护流程'),
      workflowPreview ? h('div', { role: 'region', 'aria-label': '维护流程预览', style: { border: '1px solid rgba(0,0,0,.12)', borderRadius: 8, padding: 9, marginTop: 8 } },
        h('strong', null, '等待确认'),
        h('ol', null,
          h('li', null, workflowPreview.active.length ? `停用不兼容插件（${workflowPreview.active.length}）：${workflowPreview.active.slice(0, 10).join('、')}${workflowPreview.active.length > 10 ? '…' : ''}` : '停用不兼容插件：无需处理'),
          h('li', null, workflowPreview.updates.length ? `更新已勾选候选（${workflowPreview.updates.length}）：${workflowPreview.updates.slice(0, 10).map((item) => `${item.name} ${item.from} → ${item.to}`).join('；')}${workflowPreview.updates.length > 10 ? '…' : ''}` : '更新已勾选候选：无'),
          h('li', null, '汇总需重启或需人工跟进的项，不自动重启')
        ),
        workflowPreview.protectedIncompatible.length ? h('p', null, `受保护、不会自动停用：${workflowPreview.protectedIncompatible.join('、')}`) : null,
        h('button', { style: { ...button, fontWeight: 700 }, disabled: busy, onClick: executeWorkflow }, '确认执行维护流程'),
        h('button', { style: button, disabled: busy, onClick: () => { setWorkflowPreview(null); setMessage('已取消预览，未发送停用或更新请求') } }, '取消预览')
      ) : null,
      workflowResult ? h('p', { role: 'status' }, workflowResult) : null
    ),
    h('details', foldProps('smart', true), h('summary', { style: { cursor: 'pointer', fontWeight: 600 }, 'data-dshbo-guide': 'workbench-smart' }, '智能组'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, padding: '8px 0' } },
        h('input', { 'aria-label': '智能组名称', placeholder: '智能组名称', value: groupName, maxLength: 40, onChange: (e) => setGroupName(e.target.value), style: { ...button, cursor: 'text' } }),
        h('select', { 'aria-label': '规则字段', value: ruleField, onChange: (e) => { const f = e.target.value; setRuleField(f); setRuleValue(f === 'name' || f === 'group' ? '' : f === 'update' ? 'available' : f === 'compatibility' ? 'incompatible' : 'true') }, style: button }, Object.keys(SMART_FIELDS).map((f) => h('option', { key: f, value: f }, { enabled: '启用', update: '更新状态', compatibility: '兼容性', error: '运行错误', name: '名称', group: '手动组' }[f]))),
        ruleField === 'update' || ruleField === 'compatibility' ? h('select', { 'aria-label': '规则值', value: ruleValue, onChange: (e) => setRuleValue(e.target.value), style: button }, (ruleField === 'update' ? ['available', 'policy-blocked', 'none', 'error', 'unknown'] : ['incompatible', 'compatible', 'unknown']).map((v) => h('option', { key: v, value: v }, v))) : ruleField === 'enabled' || ruleField === 'error' ? h('select', { 'aria-label': '规则值', value: ruleValue, onChange: (e) => setRuleValue(e.target.value), style: button }, ['true', 'false'].map((v) => h('option', { key: v, value: v }, v === 'true' ? '是' : '否'))) : h('input', { 'aria-label': '规则值', value: ruleValue, placeholder: ruleField === 'group' ? '手动组名称' : '包含文字', onChange: (e) => setRuleValue(e.target.value), style: { ...button, cursor: 'text' } }),
        h('button', { style: button, disabled: busy, onClick: addSmartGroup }, '新增智能组')
      ),
      smartGroups.length === 0 ? h('p', { style: { opacity: .72 } }, '暂无智能组。条件为“全部满足”；未知扫描结果不会当作无更新。') : smartGroups.map((group) => {
        const matched = evaluateSmartGroup(group, bundles, { scanComplete, candidates, blocked: policyBlocked, failures: scanFailures, skipped: skippedNames, manualGroupIdsFor: (name) => new Set((managementEngine.getState().customGroups || []).filter((manual) => (manual.members || []).includes(name)).map((manual) => manual.id)) })
        return h('div', { key: group.id, style: { padding: '6px 0', borderTop: '1px solid rgba(0,0,0,.07)' } },
          h('strong', null, `${group.name}（${matched.length}） `), h('code', null, group.rule.conditions.map((c) => `${c.field}=${c.value}`).join(' 且 ')),
          h('div', null, matched.slice(0, 30).map((b) => h('span', { key: b.name, style: { ...button, display: 'inline-block', cursor: 'default' } }, b.name))),
          h('div', null, matched.length ? h('button', { style: button, disabled: busy, onClick: () => { navigateManager(managementEngine, matched.map((b) => b.name)); onShowTab?.('manage') } }, '把匹配项带入批量管理（选中后切换至批量管理）') : null,
            h('button', { style: button, disabled: busy, onClick: () => saveGroups(smartGroups.filter((g) => g.id !== group.id)) }, '删除规则'))
        )
      })
    ),
    h('details', foldProps('history'), h('summary', { style: { cursor: 'pointer', fontWeight: 600 }, 'data-dshbo-guide': 'workbench-history' }, `运行控制与历史（${snapshot.history.length}）`),
      h('div', { style: { padding: '8px 0' } }, h('button', { style: button, disabled: !updateEngine.isBusy(), onClick: () => updateEngine.cancelScan?.() }, '停止更新检查'), ' 停止只阻止尚未发出的查询，不会取消已开始的更新。'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', padding: '4px 0 8px' } },
        h('input', { type: 'search', 'aria-label': '搜索运行历史', placeholder: '搜索插件、状态或错误', value: historyQuery, onChange: (e) => setHistoryQuery(e.target.value), style: { ...button, cursor: 'text', minWidth: 190 } }),
        h('select', { 'aria-label': '按历史状态筛选', value: historyStatus, onChange: (e) => setHistoryStatus(e.target.value), style: button }, [['all', '全部状态'], ['completed', '已完成'], ['partial', '部分完成'], ['unknown', '结果未知'], ['failed', '失败'], ['cancelled', '已取消']].map(([value, label]) => h('option', { key: value, value }, label))),
        h('button', { style: button, disabled: busy, onClick: () => {
          const data = { formatVersion: 1, exportedAt: new Date().toISOString(), revision: snapshot.revision, diagnostics: { history: snapshot.history, cases: snapshot.cases, scan: { phase: scan?.phase, skipped: scan?.skipped, failures: scan?.failures }, policyMaxBump: policy.maxBump } }
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const link = document.createElement('a')
          link.href = url; link.download = `dsh-batch-operations-diagnostics-${new Date().toISOString().slice(0, 10)}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
        } }, '导出诊断 JSON')
      ),
      snapshot.history.length === 0 ? h('p', { style: { opacity: .72 } }, '暂无记录。旧版批量更新会自动记入 Host 历史。') : visibleHistory.length === 0 ? h('p', { style: { opacity: .72 } }, '没有符合筛选条件的记录。') : visibleHistory.map((op) => h('div', { key: op.id, style: { padding: '7px 0', borderTop: '1px solid rgba(0,0,0,.07)' } },
        h('strong', null, `${op.name || op.kind} · ${op.status} `), h('small', null, new Date(op.startedAt).toLocaleString()),
        h('div', null, op.items?.map((i) => h('span', { key: i.name, style: { ...button, display: 'inline-block', cursor: 'default', opacity: i.status === 'done' ? 1 : .75 } }, `${i.name}: ${i.status}`))),
        ['enable', 'disable'].includes(op.kind) ? h('button', { style: button, disabled: busy, onClick: () => undo(op) }, '安全撤销可逆项') : null
      ))
    ),
    h('details', foldProps('inbox'), h('summary', { style: { cursor: 'pointer', fontWeight: 600 }, 'data-dshbo-guide': 'workbench-inbox' }, `重启恢复与问题收件箱（${snapshot.cases.filter((c) => c.status === 'open').length} 待处理）`),
      snapshot.cases.length === 0 ? h('p', { style: { opacity: .72 } }, '暂无问题记录。失败、未知和需要重启的操作会保留在这里。') : snapshot.cases.map((item) => h('div', { key: item.id, style: { padding: '7px 0', borderTop: '1px solid rgba(0,0,0,.07)' } },
        h('strong', null, `${item.title || item.kind} · ${item.status}`), item.needsRestart ? ' · 需要重启' : '',
        h('div', { style: { opacity: .8 } }, (item.error || '') + ' ' + (item.items || []).map((i) => `${i.name}: ${i.error || i.status}`).join('；')),
        item.status === 'open' ? h('span', null,
          h('button', { style: button, onClick: () => run(() => bridge.command({ command: 'case.resolve', caseId: item.id, status: 'resolved', note: '用户核对后关闭' })) }, '已核对并关闭'),
          h('button', { style: button, onClick: () => run(() => bridge.command({ command: 'case.resolve', caseId: item.id, status: 'dismissed', note: '用户忽略' })) }, '忽略')
        ) : null
      ))
    ),
    h('details', foldProps('backup'), h('summary', { style: { cursor: 'pointer', fontWeight: 600 }, 'data-dshbo-guide': 'workbench-backup' }, '配置备份、迁移与导入'),
      h('p', { style: { margin: '8px 0' } }, '导出会包含策略、智能组和页面偏好，不包含插件代码、安装包、凭据或历史。导入前显示摘要并要求确认；旧版数据已自动保留。'),
      h('button', { style: button, disabled: busy || snapshot.offline, onClick: exportConfig }, '导出配置 JSON'),
      h('div', { style: { marginTop: 8 } }, h('input', { type: 'file', accept: '.json,application/json', 'aria-label': '选择配置备份', onChange: (e) => { setImportFile(e.target.files?.[0] || null); setPreview(null) } }),
        h('button', { style: button, disabled: busy || !importFile, onClick: previewImport }, '预览导入'),
        preview ? h('button', { style: button, disabled: busy, onClick: commitImport }, `确认导入 ${preview.digest}`) : null,
        preview ? h('div', null, `将导入：${preview.summary.groups} 个智能组，${preview.summary.overrides} 个覆盖策略，${preview.summary.uiEntries} 项旧版页面设置。`) : null
      )
    )
  )
}

async function bridgeManagerCall(bridge, name, enabled) {
  const fn = bridge.managerCall
  if (!fn) throw new Error('插件管理器尚未就绪')
  return fn(name, enabled)
}
function navigateManager(engine, names) {
  const state = engine.getState()
  if (state.detailName) engine.closeDetail?.()
  engine.setManageView?.('list')
  for (const name of names) { try { if (!state.selected?.has(name)) engine.toggle(name) } catch {} }
}

const legacyTemplate = createLegacyPlugin(require)
export const __testing = { ...legacyTemplate.__testing, Hub, RepairPanel, createRepairUiStore, repairStrategyOf, repairCandidatesOf, createBridge, instrumentUpdateEngine, instrumentDisableIncompatible, instrumentManagementEngine, RecycleBinPanel, RecycleBinIndicator, TrashConfirmDialog, RECYCLE_BIN_CSS }
export function apply(ctx) {
  const base = legacyTemplate
  const bridge = createBridge()
  const realStorage = window.localStorage || { length: 0, getItem: () => null, setItem() {}, removeItem() {} }
  const prefixed = []
  if (Number.isFinite(realStorage.length) && typeof realStorage.key === 'function') {
    for (let i = 0; i < realStorage.length; i += 1) { const key = realStorage.key(i); if (key?.startsWith('dsh-batch-operations:')) prefixed.push([key, realStorage.getItem(key)]) }
  }
  const localAtLoad = new Map(prefixed)
  const storage = mirrorStorage(realStorage, bridge, (key) => realStorage.getItem(key))
  const workbenchFoldStore = legacyTemplate.__testing.createFoldStore({
    storage,
    storageKey: legacyTemplate.__testing.WORKBENCH_FOLDS_STORAGE_KEY,
    defaultCollapsed: legacyTemplate.__testing.DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
  })
  const policyDecisions = new Map()
  bridge.managerCall = async (name, enabled) => {
    const manager = ctx.remote.pluginManager
    return unwrap(await manager.setBundleEnabled(name, enabled))
  }
  const runtime = {
    updateEngine: null, managementEngine: null, repairUi: createRepairUiStore(),
    repairActive: () => Boolean(bridge.getState().repair?.active),
    trashActive: () => Boolean(bridge.getState().trash?.records?.some((record) => ['restoring', 'deleting'].includes(record.status))),
  }
  const init = async () => {
    await bridge.load()
    const serverUi = bridge.getState().config?.ui || {}
    for (const [key, value] of prefixed) if (serverUi[key] === undefined) bridge.setUi(key, value)
    // The legacy stores are synchronous, so seed their browser cache before they
    // mount. The one-time reload makes an imported or restored Host snapshot the
    // source of truth, rather than silently keeping a stale browser copy.
    const restored = Object.entries(serverUi).filter(([key, value]) => key.startsWith('dsh-batch-operations:') && String(value) !== localAtLoad.get(key))
    if (restored.length && typeof window.location?.reload === 'function') {
      for (const [key, value] of restored) realStorage.setItem(key, String(value))
      window.location.reload()
      return
    }
    if (runtime.updateEngine && !runtime.updateEngine.isBusy()) void runtime.updateEngine.scan()
  }
  void init()
  base.apply(ctx, {
    storage,
    selectUpdateVersion: (list, name) => { const decision = decideUpdate(list, { policy: bridge.getState().config?.policy || {}, name: String(name || '') }); policyDecisions.set(String(name || ''), decision); return decision.allowed ? decision.target : null },
    onReady: ({ updateEngine, managementEngine }) => {
      runtime.updateEngine = updateEngine
      runtime.managementEngine = managementEngine
      updateEngine.__manager = ctx.remote.pluginManager
      instrumentUpdateEngine(updateEngine, bridge)
      instrumentDisableIncompatible(updateEngine, bridge)
      instrumentManagementEngine(managementEngine, bridge)
      bridge.setRepairFinished(() => {
        if (!updateEngine.isBusy() && updateEngine.getState().scan?.phase !== 'checking') void updateEngine.scan()
        if (managementEngine && !managementEngine.isBusy()) void managementEngine.refresh()
      })
    },
    externalBusy: () => runtime.repairActive() || runtime.trashActive(),
    removeBundle: (name, version) => bridge.deleteBundle(name, version),
    recycleBin: function TrashTab({ active }) { return runtime.managementEngine ? h(RecycleBinPanel, { bridge, managementEngine: runtime.managementEngine, active }) : null },
    recycleBinIndicator: function TrashIndicator() { return h(RecycleBinIndicator, { bridge }) },
    compatRepair: function UpdateRepair({ onShowWorkbench }) { return typeof React.useSyncExternalStore === 'function' && runtime.updateEngine ? h(RepairPanel, { bridge, updateEngine: runtime.updateEngine, managementEngine: runtime.managementEngine, uiStore: runtime.repairUi, onShowWorkbench, foldStore: workbenchFoldStore }) : null },
    extension: function BatchOperationsV2({ onShowTab, guideSection = null }) { return typeof React.useSyncExternalStore === 'function' && runtime.updateEngine ? h(Hub, { bridge, updateEngine: runtime.updateEngine, managementEngine: runtime.managementEngine, policyDecisions, onShowTab, foldStore: workbenchFoldStore, guideSection, repairUi: runtime.repairUi }) : null },
  })
}
export const inject = legacyTemplate.inject

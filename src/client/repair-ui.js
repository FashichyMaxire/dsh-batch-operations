import React from 'react'
import { normalizeRepairConfig, REPAIR_STATUSES } from '../shared/compat-repair.mjs'

const h = React.createElement
const EMPTY_FOLD_STATE = { collapsed: new Set() }
const EMPTY_FOLD_STORE = { subscribe: () => () => {}, getState: () => EMPTY_FOLD_STATE }
const REPAIR_FOLD_ID = 'repair'
const TERMINAL_STATUSES = new Set(REPAIR_STATUSES.filter((status) => ![
  'pending', 'checking-official', 'official-updating', 'official-enabling', 'preparing', 'model-running', 'validating', 'applying', 'verifying',
  'rollback-pending', 'rollback-running', 'rollback-verifying',
].includes(status)))
const labelOf = {
  pending: '等待中', 'checking-official': '检查官方更新', 'official-updating': '更新官方版本', 'official-enabling': '官方版本已安装，正在请求启用',
  'official-updated': '已更新官方版本', 'official-enable-failed': '官方版本已安装，但未能启用',
  preparing: '准备备份', 'model-running': '模型兼容调整中', validating: '校验补丁', applying: '应用补丁', verifying: '重新启用并验证',
  'ai-repaired': 'AI 已修复并启用', 'ai-failed': '调整失败，已回退并保持停用', 'official-failed': '官方更新失败',
  'needs-restart': '官方版本已安装，等待重启确认', failed: '未调整', unknown: '结果未知', unprocessed: '未开始',
  'rollback-pending': '等待回退', 'rollback-running': '正在停用并恢复原版本', 'rollback-verifying': '校验原版本', 'rolled-back': '已回退到修复前版本',
  'rollback-failed': '回退失败，原文件未确认恢复', 'rollback-unknown': '回退结果未知，请核对原版本',
}
const tone = {
  'official-updated': '#12633b', 'ai-repaired': '#12633b', 'rolled-back': '#12633b', 'ai-failed': '#a33a2b', 'official-failed': '#a33a2b',
  'official-enable-failed': '#a33a2b', 'rollback-failed': '#a33a2b', 'rollback-unknown': '#a33a2b', failed: '#7a5a13', unknown: '#a33a2b',
  unprocessed: '#6b7280', 'needs-restart': '#7a5a13',
}
const STRATEGIES = {
  'official-first': { label: '官方更新优先；没有官方更新时，允许 AI 本地调整（推荐）', officialFirst: true, aiEnabled: true },
  'ai-only': { label: '直接使用 AI 本地调整（跳过官方版本查询，不安装官方版本）', officialFirst: false, aiEnabled: true },
  'official-only': { label: '仅安装官方兼容版本（不调用 AI，不修改源码）', officialFirst: true, aiEnabled: false },
}
export function repairStrategyOf(config) {
  const value = normalizeRepairConfig(config)
  if (!value.aiEnabled) return 'official-only'
  return value.officialFirst ? 'official-first' : 'ai-only'
}
export function repairCandidatesOf(incompatible) {
  const active = (incompatible?.active || []).filter((item) => item && item.repairEligible === true)
  const disabled = (incompatible?.disabled || []).filter((item) => item && item.repairEligible === true)
  const seen = new Set()
  return [...active, ...disabled].filter((item) => {
    if (!item?.name || seen.has(item.name)) return false
    seen.add(item.name)
    return true
  })
}
export function createRepairUiStore() {
  let state = { selected: new Set() }
  const listeners = new Set()
  const emit = () => { for (const fn of listeners) { try { fn() } catch {} } }
  const replace = (names) => { state = { selected: new Set(names) }; emit() }
  return {
    getState: () => state, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    toggle(name, checked) { const next = new Set(state.selected); if (checked) next.add(name); else next.delete(name); replace(next) },
    selectAll(names) { replace(names) }, selectNone() { replace([]) },
  }
}

function Requirement({ item }) {
  const issues = item.issues || item.incompatible || []
  if (!issues.length) return null
  return h('span', { style: { opacity: .7, marginLeft: 8, fontSize: 12 } }, issues.flatMap((issue) => issue.requirements || []).map((r) => `${r.requirement || 'engines.dsh'} ${r.value || ''}`).join('；'))
}

export function RepairPanel({ bridge, updateEngine, managementEngine, uiStore, onShowWorkbench = null, always = false, showAdvanced = false, foldStore = null, forceOpen = false }) {
  const snapshot = React.useSyncExternalStore(bridge.subscribe, bridge.getState, bridge.getState)
  const upd = React.useSyncExternalStore(updateEngine.subscribe, updateEngine.getState, updateEngine.getState)
  const selectedUi = React.useSyncExternalStore(uiStore.subscribe, uiStore.getState, uiStore.getState)
  const foldSnapshot = React.useSyncExternalStore(
    foldStore ? foldStore.subscribe : EMPTY_FOLD_STORE.subscribe,
    foldStore ? foldStore.getState : EMPTY_FOLD_STORE.getState,
    foldStore ? foldStore.getState : EMPTY_FOLD_STORE.getState,
  )
  const [requestBusy, setRequestBusy] = React.useState(false)
  const [message, setMessage] = React.useState('')
  const [localCollapsed, setLocalCollapsed] = React.useState(false)
  const activeList = repairCandidatesOf(upd.incompatible)
  const activeJob = snapshot.repair?.active || null
  const latest = activeJob || (snapshot.repair?.jobs || [])[0] || null
  const running = Boolean(activeJob)
  const config = normalizeRepairConfig(snapshot.repair?.config || {})
  const strategy = repairStrategyOf(config)
  const chosen = activeList.filter((item) => selectedUi.selected.has(item.name)).map((item) => item.name)
  const otherBusy = Boolean(updateEngine.isBusy() || managementEngine?.isBusy?.())
  const offline = Boolean(snapshot.offline)
  const canRollback = typeof bridge.rollbackRepair === 'function'
  const rollbackItems = (snapshot.repair?.jobs || []).flatMap((job) => (job.items || []).filter((item) => item.status === 'ai-repaired' && !item.rollbackStatus).map((item) => ({ job, item }))).slice(0, 30)
  const btn = { padding: '6px 10px', borderRadius: 7, border: '1px solid rgba(0,0,0,.18)', background: 'transparent', cursor: 'pointer', margin: '2px' }
  const primary = { ...btn, background: 'var(--dsw-alias-button-primary-fill, #111)', color: 'var(--dsw-alias-button-primary-ink, #fff)', fontWeight: 600 }
  const repairOpen = forceOpen || !(foldStore ? foldSnapshot.collapsed.has(REPAIR_FOLD_ID) : localCollapsed)
  function handleFold(event) {
    if (forceOpen) return
    const nextCollapsed = !event.currentTarget.open
    if (foldStore) foldStore.setCollapsed(REPAIR_FOLD_ID, nextCollapsed)
    else setLocalCollapsed(nextCollapsed)
  }
  async function save(patch) {
    setRequestBusy(true); setMessage('')
    try { await bridge.command({ command: 'repair.update', patch }); setMessage('兼容调整选项已保存') }
    catch (error) { setMessage(`保存失败：${error.message}`) }
    finally { setRequestBusy(false) }
  }
  async function start() {
    if (!chosen.length || requestBusy || running) return
    if (otherBusy) return setMessage('有批量更新或管理操作正在进行，请等待完成后再执行兼容调整。')
    if (offline) return setMessage('Host 状态服务不可用，无法执行兼容调整。')
    const disabled = chosen.filter((name) => (upd.incompatible?.disabled || []).some((item) => item.name === name)).length
    const suffix = disabled ? `\n其中 ${disabled} 个此前已被停用；成功后仍会重新启用并验证。` : ''
    if (strategy === 'official-only') {
      const yes = typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(`本次只检查并安装官方兼容版本，不调用模型。\n\n将处理 ${chosen.length} 个插件。${suffix}\n\n继续？`) : true
      if (!yes) return
    } else if (strategy === 'official-first') {
      const yes = typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(`将先检查并安装 ${chosen.length} 个插件的官方兼容版本；没有官方更新时，调用当前 DSH 默认模型修改本地插件源码并尝试重新启用。\n修改前会保存原版本备份，失败时回退并保持停用；成功后可手动回退。原插件源码和兼容要求会发送给该模型。${suffix}\n\n继续？`) : true
      if (!yes) return
    } else {
      const yes = typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm(`本次将直接调用当前 DSH 默认模型调整 ${chosen.length} 个插件的本地源码，跳过官方版本查询，也不会安装官方更新。\n修改前会保存原版本备份，失败时回退并保持停用；成功后可手动回退。原插件源码和兼容要求会发送给该模型。${suffix}\n\n继续？`) : true
      if (!yes) return
    }
    setRequestBusy(true); setMessage('')
    try {
      await bridge.startRepair(chosen, { ...config })
      uiStore.selectNone()
      setMessage('兼容调整任务已开始，可在本页或「策略与安全工作台 → AI 兼容调整」查看进度和结果。')
    } catch (error) { setMessage(`启动失败：${error.message}`) }
    finally { setRequestBusy(false) }
  }
  async function cancel() {
    if (!activeJob) return
    setRequestBusy(true)
    try { await bridge.cancelRepair(activeJob.id); setMessage('已请求取消：尚未开始的插件不会执行，正在进行的模型调用会中止并回退原版本；已完成的官方更新不会撤销。') }
    catch (error) { setMessage(`取消失败：${error.message}`) }
    finally { setRequestBusy(false) }
  }
  async function rollback(job, item) {
    if (running || requestBusy || !canRollback) return
    if (otherBusy) return setMessage('有批量更新或管理操作正在进行，请等待完成后再回退。')
    if (offline) return setMessage('Host 状态服务不可用，无法执行回退。')
    const yes = typeof window !== 'undefined' && typeof window.confirm === 'function'
      ? window.confirm(`将先停用「${item.name}」，再把 AI 修复前的原版本备份恢复到插件目录并逐字节校验，最后确认插件保持停用。\n\n只撤销 AI 本地修改，不会自动重启或重新启用原版本。若之后文件被其他操作改过，将拒绝回退。\n\n继续回退？`) : true
    if (!yes) return
    setRequestBusy(true); setMessage('')
    try {
      await bridge.rollbackRepair(job.id, item.name)
      setMessage('回退任务已开始：先停用并验证原插件已停止，再恢复并校验备份。可在本页查看进度；不要同时启动其他批量操作。')
    } catch (error) { setMessage(`回退启动失败：${error.message}`) }
    finally { setRequestBusy(false) }
  }
  if (!always && activeList.length === 0 && !latest && rollbackItems.length === 0) return null
  const latestRows = latest ? (latest.items || []).map((item) => h('li', { key: item.name, style: { color: tone[item.status] || undefined } },
    h('strong', null, item.name), `：${labelOf[item.status] || item.status || '处理中'}`, item.detail ? ` — ${item.detail}` : '')) : []
  const modeDisabled = running || requestBusy
  const outcome = h('div', { 'data-dshbo-guide': 'repair-outcome', style: { marginTop: 8 } },
    latest ? h('div', { role: 'status' },
      h('strong', null, running ? '本次任务' : `最近一次兼容调整 · ${labelOf[latest.status] || latest.status}`),
      h('ul', { style: { margin: '4px 0', paddingLeft: 20 } }, latestRows),
    ) : null,
    rollbackItems.length ? h('div', { style: { paddingTop: 8, borderTop: '1px solid rgba(0,0,0,.1)' } },
      h('strong', null, '可回退的 AI 修复'),
      h('p', { style: { margin: '4px 0', opacity: .78 } }, '回退只撤销下表当前仍成功的 AI 源码修复：先停用，再恢复并校验修复前的原版本，最后保持停用。之后文件有变、不是本插件完成的修复或已回退过的项目会被拒绝；不会自动重启或安装官方版本。'),
      rollbackItems.map(({ job, item }) => h('div', { key: `${job.id}:${item.name}`, style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '4px 0' } },
        h('span', null, `${item.name}${item.version ? ` v${item.version}` : ''} · ${job.finishedAt ? new Date(job.finishedAt).toLocaleString() : '已完成'}`),
        h('button', { type: 'button', style: btn, disabled: running || requestBusy || otherBusy || offline, onClick: () => void rollback(job, item) }, `回退到修复前版本 · ${item.name}`),
      )),
    ) : null,
    !latest && rollbackItems.length === 0 ? h('p', { style: { margin: '0', opacity: .78 } }, '完成兼容调整后，任务结果、失败时自动回退的情况，以及 AI 修复成功后的手动回退入口会显示在这里。') : null,
  )
  return h('section', { 'aria-label': 'AI 兼容调整', 'data-dshbo-ai-repair': 'panel', 'data-dshbo-guide': 'repair-panel', 'data-dshbo-fold': REPAIR_FOLD_ID, 'data-dshbo-fold-open': repairOpen ? 'true' : 'false', style: { margin: '10px 0', padding: '12px 14px', border: '1px solid rgba(0,0,0,.12)', borderRadius: 10, fontSize: 13 } },
    h('details', { open: repairOpen, onToggle: handleFold, style: { margin: 0 } },
      h('summary', { title: repairOpen ? '收起 AI 兼容调整' : '展开 AI 兼容调整', style: { cursor: forceOpen ? 'default' : 'pointer', listStylePosition: 'inside' }, onClick: (event) => { if (forceOpen) event.preventDefault() } },
        h('span', { style: { display: 'inline-flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', verticalAlign: 'baseline' } },
          h('h4', { style: { margin: 0, fontSize: 15, display: 'inline' } }, 'AI 兼容调整'),
          h('span', { style: { opacity: .68 } }, '官方兼容更新、AI 本地修复与手动回退；AI 修复不是官方版本。'),
        ),
      ),
      h('div', null,
    h('p', { style: { margin: '6px 0', opacity: .78 } }, '可选择只用官方兼容更新、官方优先再由 AI 兜底，或直接用 AI 调整本地源码。因不兼容而停用的第三方插件也会列出；成功后会重新启用并验证。修改前备份，失败时回退并保持停用；AI 修复成功后，可显式回退到修复前的原版本（回退后保持停用）。'),
    always ? h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', margin: '7px 0' } },
      h('label', null, h('span', { style: { marginRight: 5 } }, '处理方式：'),
        h('select', { 'aria-label': '兼容调整处理方式', 'data-dshbo-guide': 'repair-strategy', value: strategy, disabled: modeDisabled, onChange: (e) => { const next = STRATEGIES[e.target.value]; if (next) void save({ officialFirst: next.officialFirst, aiEnabled: next.aiEnabled }) }, style: { maxWidth: '100%' } },
          Object.entries(STRATEGIES).map(([value, option]) => h('option', { key: value, value }, option.label)),
        ),
      ),
      showAdvanced ? h('label', null, h('input', { type: 'checkbox', 'aria-label': '官方更新也接受明确声明兼容的预发布版本', checked: config.allowPrereleaseVersion, disabled: modeDisabled, onChange: (e) => save({ allowPrereleaseVersion: e.target.checked }) }), ' 官方更新也接受明确声明兼容的预发布版本（高级，默认关）') : null,
      h('span', { style: { opacity: .7 } }, '模型使用 DSH 当前默认选择，只读调用，不切换模型、不授予工具。'),
    ) : null,
    !upd.scan || upd.scan.phase !== 'done'
      ? h('div', { role: 'status', 'data-dshbo-guide': 'repair-candidates', style: { padding: '8px 0' } }, updateEngine.isBusy() ? '正在检查插件状态，完成后这里会列出可调整的不兼容插件。' : '尚未完成插件状态检查。请先到「批量更新」执行检查，再选择不兼容插件。', !updateEngine.isBusy() && updateEngine.scan ? h('button', { style: btn, onClick: () => void updateEngine.scan() }, '检查插件状态') : null)
      : activeList.length === 0 ? h('p', { 'data-dshbo-guide': 'repair-candidates', style: { margin: '7px 0' } }, latest ? '当前没有仍需更新的不兼容第三方插件。' : '当前没有可调整的不兼容第三方插件（包括已停用的不兼容插件）。')
      : h('div', { 'data-dshbo-guide': 'repair-candidates' },
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', margin: '6px 0' } },
          h('button', { style: btn, disabled: running || !activeList.length, onClick: () => { uiStore.selectAll(activeList.map((i) => i.name)); setMessage('') } }, '全选'),
          h('button', { style: btn, disabled: running || chosen.length === 0, onClick: () => { uiStore.selectNone(); setMessage('') } }, '全不选'),
          h('span', { style: { flex: 1 } }),
          h('button', { 'data-dshbo-guide': 'repair-run', style: primary, disabled: running || requestBusy || otherBusy || offline || chosen.length === 0, title: chosen.length === 0 ? '请先勾选要调整的插件' : undefined, onClick: start }, running ? '兼容调整进行中…' : `一键兼容调整 (${chosen.length})`),
        ),
        h('div', { role: 'group', 'aria-label': '选择需要兼容调整的不兼容插件', style: { border: '1px solid rgba(0,0,0,.1)', borderRadius: 8, padding: '4px 10px' } },
          activeList.map((item) => h('label', { key: item.name, style: { display: 'block', padding: '6px 0', opacity: running ? .65 : 1 } },
            h('input', { type: 'checkbox', 'aria-label': `选择 ${item.name} 进行兼容调整`, checked: selectedUi.selected.has(item.name), disabled: running || requestBusy, onChange: (e) => uiStore.toggle(item.name, e.target.checked) }),
            h('strong', { style: { marginLeft: 6 } }, item.name), ` v${item.version || '未知'}`, (upd.incompatible?.disabled || []).some((entry) => entry.name === item.name) ? h('span', { style: { marginLeft: 8, opacity: .72 } }, '· 已停用，成功后请求启用') : null, h(Requirement, { item }),
          )),
        ),
      ),
    !running && message ? h('div', { role: 'status', style: { marginTop: 6 } }, message) : null,
    running ? h('div', { role: 'status', 'aria-live': 'polite', style: { marginTop: 8, padding: 8, borderRadius: 7, background: 'rgba(40,120,200,.08)' } },
      h('strong', null, `兼容调整进行中：已完成 ${(activeJob.items || []).filter((i) => TERMINAL_STATUSES.has(i.status)).length} / ${activeJob.items.length}`),
      h('span', { style: { marginLeft: 8 } }, '当前：'), String(activeJob.items[activeJob.currentIndex || 0]?.name || ''),
      h('button', { style: { ...btn, marginLeft: 8 }, disabled: requestBusy || activeJob.cancelRequested, onClick: cancel }, activeJob.cancelRequested ? '正在取消…' : '取消兼容调整'),
      h('div', { style: { opacity: .76, marginTop: 4 } }, '取消只停止后续派发并中止当前模型调用；已开始的官方更新不会撤销，进行中的 AI 尝试会先回退原版本。'),
    ) : null,
    outcome,
    h('div', { style: { marginTop: 7 } },
      !always && h('button', { style: btn, disabled: running || requestBusy, onClick: () => { uiStore.toggle(activeList[0]?.name || '', false) } }, '清空勾选'),
      onShowWorkbench && !always ? h('button', { style: btn, onClick: onShowWorkbench }, '前往策略与安全工作台') : null,
    ),
      ),
    ),
  )
}

import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { buildRepairPrompt, normalizeRepairConfig, normalizeRepairNames, officialUpdateFor, parseRepairProposal, repairEligibility, REPAIR_LIMITS } from '../shared/compat-repair.mjs'
import { StoreError } from './service.js'
import { applyRepairEdits, readRepairTexts, readSnapshotManifest, restoreSnapshot, snapshotPackage, verifyPackageMatchesSnapshot, verifySnapshotIntegrity } from './repair-files.js'

const ACTIVE = new Set(['pending', 'checking-official', 'official-updating', 'official-enabling', 'preparing', 'model-running', 'validating', 'applying', 'verifying', 'rollback-pending', 'rollback-running', 'rollback-verifying'])
function hostValue(answer) {
  if (answer && typeof answer === 'object' && typeof answer.ok === 'boolean') {
    if (!answer.ok) throw new Error(String(answer.error?.message || answer.error || 'Host 操作失败'))
    return answer.value
  }
  return answer
}
function errorMessage(error) { return String(error?.message || error || '未知错误').slice(0, 1200) }
function runtimeFromBundle(bundle) { return String(bundle?.error?.incompatible?.[0]?.runtimeVersion || '') }

/**
 * pluginManager.updateBundle returns a PluginUpdateResult envelope, not the
 * ChangeResult itself. Keep this interpretation pure and conservative: a
 * missing/unknown stage can never be reported as an applied update.
 */
export function classifyOfficialUpdate(update) {
  const unknown = (detail) => ({ kind: 'unknown', detail })
  if (!update || typeof update !== 'object' || Array.isArray(update) ||
      !['check', 'remove', 'install'].includes(update.step) ||
      !update.result || typeof update.result !== 'object' || Array.isArray(update.result) ||
      typeof update.result.changed !== 'boolean') {
    return unknown('Host 返回了无法识别的官方更新结果')
  }
  const change = update.result
  const application = change.application
  if (!['applied', 'restart-required', 'overridden', 'failed', 'cancelled'].includes(application)) {
    return unknown('Host 返回了无法识别的官方更新结果')
  }
  const reason = String(change.error?.message || change.error?.diagnostic || 'Host 未提供更多原因')
  if (update.step === 'check') return { kind: 'failed', detail: `Host 拒绝官方更新目标：${reason}` }
  if (update.step === 'remove') {
    return application === 'failed' || application === 'cancelled'
      ? { kind: 'failed', detail: `移除原版本失败：${reason}` }
      : unknown('Host 在移除阶段返回了不完整的结果，无法确认插件仍可使用')
  }
  if (application === 'failed' || application === 'cancelled') {
    if (update.restore !== undefined) {
      const restored = update.restore
      const restoreWorked = restored && typeof restored === 'object' && restored.changed === true &&
        ['applied', 'restart-required'].includes(restored.application)
      if (!restoreWorked) return { kind: 'manual', detail: `官方更新失败，且恢复旧版本也未成功：${reason}` }
      return { kind: 'failed', detail: `官方更新失败，Host 已恢复旧版本：${reason}` }
    }
    return { kind: 'failed', detail: `官方更新失败：${reason}` }
  }
  if (application === 'overridden') return { kind: 'failed', detail: '官方更新被更高优先级的配置覆盖，未确认生效' }
  if (application === 'applied') {
    return change.changed === true
      ? { kind: 'updated' }
      : { kind: 'failed', detail: '官方更新返回已应用，但未报告任何变更' }
  }
  return change.changed === true
    ? { kind: 'needs-restart', detail: '官方版本已安装，需要重启 DSH 后确认是否兼容' }
    : { kind: 'failed', detail: '官方更新未报告任何变更，无法确认已安装新版本' }
}

/** Classify setBundleEnabled(true) without treating malformed answers as success. */
export function classifyOfficialEnable(result) {
  const unknown = (detail) => ({ kind: 'unknown', detail })
  if (!result || typeof result !== 'object' || Array.isArray(result) || typeof result.changed !== 'boolean') return unknown('Host 返回了无法识别的启用结果')
  const application = result.application
  if (!['applied', 'restart-required', 'overridden', 'failed', 'cancelled'].includes(application)) return unknown('Host 返回了无法识别的启用结果')
  const reason = String(result.error?.message || result.error?.diagnostic || 'Host 未提供更多原因')
  if (application === 'failed' || application === 'cancelled') return { kind: 'failed', detail: `启用失败：${reason}` }
  if (application === 'overridden') return { kind: 'failed', detail: '启用配置被更高优先级覆盖，未确认生效' }
  if (application === 'restart-required') return result.changed === true ? { kind: 'needs-restart', detail: '已请求启用，但需要重启 DSH 后确认是否加载' } : { kind: 'failed', detail: '启用未报告任何变更，无法确认已请求' }
  if (result.changed !== true) return { kind: 'unknown', detail: '启用返回已应用，但未报告任何变更' }
  return { kind: 'enabled', detail: '' }
}

/**
 * Calls the user's current default DSH model. It is a read-only model call:
 * tools are not supplied and the returned text is parsed as data.
 */
export function createConfiguredModel(ctx) {
  return async function callModel(prompt, { signal, maxTokens = 6000 } = {}) {
    const llm = typeof ctx.get === 'function' ? ctx.get('llm') : ctx.llm
    const defaults = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel') : ctx.agentDefaultModel
    if (!llm || !defaults) throw new Error('当前 DSH 未提供默认模型服务')
    const selection = defaults.currentSelection?.()
    if (!selection || !selection.provider || !selection.model) throw new Error('当前 DSH 尚未配置默认模型')
    if (typeof llm.prepareCall !== 'function') throw new Error('当前 DSH 模型服务不支持准备调用')
    // Prepare the exact configured default, including any adapter defaults.
    // Dispatch the one-shot handle with the same control fields so the route
    // and the logged/completed call stay identical.
    const prepared = await llm.prepareCall({ ...selection, maxTokens }, signal)
    const textParts = []
    let finish = null
    const stream = prepared.stream({
      ...prepared.config,
      system: 'You are a conservative compatibility engineer. You must return only the requested JSON object. You cannot run code or tools.',
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      signal, purpose: 'dsh-batch-operations.compatibility-repair',
    })
    let failed = null
    for await (const chunk of stream) {
      if (signal?.aborted) throw new Error('已取消')
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') { textParts.push(chunk.text); if (textParts.join('').length > 500_000) throw new Error('模型输出超过限制') }
      else if (chunk?.type === 'finish') {
        finish = chunk.reason?.kind || 'unknown'
        if (!['stop', 'max-tokens'].includes(finish)) failed = chunk.reason || { kind: finish }
      }
    }
    if (failed) throw new Error(`模型调用未完成：${failed.kind}`)
    if (!finish) throw new Error('模型调用未返回结束标记，无法确认输出完整')
    return { text: textParts.join(''), provider: selection.provider, model: selection.model }
  }
}

export function createRepairEngine({ service, manager, modelCall, now = Date.now, id = () => randomUUID(), profileDir, backupRoot }) {
  const aborts = new Map()
  let starting = false
  function managerCall(name, ...args) { const result = manager?.[name]?.(...args); if (!result || typeof result.then !== 'function') return Promise.reject(new Error(`Host 插件管理器缺少 ${name}`)); return result.then(hostValue) }
  async function publish(jobId, mutate) {
    return service.mutateRepair((repair) => {
      const job = repair.active?.id === jobId ? repair.active : repair.jobs.find((entry) => entry.id === jobId)
      if (!job) return null
      mutate(job, repair)
      job.updatedAt = now()
      return null
    })
  }
  function patchItem(jobId, index, patch) {
    return publish(jobId, (job) => { const item = job.items[index]; if (!item) return; Object.assign(item, patch) })
  }
  function isBusy() {
    return Boolean(currentBusy)
  }
  function dispose() {
    for (const entry of aborts.values()) {
      entry.cancelled = true
      entry.controller.abort()
    }
  }
  let currentBusy = false
  async function start(request = {}) {
    if (starting) throw new StoreError(409, 'busy', '已有兼容性调整任务正在准备')
    const names = normalizeRepairNames(request.names)
    if (!names.length) throw new StoreError(400, 'empty-selection', '请至少选择一个不兼容插件')
    starting = true
    try {
      const jobId = `repair-${now()}-${id().slice(0, 8)}`
      const config = normalizeRepairConfig(request.config)
      await service.mutateRepair((repair, draft) => {
        if (draft.lease || repair.active) throw new StoreError(409, 'busy', '已有批量操作或兼容性调整正在进行')
        repair.active = {
          id: jobId, kind: 'repair', name: `兼容性调整 ${names.length} 个插件`, startedAt: now(), finishedAt: null,
          status: 'running', ownerId: String(request.ownerId || 'compat-repair'), officialFirst: config.officialFirst !== false, allowAi: config.aiEnabled !== false,
          allowPrereleaseVersion: config.allowPrereleaseVersion === true,
          currentIndex: 0, items: names.map((name) => ({ name, version: '', originalEnabled: null, status: 'pending', detail: '', officialTarget: null, changedPaths: [], backupDir: null, startedAt: null, finishedAt: null })),
        }
        return null
      })
      currentBusy = true
      const controller = new AbortController(); aborts.set(jobId, { controller, cancelled: false })
      void run(jobId, controller.signal).catch(async (error) => {
        await publish(jobId, (job) => { job.status = 'interrupted'; job.finishedAt = now(); job.error = errorMessage(error); for (const item of job.items) if (ACTIVE.has(item.status)) { item.status = 'unknown'; item.detail = errorMessage(error) } }).catch(() => {})
      }).finally(() => { currentBusy = false; aborts.delete(jobId) })
      return { started: true, jobId, state: await service.getState() }
    } finally { starting = false }
  }
  async function cancel(jobId) {
    if (!jobId || !aborts.has(jobId)) return { cancelled: false, message: '没有可取消的兼容性调整任务' }
    const entry = aborts.get(jobId); entry.cancelled = true; entry.controller.abort()
    await publish(jobId, (job) => { job.cancelRequested = true }).catch(() => {})
    return { cancelled: true }
  }
  async function findBundle(name) {
    const list = await managerCall('listBundles', {})
    return (Array.isArray(list) ? list : []).find((bundle) => bundle?.name === name) || null
  }
  async function disableOriginal(name) {
    try {
      await managerCall('setBundleEnabled', name, false)
      const fresh = await findBundle(name)
      return Boolean(fresh && fresh.enabled === false)
    } catch { return false }
  }
  async function rollbackItem(name, root, backupDir, manifest, jobId, index) {
    // Always attempt to disable the candidate first. A broken plugin must never be left enabled.
    let warning = ''
    try { await managerCall('setBundleEnabled', name, false) } catch (error) { warning = errorMessage(error) }
    let disabled = false
    try { const fresh = await findBundle(name); disabled = fresh?.enabled === false } catch (error) { warning = warning || errorMessage(error) }
    try { await restoreSnapshot(root, backupDir, manifest); return { restored: true, disabled, warning } } catch (error) { return { restored: false, disabled, warning, error: errorMessage(error) } }
  }
  async function run(jobId, signal) {
    let snapshot = await service.getState()
    let job = snapshot.repair?.active?.id === jobId ? snapshot.repair.active : null
    if (!job) { currentBusy = false; return }
    for (let index = 0; index < job.items.length; index += 1) {
      const entry = aborts.get(jobId)
      if (entry?.cancelled || signal.aborted) {
        await publish(jobId, (draft) => { draft.currentIndex = index; for (const item of draft.items.slice(index)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '已取消，尚未开始' } })
        break
      }
      const name = job.items[index].name
      await patchItem(jobId, index, { status: 'checking-official', startedAt: now(), detail: '正在重新核对插件状态与官方更新' })
      await publish(jobId, (draft) => { draft.currentIndex = index })
      try {
        const bundle = await findBundle(name)
        if (!bundle) { await patchItem(jobId, index, { status: 'failed', detail: '插件已不在当前清单中', finishedAt: now() }); continue }
        if (name === 'dsh-batch-operations') { await patchItem(jobId, index, { status: 'failed', detail: '批量操作插件自身不能作为兼容性调整目标', finishedAt: now() }); continue }
        if (bundle.error?.code !== 'incompatible-version') {
          await patchItem(jobId, index, { status: bundle.enabled ? 'failed' : 'failed', detail: bundle.enabled ? '插件已兼容或不再处于不兼容状态，未作改动' : '插件已被停用，未作改动', finishedAt: now() }); continue
        }
        const eligibility = repairEligibility(bundle, runtimeFromBundle(bundle))
        if (!eligibility.eligible) { await patchItem(jobId, index, { status: 'failed', detail: eligibility.reason, finishedAt: now() }); continue }
        const version = String(bundle.version || '')
        const runtimeVersion = runtimeFromBundle(bundle)
        const originallyEnabled = eligibility.originalEnabled !== false
        await patchItem(jobId, index, { version, originalEnabled: originallyEnabled })
        let useAi = job.allowAi !== false
        if (job.officialFirst !== false) {
          let versions = null; let officialUnavailable = ''
          try { versions = await managerCall('listVersions', name, {}) } catch (error) { officialUnavailable = errorMessage(error) }
          if (versions == null) officialUnavailable = officialUnavailable || '插件管理器没有返回版本查询结果'
          else if (versions.status === 'refused' && ['network', 'unknown'].includes(versions.problem)) officialUnavailable = officialUnavailable || versions.reason || '无法确认官方版本'
          // not-updatable / not-found are deterministic answers (for example a
          // local or git plugin), so there is no official registry candidate.
          const official = officialUnavailable ? null : officialUpdateFor(versions, version, runtimeVersion, { allowPrerelease: job.allowPrereleaseVersion === true })
          if (official) {
            await patchItem(jobId, index, { status: 'official-updating', officialTarget: official.version, detail: `发现官方兼容版本 ${official.version}，优先更新` })
            let update
            try { update = await managerCall('updateBundle', name, official.version, { ...(official.registry != null ? { registry: official.registry } : {}), requestId: `${jobId}:official:${index}` }) } catch (error) {
              const kept = await disableOriginal(name)
              await patchItem(jobId, index, { status: 'unknown', detail: `官方更新结果未知：${errorMessage(error)}${kept ? '；已停用原插件' : '；未能确认插件已停用，请立即检查'}`, finishedAt: now() })
              await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项结果未知，未启动' } })
              break
            }
            const outcome = classifyOfficialUpdate(update)
            if (outcome.kind === 'needs-restart') {
              if (originallyEnabled) { await patchItem(jobId, index, { status: 'needs-restart', detail: `官方版本 ${official.version} 已安装，需要重启 DSH 后确认是否兼容`, finishedAt: now() }); continue }
              await patchItem(jobId, index, { status: 'official-enabling', detail: '官方版本已安装但原插件处于停用状态，正在请求重新启用' })
              let activation
              try { activation = await managerCall('setBundleEnabled', name, true) } catch (error) {
                const kept = await disableOriginal(name)
                await patchItem(jobId, index, { status: kept ? 'official-enable-failed' : 'unknown', detail: `官方版本 ${official.version} 已安装，但请求启用结果不明：${errorMessage(error)}${kept ? '；已确认停用' : '；未能确认插件已停用，请立即检查'}`, finishedAt: now() })
                if (!kept) { await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项状态无法确认，未启动' } }); break }
                continue
              }
              const enabledOutcome = classifyOfficialEnable(activation)
              if (enabledOutcome.kind === 'failed') { await patchItem(jobId, index, { status: 'official-enable-failed', detail: `官方版本 ${official.version} 已安装，但重新启用失败：${enabledOutcome.detail}`, finishedAt: now() }); continue }
              if (enabledOutcome.kind === 'unknown') {
                const kept = await disableOriginal(name)
                await patchItem(jobId, index, { status: kept ? 'official-enable-failed' : 'unknown', detail: `官方版本 ${official.version} 已安装，但启用返回无法确认的结果：${enabledOutcome.detail}${kept ? '；已确认停用' : '；未能确认插件已停用，请立即检查'}`, finishedAt: now() })
                if (!kept) { await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项状态无法确认，未启动' } }); break }
                continue
              }
              await patchItem(jobId, index, { status: 'needs-restart', detail: `官方版本 ${official.version} 已安装并已请求启用，需要重启 DSH 后确认是否兼容及成功加载`, finishedAt: now() })
              continue
            }
            if (outcome.kind !== 'updated') {
              const kept = await disableOriginal(name)
              const serious = outcome.kind !== 'failed' || !kept
              const keptNote = kept ? (serious ? '；已停用插件' : '；已保持停用') : '；未能确认插件已停用，请立即检查'
              await patchItem(jobId, index, { status: serious ? 'unknown' : 'official-failed', detail: `官方版本 ${official.version} 未成功应用：${outcome.detail}${keptNote}`, finishedAt: now() })
              if (serious) { await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项状态无法确认，未启动' } }); break }
              continue
            }
            let after
            try { after = await findBundle(name) } catch (error) {
              const kept = await disableOriginal(name)
              await patchItem(jobId, index, { status: 'unknown', detail: `官方版本 ${official.version} 已请求安装，但兼容性复核失败：${errorMessage(error)}${kept ? '；已停用插件' : '；未能确认插件已停用'}`, finishedAt: now() })
              await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项结果未知，未启动' } })
              break
            }
            const installedCleanly = Boolean(after && String(after.version) === String(official.version) && after.error?.code !== 'incompatible-version')
            if (installedCleanly && originallyEnabled && after.enabled && Array.isArray(after.rows) && after.rows.length > 0) {
              await patchItem(jobId, index, { status: 'official-updated', detail: `已自动更新为官方版本 ${after.version || official.version}`, finishedAt: now() })
              continue
            }
            if (installedCleanly && !originallyEnabled && after.enabled !== true) {
              await patchItem(jobId, index, { status: 'official-enabling', detail: '官方兼容版本已安装；原插件处于停用状态，正在重新启用并验证' })
              let activation
              try { activation = await managerCall('setBundleEnabled', name, true) } catch (error) {
                const kept = await disableOriginal(name)
                await patchItem(jobId, index, { status: kept ? 'official-enable-failed' : 'unknown', detail: `官方版本 ${official.version} 已安装，但请求启用结果不明：${errorMessage(error)}${kept ? '；已确认停用' : '；未能确认插件已停用，请立即检查'}`, finishedAt: now() })
                if (!kept) { await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项状态无法确认，未启动' } }); break }
                continue
              }
              const enabledOutcome = classifyOfficialEnable(activation)
              if (enabledOutcome.kind === 'failed') { await patchItem(jobId, index, { status: 'official-enable-failed', detail: `官方版本 ${official.version} 已安装，但重新启用失败：${enabledOutcome.detail}`, finishedAt: now() }); continue }
              if (enabledOutcome.kind === 'needs-restart') { await patchItem(jobId, index, { status: 'needs-restart', detail: `官方版本 ${official.version} 已安装并已请求启用；${enabledOutcome.detail}`, finishedAt: now() }); continue }
              if (enabledOutcome.kind === 'unknown') {
                const kept = await disableOriginal(name)
                await patchItem(jobId, index, { status: kept ? 'official-enable-failed' : 'unknown', detail: `官方版本 ${official.version} 已安装，但启用返回无法确认的结果：${enabledOutcome.detail}${kept ? '；已确认停用' : '；未能确认插件已停用，请立即检查'}`, finishedAt: now() })
                if (!kept) { await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项状态无法确认，未启动' } }); break }
                continue
              }
              try { after = await findBundle(name) } catch (error) {
                const kept = await disableOriginal(name)
                await patchItem(jobId, index, { status: kept ? 'official-enable-failed' : 'unknown', detail: `官方版本 ${official.version} 已安装并请求启用，但加载复核失败：${errorMessage(error)}${kept ? '；已确认停用' : '；未能确认插件已停用，请立即检查'}`, finishedAt: now() })
                if (!kept) { await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项状态无法确认，未启动' } }); break }
                continue
              }
            }
            if (after && String(after.version) === String(official.version) && after.error?.code !== 'incompatible-version' && after.enabled === true && Array.isArray(after.rows) && after.rows.length > 0) {
              await patchItem(jobId, index, { status: 'official-updated', detail: originallyEnabled ? `已自动更新为官方版本 ${after.version || official.version}` : `官方版本 ${after.version || official.version} 已更新，并已重新启用和验证`, finishedAt: now() })
              continue
            }
            const kept = await disableOriginal(name)
            const activationFailure = originallyEnabled ? '实际版本或兼容性复核未通过' : '安装后未能确认已启用并加载运行入口'
            await patchItem(jobId, index, { status: kept ? (originallyEnabled ? 'official-failed' : 'official-enable-failed') : 'unknown', detail: `官方版本 ${official.version} 未完成可用的更新：${activationFailure}（实际 ${after?.version || '未知'}，已启用 ${after?.enabled === true ? '是' : '否'}）${kept ? '；已保持停用' : '；未能确认插件已停用，请立即检查'}`, finishedAt: now() })
            if (!kept) { await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项状态无法确认，未启动' } }); break }
            continue
          }
          if (officialUnavailable) { useAi = false; await patchItem(jobId, index, { status: 'failed', detail: `官方版本检查失败，未调用模型：${officialUnavailable}`, finishedAt: now() }); continue }
        }
        if (!useAi) { await patchItem(jobId, index, { status: 'failed', detail: '没有可用的官方兼容更新，且 AI 兼容调整已关闭', finishedAt: now() }); continue }
        if (!profileDir || !backupRoot) {
          await patchItem(jobId, index, { status: 'failed', detail: '无法确定当前 DSH profile 或备份目录，未调用模型、未修改插件', finishedAt: now() })
          continue
        }
        const root = path.join(profileDir, 'node_modules', ...name.split('/'))
        try {
          const stat = await fs.stat(root); if (!stat.isDirectory()) throw new Error('not-dir')
          const manifest = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
          if (manifest.name !== name || String(manifest.version || '') !== version) throw new Error('磁盘上的插件身份或版本与清单不一致')
        } catch (error) { await patchItem(jobId, index, { status: 'failed', detail: `无法安全定位插件目录：${errorMessage(error)}`, finishedAt: now() }); continue }
        await patchItem(jobId, index, { status: 'preparing', detail: '正在备份原版本并准备模型上下文' })
        // The incompatible plugin is not runnable in this runtime. Disable it explicitly
        // before touching files so every failure path leaves the original disabled.
        try { await managerCall('setBundleEnabled', name, false) } catch (error) {
          await patchItem(jobId, index, { status: 'failed', detail: `无法先停用插件，未修改文件：${errorMessage(error)}`, finishedAt: now() }); continue
        }
        const afterDisable = await findBundle(name)
        if (!afterDisable || afterDisable.enabled !== false) { await patchItem(jobId, index, { status: 'failed', detail: '插件未能确认停用，未修改任何文件', finishedAt: now() }); continue }
        const backupDir = path.join(backupRoot, `${jobId}-${index}`)
        let backupManifest
        try { backupManifest = await snapshotPackage(root, backupDir) } catch (error) { await patchItem(jobId, index, { status: 'failed', detail: `未修改文件；无法安全备份：${errorMessage(error)}`, finishedAt: now() }); continue }
        await patchItem(jobId, index, { backupDir, detail: '原版本已备份；正在读取源文件' })
        let edits; let proposal; let modelRoute = ''
        try {
          const texts = await readRepairTexts(root, backupManifest)
          const prompt = buildRepairPrompt({ name, version, runtimeVersion, issue: bundle.error, files: texts })
          await patchItem(jobId, index, { status: 'model-running', detail: '正在调用当前 DSH 配置的默认模型' })
          if (signal.aborted) throw new Error('已取消')
          const answer = await modelCall(prompt, { signal })
          modelRoute = `${answer.provider || ''}/${answer.model || ''}`
          await patchItem(jobId, index, { status: 'validating', detail: `模型 ${modelRoute || '已配置模型'} 已返回，正在静态校验补丁`, modelRoute })
          proposal = parseRepairProposal(answer.text, { files: texts, runtimeVersion, maxFiles: REPAIR_LIMITS.maxFiles })
          edits = proposal.edits
        } catch (error) {
          const restored = await rollbackItem(name, root, backupDir, backupManifest, jobId, index)
          const safe = restored.restored && restored.disabled
          await patchItem(jobId, index, { status: safe ? 'ai-failed' : 'unknown', detail: safe ? `模型未产出可应用补丁或已取消；已恢复原版本并确认停用：${errorMessage(error)}` : `模型失败后的回退未获完整确认，请不要启用该插件：${errorMessage(error)}；${restored.error || restored.warning || '未能确认已停用'}`, rollbackError: safe ? undefined : restored.error || restored.warning || '未能确认回退结果', finishedAt: now() })
          if (!safe) { await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项回退结果未知，未启动' } }); break }
          continue
        }
        let rollbackReason = ''
        try {
          await patchItem(jobId, index, { status: 'applying', detail: `正在应用 ${proposal.changedPaths.length} 个文件的修改` })
          await applyRepairEdits(root, backupManifest, edits)
          await patchItem(jobId, index, { status: 'verifying', detail: '正在重新启用并验证运行时兼容性' })
          let activation
          try { activation = await managerCall('setBundleEnabled', name, true) } catch (error) { rollbackReason = `启用或验证失败：${errorMessage(error)}` }
          if (!rollbackReason) {
            const app = activation?.application
            if (app === 'restart-required') rollbackReason = '需要重启才能验证，为避免留下未验证的修改已回退原版本'
            else if (app !== 'applied' && app !== 'overridden') rollbackReason = `重新启用未成功（${app || '未知'}）${activation?.error?.message ? '：' + activation.error.message : ''}`
            else {
              const fresh = await findBundle(name)
              if (!fresh || fresh.error?.code === 'incompatible-version' || fresh.enabled !== true) rollbackReason = `运行时仍拒绝插件${fresh?.error?.message ? '：' + fresh.error.message : ''}`
              else if (!Array.isArray(fresh.rows) || fresh.rows.length === 0) rollbackReason = '兼容性声明已通过，但插件未成功加载任何入口'
            }
          }
        } catch (error) { rollbackReason = `应用补丁时失败：${errorMessage(error)}` }
        if (rollbackReason) {
          const restored = await rollbackItem(name, root, backupDir, backupManifest, jobId, index)
          const safe = restored.restored && restored.disabled
          await patchItem(jobId, index, { status: safe ? 'ai-failed' : 'unknown', detail: safe ? `验证失败，已恢复原版本并确认停用：${rollbackReason}` : `回退未获完整确认，请不要启用该插件：${rollbackReason}；${restored.error || restored.warning || '未能确认已停用'}`, rollbackError: safe ? undefined : restored.error || restored.warning || '未能确认回退结果', finishedAt: now() })
          if (!safe) { await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项回退结果未知，未启动' } }); break }
          continue
        }
        // Keep a second private snapshot so a later explicit rollback can
        // distinguish our own successful repair from subsequently changed files.
        const postBackupDir = path.join(backupRoot, `${jobId}-${index}-repaired`)
        try {
          await snapshotPackage(root, postBackupDir)
        } catch (error) {
          const restored = await rollbackItem(name, root, backupDir, backupManifest, jobId, index)
          const safe = restored.restored && restored.disabled
          await patchItem(jobId, index, { status: safe ? 'ai-failed' : 'unknown', detail: safe ? `修复后的安全副本无法保存，已回退原版本并保持停用：${errorMessage(error)}` : `修复后的校验副本保存失败且原版本回退未获完整确认，请不要启用该插件：${errorMessage(error)}`, rollbackError: safe ? undefined : errorMessage(error), finishedAt: now() })
          if (!safe) { await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项回退结果未知，未启动' } }); break }
          continue
        }
        await patchItem(jobId, index, { status: 'ai-repaired', detail: `已通过模型兼容调整并重新启用（${modelRoute || '默认模型'}）；${proposal.summary || '未提供说明'}`, originalEnabled: originallyEnabled, postBackupDir, summary: proposal.summary || '', changedPaths: proposal.changedPaths, finishedAt: now() })
      } catch (error) {
        await patchItem(jobId, index, { status: 'unknown', detail: `处理过程中出现未分类错误，未自动重试：${errorMessage(error)}`, finishedAt: now() })
        // Unknown outcome: do not launch later targets.
        await publish(jobId, (draft) => { for (const item of draft.items.slice(index + 1)) if (item.status === 'pending') { item.status = 'unprocessed'; item.detail = '前一项结果未知，未启动' } })
        break
      }
    }
    // Close the durable job and add it to the existing history/case inbox.
    await service.mutateRepair((repair, draft) => {
      if (!repair.active || repair.active.id !== jobId) return null
      const finished = repair.active
      repair.active = null
      finished.finishedAt = now()
      const anyUnknown = finished.items.some((item) => ['unknown', 'unprocessed', 'rollback-unknown'].includes(item.status))
      const bad = finished.items.some((item) => ['failed', 'ai-failed', 'official-failed', 'official-enable-failed', 'rollback-failed'].includes(item.status))
      finished.status = anyUnknown ? 'partial' : bad ? 'failed' : 'completed'
      finished.needsRestart = finished.items.some((item) => item.status === 'needs-restart')
      repair.jobs = [finished, ...(repair.jobs || [])].slice(0, 24)
      const issueItems = finished.items.filter((item) => ['unknown', 'unprocessed', 'needs-restart', 'failed', 'ai-failed', 'official-failed', 'official-enable-failed', 'rollback-failed', 'rollback-unknown'].includes(item.status))
      const stamp = finished.finishedAt
      draft.history = [{
        id: finished.id, kind: 'repair', name: finished.name, startedAt: finished.startedAt, finishedAt: stamp,
        status: finished.status === 'completed' ? 'completed' : finished.status === 'partial' ? 'partial' : 'failed', needsRestart: finished.needsRestart,
        error: finished.needsRestart ? '部分官方更新需要重启确认' : issueItems.length ? '部分兼容性调整未成功' : null, ownerId: finished.ownerId,
        items: finished.items.map((item) => ({ name: item.name, before: item.version || '', after: item.officialTarget || item.version || '', action: item.status === 'official-updated' || item.status === 'official-updating' ? 'official-update' : 'compatibility-repair', status: item.status === 'ai-repaired' || item.status === 'official-updated' ? 'done' : item.status === 'needs-restart' ? 'needs-restart' : item.status === 'unknown' || item.status === 'unprocessed' ? 'unknown' : 'failed', error: item.detail || '' })),
      }, ...(draft.history || [])].slice(0, 100)
      if (issueItems.length) {
        draft.cases = [{ id: `case-repair-${stamp}-${id().slice(0, 6)}`, operationId: finished.id, kind: finished.kind === 'repair-rollback' ? 'repair-rollback' : 'repair', title: finished.name, createdAt: stamp, updatedAt: stamp, status: 'open', needsRestart: finished.needsRestart, error: finished.kind === 'repair-rollback' ? '兼容性回退未完成' : '兼容性调整需要核对', items: issueItems.slice(0, 50).map((item) => ({ name: item.name, status: item.status, error: item.detail || null, recoverable: false })) }, ...(draft.cases || [])].slice(0, 200)
      }
      return null
    }).catch(() => {})
  }
  function packageRoot(name) {
    if (!profileDir) throw new StoreError(409, 'rollback-unavailable', '无法确定 DSH profile 目录')
    if (typeof name !== 'string' || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new StoreError(409, 'rollback-unavailable', '插件名称不安全，拒绝回退')
    return path.join(path.resolve(profileDir), 'node_modules', ...name.split('/'))
  }
  function checkedBackupDir(dir) {
    if (!backupRoot || typeof dir !== 'string') throw new StoreError(409, 'rollback-unavailable', '该任务没有完整的回退备份')
    const base = path.resolve(backupRoot)
    const candidate = path.resolve(dir)
    if (candidate === base || !candidate.startsWith(base + path.sep)) throw new StoreError(409, 'rollback-unavailable', '回退备份位置不在本插件备份目录内')
    return candidate
  }
  /** Validate the repair job, both snapshots and the current installed bytes. No writes. */
  async function rollbackTarget(targetJobId, name) {
    const state = await service.getState()
    const targetJob = (state.repair?.jobs || []).find((job) => job.id === targetJobId)
    const item = targetJob?.items?.find((entry) => entry.name === name)
    if (!item || item.status !== 'ai-repaired' || item.rollbackStatus) throw new StoreError(409, 'rollback-unavailable', '只有成功且尚未回退的 AI 兼容修复可以回退')
    if (!Array.isArray(item.changedPaths) || item.changedPaths.length === 0 || typeof item.originalEnabled !== 'boolean') throw new StoreError(409, 'rollback-unavailable', '旧任务没有足够的校验资料，无法安全回退')
    const root = packageRoot(name)
    let pre; let post
    try {
      const preDir = checkedBackupDir(item.backupDir)
      const postDir = checkedBackupDir(item.postBackupDir)
      if (preDir === postDir) throw new Error('修复前后备份目录不能相同')
      const preManifest = await readSnapshotManifest(preDir)
      const postManifest = await readSnapshotManifest(postDir)
      if (path.resolve(preManifest.root) !== root || path.resolve(postManifest.root) !== root) throw new Error('备份属于其他插件目录')
      await verifySnapshotIntegrity(preDir, preManifest)
      await verifySnapshotIntegrity(postDir, postManifest)
      pre = { dir: preDir, manifest: preManifest }; post = { dir: postDir, manifest: postManifest }
      await verifyPackageMatchesSnapshot(root, postManifest)
      const fresh = await findBundle(name)
      if (!fresh) throw new Error('插件已不在当前清单中')
    } catch (error) {
      if (error instanceof StoreError) throw error
      throw new StoreError(409, 'rollback-drift', `无法安全回退：${errorMessage(error)}`)
    }
    return { root, pre, post, version: item.version || '' }
  }
  async function finishRollback(jobId, targetJobId, name, status, detail) {
    await service.mutateRepair((repair, draft) => {
      if (!repair.active || repair.active.id !== jobId) return null
      const finished = repair.active
      repair.active = null
      const stamp = now()
      const item = finished.items[0]
      Object.assign(item, { status, detail, finishedAt: stamp })
      Object.assign(finished, { finishedAt: stamp, needsRestart: false, status: status === 'rolled-back' ? 'completed' : status === 'rollback-unknown' ? 'partial' : 'failed', error: status === 'rolled-back' ? null : detail })
      repair.jobs = [finished, ...(repair.jobs || [])].slice(0, 24)
      const targetJob = repair.jobs.find((job) => job.id === targetJobId)
      const targetItem = targetJob?.items?.find((entry) => entry.name === name)
      if (targetItem) {
        targetItem.rollbackStatus = status
        targetItem.rollbackedAt = stamp
        targetItem.rollbackDetail = detail
        if (status === 'rolled-back') targetItem.status = 'rolled-back'
      }
      draft.history = [{
        id: finished.id, kind: 'repair-rollback', name: finished.name, startedAt: finished.startedAt, finishedAt: stamp,
        status: status === 'rolled-back' ? 'completed' : status === 'rollback-unknown' ? 'partial' : 'failed', needsRestart: false,
        error: status === 'rolled-back' ? null : detail, ownerId: finished.ownerId,
        items: [{ name, before: item.version || '', after: item.version || '', action: 'compatibility-rollback', status: status === 'rolled-back' ? 'done' : status === 'rollback-unknown' ? 'unknown' : 'failed', error: detail }],
      }, ...(draft.history || [])].slice(0, 100)
      if (status !== 'rolled-back') {
        draft.cases = [{ id: `case-repair-rollback-${stamp}-${id().slice(0, 6)}`, operationId: finished.id, kind: 'repair-rollback', title: finished.name, createdAt: stamp, updatedAt: stamp, status: 'open', needsRestart: false, error: '兼容性回退未完成', items: [{ name, status, error: detail, recoverable: false }] }, ...(draft.cases || [])].slice(0, 200)
      }
      return null
    })
  }
  async function runRollback(jobId, targetJobId, name) {
    let status = 'rollback-failed'
    let detail = ''
    let checked
    try {
      checked = await rollbackTarget(targetJobId, name)
      await patchItem(jobId, 0, { status: 'rollback-running', detail: '正在停用插件并核对目录' })
      let disableError = ''
      try { await managerCall('setBundleEnabled', name, false) } catch (error) { disableError = errorMessage(error) }
      let disabledBundle
      try { disabledBundle = await findBundle(name) } catch (error) {
        status = 'rollback-unknown'; detail = `停用结果无法确认，未恢复任何文件：${errorMessage(error)}`
      }
      if (!detail && (!disabledBundle || disabledBundle.enabled !== false)) {
        detail = `无法确认插件已停用，未恢复任何文件${disableError ? `：${disableError}` : ''}`
      }
      if (!detail) {
        await patchItem(jobId, 0, { status: 'rollback-verifying', detail: '原插件已停用；正在恢复原版本文件并逐字节校验' })
        try {
          await restoreSnapshot(checked.root, checked.pre.dir, checked.pre.manifest)
          await verifyPackageMatchesSnapshot(checked.root, checked.pre.manifest)
        } catch (error) {
          detail = `恢复原版本失败：${errorMessage(error)}`
          try {
            await restoreSnapshot(checked.root, checked.post.dir, checked.post.manifest)
            await verifyPackageMatchesSnapshot(checked.root, checked.post.manifest)
            status = 'rollback-failed'; detail = `恢复原版本失败，已回到修复后的状态并保持停用：${errorMessage(error)}`
          } catch (recoveryError) {
            status = 'rollback-unknown'; detail = `恢复原版本失败，且无法确认已回到安全的修复后状态，请立即检查：${errorMessage(error)}；${errorMessage(recoveryError)}`
          }
        }
      }
      if (!detail) {
        try {
          const after = await findBundle(name)
          if (after && after.enabled === false) {
            status = 'rolled-back'
            detail = `已恢复修复前的原版本${checked.version ? ` ${checked.version}` : ''} 并确认保持停用；AI 修改已撤销。`
          }
          else { status = 'rollback-unknown'; detail = '原版本文件已恢复，但无法确认插件保持停用，请立即检查。' }
        } catch (error) { status = 'rollback-unknown'; detail = `原版本文件已恢复，但重新读取插件状态失败，无法确认停用：${errorMessage(error)}` }
      }
    } catch (error) {
      status = 'rollback-failed'; detail = errorMessage(error)
    }
    await finishRollback(jobId, targetJobId, name, status, detail).catch(() => {})
  }
  async function rollback(request = {}) {
    if (starting) throw new StoreError(409, 'busy', '已有兼容性操作正在准备')
    const targetJobId = String(request.jobId || '')
    const name = String(request.name || '')
    if (!targetJobId || !name) throw new StoreError(400, 'invalid-rollback', '缺少要回退的任务或插件名称')
    starting = true
    try {
      await rollbackTarget(targetJobId, name)
      const jobId = `rollback-${now()}-${id().slice(0, 8)}`
      await service.mutateRepair((repair, draft) => {
        if (draft.lease || repair.active) throw new StoreError(409, 'busy', '已有批量操作或兼容性调整正在进行')
        const targetJob = (repair.jobs || []).find((job) => job.id === targetJobId)
        const item = targetJob?.items?.find((entry) => entry.name === name)
        if (!item || item.status !== 'ai-repaired' || item.rollbackStatus) throw new StoreError(409, 'rollback-unavailable', '只有成功且尚未回退的 AI 兼容修复可以回退')
        repair.active = {
          id: jobId, kind: 'repair-rollback', name: `回退兼容性调整：${name}`, targetJobId, targetName: name, startedAt: now(), finishedAt: null,
          status: 'running', ownerId: String(request.ownerId || 'compat-repair'), currentIndex: 0,
          items: [{ name, version: item.version || '', originalEnabled: item.originalEnabled, status: 'rollback-pending', detail: '等待回退前校验', backupDir: item.backupDir, postBackupDir: item.postBackupDir, startedAt: now(), finishedAt: null }],
        }
        return null
      })
      currentBusy = true
      void runRollback(jobId, targetJobId, name).catch(async (error) => {
        await patchItem(jobId, 0, { status: 'rollback-unknown', detail: `回退过程中出现未分类错误，未自动重试：${errorMessage(error)}`, finishedAt: now() }).catch(() => {})
      }).finally(() => { currentBusy = false })
      return { started: true, jobId, state: await service.getState() }
    } finally { starting = false }
  }
  /** On Host start, interrupted jobs cannot be assumed successful. Restore snapshots that were touched. */
  async function recoverInterrupted() {
    const state = await service.getState()
    const job = state.repair?.active
    if (!job) return
    const isRollback = job.kind === 'repair-rollback'
    for (const item of job.items || []) {
      if (isRollback) {
        if (item.status === 'rollback-pending') {
          item.status = 'rollback-failed'
          item.detail = 'DSH 重启导致回退在开始前中断，未修改文件；可以重新发起回退。'
        } else if (['rollback-running', 'rollback-verifying'].includes(item.status)) {
          try {
            const manifest = await readSnapshotManifest(item.backupDir)
            await managerCall('setBundleEnabled', item.name, false).catch(() => {})
            await restoreSnapshot(path.join(path.resolve(profileDir), 'node_modules', ...item.name.split('/')), item.backupDir, manifest)
            await verifyPackageMatchesSnapshot(path.join(path.resolve(profileDir), 'node_modules', ...item.name.split('/')), manifest)
            item.detail = 'DSH 重启导致回退中断；已尝试恢复原版本并保持停用，但需人工确认，未自动重试。'
          } catch (error) { item.detail = `DSH 重启导致回退中断，恢复结果需要人工核对：${errorMessage(error)}` }
          item.status = 'rollback-unknown'
        }
        continue
      }
      if (item.backupDir && !['ai-repaired', 'official-updated', 'needs-restart'].includes(item.status)) {
        try {
          const manifest = await readSnapshotManifest(item.backupDir)
          const fresh = await findBundle(item.name)
          const root = fresh ? path.join(profileDir, 'node_modules', ...item.name.split('/')) : manifest.root
          await managerCall('setBundleEnabled', item.name, false).catch(() => {})
          await restoreSnapshot(root, item.backupDir, manifest)
          item.detail = `${item.detail || ''} DSH 重启导致任务中断；已恢复原版本并保持停用，未自动重试。`.trim()
        } catch (error) { item.rollbackError = errorMessage(error); item.detail = `${item.detail || ''} 重启恢复失败，请核对原版本：${errorMessage(error)}` }
      }
      if (ACTIVE.has(item.status)) item.status = 'unknown'
    }
    await service.mutateRepair((repair, draft) => {
      if (repair.active?.id !== job.id) return null
      const stamp = now()
      repair.active = null; job.status = 'interrupted'; job.finishedAt = stamp
      job.error = isRollback ? 'DSH 重启或插件重载中断了兼容性回退，未自动重试' : 'DSH 重启或插件重载中断了兼容性调整，未自动重试'
      repair.jobs = [job, ...(repair.jobs || [])].slice(0, 24)
      if (isRollback) {
        job.needsRestart = false
        for (const item of job.items || []) {
          if (item.status !== 'rollback-unknown') continue
          const target = (repair.jobs || []).find((entry) => entry.id === job.targetJobId)
          const targetItem = target?.items?.find((entry) => entry.name === item.name)
          if (targetItem) { targetItem.rollbackStatus = 'rollback-unknown'; targetItem.rollbackDetail = item.detail || ''; targetItem.rollbackedAt = stamp }
        }
        draft.history = [{
          id: job.id, kind: 'repair-rollback', name: job.name, startedAt: job.startedAt, finishedAt: stamp,
          status: job.items.some((item) => item.status === 'rollback-unknown') ? 'partial' : 'failed', needsRestart: false, error: job.error, ownerId: job.ownerId,
          items: job.items.map((item) => ({ name: item.name, before: item.version || '', after: item.version || '', action: 'compatibility-rollback', status: item.status === 'rollback-unknown' ? 'unknown' : 'failed', error: item.detail || job.error })),
        }, ...(draft.history || [])].slice(0, 100)
      }
      draft.cases = [{ id: `case-${isRollback ? 'repair-rollback' : 'repair'}-${stamp}-${id().slice(0, 6)}`, operationId: job.id, kind: isRollback ? 'repair-rollback' : 'repair', title: job.name, createdAt: stamp, updatedAt: stamp, status: 'open', needsRestart: !isRollback, error: isRollback ? '兼容性回退未完成' : job.error, items: job.items.map((item) => ({ name: item.name, status: isRollback ? item.status : 'unknown', error: item.detail || null, recoverable: false })) }, ...(draft.cases || [])].slice(0, 200)
      return null
    })
  }
  return { start, cancel, rollback, isBusy, dispose, recoverInterrupted }
}

export function resolveRepairPaths(env = process.env, profileContext) {
  // DSH Desktop launches the Host without exporting the CLI's DSH_PROFILE_DIR.
  // The launcher-provided profile context is authoritative; environment variables
  // remain a fallback for older launchers and standalone use.
  const runtimeDir = typeof profileContext?.dir === 'string' ? profileContext.dir.trim() : ''
  const runtimeHome = typeof profileContext?.home === 'string' ? profileContext.home.trim() : ''
  const profileDir = runtimeDir || (typeof env?.DSH_PROFILE_DIR === 'string' ? env.DSH_PROFILE_DIR.trim() : '')
  const home = runtimeHome || (typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : '') || (profileDir ? path.resolve(profileDir, '..', '..') : '')
  const resolvedProfile = profileDir ? path.resolve(profileDir) : ''
  return {
    profileDir: resolvedProfile,
    backupRoot: home ? path.join(path.resolve(home), 'plugin-repair-backups', 'dsh-batch-operations') : '',
  }
}

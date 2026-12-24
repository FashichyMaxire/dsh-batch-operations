import { randomUUID } from 'node:crypto'
import { caseFromOperation, StoreError } from './service.js'
import {
  TRASH_RETENTION_MS, classifyRestoreSource, emptyTrashState, isTrashRecordRestorable,
  restoreSpecFor, trashRecordFromBundle,
} from '../shared/recycle-bin.mjs'

const SELF = 'dsh-batch-operations'

function messageOf(error) {
  if (typeof error === 'string') return error
  return String(error?.message || error?.error?.message || error || '未知错误').slice(0, 1000)
}
function hostValue(answer) {
  if (answer && typeof answer === 'object' && typeof answer.ok === 'boolean') {
    if (!answer.ok) throw new Error(messageOf(answer.error))
    return answer.value
  }
  return answer
}
function refusedRemove(name, message) {
  return { changed: false, application: 'failed', stage: 'remove', target: name, error: { code: 'recycle-bin-precheck', message } }
}
function isActive(trash) {
  return Boolean(trash?.records?.some((record) => ['deleting', 'restoring'].includes(record.status)))
}

/** Classify the direct plugin-manager result; no scheduler may retry an unknown outcome. */
export function classifyRemovalResult(result) {
  if (!result || typeof result !== 'object' || typeof result.application !== 'string') return 'unknown'
  // The manager's explicit failure/cancellation is a definite refusal even
  // when it carries the standard error object. Do not call it ambiguous and
  // leave a phantom trash entry behind.
  if (['failed', 'cancelled'].includes(result.application)) return 'not-deleted'
  if (result.error) return 'unknown'
  if (result.application === 'applied' && result.changed === true) return 'deleted'
  if (result.application === 'restart-required' && result.changed === true) return 'deleted'
  if (result.application === 'applied' && result.changed === false) return 'not-deleted'
  return 'unknown'
}

/** A definite install failure keeps the record retryable; contradictions are unknown. */
export function classifyRestoreResult(result) {
  if (!result || typeof result !== 'object' || typeof result.application !== 'string') return 'unknown'
  if (result.error) return result.application === 'failed' || result.application === 'cancelled' ? 'failed' : 'unknown'
  if (result.application === 'failed' || result.application === 'cancelled') return 'failed'
  if (result.application === 'overridden') return 'overridden'
  if (result.changed !== true) return 'unknown'
  if (result.application === 'applied') return 'success'
  if (result.application === 'restart-required') return 'needs-restart'
  return 'unknown'
}

export function createRecycleBinEngine({ service, manager, observer = null, now = Date.now, id = () => randomUUID() }) {
  const clock = () => Number(now())
  function managerCall(name, ...args) {
    const result = manager?.[name]?.(...args)
    if (!result || typeof result.then !== 'function') return Promise.reject(new Error(`Host 插件管理器缺少 ${name}`))
    return result.then(hostValue)
  }
  async function mutate(mutator) { return service.mutateTrash(mutator) }
  async function listOne(name) {
    const list = await managerCall('listBundles', { names: [name] })
    if (!Array.isArray(list)) throw new Error('插件管理器未返回插件清单')
    return list.find((bundle) => bundle?.name === name) || null
  }
  async function verifyInstalled(record) {
    try {
      const found = await listOne(record.name)
      return { known: true, installed: Boolean(found && found.installed !== false && found.version === record.version) }
    } catch { return { known: false, installed: false } }
  }

  async function deleteBundle(name, expectedVersion, ownerId) {
    const stamp = clock()
    const current = await service.getState()
    let bundle
    try {
      const list = await managerCall('listBundles', { names: [name] })
      if (!Array.isArray(list)) throw new Error('插件管理器未返回插件清单')
      bundle = list.find((entry) => entry?.name === name) || null
    } catch { return null }
    if (!bundle || name === SELF || bundle.readOnlyReason || bundle.removable !== true || (expectedVersion && bundle.version !== expectedVersion)) {
      return refusedRemove(name, '插件已变化、不再可删除或不属于回收站可管理的范围，请刷新后重新确认。')
    }
    const meta = trashRecordFromBundle(bundle, { id: `trash-${stamp}-${id().slice(0, 8)}`, now: stamp })
    if (!meta) return refusedRemove(name, '无法记录要删除的插件，请刷新后重试。')
    try {
      await mutate((trash, draft) => {
        if (!draft.lease || draft.lease.operation.kind !== 'delete' || draft.lease.ownerId !== ownerId) throw new StoreError(409, 'lock-required', '删除前需要有效的确认租约，未发送删除请求。')
        if (draft.repair?.active || isActive(trash)) throw new StoreError(409, 'busy', '已有回收站或兼容性操作正在运行。')
        trash.records = trash.records.filter((record) => !(record.name === name && record.status === 'restore-unknown'))
        trash.records.unshift(meta)
        return null
      })
    } catch { return null }
    let raw
    // This request already owns its durable record. The observer must not count
    // the same manager event as a second, automatic deletion.
    observer?.expectManaged?.(name)
    try { raw = await managerCall('removeBundle', name) } catch { raw = null }
    const outcome = raw === null ? 'unknown' : classifyRemovalResult(raw)
    if (outcome === 'deleted') {
      await markAvailable(meta.id)
      return raw
    }
    if (outcome === 'not-deleted') {
      await mutate((trash) => { trash.records = trash.records.filter((record) => record.id !== meta.id) })
      return raw
    }
    // A rejected request may still have removed files. Compare once; never repeat
    // the destructive request itself. A failed list check leaves only a hidden intent.
    try {
      const found = await listOne(name)
      if (found) await mutate((trash) => { trash.records = trash.records.filter((record) => record.id !== meta.id) })
      else await markAvailable(meta.id, { deletedAt: meta.createdAt })
    } catch { /* next Host start will reconcile the durable deleting intent */ }
    return null
  }

  async function markAvailable(recordId, { deletedAt } = {}) {
    const stamp = clock()
    return mutate((trash) => {
      const record = trash.records.find((entry) => entry.id === recordId)
      if (!record || record.status !== 'deleting') return null
      record.status = 'available'
      record.deletedAt = Number.isFinite(deletedAt) ? deletedAt : stamp
      record.expiresAt = record.deletedAt + TRASH_RETENTION_MS
      record.lastError = null
      record.pendingBuilds = []
      trash.records = trash.records.filter((entry) => entry.id === record.id || !(entry.name === record.name && ['available', 'restore-unknown'].includes(entry.status)))
      return record.id
    })
  }

  async function finishRestore(attempt, outcome, detail = {}) {
    const stamp = clock()
    const error = detail.error ? messageOf(detail.error) : null
    return mutate((trash, draft) => {
      if (!draft.lease || draft.lease.operation.id !== attempt.operationId || draft.lease.ownerId !== attempt.ownerId) throw new StoreError(409, 'lease-lost', '回收站恢复租约已丢失，未更新结果。')
      const op = draft.lease.operation
      const item = op.items[0]
      const record = trash.records.find((entry) => entry.id === attempt.recordId)
      draft.lease = null
      op.finishedAt = stamp
      op.needsRestart = false
      op.error = error
      if (outcome === 'success' || outcome === 'needs-restart') {
        op.status = 'completed'
        op.needsRestart = outcome === 'needs-restart'
        item.status = op.needsRestart ? 'needs-restart' : 'done'
        item.error = ''
        trash.records = trash.records.filter((entry) => entry.id !== attempt.recordId)
      } else if (outcome === 'failed' || outcome === 'overridden') {
        const text = error || (outcome === 'overridden' ? '安装被上层配置覆盖，目标版本未安装。' : '插件管理器未完成恢复。')
        const pending = Array.isArray(detail.pendingBuilds) ? detail.pendingBuilds.filter((v) => typeof v === 'string') : []
        op.status = 'failed'; op.error = text; item.status = 'failed'; item.error = text
        if (record) { record.status = 'available'; record.lastError = text; record.pendingBuilds = pending }
      } else {
        const text = error || '恢复结果未知，未自动重试。'
        op.status = 'unknown'; op.error = text; item.status = 'unknown'; item.error = text
        if (record) { record.status = 'restore-unknown'; record.lastError = text; record.pendingBuilds = [] }
      }
      draft.history.unshift(op)
      const issue = caseFromOperation(op, stamp)
      if (issue) draft.cases.unshift(issue)
      return { operationId: attempt.operationId, outcome: outcome === 'overridden' ? 'unknown' : outcome, recordId: attempt.recordId, historyId: op.id, caseId: issue?.id || null }
    })
  }

  async function restore(recordId, ownerId = 'trash-ui') {
    await service.getState()
    const stamp = clock()
    const operationId = `op-${stamp}-${id().slice(0, 8)}`
    const prepared = await mutate((trash, draft) => {
      if (draft.lease || draft.repair?.active) throw new StoreError(409, 'busy', '已有批量操作或兼容性调整正在运行，请稍后再恢复。')
      const record = trash.records.find((entry) => entry.id === recordId)
      if (!record) throw new StoreError(404, 'missing-record', '回收站记录不存在或已清除。')
      if (record.status === 'restoring') throw new StoreError(409, 'busy', '该插件正在尝试恢复。')
      if (record.status !== 'available') throw new StoreError(409, 'not-restorable', record.status === 'restore-unknown' ? '该插件上次恢复结果未知，请先核对当前是否已安装；为避免重复安装，暂不允许再次恢复。' : '该插件当前不可恢复。')
      if (!Number.isFinite(record.expiresAt) || record.expiresAt <= stamp) throw new StoreError(409, 'expired', '回收站记录已超过30天，请重新删除后再恢复。')
      const spec = restoreSpecFor(record)
      if (!spec) throw new StoreError(409, 'unsupported-source', '这条记录没有可精确重新下载的来源；本地链接、未知来源或其他非精确来源不会被恢复。')
      const op = { id: operationId, kind: 'trash-restore', name: `从回收站恢复 ${record.name}`, startedAt: stamp, finishedAt: null, status: 'running', needsRestart: false, error: null, ownerId: String(ownerId).slice(0, 100), items: [{ name: record.name, before: '已从安装列表删除', after: record.version, action: 'restore', status: 'running', error: '' }] }
      draft.lease = { ownerId: op.ownerId, bootId: draft.bootId, expiresAt: stamp + 10 * 60_000, operation: op }
      record.status = 'restoring'; record.attempts += 1; record.lastAttemptAt = stamp; record.lastError = null; record.pendingBuilds = []
      return { operationId, ownerId: op.ownerId, recordId: record.id, name: record.name, version: record.version, wasEnabled: record.wasEnabled, spec }
    })
    const attempt = prepared.result
    const heartbeat = setInterval(() => { void service.command({ command: 'operation.heartbeat', operationId, ownerId: attempt.ownerId }).catch(() => {}) }, 4 * 60_000)
    heartbeat.unref?.()
    let raw = null
    let failure = null
    try {
      raw = await managerCall('installBundle', attempt.spec, { expected: { name: attempt.name, version: attempt.version }, enabled: Boolean(attempt.wasEnabled), saveExact: true, requestId: attempt.operationId })
    } catch (error) { failure = error }
    clearInterval(heartbeat)
    let outcome = failure ? 'unknown' : classifyRestoreResult(raw)
    let error = failure ? failure : raw?.error ? messageOf(raw.error) : null
    let pendingBuilds = Array.isArray(raw?.pendingBuilds) ? raw.pendingBuilds : []
    if (['success', 'needs-restart', 'overridden'].includes(outcome)) {
      const check = await verifyInstalled(attempt)
      if (check.known) {
        if (check.installed) {
          if (outcome === 'overridden') outcome = 'success'
        } else if (outcome === 'overridden') {
          outcome = 'failed'; error = '安装被上层配置覆盖，当前未确认安装目标版本。'
        } else {
          outcome = 'unknown'; error = '安装器返回已接受，但最新插件清单未确认目标名称和版本；请核对后再决定。'
        }
      } else if (outcome === 'overridden') {
        outcome = 'unknown'; error = '安装被上层配置覆盖，且暂时无法核对当前版本。'
      }
    }
    if (outcome === 'failed' || outcome === 'overridden') {
      const buildMessage = pendingBuilds.length ? `需要先明确批准构建脚本：${pendingBuilds.join('、')}` : ''
      error = [error || '插件管理器未完成恢复。', buildMessage].filter(Boolean).join(' ')
    }
    if (outcome === 'overridden') outcome = 'failed'
    const finished = await finishRestore(attempt, outcome, { error, pendingBuilds })
    return { state: finished.state, result: finished.result }
  }

  async function clear(recordId) {
    return mutate((trash, draft) => {
      if (draft.lease || draft.repair?.active || isActive(trash)) throw new StoreError(409, 'busy', '有操作正在进行，暂时不能清除回收站记录。')
      const record = trash.records.find((entry) => entry.id === recordId)
      if (!record) throw new StoreError(404, 'missing-record', '回收站记录不存在或已清除。')
      if (['deleting', 'restoring'].includes(record.status)) throw new StoreError(409, 'busy', '操作进行中，暂时不能清除这条记录。')
      trash.records = trash.records.filter((entry) => entry.id !== recordId)
      return record.id
    })
  }

  async function recoverInterrupted() {
    await service.getState()
    const snapshot = await service.getState()
    if (!manager) return
    for (const record of snapshot.trash?.records || []) {
      if (!['deleting', 'restoring'].includes(record.status)) continue
      let found
      try { found = await listOne(record.name) } catch {
        if (record.status === 'restoring') await mutate((trash) => {
          const target = trash.records.find((entry) => entry.id === record.id)
          if (target?.status === 'restoring') { target.status = 'restore-unknown'; target.lastError = 'DSH 重启中断恢复，暂时无法核对是否已安装；未自动重试。' }
        })
        continue
      }
      if (record.status === 'deleting') {
        if (found) await mutate((trash) => { trash.records = trash.records.filter((entry) => entry.id !== record.id) })
        else await markAvailable(record.id, { deletedAt: record.createdAt })
        continue
      }
      if (found && found.installed !== false && found.version === record.version) {
        await mutate((trash) => { trash.records = trash.records.filter((entry) => entry.id !== record.id) })
      } else if (found && (found.installed !== false || found.version !== record.version)) {
        await mutate((trash) => {
          const target = trash.records.find((entry) => entry.id === record.id)
          if (target?.status === 'restoring') { target.status = 'restore-unknown'; target.lastError = found.version !== record.version ? `DSH 重启后存在不同版本 ${String(found.version || '未知')}，未自动覆盖或重试。` : 'DSH 重启后无法确认恢复是否生效，未自动重试。' }
        })
      } else {
        await mutate((trash) => {
          const target = trash.records.find((entry) => entry.id === record.id)
          if (target?.status === 'restoring') { target.status = 'available'; target.lastError = 'DSH 重启中断了恢复，核对当前仍未安装；未自动重试。' }
        })
      }
    }
  }

  return { deleteBundle, restore, clear, recoverInterrupted }
}

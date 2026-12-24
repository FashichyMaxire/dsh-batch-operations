import { createHash, randomUUID } from 'node:crypto'
import { emptyRepair, normalizeRepairConfig } from '../shared/compat-repair.mjs'
import { emptyTrashState, normalizeTrashState, pruneTrashState } from '../shared/recycle-bin.mjs'

const UI_PREFIX = 'dsh-batch-operations:'
const MAX_UI_VALUE = 512 * 1024
const MAX_HISTORY = 100
const MAX_CASES = 200
export class StoreError extends Error {
  constructor(status, code, message, state) { super(message); this.status = status; this.code = code; this.state = state }
}
const SCHEMA_VERSION = 4
export function emptyState() {
  return { schemaVersion: SCHEMA_VERSION, revision: 0, config: { ui: {}, policy: { maxBump: 'major', overrides: {} }, smartGroups: [], preferences: {} }, history: [], cases: [], lease: null, bootId: randomUUID(), bootCount: 1, scanCache: null, repair: emptyRepair(), trash: emptyTrashState() }
}
export function migrateState(state) {
  if (!state || typeof state !== 'object') return state
  return { ...state, schemaVersion: SCHEMA_VERSION, repair: { ...emptyRepair(), ...(state.repair || {}), config: normalizeRepairConfig(state.repair?.config || {}) }, trash: normalizeTrashState(state.trash) }
}
export function normalizeStoredState(state) {
  const current = state && typeof state === 'object' ? state : emptyState()
  const migrated = migrateState(current)
  const repair = migrated.repair
  const config = repair.config || normalizeRepairConfig({})
  repair.config = config
  return { ...migrated, schemaVersion: SCHEMA_VERSION, repair }
}
function clone(value) { return JSON.parse(JSON.stringify(value)) }
function boundedString(value, max = 2000) { return typeof value === 'string' ? value.slice(0, max) : '' }
function jsonObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  try { return JSON.stringify(value).length <= 1_500_000 ? clone(value) : null } catch { return null }
}
function cleanUi(config) {
  const ui = {}
  for (const [key, value] of Object.entries(config?.ui || {})) {
    if (key.startsWith(UI_PREFIX) && key.length <= 250 && typeof value === 'string' && value.length <= MAX_UI_VALUE) ui[key] = value
  }
  return ui
}
function cleanConfig(raw) {
  const policyRaw = jsonObject(raw?.policy) || {}
  const overrides = {}
  for (const [name, item] of Object.entries(policyRaw.overrides || {}).slice(0, 300)) {
    if (!name || name.length > 240 || !item || typeof item !== 'object') continue
    if (!['inherit', 'major', 'minor', 'patch', 'locked'].includes(item.mode)) continue
    overrides[name] = { mode: item.mode, excludedVersions: Array.isArray(item.excludedVersions) ? item.excludedVersions.filter((v) => typeof v === 'string' && v.length <= 80).slice(0, 100) : [], updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : 0 }
  }
  const smartGroups = Array.isArray(raw?.smartGroups) ? raw.smartGroups.slice(0, 60).filter((g) => g && typeof g === 'object' && typeof g.name === 'string' && g.rule).map((g) => jsonObject(g)).filter(Boolean) : []
  return {
    ui: cleanUi(raw),
    policy: { maxBump: ['major', 'minor', 'patch'].includes(policyRaw.maxBump) ? policyRaw.maxBump : 'major', overrides },
    smartGroups,
    preferences: jsonObject(raw?.preferences) || {},
  }
}
function validOperation(op) {
  return op && typeof op.id === 'string' && typeof op.kind === 'string' && Array.isArray(op.items)
}
export function caseFromOperation(op, now) {
  const failed = op.items.filter((item) => ['failed', 'unknown', 'needs-restart'].includes(item.status))
  if (!failed.length && !op.needsRestart && op.status === 'completed') return null
  return {
    id: `case-${now}-${randomUUID().slice(0, 8)}`, operationId: op.id, kind: op.kind, title: op.name || op.kind,
    createdAt: now, updatedAt: now, status: 'open', needsRestart: Boolean(op.needsRestart),
    error: boundedString(op.error, 1000) || null,
    items: failed.slice(0, 500).map((item) => ({ name: boundedString(item.name, 240), status: item.status, error: boundedString(item.error, 1000) || null, recoverable: item.recoverable !== false })),
  }
}
export function recoverInterrupted(state, now = Date.now()) {
  if (!state.lease) return state
  const op = state.lease.operation
  if (state.lease.expiresAt > now && state.lease.bootId === state.bootId) return state
  const interrupted = { ...op, status: 'unknown', needsRestart: true, finishedAt: now, error: '操作期间 DSH 重启或会话中断；不会自动重试，请先核对当前状态。', items: op.items.map((item) => ['running', 'pending', 'waiting'].includes(item.status) ? { ...item, status: 'unknown', error: '操作过程中断，结果未知' } : item) }
  const next = { ...state, lease: null, history: [{ ...interrupted, recovered: true }, ...state.history].slice(0, MAX_HISTORY) }
  const issue = caseFromOperation(interrupted, now)
  if (issue) next.cases = [issue, ...state.cases].slice(0, MAX_CASES)
  return next
}
export function createStoreService({ read, write, now = Date.now, id = () => randomUUID(), bootId = randomUUID() }) {
  let previews = new Map()
  let writeQueue = Promise.resolve()
  async function snapshot() { return clone(await read()) }
  async function commitNow(mutator, expectedRevision) {
    const stored = await read()
    if (expectedRevision !== undefined && expectedRevision !== stored.revision) throw new StoreError(409, 'conflict', '数据已被其他页面修改，已刷新到最新状态；请确认后重试。', await snapshot())
    const current = pruneTrashState(stored.trash, now())?.records?.length === stored.trash?.records?.length ? stored : { ...stored, trash: pruneTrashState(stored.trash, now()) }
    const draft = clone(current)
    const result = await mutator(draft)
    draft.revision = current.revision + 1
    draft.history = draft.history.slice(0, MAX_HISTORY)
    draft.cases = draft.cases.slice(0, MAX_CASES)
    await write(draft)
    return { state: await snapshot(), result: result === undefined ? null : clone(result) }
  }
  function commit(mutator, expectedRevision) {
    const run = writeQueue.then(() => commitNow(mutator, expectedRevision), () => commitNow(mutator, expectedRevision))
    writeQueue = run.then(() => undefined, () => undefined)
    return run
  }
  async function mutateRepair(mutator) {
    return commit(async (draft) => {
      draft.repair = migrateState(draft).repair
      return mutator(draft.repair, draft)
    })
  }
  async function mutateTrash(mutator) {
    return commit(async (draft) => {
      draft.trash = normalizeTrashState(draft.trash)
      return mutator(draft.trash, draft)
    })
  }
  async function getState() {
    const current = await read()
    let next = pruneTrashState(current.trash, now())?.records?.length === current.trash?.records?.length ? current : { ...current, trash: pruneTrashState(current.trash, now()) }
    if (next.lease && (next.lease.expiresAt <= now() || next.lease.bootId !== next.bootId)) next = recoverInterrupted(next, now())
    if (next === current) return clone(current)
    next.revision = current.revision + 1
    await write(next)
    return clone(next)
  }
  async function previewImport(data) {
    if (!data || data.formatVersion !== 1 || !data.config || typeof data.config !== 'object') throw new StoreError(400, 'invalid-import', '不是受支持的配置备份（需要 formatVersion: 1）。')
    const config = cleanConfig(data.config)
    const current = await read()
    const token = id()
    previews.set(token, { config, expiresAt: now() + 5 * 60_000 })
    const summary = { groups: config.smartGroups.length, overrides: Object.keys(config.policy.overrides).length, uiEntries: Object.keys(config.ui).length }
    return { token, summary, digest: createHash('sha256').update(JSON.stringify(config)).digest('hex').slice(0, 16), baseRevision: current.revision, expiresAt: previews.get(token).expiresAt }
  }
  async function command(input) {
    if (!input || typeof input !== 'object' || typeof input.command !== 'string') throw new StoreError(400, 'invalid-command', '无效命令')
    return commit(async (draft) => {
      const stamp = now()
      switch (input.command) {
        case 'ui.set': {
          const key = boundedString(input.key, 250)
          if (!key.startsWith(UI_PREFIX)) throw new StoreError(400, 'invalid-key', '不允许的存储键')
          if (input.value === null || input.value === undefined) delete draft.config.ui[key]
          else if (typeof input.value === 'string' && input.value.length <= MAX_UI_VALUE) draft.config.ui[key] = input.value
          else throw new StoreError(400, 'invalid-value', '存储值无效或过大')
          return null
        }
        case 'config.merge': {
          const patch = input.patch
          if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new StoreError(400, 'invalid-config', '无效设置')
          if (Array.isArray(patch.smartGroups)) draft.config.smartGroups = cleanConfig({ smartGroups: patch.smartGroups }).smartGroups
          if (patch.policy) draft.config.policy = cleanConfig({ policy: { ...draft.config.policy, ...patch.policy } }).policy
          if (patch.preferences && typeof patch.preferences === 'object') draft.config.preferences = { ...draft.config.preferences, ...(jsonObject(patch.preferences) || {}) }
          return null
        }
        case 'repair.update': {
          if (!draft.repair) draft.repair = emptyRepair()
          const patch = input.patch && typeof input.patch === 'object' && !Array.isArray(input.patch) ? input.patch : {}
          draft.repair.config = normalizeRepairConfig({ ...(draft.repair.config || {}), ...patch })
          return clone(draft.repair.config)
        }
        case 'operation.begin': {
          if (draft.lease || draft.repair?.active || draft.trash?.records?.some((record) => ['deleting', 'restoring'].includes(record.status))) throw new StoreError(409, 'busy', '已有批量操作、回收站操作或兼容性调整正在运行。')
          const kind = boundedString(input.kind, 60)
          if (!kind) throw new StoreError(400, 'invalid-kind', '缺少操作类型')
          const items = Array.isArray(input.items) ? input.items.slice(0, 5000).map((item) => ({ name: boundedString(item?.name, 240), before: boundedString(item?.before, 500), after: boundedString(item?.after, 500), action: boundedString(item?.action, 60), status: 'pending', error: '' })) : []
          const op = { id: `op-${stamp}-${id().slice(0, 8)}`, kind, name: boundedString(input.name, 240), startedAt: stamp, finishedAt: null, status: 'running', needsRestart: false, error: null, ownerId: boundedString(input.ownerId, 100), items }
          draft.lease = { ownerId: op.ownerId, bootId: draft.bootId, expiresAt: stamp + 10 * 60_000, operation: op }
          return { operationId: op.id }
        }
        case 'operation.heartbeat': {
          if (!draft.lease || draft.lease.operation.id !== input.operationId || draft.lease.ownerId !== input.ownerId) throw new StoreError(409, 'lease-lost', '操作租约已丢失')
          draft.lease.expiresAt = stamp + 10 * 60_000
          return null
        }
        case 'operation.item': {
          if (!draft.lease || draft.lease.operation.id !== input.operationId || draft.lease.ownerId !== input.ownerId) throw new StoreError(409, 'lease-lost', '操作租约已丢失')
          const item = draft.lease.operation.items[Number(input.index)]
          if (!item) throw new StoreError(400, 'invalid-index', '无效条目')
          const status = boundedString(input.status, 30)
          if (!['pending', 'running', 'done', 'failed', 'unknown', 'needs-restart', 'skipped'].includes(status)) throw new StoreError(400, 'invalid-status', '无效状态')
          item.status = status
          if (input.before !== undefined) item.before = boundedString(input.before, 500)
          if (input.after !== undefined) item.after = boundedString(input.after, 500)
          if (input.error !== undefined) item.error = boundedString(input.error, 1000)
          return null
        }
        case 'operation.finish': {
          if (!draft.lease || draft.lease.operation.id !== input.operationId || draft.lease.ownerId !== input.ownerId) throw new StoreError(409, 'lease-lost', '操作租约已丢失')
          const op = draft.lease.operation
          op.finishedAt = stamp
          op.status = ['completed', 'failed', 'partial', 'cancelled', 'unknown'].includes(input.status) ? input.status : 'unknown'
          op.needsRestart = Boolean(input.needsRestart)
          op.error = boundedString(input.error, 1000) || null
          draft.lease = null
          draft.history.unshift(op)
          const issue = caseFromOperation(op, stamp)
          if (issue) draft.cases.unshift(issue)
          return { historyId: op.id, caseId: issue?.id || null }
        }
        case 'case.resolve': {
          const item = draft.cases.find((c) => c.id === input.caseId)
          if (!item) throw new StoreError(404, 'missing-case', '问题记录不存在')
          item.status = input.status === 'dismissed' ? 'dismissed' : 'resolved'
          item.updatedAt = stamp
          item.note = boundedString(input.note, 1000)
          return null
        }
        case 'history.clear': {
          if (draft.lease || draft.repair?.active || draft.trash?.records?.some((record) => ['deleting', 'restoring'].includes(record.status))) throw new StoreError(409, 'busy', '操作进行中不能清理历史')
          draft.history = []
          draft.cases = draft.cases.filter((c) => c.status === 'open')
          return null
        }
        case 'scan.cache': {
          draft.scanCache = jsonObject({ savedAt: stamp, data: input.cache })
          return null
        }
        case 'import.commit': {
          const preview = previews.get(input.token)
          previews.delete(input.token)
          if (!preview || preview.expiresAt < stamp) throw new StoreError(409, 'expired-preview', '导入预览已过期，请重新预览。')
          draft.config = preview.config
          return null
        }
        default: throw new StoreError(400, 'unknown-command', '未知命令')
      }
    }, input.expectedRevision)
  }
  async function boot() {
    const current = await read()
    if (current.bootId === bootId) return clone(current)
    const draft = clone(current)
    draft.bootId = bootId
    draft.bootCount = (draft.bootCount || 1) + 1
    if (draft.lease) {
      const op = draft.lease.operation
      op.status = 'unknown'; op.needsRestart = true; op.error = 'DSH 重启或页面进程已退出，结果未知'; op.finishedAt = now()
      op.items = op.items.map((item) => ['running', 'pending'].includes(item.status) ? { ...item, status: 'unknown', error: '进程中断，结果未知' } : item)
      draft.history.unshift({ ...op, recovered: true })
      const issue = caseFromOperation(op, now())
      if (issue) draft.cases.unshift(issue)
      draft.lease = null
    }
    draft.history = draft.history.slice(0, MAX_HISTORY)
    draft.cases = draft.cases.slice(0, MAX_CASES)
    await write(draft)
    return clone(draft)
  }
  return { boot, getState, command, previewImport, mutateRepair, mutateTrash, bootId }
}

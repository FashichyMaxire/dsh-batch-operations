import { displayForPlugin, normalizePluginDisplay, pluginMatchesQuery } from './plugin-name.mjs'
import { parseSemver } from './policy.mjs'

/** A deleted plugin stays visible for this long. The trash never stores its files. */
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
export const TRASH_STATE_VERSION = 2
export const TRASH_SOURCE_KINDS = Object.freeze(['registry', 'git-pinned', 'remote-tarball', 'local', 'unknown'])
export const TRASH_STATUSES = Object.freeze(['deleting', 'available', 'restoring', 'restore-unknown'])
export const TRASH_CAPTURE_ORIGINS = Object.freeze(['batch', 'observed'])
const MAX_RECORDS = 1000
const MAX_PENDING_REMOVALS = 200
const PKG_NAME = /^(?:@[a-zA-Z0-9][a-zA-Z0-9._~-]*\/)?[a-zA-Z0-9][a-zA-Z0-9._~-]*$/
// Git installs are restorable only when the recorded reference pins a commit.
const PINNED_GIT = /^(?:github:|gitlab:|bitbucket:|git\+https?:|git\+ssh:)[^\s#\\]+#[0-9a-fA-F]{40}(?:#[^\s]*)?$/
const LOCAL_SOURCE = /^(?:file:|link:|workspace:|[a-zA-Z]:[\\/]|[/\\]|\.\.?[\\/])/

/** A pinned Git URL must not retain passwords or personal access tokens. */
function safePinnedGit(source) {
  if (typeof source !== 'string' || source.length > 4096 || !PINNED_GIT.test(source)) return false
  const match = /^git\+(https?|ssh):\/\/([^/]+)\//i.exec(source)
  if (!match || !match[2].includes('@')) return true
  const authority = match[2]
  const userInfo = authority.slice(0, authority.lastIndexOf('@'))
  // `git@host` is an ordinary SSH account name. Any other user-info can be a
  // secret, and HTTP user-info without a password may still be a token.
  return match[1].toLowerCase() === 'ssh' && /^git$/i.test(userInfo)
}

export function emptyTrashState() {
  return {
    version: TRASH_STATE_VERSION, records: [], pending: [],
    observer: { enabled: false, lastEventAt: null, lastConfirmedAt: null, lastError: null },
  }
}

function text(value, max = 240) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}
function stamp(value) {
  return Number.isFinite(value) && value >= 0 ? value : null
}

/** Classify a fresh BundleInfo without retaining local paths or installing anything. */
export function classifyRestoreSource(bundle) {
  const name = text(bundle?.name, 240)
  const version = text(bundle?.version, 120)
  const source = typeof bundle?.source === 'string' ? bundle.source.trim() : ''
  if (!name) return { sourceKind: 'unknown', source: null }
  if (bundle?.update === 'git' || PINNED_GIT.test(source)) {
    return safePinnedGit(source) ? { sourceKind: 'git-pinned', source } : { sourceKind: 'unknown', source: null }
  }
  if (/^https?:\/\//i.test(source) && source.length <= 2048 && !/\s/.test(source)) {
    try {
      const url = new URL(source)
      if (!url.username && !url.password && ['http:', 'https:'].includes(url.protocol)) return { sourceKind: 'remote-tarball', source }
    } catch { /* fall through */ }
    return { sourceKind: 'unknown', source: null }
  }
  if (LOCAL_SOURCE.test(source)) return { sourceKind: 'local', source: null }
  const registryMarked = bundle?.update === 'registry'
  const registrySource = source === `${name}@${version}` || (source.startsWith(`${name}@`) && !/[\\/]/.test(source.slice(name.length + 1)))
  if (PKG_NAME.test(name) && parseSemver(version) && (registryMarked || registrySource)) return { sourceKind: 'registry', source: null }
  return { sourceKind: 'unknown', source: null }
}

/** Keep only lightweight, explicitly recognized metadata; never copy package bytes. */
export function trashRecordFromBundle(bundle, { id, now = Date.now(), captureOrigin = 'batch' } = {}) {
  const name = text(bundle?.name, 240)
  if (!name || typeof id !== 'string' || !id) return null
  const when = Number.isFinite(now) ? now : Date.now()
  const source = classifyRestoreSource(bundle)
  return {
    id: id.slice(0, 120), name, display: displayForPlugin(bundle, name), moduleName: text(bundle?.moduleName, 240) || null,
    version: text(bundle?.version, 120), wasEnabled: bundle?.enabled === true, ...source, status: 'deleting', createdAt: when,
    deletedAt: null, expiresAt: null, attempts: 0, lastError: null, lastAttemptAt: null, pendingBuilds: [],
    captureOrigin: captureOrigin === 'observed' ? 'observed' : 'batch',
  }
}

export function normalizeTrashRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const id = text(raw.id, 120), name = text(raw.name, 240), createdAt = stamp(raw.createdAt)
  if (!id || !name || createdAt === null || !TRASH_STATUSES.includes(raw.status)) return null
  const sourceKind = TRASH_SOURCE_KINDS.includes(raw.sourceKind) ? raw.sourceKind : 'unknown'
  const record = {
    id, name, display: normalizePluginDisplay(raw.display, name), moduleName: text(raw.moduleName, 240) || null,
    version: text(raw.version, 120), wasEnabled: raw.wasEnabled === true, sourceKind,
    captureOrigin: raw.captureOrigin === 'observed' ? 'observed' : 'batch',
    status: raw.status, createdAt, deletedAt: stamp(raw.deletedAt), expiresAt: null,
    attempts: Number.isInteger(raw.attempts) && raw.attempts >= 0 ? Math.min(raw.attempts, 1000) : 0,
    lastError: text(raw.lastError, 1000) || null, lastAttemptAt: stamp(raw.lastAttemptAt),
    pendingBuilds: Array.isArray(raw.pendingBuilds) ? Array.from(new Set(raw.pendingBuilds.filter((v) => typeof v === 'string').map((v) => v.slice(0, 200)))).slice(0, 100) : [],
  }
  if (sourceKind === 'git-pinned' && safePinnedGit(raw.source)) record.source = raw.source
  if (sourceKind === 'remote-tarball' && typeof raw.source === 'string') {
    try {
      const url = new URL(raw.source)
      if (!url.username && !url.password && ['http:', 'https:'].includes(url.protocol) && raw.source.length <= 2048) record.source = raw.source
    } catch { /* not restorable after normalization */ }
  }
  if (record.deletedAt !== null) record.expiresAt = record.deletedAt + TRASH_RETENTION_MS
  return record
}

/** A removal observed from the manager is only a candidate until a later inventory read confirms it. */
export function normalizePendingRemoval(raw) {
  if (!raw || typeof raw !== 'object' || raw.status !== 'available') return null
  const record = normalizeTrashRecord(raw)
  const operationId = text(raw.operationId, 160)
  const dueAt = stamp(raw.dueAt)
  if (!record || record.captureOrigin !== 'observed' || !operationId || dueAt === null || record.deletedAt === null) return null
  return { ...record, status: 'available', operationId, dueAt }
}

function normalizeObserverState(raw) {
  const observer = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return {
    enabled: observer.enabled === true,
    lastEventAt: stamp(observer.lastEventAt),
    lastConfirmedAt: stamp(observer.lastConfirmedAt),
    lastError: text(observer.lastError, 1000) || null,
  }
}

export function normalizeTrashState(raw) {
  const records = []
  for (const item of Array.isArray(raw?.records) ? raw.records.slice(0, MAX_RECORDS) : []) {
    const record = normalizeTrashRecord(item)
    if (record) records.push(record)
  }
  const pending = []
  for (const item of Array.isArray(raw?.pending) ? raw.pending.slice(-MAX_PENDING_REMOVALS) : []) {
    const candidate = normalizePendingRemoval(item)
    if (candidate) pending.push(candidate)
  }
  return { version: TRASH_STATE_VERSION, records, pending, observer: normalizeObserverState(raw?.observer) }
}

/** Expiry only removes metadata. An in-flight operation is resolved by its engine first. */
export function pruneTrashRecords(records, now = Date.now()) {
  return (Array.isArray(records) ? records : []).filter((record) => {
    if (!record || !TRASH_STATUSES.includes(record.status)) return false
    if (['deleting', 'restoring'].includes(record.status)) return true
    return Number.isFinite(record.expiresAt) && record.expiresAt > now
  })
}

export function pruneTrashState(raw, now = Date.now()) {
  const state = normalizeTrashState(raw)
  return { ...state, records: pruneTrashRecords(state.records, now) }
}

export function isTrashRecordRestorable(record) {
  if (!record || typeof record !== 'object' || !PKG_NAME.test(String(record.name || ''))) return false
  if (record.status !== 'available') return false
  if (record.sourceKind === 'registry') return Boolean(parseSemver(record.version))
  if (record.sourceKind === 'git-pinned') return Boolean(parseSemver(record.version)) && safePinnedGit(record.source)
  if (record.sourceKind === 'remote-tarball') {
    try { const url = new URL(record.source); return Boolean(parseSemver(record.version)) && !url.username && !url.password && ['http:', 'https:'].includes(url.protocol) } catch { return false }
  }
  return false
}

/** The exact spec passed back to the plugin manager during an explicit restore. */
export function restoreSpecFor(record) {
  if (!isTrashRecordRestorable(record)) return null
  if (record.sourceKind === 'registry') return `${record.name}@${record.version}`
  return record.source
}

export function searchTrashRecords(records, query) {
  return (Array.isArray(records) ? records : []).filter((record) => pluginMatchesQuery(record, query))
}

export function trashDaysRemaining(record, now = Date.now()) {
  if (!record || !Number.isFinite(record.expiresAt)) return 0
  return Math.max(0, Math.ceil((record.expiresAt - now) / (24 * 60 * 60 * 1000)))
}

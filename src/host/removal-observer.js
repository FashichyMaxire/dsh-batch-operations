import { randomUUID } from 'node:crypto'
import { TRASH_RETENTION_MS, trashRecordFromBundle } from '../shared/recycle-bin.mjs'

/**
 * DSH updates remove the installed version before installing the next one.
 * Wait briefly and inspect the inventory again before turning an observed
 * removal into a recycle-bin record. This observer never installs, deletes,
 * retries a plugin operation, or reads package files.
 */
export const OBSERVATION_GRACE_MS = 10_000
const MAX_UNSAVED = 200

function hostValue(answer) {
  if (!answer || typeof answer !== 'object' || typeof answer.ok !== 'boolean') return answer
  if (answer.ok) return answer.value
  const error = answer.error
  throw new Error(typeof error === 'string' ? error : (error?.message || '插件管理器请求失败'))
}

function errorText(error) {
  return String(error?.message || error || '插件管理器请求失败').slice(0, 1000)
}

function installed(bundle) {
  return Boolean(bundle && typeof bundle.name === 'string' && bundle.name && bundle.installed !== false && bundle.availability !== 'missing')
}

export function createRemovalObserver({
  service, manager, subscribe, now = Date.now, id = () => randomUUID(),
  schedule = (fn, delay) => setTimeout(fn, delay), unschedule = clearTimeout,
  graceMs = OBSERVATION_GRACE_MS, onError = () => {},
}) {
  const clock = () => now()
  const tick = Number.isFinite(graceMs) && graceMs >= 0 ? graceMs : OBSERVATION_GRACE_MS
  let disposed = false
  let started = false
  let startPromise = null
  let tail = Promise.resolve()
  let timer = null
  let timerDue = null
  let unsubscribe = null
  let cache = new Map()
  const active = new Map()
  const expectedManaged = new Map()
  const unsaved = new Map()

  function enqueue(task) {
    const run = tail.then(task, task)
    tail = run.then(() => undefined, () => undefined)
    return run
  }

  async function setObserver(patch) {
    try {
      await service.mutateTrash((trash) => { Object.assign(trash.observer, patch) })
    } catch (error) { onError(error) }
  }

  async function reportError(error) {
    onError(error)
    try {
      await service.mutateTrash((trash) => { trash.observer.lastError = errorText(error) })
    } catch { /* the original event or inventory error is still isolated from the manager */ }
  }

  async function listBundles(options = {}) {
    if (!manager || typeof manager.listBundles !== 'function') throw new Error('当前 Host 无法读取插件清单')
    const bundles = hostValue(await manager.listBundles(options))
    if (!Array.isArray(bundles)) throw new Error('插件清单响应格式无效')
    return bundles
  }

  async function refreshInventory(names = null) {
    const listed = names?.length ? [...new Set(names)] : null
    const bundles = await listBundles(listed ? { names: listed } : {})
    if (listed) {
      for (const bundle of bundles) if (installed(bundle)) cache.set(bundle.name, bundle)
    } else {
      const next = new Map()
      for (const bundle of bundles) if (installed(bundle)) next.set(bundle.name, bundle)
      cache = next
    }
  }

  function activeTarget(name) {
    for (const operation of active.values()) if (operation.target === name) return true
    return false
  }

  function consumeExpectedManaged(name) {
    const until = expectedManaged.get(name)
    if (until === undefined) return false
    expectedManaged.delete(name)
    return clock() <= until
  }

  async function metadataForRemoval(name, event) {
    const cached = cache.get(name)
    if (cached) return cached
    try {
      await refreshInventory([name])
      const fetched = cache.get(name)
      if (fetched) return fetched
    } catch (error) {
      onError(error)
    }
    return { name, version: typeof event.version === 'string' ? event.version : '', installed: true, enabled: false }
  }

  async function savePending(operation, bundle, settledAt) {
    if (disposed) return
    const record = trashRecordFromBundle(bundle, {
      id: `trash-${settledAt}-${String(id()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'observed'}`,
      now: settledAt, captureOrigin: 'observed',
    })
    if (!record) return
    const pending = {
      ...record, status: 'available', deletedAt: settledAt, expiresAt: settledAt + TRASH_RETENTION_MS,
      operationId: operation.id, dueAt: settledAt + tick,
    }
    try {
      await service.mutateTrash((trash) => {
        if (trash.pending.some((item) => item.operationId === operation.id) || trash.records.some((item) => item.id === pending.id)) return
        trash.pending.push(pending)
        if (trash.pending.length > 200) trash.pending.splice(0, trash.pending.length - 200)
        trash.observer.lastEventAt = settledAt
      })
    } catch (error) {
      unsaved.set(operation.id, pending)
      while (unsaved.size > MAX_UNSAVED) unsaved.delete(unsaved.keys().next().value)
      await reportError(error)
    }
  }

  async function processEvent(event) {
    if (disposed || !event || typeof event !== 'object') return
    const operationId = typeof event.id === 'string' ? event.id : ''
    const target = typeof event.target === 'string' ? event.target : ''
    if (event.phase === 'started') {
      if (!operationId || !target) return
      const reason = typeof event.reason === 'string' ? event.reason : ''
      let managed = false
      let bundle = null
      if (reason === 'remove') {
        managed = consumeExpectedManaged(target)
        if (!managed) bundle = await metadataForRemoval(target, event)
      }
      active.set(operationId, { id: operationId, target, reason, bundle, managed, version: event.version || '' })
      return
    }
    const previous = operationId ? active.get(operationId) : null
    if (previous) active.delete(operationId)
    if (previous?.reason === 'remove' && !previous.managed) {
      const bundle = previous.bundle || await metadataForRemoval(previous.target, event)
      await savePending(previous, bundle, clock())
    }
    if (operationId) {
      try { await refreshInventory() } catch (error) { await reportError(error) }
    }
    arm(tick)
  }

  function arm(delay) {
    if (disposed) return
    const dueAt = clock() + Math.max(0, delay)
    // A new earlier deadline (for example an unsaved observation) must not be
    // hidden behind an already scheduled far-away pending-expiry timer.
    if (timer !== null && timerDue <= dueAt) return
    if (timer !== null) unschedule(timer)
    timerDue = dueAt
    timer = schedule(() => {
      timer = null
      timerDue = null
      void enqueue(flushInternal).catch((error) => reportError(error))
    }, Math.max(0, delay))
    timer?.unref?.()
  }

  function armNext(pending) {
    if (disposed || !pending?.length) return
    const current = clock()
    let next = Infinity
    for (const item of pending) {
      next = Math.min(next, activeTarget(item.name) ? current + tick : item.dueAt)
    }
    if (Number.isFinite(next)) arm(Math.max(0, next - current))
  }

  async function retryUnsaved() {
    for (const [operationId, pending] of [...unsaved]) {
      try {
        await service.mutateTrash((trash) => {
          if (!trash.pending.some((item) => item.operationId === operationId)) trash.pending.push(pending)
          if (trash.pending.length > 200) trash.pending.splice(0, trash.pending.length - 200)
        })
        unsaved.delete(operationId)
      } catch (error) {
        await reportError(error)
        break
      }
    }
  }

  async function flushInternal() {
    if (disposed) return
    if (unsaved.size) await retryUnsaved()
    let state
    try { state = await service.getState() } catch (error) {
      await reportError(error)
      arm(tick)
      return
    }
    const pending = state.trash?.pending || []
    const due = pending.filter((item) => item.dueAt <= clock() && !activeTarget(item.name))
    if (!due.length) {
      armNext(pending)
      if (unsaved.size) arm(tick)
      return
    }
    let bundles
    try {
      bundles = await listBundles({ names: [...new Set(due.map((item) => item.name))] })
    } catch (error) {
      await reportError(error)
      arm(Math.max(1000, Math.min(tick, 30_000)))
      return
    }
    const present = new Set(bundles.filter(installed).map((bundle) => bundle.name))
    const dueIds = new Set(due.map((item) => item.id))
    const confirmedAt = clock()
    try {
      await service.mutateTrash((trash) => {
        const remaining = []
        let checked = 0
        for (const item of trash.pending) {
          if (!dueIds.has(item.id) || activeTarget(item.name)) {
            remaining.push(item)
            continue
          }
          checked++
          if (present.has(item.name)) continue
          // A live record belongs to another operation; let that operation settle it.
          if (trash.records.some((record) => record.name === item.name && ['deleting', 'restoring'].includes(record.status))) continue
          if (trash.records.some((record) => record.id === item.id)) continue
          // Our own batch delete already owns the durable record. Its event is
          // normally excluded with expectManaged; this also covers a delayed or
          // missed event without replacing that record with a second one.
          if (trash.records.some((record) =>
            record.name === item.name && record.captureOrigin === 'batch'
            && ['available', 'restore-unknown'].includes(record.status)
            && Math.abs((record.deletedAt || record.createdAt) - item.deletedAt) <= tick)) continue
          trash.records = trash.records.filter((record) => !(record.name === item.name && ['available', 'restore-unknown'].includes(record.status)))
          const { operationId: _operationId, dueAt: _dueAt, ...record } = item
          trash.records.unshift({
            ...record, status: 'available', captureOrigin: 'observed',
            deletedAt: item.deletedAt, expiresAt: item.deletedAt + TRASH_RETENTION_MS,
          })
        }
        trash.pending = remaining
        if (checked) {
          trash.observer.lastConfirmedAt = confirmedAt
          trash.observer.lastError = null
        }
      })
    } catch (error) {
      await reportError(error)
      arm(tick)
      return
    }
    const after = await service.getState().catch(() => null)
    armNext(after?.trash?.pending || pending)
    if (unsaved.size) arm(tick)
  }

  async function initialize() {
    if (disposed) return
    try { unsubscribe = subscribe?.((event) => { void handleEvent(event) }) || null } catch (error) { await reportError(error) }
    if (!manager || typeof manager.listBundles !== 'function') {
      await setObserver({ enabled: false, lastError: '当前 Host 没有可订阅的插件管理器操作事件' })
      return
    }
    let listError = null
    try { await refreshInventory() } catch (error) { listError = error }
    try {
      const earliest = clock() + tick
      await service.mutateTrash((trash) => {
        for (const item of trash.pending) item.dueAt = Math.max(item.dueAt, earliest)
        trash.observer.enabled = true
        trash.observer.lastError = listError ? errorText(listError) : null
      })
    } catch (error) { await reportError(error); return }
    if (listError) onError(listError)
    await flushInternal()
  }

  function handleEvent(event) {
    return enqueue(() => processEvent(event)).catch((error) => reportError(error))
  }

  function start() {
    if (startPromise) return startPromise
    started = true
    startPromise = enqueue(initialize).catch((error) => reportError(error))
    return startPromise
  }

  function flush() {
    return enqueue(flushInternal).catch((error) => reportError(error))
  }

  /** The recycle-bin engine calls this immediately before its own removeBundle request. */
  function expectManaged(name) {
    if (typeof name === 'string' && name) expectedManaged.set(name, clock() + Math.max(tick * 3, 60_000))
  }

  function dispose() {
    disposed = true
    if (timer !== null) unschedule(timer)
    timer = null
    timerDue = null
    try { unsubscribe?.() } catch (error) { onError(error) }
    unsubscribe = null
    active.clear()
    expectedManaged.clear()
    unsaved.clear()
    cache.clear()
  }

  return { start, handleEvent, flush, expectManaged, dispose, isStarted: () => started }
}

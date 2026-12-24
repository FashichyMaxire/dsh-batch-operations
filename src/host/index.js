import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { createStoreService, emptyState, normalizeStoredState, StoreError } from './service.js'
import { createConfiguredModel, createRepairEngine, resolveRepairPaths } from './repair.js'
import { createRecycleBinEngine } from './recycle-bin.js'
import { createRemovalObserver } from './removal-observer.js'

const StateSchema = z.object({
  schemaVersion: z.number().int().positive(), revision: z.number().int().nonnegative(),
  config: z.object({ ui: z.record(z.string(), z.string()), policy: z.record(z.string(), z.unknown()), smartGroups: z.array(z.record(z.string(), z.unknown())), preferences: z.record(z.string(), z.unknown()) }),
  history: z.array(z.record(z.string(), z.unknown())), cases: z.array(z.record(z.string(), z.unknown())),
  lease: z.record(z.string(), z.unknown()).nullable(), bootId: z.string(), bootCount: z.number().int().positive(), scanCache: z.record(z.string(), z.unknown()).nullable(),
  repair: z.record(z.string(), z.unknown()).optional(),
}).passthrough()
// Storage domain names only allow lowercase letters, digits and underscores.
const domainSpec = { name: 'dsh_batch_operations', version: 1, tables: {}, global: { schema: StateSchema, initial: emptyState() } }
const PREFIX = '/api/dsh-batch-operations'

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  res.end(JSON.stringify(body))
}
async function readJson(req) {
  const chunks = []; let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 2_000_000) throw new StoreError(413, 'too-large', '请求内容过大')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch { throw new StoreError(400, 'invalid-json', '请求 JSON 无效') }
}
export const inject = ['webServer', 'storageDomain']
export function apply(ctx) {
  let disposed = false
  let service = null
  let repairEngine = null
  let trashEngine = null
  let removalObserver = null
  let unavailable = null
  const ready = ctx.storageDomain.open(domainSpec).then(async (domain) => {
    const holder = { value: null }
    service = createStoreService({
      bootId: randomUUID(), now: Date.now,
      read: async () => holder.value ??= normalizeStoredState(cloneState(domain.global.get())),
      write: async (state) => { holder.value = cloneState(state); await domain.global.set(cloneState(state)); holder.value = cloneState(domain.global.get()) },
    })
    await service.boot()
    const manager = ctx.get?.('pluginManager')
    removalObserver = createRemovalObserver({
      service, manager, subscribe: (handler) => ctx.on('plugin-manager/operation', handler),
    })
    trashEngine = createRecycleBinEngine({ service, manager, observer: removalObserver })
    await trashEngine.recoverInterrupted().catch(() => {})
    const paths = resolveRepairPaths(process.env, ctx.profileContext)
    repairEngine = createRepairEngine({
      service, manager: ctx.get?.('pluginManager'), modelCall: createConfiguredModel(ctx), profileDir: paths.profileDir, backupRoot: paths.backupRoot,
    })
    await repairEngine.recoverInterrupted().catch(() => {})
    await removalObserver.start()
    ctx.effect(() => async () => { disposed = true; removalObserver?.dispose?.(); repairEngine?.dispose?.(); await domain.close?.() })
    return service
  }).catch((error) => { unavailable = error })
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix', path: PREFIX, auth: 'required',
    handler: async (req, res, peer) => {
      try {
        if (peer?.principal?.kind !== 'owner') return send(res, 403, { ok: false, error: { code: 'forbidden', message: '仅 DSH 所有者可用' } })
        if (disposed) return send(res, 503, { ok: false, error: { code: 'disposed', message: '插件正在关闭' } })
        await ready
        if (!service) throw unavailable || new StoreError(503, 'unavailable', '本地数据存储暂不可用')
        const url = new URL(req.url || '/', 'http://localhost')
        const path = url.pathname.slice(PREFIX.length).replace(/^\/+|\/+$/g, '')
        if (req.method === 'GET' && path === 'state') return send(res, 200, { ok: true, value: await service.getState() })
        if (req.method === 'GET' && path === 'repair/state') return send(res, 200, { ok: true, value: (await service.getState()).repair })
        if (req.method !== 'POST') return send(res, 405, { ok: false, error: { code: 'method', message: '不支持的请求方法' } })
        if (req.headers['x-dsh-batch-operations'] !== '1' || req.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw new StoreError(400, 'bad-request', '缺少插件请求标头')
        const body = await readJson(req)
        if (path === 'command') return send(res, 200, { ok: true, ...(await service.command(body)) })
        if (path === 'repair/start') return send(res, 200, { ok: true, ...(await repairEngine.start({ ...body, ownerId: body.ownerId, config: body.config || {} })) })
        if (path === 'repair/cancel') return send(res, 200, { ok: true, ...(await repairEngine.cancel(body.jobId)) })
        if (path === 'repair/rollback') return send(res, 200, { ok: true, ...(await repairEngine.rollback({ ...body, ownerId: body.ownerId })) })
        if (path === 'trash/delete') {
          const value = await trashEngine.deleteBundle(body.name, body.expectedVersion, body.ownerId)
          return send(res, 200, { ok: true, value, state: await service.getState() })
        }
        if (path === 'trash/restore') {
          const restored = await trashEngine.restore(body.id, body.ownerId)
          return send(res, 200, { ok: true, value: restored.result, state: await service.getState() })
        }
        if (path === 'trash/clear') {
          const cleared = await trashEngine.clear(body.id)
          return send(res, 200, { ok: true, value: cleared.result, state: cleared.state })
        }
        if (path === 'import-preview') return send(res, 200, { ok: true, value: await service.previewImport(body) })
        throw new StoreError(404, 'not-found', '未知接口')
      } catch (error) {
        const known = error instanceof StoreError
        send(res, known ? error.status : 500, { ok: false, error: { code: known ? error.code : 'internal', message: known ? error.message : String(error?.message || error).slice(0, 300) }, ...(known && error.state ? { state: error.state } : {}) })
      }
    },
  }))
}
function cloneState(value) { return JSON.parse(JSON.stringify(value)) }

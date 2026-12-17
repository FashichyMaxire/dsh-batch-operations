/** Bounded, order-preserving work pool. Cancellation stops dispatch, not an already-started call. */
export async function runPool(items, worker, { limit = 4, minIntervalMs = 0, isCancelled = () => false, onProgress = null, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const concurrency = Math.max(1, Math.min(8, Math.floor(Number(limit) || 4)))
  const results = new Array(items.length)
  let cursor = 0
  let completed = 0
  let lastStart = -Infinity
  const run = async () => {
    while (true) {
      if (isCancelled()) return
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      if (minIntervalMs > 0) {
        const wait = lastStart + minIntervalMs - now()
        if (wait > 0) await sleep(wait)
        if (isCancelled()) return
        lastStart = now()
      }
      try {
        results[index] = { ok: true, value: await worker(items[index], index) }
      } catch (error) {
        results[index] = { ok: false, error }
      }
      if (!isCancelled()) {
        completed += 1
        onProgress?.(completed, index)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => run()))
  return { results, completed, cancelled: isCancelled() }
}

import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { REPAIR_LIMITS } from '../shared/compat-repair.mjs'

/** Hash content deterministically for optimistic concurrency checks. */
export function digest(content) { return createHash('sha256').update(content).digest('hex') }

function safePart(rel) {
  if (path.isAbsolute(rel) || rel.split(/[\\/]/).some((part) => !part || part === '.' || part === '..')) throw new Error(`不安全的插件文件路径：${rel}`)
  return rel.split(/[\\/]/).join(path.sep)
}

/**
 * Copy a package into a private backup directory before any edit. Symbolic links
 * and oversized packages are rejected: following them could read or modify
 * unrelated data outside the target plugin.
 */
export async function snapshotPackage(root, backupDir, { maxFiles = REPAIR_LIMITS.maxSnapshotFiles, maxBytes = REPAIR_LIMITS.maxSnapshotBytes } = {}) {
  const resolvedRoot = path.resolve(root)
  const resolvedBackup = path.resolve(backupDir)
  if (resolvedBackup === resolvedRoot || resolvedBackup.startsWith(resolvedRoot + path.sep)) throw new Error('备份目录不能在插件目录内部')
  await fs.mkdir(resolvedBackup, { recursive: true })
  const filesDir = path.join(resolvedBackup, 'files')
  const files = []
  let total = 0
  async function walk(dir, relDir = '') {
    const names = await fs.readdir(dir, { withFileTypes: true })
    for (const entry of names) {
      if (entry.name === '.git') continue
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      const full = path.join(dir, entry.name)
      const stat = await fs.lstat(full)
      if (stat.isSymbolicLink()) throw new Error(`插件包含符号链接，不能安全修复：${rel}`)
      if (stat.isDirectory()) { await walk(full, rel); continue }
      if (!stat.isFile()) throw new Error(`插件包含不支持的特殊文件：${rel}`)
      if (files.length >= maxFiles) throw new Error('插件文件数超过安全修复上限')
      total += stat.size; if (total > maxBytes) throw new Error('插件体积超过安全备份上限')
      const bytes = await fs.readFile(full)
      const dest = path.join(filesDir, ...rel.split('/'))
      await fs.mkdir(path.dirname(dest), { recursive: true })
      await fs.writeFile(dest, bytes, { mode: 0o600 })
      files.push({ path: rel, size: bytes.length, sha256: digest(bytes) })
    }
  }
  await walk(resolvedRoot)
  const manifest = { version: 1, root: resolvedRoot, filesDir, createdAt: new Date().toISOString(), files }
  await fs.writeFile(path.join(resolvedBackup, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
  return manifest
}

export async function readSnapshotManifest(backupDir) {
  const manifest = JSON.parse(await fs.readFile(path.join(path.resolve(backupDir), 'manifest.json'), 'utf8'))
  if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.files)) throw new Error('修复快照清单无效')
  return manifest
}

/** Verify every file stored in a backup without touching the installed package. */
export async function verifySnapshotIntegrity(backupDir, manifest) {
  const source = path.resolve(backupDir)
  if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.files)) throw new Error('修复快照清单无效')
  for (const entry of manifest.files) {
    const rel = safePart(entry.path)
    const bytes = await fs.readFile(path.join(source, 'files', rel))
    if (digest(bytes) !== entry.sha256) throw new Error(`备份文件校验失败：${entry.path}`)
  }
  return manifest
}

/** Compare the complete package tree with a snapshot. Extra files count as drift. */
export async function verifyPackageMatchesSnapshot(root, manifest) {
  const resolvedRoot = path.resolve(root)
  const expected = new Map()
  for (const entry of manifest?.files || []) {
    const rel = safePart(entry.path).split(path.sep).join('/')
    if (expected.has(rel)) throw new Error(`快照包含重复路径：${rel}`)
    expected.set(rel, entry)
  }
  const seen = new Set()
  async function walk(dir, relDir = '') {
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      if (item.name === '.git') continue
      const rel = relDir ? `${relDir}/${item.name}` : item.name
      const full = path.join(dir, item.name)
      const stat = await fs.lstat(full)
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw new Error(`插件目录包含不支持的条目：${rel}`)
      if (stat.isDirectory()) { await walk(full, rel); continue }
      const entry = expected.get(rel)
      if (!entry) throw new Error(`插件目录出现快照之外的文件：${rel}`)
      const bytes = await fs.readFile(full)
      if (digest(bytes) !== entry.sha256) throw new Error(`插件文件已变化：${rel}`)
      seen.add(rel)
    }
  }
  await walk(resolvedRoot)
  if (seen.size !== expected.size) throw new Error('插件目录缺少快照中的文件')
}

/** Read a bounded text view for the model; binary and huge files are omitted. */
export async function readRepairTexts(root, manifest, { perFile = 60_000, total = 350_000 } = {}) {
  const result = {}
  let size = 0
  for (const entry of manifest.files) {
    if (!/\.(?:js|mjs|cjs|json|ya?ml)$/i.test(entry.path) || entry.size > perFile || size + entry.size > total) continue
    const text = await fs.readFile(path.join(root, ...entry.path.split('/')), 'utf8')
    result[entry.path] = text; size += entry.size
  }
  return result
}

async function verifyUnchanged(root, manifest) {
  for (const entry of manifest.files) {
    let bytes
    try { bytes = await fs.readFile(path.join(root, ...entry.path.split('/'))) } catch { throw new Error(`文件已在修复期间被改动或删除：${entry.path}`) }
    if (digest(bytes) !== entry.sha256) throw new Error(`文件已在修复期间被改动：${entry.path}`)
  }
}

async function replaceFile(target, content, mode) {
  const temp = `${target}.dsh-repair-${randomUUID()}.tmp`
  await fs.writeFile(temp, content, mode === undefined ? undefined : { mode })
  try {
    if (mode !== undefined) await fs.chmod(temp, mode).catch(() => {})
    await fs.rename(temp, target)
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

/** Apply only existing files after checking every byte still matches the snapshot. */
export async function applyRepairEdits(root, manifest, edits) {
  await verifyUnchanged(root, manifest)
  const known = new Map(manifest.files.map((entry) => [entry.path, entry]))
  for (const edit of edits) {
    if (!known.has(edit.path) || !edits.every((item) => known.has(item.path))) throw new Error('补丁只能修改快照中已有的文件')
    const rel = safePart(edit.path)
    const target = path.join(root, rel)
    let stat
    try { stat = await fs.lstat(target) } catch { throw new Error(`目标文件不存在：${edit.path}`) }
    if (!stat.isFile()) throw new Error(`目标不是普通文件：${edit.path}`)
    // Defend against a package-manager update racing this write.
    const now = await fs.readFile(target)
    if (digest(now) !== known.get(edit.path).sha256) throw new Error(`文件已在修复期间被改动：${edit.path}`)
    await replaceFile(target, edit.content, stat.mode)
  }
}

/** Restore the entire snapshot, including files whose content did not change. */
export async function restoreSnapshot(root, backupDir, manifest) {
  const source = path.resolve(backupDir)
  await fs.mkdir(root, { recursive: true })
  for (const entry of manifest.files) {
    const rel = safePart(entry.path)
    const target = path.join(root, rel)
    const bytes = await fs.readFile(path.join(source, 'files', rel))
    if (digest(bytes) !== entry.sha256) throw new Error(`备份文件校验失败：${entry.path}`)
    await fs.mkdir(path.dirname(target), { recursive: true })
    let stat = null
    try { stat = await fs.stat(target) } catch {}
    await replaceFile(target, bytes, stat?.mode)
  }
  // Only files in the original snapshot are restored; created files are rejected upstream.
  for (const entry of manifest.files) {
    const bytes = await fs.readFile(path.join(root, ...entry.path.split('/')))
    if (digest(bytes) !== entry.sha256) throw new Error(`回退校验失败：${entry.path}`)
  }
}

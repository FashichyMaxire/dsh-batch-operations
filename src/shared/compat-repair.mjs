import { compareSemver, parseSemver } from './policy.mjs'

export const REPAIR_LIMITS = Object.freeze({ maxSelected: 50, maxFiles: 12, maxFileBytes: 350_000, maxSnapshotBytes: 24_000_000, maxSnapshotFiles: 4_000 })
export const REPAIR_FILE_EXTENSIONS = /\.(?:js|mjs|cjs|json|ya?ml)$/i
export const REPAIR_STATUSES = Object.freeze(['pending', 'checking-official', 'official-updating', 'official-enabling', 'official-updated', 'official-enable-failed', 'preparing', 'model-running', 'validating', 'applying', 'verifying', 'ai-repaired', 'ai-failed', 'official-failed', 'needs-restart', 'failed', 'unknown', 'unprocessed', 'rollback-pending', 'rollback-running', 'rollback-verifying', 'rolled-back', 'rollback-failed', 'rollback-unknown'])

function normalizedRange(range) {
  return String(range ?? '').trim().split('||').map((part) => part.trim()).filter(Boolean)
}
function cleanComparator(token) {
  return token.replace(/^v(?=\d)/, '')
}
function wildcardRange(token) {
  const parts = cleanComparator(token).split('.')
  if (!parts.some((x) => /^[xX*]$/.test(x))) return null
  const nums = parts.slice(0, 3).map((x) => /^\d+$/.test(x) ? Number(x) : null)
  const first = nums.findIndex((x) => x === null)
  if (first === 0 || first > 3) return null
  const lo = [nums[0] || 0, nums[1] || 0, nums[2] || 0].join('.')
  if (first === 1) return [`>=${lo}`, `<${(nums[0] || 0) + 1}.0.0-0`]
  if (first === 2) return [`>=${lo}`, `<${nums[0] || 0}.${(nums[1] || 0) + 1}.0-0`]
  return [`=${lo}`]
}
function expandComparator(token) {
  if (token === '*' || token === 'x' || token === 'X') return []
  const m = /^(\^|~|>=|<=|>|<|=)?(.+)$/.exec(token)
  if (!m) return [{ op: '=', value: token, raw: token }]
  const op = m[1] || ''
  const v = parseSemver(cleanComparator(m[2])); if (!v) return null
  const raw = token
  if (op === '^') {
    const upper = v.major > 0 ? `${v.major + 1}.0.0-0` : v.minor > 0 ? `0.${v.minor + 1}.0-0` : `0.0.${v.patch + 1}-0`
    return [{ op: '>=', value: v, raw }, { op: '<', value: parseSemver(upper), raw }]
  }
  if (op === '~') return [{ op: '>=', value: v, raw }, { op: '<', value: parseSemver(`${v.major}.${v.minor + 1}.0-0`), raw }]
  return [{ op: op || '=', value: v, raw }]
}
function compareOp(version, op, target) {
  const c = compareSemver(version, target)
  if (op === '>=') return c >= 0
  if (op === '<=') return c <= 0
  if (op === '>') return c > 0
  if (op === '<') return c < 0
  return c === 0
}

/** Conservative semver subset used only as a second safety check before applying an AI manifest edit. */
export function satisfiesRuntime(version, range) {
  const v = parseSemver(version); if (!v) return false
  const alternatives = normalizedRange(range); if (!alternatives.length || String(range).length > 500) return false
  return alternatives.some((part) => {
    const tokens = part.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
    const comparators = []
    for (const token of tokens) {
      const wildcard = wildcardRange(token)
      if (wildcard) {
        for (const item of wildcard) {
          const e = expandComparator(item); if (!e) return false; comparators.push(...e)
        }
        continue
      }
      const expanded = expandComparator(token); if (!expanded) return false; comparators.push(...expanded)
    }
    if (!comparators.every((entry) => compareOp(v, entry.op, entry.value))) return false
    if (v.prerelease.length) return comparators.some((entry) => entry.value.prerelease.length
      && entry.value.major === v.major && entry.value.minor === v.minor && entry.value.patch === v.patch)
    return true
  })
}

export function normalizeRepairConfig(raw) {
  const aiEnabled = raw?.aiEnabled !== false
  return {
    // 「仅官方」必须仍尝试官方更新；旧配置若同时关闭二者，规范化为只走官方。
    officialFirst: aiEnabled ? raw?.officialFirst !== false : true,
    aiEnabled,
    allowPrereleaseVersion: raw?.allowPrereleaseVersion === true,
  }
}
export function emptyRepair() {
  return { version: 1, config: normalizeRepairConfig({}), jobs: [], active: null }
}
export function normalizeRepairNames(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.map((v) => typeof v === 'string' ? v.trim() : '').filter((v) => v && v.length <= 240))].slice(0, REPAIR_LIMITS.maxSelected)
}
export function officialUpdateFor(list, installed, runtimeVersion, { allowPrerelease = false } = {}) {
  if (!list || list.status !== 'listed' || !Array.isArray(list.versions)) return null
  const choices = list.versions.filter((entry) => {
    const version = String(entry?.version || ''); const parsed = parseSemver(version)
    if (!entry || entry.bundle !== true || entry.deprecated !== undefined || entry.incompatible !== undefined || !parsed) return false
    if (entry.prerelease === true || parsed.prerelease.length) return false
    return compareSemver(version, String(installed)) > 0
  })
  if (choices.length) return { version: String(choices[0].version), registry: list.registry ?? null }
  // A prerelease update is only offered when it explicitly declares compatibility and the caller opted in.
  if (!allowPrerelease) return null
  const pre = (list.versions || []).find((entry) => entry?.bundle === true && entry.deprecated === undefined && entry.incompatible === undefined && parseSemver(String(entry.version)) && compareSemver(String(entry.version), String(installed)) > 0)
  return pre ? { version: String(pre.version), registry: list.registry ?? null } : null
}

export function repairEligibility(bundle, runtimeVersion) {
  if (!bundle || bundle.error?.code !== 'incompatible-version' || typeof bundle.enabled !== 'boolean' || bundle.readOnlyReason) return { eligible: false, reason: '不在可修复的第三方注册表插件范围' }
  if (bundle.official === true || bundle.availability !== 'profile' || bundle.installed !== true) return { eligible: false, reason: '受保护的官方或内置插件' }
  if (!runtimeVersion) return { eligible: false, reason: '未知 DSH 版本' }
  return { eligible: true, reason: '', originalEnabled: bundle.enabled === true }
}

const DANGEROUS = [/\bchild_process\b/g, /\bworker_threads\b/g, /\bcluster\b/g, /\bnet\b/g, /\bhttp2?\b/g, /\bhttps\b/g, /\bdgram\b/g, /\beval\s*\(/g, /\bnew\s+Function\b/g, /\bWebSocket\b/g, /\bfetch\s*\(/g, /process\.kill\s*\(/g]
function countMatches(text, re) { re.lastIndex = 0; return [...String(text).matchAll(re)].length }
function safeRelative(path) {
  return typeof path === 'string' && path.length > 0 && path.length <= 500 && path === path.replace(/\\/g, '/') && !path.startsWith('/') && !/^[A-Za-z]:/.test(path) && !path.split('/').some((part) => !part || part === '.' || part === '..') && !path.includes('\0')
}
export function parseRepairProposal(raw, { files, runtimeVersion, maxFiles = REPAIR_LIMITS.maxFiles } = {}) {
  let value = String(raw ?? '').trim()
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(value)
  if (fence) value = fence[1].trim()
  if (!value.startsWith('{')) { const start = value.indexOf('{'); const end = value.lastIndexOf('}'); if (start >= 0 && end > start) value = value.slice(start, end + 1) }
  let proposal
  try { proposal = JSON.parse(value) } catch { throw new Error('模型没有返回有效的 JSON 补丁') }
  if (!proposal || typeof proposal !== 'object' || !Array.isArray(proposal.edits)) throw new Error('模型补丁缺少 edits 数组')
  if (proposal.edits.length > maxFiles || proposal.edits.length === 0) throw new Error('模型补丁文件数无效')
  if (String(proposal.summary || '').length > 4000) throw new Error('模型补丁说明过长')
  const edits = new Map(); let total = 0
  for (const item of proposal.edits) {
    const rel = item?.path; const content = item?.content
    if (!safeRelative(rel) || !REPAIR_FILE_EXTENSIONS.test(rel)) throw new Error(`不允许修改的文件：${String(rel).slice(0, 120)}`)
    if (edits.has(rel)) throw new Error(`重复的补丁路径：${rel}`)
    if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > REPAIR_LIMITS.maxFileBytes) throw new Error(`补丁内容无效或过大：${rel}`)
    if (!files || typeof files[rel] !== 'string') throw new Error(`模型尝试创建或修改快照之外的文件：${rel}`)
    if (content === files[rel]) continue
    total += Buffer.byteLength(content, 'utf8'); if (total > 900_000) throw new Error('补丁总大小超过限制')
    if (rel === 'package.json') {
      let before, after
      try { before = JSON.parse(files[rel]); after = JSON.parse(content) } catch { throw new Error('package.json 补丁不是有效 JSON') }
      const allowed = JSON.parse(JSON.stringify(before))
      if (!after || typeof after !== 'object' || Array.isArray(after) || after.name !== before.name || after.version !== before.version) throw new Error('补丁不得改变插件名称或版本')
      // Only the declared DSH engine range may change in the manifest. Dependencies,
      // lifecycle scripts, bin entries and exports are deliberately frozen.
      const expected = JSON.parse(JSON.stringify(before))
      expected.engines = { ...(expected.engines || {}), dsh: after.engines?.dsh }
      if (JSON.stringify(expected) !== JSON.stringify(after)) throw new Error('package.json 只能调整 engines.dsh；依赖、脚本与其他元数据不可修改')
      if (typeof after.engines?.dsh !== 'string' || !satisfiesRuntime(runtimeVersion, after.engines.dsh)) throw new Error('新的 engines.dsh 仍未声明兼容当前 DSH 版本')
      if (!satisfiesRuntime(runtimeVersion, after.engines.dsh)) throw new Error('新的 engines.dsh 无效')
    } else {
      for (const dangerous of DANGEROUS) if (countMatches(content, dangerous) > countMatches(files[rel], dangerous)) throw new Error(`补丁新增了不允许的高风险能力：${dangerous.source}`)
    }
    edits.set(rel, content)
  }
  if (!edits.size) throw new Error('模型没有提出任何实际修改')
  return { summary: String(proposal.summary || '').trim(), edits: [...edits].map(([path, content]) => ({ path, content })), changedPaths: [...edits.keys()] }
}

export function buildRepairPrompt({ name, version, runtimeVersion, issue, files }) {
  const listed = Object.entries(files || {}).filter(([rel]) => REPAIR_FILE_EXTENSIONS.test(rel) && Buffer.byteLength(files[rel], 'utf8') <= 60_000).slice(0, 22)
  const material = listed.map(([rel, text]) => `\n===== FILE ${rel} =====\n${text}`).join('\n')
  const requirements = JSON.stringify(issue?.requirements ?? issue?.issues ?? issue ?? null)
  return [
    `You are repairing the installed plugin "${name}" v${version} so it loads on DeepSeek Harness ${runtimeVersion}.`,
    'The plugin manager rejected it with incompatible-version. Adjust only what is necessary for compatibility with the current runtime.',
    'Return ONE JSON object only (optionally inside a ```json fence), with shape {"summary":"short explanation","edits":[{"path":"relative/path.js","content":"COMPLETE new UTF-8 file content"}]}. No prose outside JSON, no patch hunks, no markdown diff.',
    'Each path must already exist in the supplied file map. You may edit .js/.mjs/.cjs/.json/.yml/.yaml files. Only package.json engines.dsh may change in package.json. Never change package name, version, dependencies, scripts, exports or bin. Never create files.',
    'Do not add child_process/worker_threads/net/http/fetch/WebSocket/eval/new Function or other new network/process capabilities. Keep the plugin purpose and public behaviour; make the smallest compatibility edit you can justify. If the manifest version range is genuinely incompatible but the code uses only current APIs, widening engines.dsh is acceptable. If no safe change is apparent, return {"summary":"...","edits":[]} and the operation will fail safely.',
    `Incompatibility evidence: ${requirements}`,
    `Files (possibly truncated by selection; only listed files can be edited):${material}`,
  ].join('\n\n')
}

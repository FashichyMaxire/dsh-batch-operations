export const MAX_BUMPS = Object.freeze(['major', 'minor', 'patch'])
export const POLICY_MODES = Object.freeze(['inherit', 'major', 'minor', 'patch', 'locked'])
const SEMVER = /^(?:v)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/

export function parseSemver(value) {
  if (typeof value !== 'string') return null
  const match = SEMVER.exec(value.trim())
  if (!match) return null
  const core = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (core.some((part) => !Number.isSafeInteger(part))) return null
  return { raw: value.trim(), major: core[0], minor: core[1], patch: core[2], prerelease: match[4] ? match[4].split('.') : [] }
}

export function compareSemver(left, right) {
  const a = typeof left === 'string' ? parseSemver(left) : left
  const b = typeof right === 'string' ? parseSemver(right) : right
  if (!a || !b) return null
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1
  }
  if (!a.prerelease.length || !b.prerelease.length) return a.prerelease.length === b.prerelease.length ? 0 : a.prerelease.length ? -1 : 1
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i += 1) {
    const x = a.prerelease[i]
    const y = b.prerelease[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const xn = /^\d+$/.test(x)
    const yn = /^\d+$/.test(y)
    if (xn && yn) return Number(x) < Number(y) ? -1 : 1
    if (xn !== yn) return xn ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

export function bumpBetween(installed, target) {
  const a = typeof installed === 'string' ? parseSemver(installed) : installed
  const b = typeof target === 'string' ? parseSemver(target) : target
  if (!a || !b || compareSemver(a, b) >= 0) return null
  if (a.major !== b.major) return 'major'
  if (a.minor !== b.minor) return 'minor'
  // A prerelease becoming its stable release has the same core version and is treated as a patch-level change.
  return 'patch'
}

export function normalizePolicySettings(raw) {
  const allowed = raw && MAX_BUMPS.includes(raw.maxBump) ? raw.maxBump : 'major'
  const overrides = {}
  if (raw?.overrides && typeof raw.overrides === 'object') {
    for (const [name, value] of Object.entries(raw.overrides)) {
      if (!value || !POLICY_MODES.includes(value.mode)) continue
      overrides[name] = {
        mode: value.mode,
        excludedVersions: Array.isArray(value.excludedVersions)
          ? [...new Set(value.excludedVersions.filter((version) => typeof version === 'string' && version.length <= 80).map((v) => v.trim()).filter(Boolean))].slice(0, 100)
          : [],
        updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : 0,
      }
    }
  }
  return { maxBump: allowed, overrides }
}

/**
 * Pure update decision over an already validated registry payload. The Host
 * remains authoritative; this only chooses the version requested.
 */
export function decideUpdate(list, { installed, policy = {}, name = '' } = {}) {
  const settings = normalizePolicySettings(policy)
  const override = settings.overrides[name] || { mode: 'inherit', excludedVersions: [] }
  const mode = override.mode === 'inherit' ? settings.maxBump : override.mode
  const current = String(installed ?? list?.installed ?? '')
  const versions = Array.isArray(list?.versions) ? list.versions : []
  const eligible = versions.filter((version) => {
    const parsed = parseSemver(String(version?.version))
    return version && version.bundle === true && version.incompatible === undefined && version.deprecated === undefined && version.prerelease !== true && parsed && parsed.prerelease.length === 0
  })
  eligible.sort((a, b) => compareSemver(String(b.version), String(a.version)))
  const latest = eligible[0]?.version ? String(eligible[0].version) : null
  if (mode === 'locked') return { allowed: false, target: null, latest, reason: 'locked', bump: null, policyBlocked: false }
  const excluded = new Set(override.excludedVersions)
  if (!eligible.length) return { allowed: false, target: null, latest: null, reason: 'no-candidate', bump: null, policyBlocked: false }
  const currentParsed = parseSemver(current)
  if (!currentParsed) return { allowed: false, target: null, latest, reason: 'unparseable', bump: null, policyBlocked: true }
  let firstBlocked = null
  for (const candidate of eligible) {
    const version = String(candidate.version)
    const bump = bumpBetween(currentParsed, version)
    let blocked = null
    if (!bump) blocked = 'not-newer'
    else if (excluded.has(version)) blocked = 'excluded'
    else if (mode === 'minor' && bump === 'major') blocked = 'major'
    else if (mode === 'patch' && bump !== 'patch') blocked = bump === 'major' ? 'major' : 'minor'
    if (blocked) {
      if (!firstBlocked) firstBlocked = { version, bump, blocked }
      continue
    }
    return { allowed: true, target: version, latest, bump, reason: firstBlocked ? 'policy-fallback' : 'ok', policyBlocked: false, skipped: firstBlocked }
  }
  return { allowed: false, target: null, latest, bump: firstBlocked?.bump || null, reason: firstBlocked?.blocked || 'no-candidate', policyBlocked: true, skipped: firstBlocked }
}

export function filterVersionsForPolicy(list, options) {
  const decision = decideUpdate(list, options)
  if (!decision.allowed || decision.reason === 'ok') return { list, decision }
  // Keep only the selected older version so the legacy single-candidate selector picks it.
  return {
    list: { ...list, versions: (list.versions || []).filter((v) => String(v.version) === decision.target) },
    decision,
  }
}

export function summarizeImpact(candidates) {
  const counts = { major: 0, minor: 0, patch: 0, total: candidates.length }
  for (const item of candidates) if (counts[item.bump] !== undefined) counts[item.bump] += 1
  return counts
}

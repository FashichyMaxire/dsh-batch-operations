export const SMART_FIELDS = Object.freeze({
  enabled: ['is'],
  update: ['is'],
  compatibility: ['is'],
  error: ['is'],
  name: ['contains'],
  group: ['is'],
})
export const UPDATE_VALUES = ['available', 'policy-blocked', 'none', 'error', 'unknown']
export const COMPAT_VALUES = ['incompatible', 'compatible', 'unknown']
export const MAX_SMART_GROUPS = 30

export function normalizeSmartGroups(raw) {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, MAX_SMART_GROUPS).map((group) => ({
    id: String(group?.id || ''), name: String(group?.name || '').trim().slice(0, 40), description: String(group?.description || '').trim().slice(0, 200),
    color: String(group?.color || 'blue'), order: Number.isFinite(group?.order) ? group.order : 0, kind: 'smart',
    rule: { match: 'all', conditions: Array.isArray(group?.rule?.conditions) ? group.rule.conditions.slice(0, 8).map((c) => ({ field: String(c.field), value: c.value })) : [] },
    createdAt: Number.isFinite(group?.createdAt) ? group.createdAt : 0, updatedAt: Number.isFinite(group?.updatedAt) ? group.updatedAt : 0,
  })).filter((g) => g.id && g.name)
}

export function validateSmartRule(rule, manualGroupIds = new Set()) {
  if (!rule || rule.match !== 'all' || !Array.isArray(rule.conditions) || rule.conditions.length === 0 || rule.conditions.length > 8) return '规则需包含 1–8 个条件'
  for (const c of rule.conditions) {
    if (!c || !(c.field in SMART_FIELDS) || !SMART_FIELDS[c.field].includes(c.field === 'name' ? 'contains' : 'is')) return '包含未知的规则字段'
    if (c.field === 'enabled' || c.field === 'error') { if (typeof c.value !== 'boolean') return '布尔条件值无效' }
    else if (c.field === 'update') { if (!UPDATE_VALUES.includes(c.value)) return '更新状态值无效' }
    else if (c.field === 'compatibility') { if (!COMPAT_VALUES.includes(c.value)) return '兼容性值无效' }
    else if (c.field === 'name') { if (typeof c.value !== 'string' || !c.value.trim() || c.value.length > 80) return '名称条件无效' }
    else if (c.field === 'group') { if (typeof c.value !== 'string' || (manualGroupIds && !manualGroupIds.has(c.value))) return '引用的手动组不存在' }
  }
  return null
}

/** facts has enabled, error, incompatible, update and manualGroupIds. Unknown update never equals none. */
export function matchesSmartGroup(group, plugin, facts) {
  if (!group?.rule || !Array.isArray(group.rule.conditions)) return false
  return group.rule.conditions.every((condition) => {
    switch (condition.field) {
      case 'enabled': return Boolean(facts.enabled) === condition.value
      case 'error': return Boolean(facts.error) === condition.value
      case 'update': return (facts.update || 'unknown') === condition.value
      case 'compatibility': return (facts.compatibility || 'unknown') === condition.value
      case 'name': return String(plugin.name || '').toLowerCase().includes(String(condition.value).toLowerCase()) || String(plugin.title || '').toLowerCase().includes(String(condition.value).toLowerCase())
      case 'group': return Boolean(facts.manualGroupIds?.has(condition.value))
      default: return false
    }
  })
}

export function evaluateSmartGroup(group, bundles, context = {}) {
  const candidates = new Set((context.candidates || []).map((c) => typeof c === 'string' ? c : c.name))
  const blocked = new Set(context.blocked || [])
  const failures = new Set((context.failures || []).map((f) => f.name || f))
  const skipped = new Set((context.skipped || []).map((f) => f.name || f))
  const scanned = Boolean(context.scanComplete)
  return bundles.filter((bundle) => {
    let update = 'unknown'
    if (scanned) update = candidates.has(bundle.name) ? 'available' : blocked.has(bundle.name) ? 'policy-blocked' : failures.has(bundle.name) ? 'error' : skipped.has(bundle.name) ? 'none' : 'none'
    const manualGroupIds = context.manualGroupIdsFor ? context.manualGroupIdsFor(bundle.name) : new Set()
    return matchesSmartGroup(group, bundle, { enabled: bundle.enabled === true, error: Boolean(bundle.error), incompatible: bundle.error?.code === 'incompatible-version', compatibility: bundle.error?.code === 'incompatible-version' ? 'incompatible' : 'compatible', update, manualGroupIds })
  })
}

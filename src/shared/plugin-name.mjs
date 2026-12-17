/**
 * Display labels for plugin bundles.
 *
 * Names from bundle metadata are presentation data only. Every lookup,
 * selection and mutation continues to use the raw bundle name.
 */

const HAN = /\p{Script=Han}/u
const MAX_TITLE_LENGTH = 4096

/** Convert a label or query to a case- and width-insensitive form. */
export function normalizeSearchText(value) {
  if (typeof value !== 'string') return ''
  try {
    return value.normalize('NFKC').toLowerCase()
  } catch {
    return value.toLowerCase()
  }
}

export function searchTokens(query) {
  return normalizeSearchText(String(query ?? '')).trim().split(/\s+/).filter(Boolean)
}

export function hasHan(value) {
  return typeof value === 'string' && HAN.test(value)
}

function cleanText(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return text ? text.slice(0, MAX_TITLE_LENGTH) : ''
}

function isEmbedded(primary, secondary) {
  if (!primary || !secondary) return false
  const main = normalizeSearchText(primary)
  const sub = normalizeSearchText(secondary)
  return main === sub || main.includes(sub)
}

function normalizedTitleKey(key) {
  return key.trim().toLowerCase().replace(/_/g, '-')
}

function titleEntries(title) {
  if (typeof title === 'string') return [['', cleanText(title)]].filter((entry) => entry[1])
  if (!title || typeof title !== 'object' || Array.isArray(title)) return []
  const entries = []
  for (const [key, value] of Object.entries(title)) {
    const text = cleanText(value)
    if (text) entries.push([normalizedTitleKey(key), text])
  }
  return entries
}

function bestChineseTitle(entries) {
  const preferred = ['zh', 'zh-cn', 'zh-hans', 'zh-hans-cn']
  const matches = entries
    .filter(([key, text]) => (key === 'zh' || key.startsWith('zh-')) && hasHan(text))
    .sort((a, b) => {
      const ai = preferred.indexOf(a[0])
      const bi = preferred.indexOf(b[0])
      return (ai < 0 ? preferred.length : ai) - (bi < 0 ? preferred.length : bi) || a[0].localeCompare(b[0])
    })
  return matches[0]?.[1] || ''
}

function bestEnglishTitle(entries) {
  const english = entries
    .filter(([key, text]) => (key === 'en' || key.startsWith('en-')) && !hasHan(text))
    .sort((a, b) => {
      const ai = a[0] === 'en' ? 0 : 1
      const bi = b[0] === 'en' ? 0 : 1
      return ai - bi || a[0].localeCompare(b[0])
    })
  return english[0]?.[1] || ''
}

/**
 * Resolve a bundle's display labels from its public localized metadata.
 * A Chinese title wins when it actually contains Han characters; otherwise an
 * English title (or, failing that, the package name) is the primary label.
 * Only Chinese-primary titles receive a smaller secondary label.
 */
export function resolvePluginDisplay(name, meta) {
  const rawName = cleanText(name)
  const title = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta.title : meta
  const entries = titleEntries(title)
  let primary = ''
  let chinese = ''

  if (typeof title === 'string') {
    const value = cleanText(title)
    if (hasHan(value)) chinese = value
    else primary = value
  } else if (entries.length > 0) {
    chinese = bestChineseTitle(entries)
    if (!chinese) primary = bestEnglishTitle(entries) || entries[0]?.[1] || ''
  }

  if (chinese) {
    primary = chinese
    let secondary = bestEnglishTitle(entries)
    if (!secondary || isEmbedded(primary, secondary)) secondary = rawName && !isEmbedded(primary, rawName) ? rawName : ''
    return { primary, secondary: secondary || null, localized: true }
  }

  primary = primary || rawName
  return { primary: primary || rawName, secondary: null, localized: Boolean(primary && primary !== rawName) }
}

/** Rehydrate a persisted display record, ignoring malformed or stale values. */
export function normalizePluginDisplay(raw, fallbackName) {
  const name = cleanText(fallbackName)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { primary: name, secondary: null, localized: false }
  }
  const primary = cleanText(raw.primary) || name
  let secondary = cleanText(raw.secondary)
  if (!secondary || isEmbedded(primary, secondary)) secondary = ''
  return { primary, secondary: secondary || null, localized: primary !== name }
}

/** Resolve a normalized bundle, a scan/report record, or a raw Remote bundle. */
export function displayForPlugin(plugin, fallbackName = '') {
  const name = cleanText(plugin?.name) || cleanText(fallbackName)
  if (plugin?.display && typeof plugin.display === 'object') {
    return normalizePluginDisplay(plugin.display, name)
  }
  const meta = plugin && typeof plugin === 'object' ? plugin.meta : undefined
  return resolvePluginDisplay(name, meta)
}

function searchableFields(plugin) {
  const display = displayForPlugin(plugin)
  const raw = plugin && typeof plugin === 'object' ? plugin : {}
  return [display.primary, display.secondary, raw.name, raw.moduleName]
    .filter((value) => typeof value === 'string' && value)
    .map(normalizeSearchText)
    .filter(Boolean)
}

/** Match across localized titles, the raw package name and the module name. */
export function pluginMatchesQuery(plugin, query) {
  const tokens = Array.isArray(query) ? query : searchTokens(query)
  if (tokens.length === 0) return true
  const fields = searchableFields(plugin)
  return tokens.every((token) => fields.some((field) => field.includes(token)))
}

/** True when one of a plugin's searchable labels starts with its first token. */
export function pluginStartsWithToken(plugin, token) {
  const first = normalizeSearchText(String(token ?? ''))
  if (!first) return false
  return searchableFields(plugin).some((field) => field.startsWith(first))
}

/** Concise accessible label with the technical name kept as a fallback. */
export function accessiblePluginName(plugin, fallbackName = '') {
  const raw = cleanText(plugin?.name) || cleanText(fallbackName)
  const display = displayForPlugin(plugin, raw)
  const labels = [display.primary]
  if (display.secondary && display.secondary !== display.primary) labels.push(display.secondary)
  if (raw && raw !== display.primary && raw !== display.secondary) labels.push(raw)
  return labels.filter(Boolean).join(' · ') || raw
}

/** Single-line display for progress text, where rich spans cannot be nested. */
export function pluginDisplayText(plugin, fallbackName = '') {
  const raw = cleanText(plugin?.name) || cleanText(fallbackName)
  const display = displayForPlugin(plugin, raw)
  if (!display.primary) return raw
  return display.secondary && display.secondary !== display.primary
    ? `${display.primary} (${display.secondary})`
    : display.primary
}

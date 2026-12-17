import test from 'node:test'
import assert from 'node:assert/strict'
import {
  accessiblePluginName,
  displayForPlugin,
  hasHan,
  normalizePluginDisplay,
  normalizeSearchText,
  pluginDisplayText,
  pluginMatchesQuery,
  pluginStartsWithToken,
  resolvePluginDisplay,
  searchTokens,
} from '../src/shared/plugin-name.mjs'

test('plugin display prefers a Han-bearing Chinese title and keeps the English title as secondary', () => {
  assert.deepEqual(
    resolvePluginDisplay('better-sidebar', { title: { en: 'Better Sidebar', zh: '更好的侧边栏' } }),
    { primary: '更好的侧边栏', secondary: 'Better Sidebar', localized: true },
  )
  assert.deepEqual(
    resolvePluginDisplay('dsh-context', {
      title: { 'en-US': 'Context (dsh-context)', 'zh-CN': '上下文 (dsh-context)' },
    }),
    { primary: '上下文 (dsh-context)', secondary: 'Context (dsh-context)', localized: true },
  )
  assert.deepEqual(resolvePluginDisplay('dsh-free-search', undefined), {
    primary: 'dsh-free-search',
    secondary: null,
    localized: false,
  })
})

test('English titles replace the raw identity only as fallback; non-Chinese locale values are not treated as Chinese', () => {
  assert.deepEqual(resolvePluginDisplay('@scope/tool', { title: { en: 'Useful Tool', zh: 'Useful Tool' } }), {
    primary: 'Useful Tool',
    secondary: null,
    localized: true,
  })
  assert.deepEqual(resolvePluginDisplay('@scope/tool', { title: { en: 'Useful Tool', ja: '便利なツール' } }), {
    primary: 'Useful Tool',
    secondary: null,
    localized: true,
  })
  assert.deepEqual(resolvePluginDisplay('@scope/tool', { title: { de: 'Werkzeug' } }), {
    primary: 'Werkzeug',
    secondary: null,
    localized: true,
  })
  assert.deepEqual(resolvePluginDisplay('raw-name', { title: { zh: '没有英文标题' } }), {
    primary: '没有英文标题',
    secondary: 'raw-name',
    localized: true,
  })
})

test('the secondary label is omitted when it adds no new identity', () => {
  assert.deepEqual(resolvePluginDisplay('dsh-context', { title: '上下文 (dsh-context)' }), {
    primary: '上下文 (dsh-context)',
    secondary: null,
    localized: true,
  })
  assert.deepEqual(resolvePluginDisplay('dsh-context', { title: { en: 'Context', zh: 'Context' } }), {
    primary: 'Context',
    secondary: null,
    localized: true,
  })
  assert.deepEqual(resolvePluginDisplay('', {}), { primary: '', secondary: null, localized: false })
})

test('malformed and persisted display records are normalized without losing the raw fallback', () => {
  assert.deepEqual(normalizePluginDisplay(null, 'raw-plugin'), {
    primary: 'raw-plugin',
    secondary: null,
    localized: false,
  })
  assert.deepEqual(
    normalizePluginDisplay({ primary: ' 中文标题 ', secondary: ' raw-plugin ', localized: true }, 'raw-plugin'),
    { primary: '中文标题', secondary: 'raw-plugin', localized: true },
  )
  assert.deepEqual(
    normalizePluginDisplay({ primary: '中文标题', secondary: '中文标题' }, 'raw-plugin'),
    { primary: '中文标题', secondary: null, localized: true },
  )
  assert.deepEqual(displayForPlugin({ name: 'raw-plugin', meta: { title: { en: 'English', zh: '中文' } } }), {
    primary: '中文',
    secondary: 'English',
    localized: true,
  })
  assert.deepEqual(displayForPlugin({ name: 'raw-plugin', display: { primary: '已保存', secondary: 'English' } }), {
    primary: '已保存',
    secondary: 'English',
    localized: true,
  })
  assert.equal(hasHan('abc'), false)
  assert.equal(hasHan('中文 abc'), true)
  assert.equal(accessiblePluginName({ name: 'raw-plugin', meta: { title: { en: 'English', zh: '中文' } } }), '中文 · English · raw-plugin')
})

test('search matches localized Chinese, English and technical names with NFKC, case and multi-token AND', () => {
  const plugin = {
    name: '@scope/raw-plugin',
    moduleName: 'raw-module',
    meta: { title: { en: 'Memory Evolve', zh: '分层记忆进化' } },
  }
  for (const query of ['记忆', '分层 记忆', 'memory', 'EVOLVE memory', 'scope/raw', 'raw-module', 'ｒａｗ－ｍｏｄｕｌｅ', '记忆 evolve']) {
    assert.equal(pluginMatchesQuery(plugin, query), true, query)
  }
  assert.equal(pluginMatchesQuery(plugin, '记忆 missing-word'), false)
  assert.equal(pluginMatchesQuery(plugin, ''), true)
  assert.equal(pluginMatchesQuery({ name: 'raw-only' }, 'raw'), true)
  assert.equal(pluginMatchesQuery({ name: 'raw-only' }, '中文'), false)
  assert.equal(pluginStartsWithToken(plugin, '分层'), true)
  assert.equal(pluginStartsWithToken(plugin, 'memory'), true)
  assert.equal(pluginStartsWithToken(plugin, 'raw'), true)
  assert.equal(pluginStartsWithToken(plugin, 'layer'), false)
  assert.deepEqual(searchTokens('  Ｍｅｍｏｒｙ　进化 '), ['memory', '进化'])
  assert.equal(normalizeSearchText('ＡＢＣ'), 'abc')
  assert.equal(pluginDisplayText(plugin), '分层记忆进化 (Memory Evolve)')
  assert.equal(pluginDisplayText({ name: 'dsh-raw' }), 'dsh-raw')
})

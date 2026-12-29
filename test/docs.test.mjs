import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manualPath = join(root, 'docs', '用户手册.md')
const readmePath = join(root, 'README.md')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const manual = readFileSync(manualPath, 'utf8')
const readme = readFileSync(readmePath, 'utf8')

test('用户手册可从安装包发现，按任务与操作顺序组织并保留真实界面名称', () => {
  assert.equal(manual.charCodeAt(0), 0x23, 'Markdown 应为无 BOM 的 UTF-8，以一级标题开始')
  assert.match(manual, /^# 批量操作插件用户手册/)
  assert.ok(manual.includes(`**${manifest.version}**`), '手册应标注当前安装包版本')
  for (const title of [
    '快速开始', '2.6–2.10 新版功能速览', '按目的查找功能', '批量更新', '停用不兼容插件', '批量管理已有插件',
    '策略与安全工作台', '插件回收站', '结果与状态对照表', '安全边界', '故障排查', '限制与术语',
  ]) {
    assert.ok(manual.includes(title), `缺少章节或检索词：${title}`)
  }
  for (const label of [
    '批量操作', '批量更新', '批量管理', '策略与安全工作台', '版本兼容性',
    '每次进入「批量更新」时检查插件状态', '保留最近一次页面结果，手动检查插件状态',
    '重新检查', '停止更新检查', '全选', '全不选', '更新所选', '并行更新', '顺序更新',
    '启用所选', '停用所选', '删除所选', '启用此插件', '停用此插件', '查看详情 →',
    '确认批量删除插件', '自定义插件组',
    '全选本组', '取消本组全选', '更新策略', '保存单项策略', '排除版本，用逗号分隔',
    '智能组', '新增智能组', '删除规则', '安全维护流程', '预览维护流程', '确认执行维护流程',
    '运行控制与历史', '安全撤销可逆项', '导出诊断 JSON', '重启恢复与问题收件箱',
    '已核对并关闭', '忽略', '导出配置 JSON', '预览导入', '确认导入',
    '恢复插件', '清除记录', '上次恢复未确认', '只保存最近 30 天内', '不保留插件源文件、解压目录、源码备份或安装包本身',
    'AI 兼容修复与手动回退（2.6–2.10）', '插件回收站：自动记录、找回或清除（2.8–2.9）', '回退到修复前版本',
    '可回退的 AI 修复', '已停用，成功后请求启用', '官方更新优先；没有官方更新时，允许 AI 本地调整', '仅安装官方兼容版本',
    '自动记录已开启', '正在确认 N 项', '自动记录 · DSH 页面或插件市场', '回收站与自动记录没有出现时',
    '更新后自动启用', '已自动启用', '已启用，无需变更', '自动启用已保存，需重启', '自动启用被覆盖', '未自动启用',
  ]) assert.ok(manual.includes(label), `缺少实际界面名称：${label}`)
  assert.match(manual, /结果未知[\s\S]*不自动重试/)
  assert.match(manual, /不会自动重启/)
  assert.match(manual, /不会自动批准构建脚本/)
  assert.match(manual, /操作指导\*\*先提供七条路径[\s\S]*AI 兼容修复与手动回退[\s\S]*插件回收站：自动记录、找回或清除/)
  assert.match(manual, /2\.6–2\.10 带来的 \*\*AI 兼容调整、AI 修复手动回退、30 天插件回收站自动记录、更新后可选自动启用和 AI 面板折叠\*\*/)
  assert.match(manual, /更新后自动启用[\s\S]*默认关闭/, '手册应说明自动化选项默认关闭')
  assert.match(manual, /AI 流程的启用验证独立于普通批量更新的「更新后自动启用」选项/)
  assert.match(manual, /两处入口共用同一个折叠偏好，保存在 Host 的 `workbench-folds` UI 设置里/)
  assert.match(manual, /操作指导要预览这里时会临时展开，退出或切换步骤后恢复原来的折叠状态/)
  assert.match(manual, /DSH 的 \*\*已安装\*\* 页面或插件市场[\s\S]*真实调用/)
  assert.match(manual, /只有该插件仍不存在、未被更新或重新安装取代，才确认加入回收站/)
  assert.match(manual, /升级或替换、禁用、内置受保护项、整包本身及非插件管理器删除不会生成记录/)
  assert.match(manual, /自动记录当前未启用[^\n]*只有通过 \*\*批量管理\*\* 的删除会记录/)
  assert.match(manual, /自动记录不是备份或撤销窗口/)
  assert.match(manual, /它只撤销本插件成功完成的 AI 修改，不撤销官方更新/)
  assert.match(manual, /不保留插件源文件、解压目录、源码备份或安装包本身/)
  assert.match(manual, /批量更新\*\*、\*\*批量管理\*\*、\*\*策略与安全工作台\*\*、\*\*插件回收站\*\* 四个同级子页面/)
  assert.match(manual, /显示方式[\s\S]*列表[\s\S]*分组/)
  assert.match(manual, /切换不会清空已勾选插件/)
  assert.match(manual, /更新选择并切换到 \*\*批量管理\*\*/)
  assert.match(manual, /点击插件卡片上的名称、版本、简介等勾选区域只会切换该插件的复选框，不会打开详情/)
  assert.match(manual, /只有点击右侧的 \*\*查看详情 →\*\* 按钮才会进入详情/)
  assert.match(manual, /独立的 \*\*启用此插件\*\* 或 \*\*停用此插件\*\* 按钮/)
  assert.match(manual, /单个插件的启停不会清空选择/)
  assert.ok(!manual.includes('点击卡片正文或'), '手册不能继续声称点击正文会打开详情')
  assert.ok(!manual.includes('也可以先点插件卡片查看详情'), '快速开始不能继续声称点击卡片打开详情')
  assert.match(readme, /点击名称、版本、简介等标签区域现在只切换该插件的复选框/)
  assert.match(readme, /每张可管理卡片新增独立的 \*\*启用此插件／停用此插件\*\* 按钮/)
  assert.ok(readdiscoverableLink(readme), 'README 应提供指向用户手册的 Markdown 链接')
  assert.ok(Array.isArray(manifest.files) && manifest.files.includes('docs'), 'docs 目录应纳入安装包')
  assert.ok(existsSync(join(root, 'docs', '用户手册.md')))
})

test('用户手册目录与站内链接都指向存在的显式锚点', () => {
  const anchors = [...manual.matchAll(/<a id="([a-z0-9-]+)"><\/a>/g)].map((match) => match[1])
  assert.ok(anchors.length >= 15)
  assert.equal(new Set(anchors).size, anchors.length, '显式锚点不能重复')
  const tocTargets = [...manual.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1])
  assert.ok(tocTargets.length >= 30, '目录和交叉链接应覆盖主要操作')
  for (const target of tocTargets) assert.ok(anchors.includes(target), `站内链接缺少目标：#${target}`)
  for (const heading of [
    'quick-start', 'release-highlights', 'task-index', 'ui-basics', 'check-mode', 'run-update', 'update-results',
    'incompatible', 'manage-search', 'manage-actions', 'custom-groups', 'policy', 'smart-groups',
    'workflow', 'history', 'inbox', 'backup', 'ai-repair', 'recycle-bin', 'status-reference', 'safety', 'troubleshooting', 'limits',
  ]) assert.ok(anchors.includes(heading), `目录缺少入口：#${heading}`)
})

test('用户手册写明容易误解的当前行为与安全边界', () => {
  // 文档必须与当前页面的实际行为一致，而不是保留旧版本的操作限制。
  assert.match(manual, /每次新增一个条件/)
  assert.match(manual, /更新选择并切换到 \*\*批量管理\*\* 的列表视图/)
  assert.match(manual, /不会自动执行启用、停用、删除或更新/)
  assert.match(manual, /带入选中”会更新选择并切到批量管理列表视图，但不会执行启用、停用、删除或更新/)
  assert.match(manual, /先打开一次 \*\*批量管理\*\*|先打开批量管理/)
  assert.match(manual, /预览[^\n]*(不锁定|不替代宿主)/)
  assert.match(manual, /删除[^\n]*(不支持|没有自动撤销|不提供[^\n]*撤销)/)
  assert.match(manual, /配置备份[\s\S]*不包含[\s\S]*历史/)
  assert.match(manual, /诊断[\s\S]*历史[\s\S]*问题/)
})

function readdiscoverableLink(text) {
  const match = text.match(/\]\(docs\/用户手册\.md\)/)
  return Boolean(match && existsSync(join(root, 'docs', '用户手册.md')))
}

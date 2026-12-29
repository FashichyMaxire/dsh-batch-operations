import React from 'react'
import { MANUAL_DATA } from '../generated/manual-data.js'

const h = React.createElement
const useRefSafe = (initial) => (typeof React.useRef === 'function' ? React.useRef(initial) : React.useState(() => ({ current: initial }))[0])

export { MANUAL_DATA }

export function searchManual(query, sections = MANUAL_DATA.sections) {
  const raw = String(query || '').trim().toLowerCase()
  const indexed = sections.map((section, index) => ({ section, index }))
  if (!raw) return indexed.map(({ section }) => ({ ...section, score: 0 }))
  const tokens = raw.split(/\s+/).filter(Boolean)
  return indexed.map(({ section, index }) => {
    const title = section.title.toLowerCase()
    const haystack = `${title} ${String(section.plain || '').toLowerCase()}`
    if (!tokens.every((token) => haystack.includes(token))) return null
    let score = 1
    for (const token of tokens) if (title.includes(token)) score += 8
    if (title.includes(raw)) score += 8
    if (haystack.includes(raw)) score += 2
    score -= Math.min(3, index / 20)
    return { ...section, score }
  }).filter(Boolean).sort((a, b) => b.score - a.score || sections.indexOf(a) - sections.indexOf(b))
}

export function manualExcerpt(section, query, maxLength = 110) {
  const plain = String(section.plain || '').replace(/\s+/g, ' ').trim()
  if (!plain) return ''
  const token = String(query || '').trim().toLowerCase().split(/\s+/).find(Boolean)
  const lower = plain.toLowerCase()
  const at = token ? lower.indexOf(token) : 0
  const start = Math.max(0, at - Math.floor(maxLength / 3))
  const text = plain.slice(start, start + maxLength)
  return `${start > 0 ? '…' : ''}${text}${start + maxLength < plain.length ? '…' : ''}`
}

export const GUIDES = [
  {
    id: 'update',
    title: '更新选中的插件',
    summary: '先看检查方式、队列和自动启用选项，再勾选候选并启动更新。',
    steps: [
      { target: 'update-pane', tab: 'update', title: '先进入「批量更新」', body: '本页只处理有注册表更新候选的插件。「批量更新」「批量管理」「策略与安全工作台」「插件回收站」是同级子页面；真实写入共用互斥锁。', note: '操作指导只高亮目标并给出说明，不会代替你点击或执行任何写入。' },
      { target: 'update-check-mode', tab: 'update', title: '选择检查时机', body: '默认每次进入「批量更新」就检查一次。想保留上次列表、减少等待，可选择「保留最近一次页面结果，手动检查插件状态」，之后用「检查插件状态／重新检查」手动发起查询。', note: '检查只查询候选，不会更新插件。' },
      { target: 'update-check', tab: 'update', title: '等待检查结束', body: '顶部会显示检查进度。需要中止长时间查询时可切到「策略与安全工作台」页，在「运行控制与历史」点「停止更新检查」。它只阻止尚未发出的查询，不会取消已经开始的更新。' },
      { target: 'update-mode', tab: 'update', title: '选择并行或顺序', body: '「并行更新」默认最多保持 3 个在途请求并按原顺序补位；实际安装仍由宿主串行写入。「顺序更新」逐项等待，便于逐项观察。运行开始后不能切换方式或修改勾选。' },
      { target: 'update-auto-enable', tab: 'update', title: '按需选择更新后自动启用', body: '此选项默认关闭，不勾选时原本停用的插件即使更新成功也仍保持停用。勾选后，只对本次勾选中、更新前已停用且仍被宿主报告为不兼容、并实际更新成功的第三方候选尝试重新启用；旁边会显示符合提示条件的已勾选数量。原本已启用或普通停用的插件不受影响。', note: '它不会改变 AI 兼容调整、自动批准构建脚本或自动重启 DSH。自动启用有独立的结果与异常提示；结果未知时停止后续派发，不会自动重试。' },
      { target: 'update-toolbar', tab: 'update', title: '勾选并更新所选', body: '确认候选后，用每行复选框或「全选／全不选」调整选择，再点「更新所选 (N)」。更新策略可能跳过更高版本并选择策略允许的较低版本；预发布、不兼容、弃用版本不会成为候选。更新完成后，逐项报告会在原更新状态旁分别显示自动启用的进度与结果。', note: '请等本批结束后查看逐项报告；结果未知时不要立即重试同一插件。' },
    ],
  },
  {
    id: 'incompatible',
    title: '处理不兼容插件',
    summary: '用版本兼容性卡片识别当前 DSH 无法启用且仍处于启用状态的插件，再决定是否一键停用。',
    steps: [
      { target: 'update-compat', tab: 'update', title: '查看版本兼容性', body: '卡片只把宿主明确报告为 incompatible-version 的启用组合包列为可处理项。受保护插件与已经停用的历史项会分开显示。受保护项不会被自动停用。', note: '若检查失败，兼容性结果会是未知，不会被当成“全部兼容”。' },
      { target: 'update-compat-run', tab: 'update', title: '按需停用不兼容插件', body: '有可处理项时，按钮显示要停用的数量。点击后逐个重新查询宿主状态并停用仍符合条件的目标；不会删除插件，也不会自动重启。', note: '运行说明与逐项结果会留在卡片下方，并记入工作台历史。' },
      { target: 'workbench-inbox', tab: 'workbench', title: '结果未知时查收件箱', body: '如果停用失败、未知或需要重启，切到「策略与安全工作台」页，在「重启恢复与问题收件箱」里核对保留的项目。先核对当前状态，再决定是否重试或重启；插件不会自动重试。' },
    ],
  },
  {
    id: 'repair',
    badge: '2.6–2.10',
    title: 'AI 兼容修复与手动回退',
    summary: '2.6–2.10：优先官方兼容更新，没有官方更新时由你确认是否让 AI 调整本地源码；成功的 AI 修复还可显式回退。面板现在可按需折叠并记住状态。',
    steps: [
      { target: 'repair-panel', tab: 'workbench', title: '先看 AI 兼容调整', body: '它位于「策略与安全工作台」顶部，也会出现在「批量更新」的版本兼容性区域。点击标题行可折叠或展开，两处入口共用 Host 保存的偏好，刷新或重启后仍记住。这里同时列出仍启用的不兼容第三方插件，以及此前因不兼容而停用、但仍被宿主标记的第三方插件；停用项会写明成功后请求启用。', note: '操作指导只临时展开面板以高亮内容，退出或进入其他步骤后恢复为原来的折叠状态。AI 本地修复不是官方版本；受保护项、官方插件、自身插件和普通停用但无不兼容诊断的插件不在此列。' },
      { target: 'repair-strategy', tab: 'workbench', title: '选择明确处理方式', body: '「官方更新优先；没有官方更新时，允许 AI 本地调整」先用官方兼容版本，确定没有官方更新才调用模型；「直接使用 AI 本地调整」跳过官方查询和安装；「仅安装官方兼容版本」完全不调用 AI、不修改源码。处理方式保存在 Host，启动前的确认框会说明影响。', note: 'AI 使用当前 DSH 配置的默认模型，不会切换模型或授予工具。任务进行中不能切换方式；更改只影响之后的新任务。' },
      { target: 'repair-candidates', tab: 'workbench', title: '检查并勾选不兼容插件', body: '先完成一次插件检查，本区域会列出可修复的不兼容第三方插件，或提示尚未检查。用每项复选框、全选或全不选调整名单；一次最多处理 50 个，按清单顺序逐个进行。已停用项会标注「已停用，成功后请求启用」。', note: '未知或未完成的扫描不等于没有不兼容问题。普通更新候选不会被自动加入兼容调整名单。' },
      { target: 'repair-run', tab: 'workbench', title: '确认后一键兼容调整', body: '点击「一键兼容调整 (N)」，阅读确认框中的模式、数量、停用项数量及源码是否发送给模型后再确认。运行中可请求取消：停止尚未开始的项目并中止当前模型调用，已经开始的官方更新不会撤销。', note: '官方更新仍先查询稳定兼容版本，查询遇到网络或未知错误不会降级为 AI。这个指导只高亮按钮，不会点击或确认。' },
      { target: 'repair-outcome', tab: 'workbench', title: '看结果，必要时手动回退', body: '任务结果在这里：官方更新成功或等待重启会分别标注；AI 修复成功显示「AI 已修复并启用」；失败会自动回退原版本并保持停用，结果不确定时不会自动续跑。仍是成功 AI 修复的插件会在「可回退的 AI 修复」出现「回退到修复前版本」按钮；确认后先停用并校验，再恢复修复前备份，完成后仍保持停用。', note: '手动回退只撤销本插件当前仍匹配快照的 AI 修改，不撤销官方更新，也不会自动重新启用或重启。文件或资格已变化时会拒绝覆盖。' },
    ],
  },
  {
    id: 'recycle',
    badge: '2.8–2.9',
    title: '插件回收站：自动记录、找回或清除',
    summary: '2.8–2.9：保留删除后的 30 天轻量记录，不保存插件源文件；2.9 起也会自动观察 DSH 已安装页面和插件市场的真实删除，恢复仍从原精确来源重新下载。',
    steps: [
      { target: 'recycle-overview', tab: 'trash', title: '打开插件回收站', body: '「插件回收站」是批量操作的第四个子页面。这里保留最近 30 天确认删除的第三方插件名称、版本和轻量来源信息，不保存源码文件、目录或安装包；记录由 Host 保存，到期后自动清除。所谓“保留”只是还留着这些文字和下载线索，不是备份了插件文件。', note: '它不是备份桶，也不是系统回收站。提前删除源目录、外部链接目录或清理回收站不会保留安装文件。' },
      { target: 'recycle-observer', tab: 'trash', title: '看自动记录是否开启', body: '状态条显示「自动记录已开启」时，Host 正在通过官方插件管理器观察第三方插件的真实删除，DSH 已安装页面、插件市场和批量管理的删除都能进入回收站。最近删除先显示为「正在确认 N 项」，短暂宽限后会重新读取清单；只有插件仍不存在、没有被更新或重装取代时才正式记录。卡片带「自动记录 · DSH 页面或插件市场」标记。', note: '更新或替换、禁用、内置受保护项和非插件管理器移除不会自动记成删除。若显示未启用或最近一次核对未成功，保留待确认项等待下次核对，不要靠反复删除插件来刷新。' },
      { target: 'recycle-search', tab: 'trash', title: '搜索 30 天内的删除记录', body: '在搜索框输入插件中文名、英文名、模块名或包名的任意部分，多个关键词用空格分隔并须同时命中。可点「清除搜索」恢复全部记录，或用「刷新记录」重新向 Host 读取。离线时不会把读不到记录误显示为空。', note: '搜索只筛选当前未到期的回收站记录，不会修改或恢复插件。' },
      { target: 'recycle-records', tab: 'trash', title: '核对记录与可恢复来源', body: '每条卡片显示中文名及浅色英文名、版本、删除前启用状态、删除时间、剩余天数和到期时间。它还说明恢复方式：注册表精确版本、固定提交的 Git、可下载的原远程安装包可尝试重新下载；本地链接等没有保留源文件的来源仍会留下文字记录，但明确标记不能恢复。', note: '回收站为空或筛选无匹配时这里会显示对应说明，不会表示插件仍然兼容或安装包已备份。观察到的删除也受相同的 30 天与来源限制。' },
      { target: 'recycle-actions', tab: 'trash', title: '恢复或清除都要先确认', body: '对保留中且来源可恢复的记录点「恢复插件」，确认后才会按精确版本重新下载并安装，尽量保留删除前启用状态；需要批准构建脚本时不会自动批准，需重启时会提示但不会自动重启。点「清除记录」只删除该条记录，不卸载当前已安装的插件。确认框默认焦点在取消，Esc 或取消不会发送请求。', note: '恢复失败会保留记录供核对；结果未知或中途中断不会自动重试，以免重复安装。恢复或清除进行中会与其他批量写入互斥。' },
    ],
  },
  {
    id: 'manage',
    title: '搜索并批量管理列表插件',
    summary: '在批量管理的「列表」视图查找插件、查看详情，并用复选框批量启用、停用或删除。',
    steps: [
      { target: 'manage-view-switch', tab: 'manage', manageView: 'list', title: '在列表与分组视图之间切换', body: '批量管理顶部有「列表」和「分组」两个视图：列表只展示内置插件、实验性插件和社区插件，分组只展示你创建的自定义组。切换不会清空已勾选插件，两个视图分别保留自己的搜索词。', note: '本步只预览列表视图，不会改变你原来的视图、搜索或勾选。' },
      { target: 'manage-search', tab: 'manage', manageView: 'list', title: '搜索列表中的插件', body: '可以输入中文名称、英文名称、原始包名或模块名的任意部分，多个关键词用空格分隔并同时满足。输入框会联想最多 8 个匹配插件；点联想项只会筛选列表，不会勾选插件。', note: '中文标题后会用较小浅色字显示英文名或包名，搜索两种名称都可以找到插件。第一次使用管理页会重新读取插件列表。操作进行中搜索和选择会临时锁定。' },
      { target: 'manage-toolbar', tab: 'manage', manageView: 'list', title: '选择当前结果', body: '「全选当前结果」只选择当前列表筛选结果中可见且可操作的三类来源插件；筛选或切换视图隐藏的已选项会在信息行单独计数，不会被这次全选清除。不需要时点「清空选择」。', note: '本插件自身、受保护项和缺少操作资格的项不能勾选。' },
      { target: 'manage-groups', tab: 'manage', manageView: 'list', title: '按来源查看并打开详情', body: '列表固定按内置插件、实验性插件、社区插件展示，自定义组不会混进列表。卡片优先显示中文名称，后面以较小浅色字保留英文名或包名；没有中文名称时用英文名补位。点击插件卡片名称或正文会勾选该插件，不会打开详情；只有点击「查看详情 →」才会进入详情。能从原生界面打开的组合包使用 DSH 原生详情，点返回仍回到批量管理；其余使用本地只读详情。', note: '卡片右侧还有单独的「启用此插件／停用此插件」按钮，只切换该插件的状态，不会改变已勾选项目。' },
      { target: 'manage-actions', tab: 'manage', manageView: 'list', title: '启用、停用或删除', body: '选中后点击「启用所选」「停用所选」或「删除所选」按顺序处理；也可以直接点某张卡片右侧的独立启停按钮，只处理该插件并保留现有勾选。按钮只处理当前有资格的项；运行中会锁定相关控件。删除先打开确认对话框，核对名称、版本和影响，再点确认。', note: '单插件报告不会清空选择。删除不会直接删除外部链接的源码目录；默认焦点在取消，Esc 也可取消且不会发送请求。' },
    ],
  },
  {
    id: 'custom-groups',
    title: '用分组整理自定义插件',
    summary: '切换到「分组」视图，创建自己的成员名单，并用它来筛选和批量管理插件。',
    steps: [
      { target: 'manage-view-switch', tab: 'manage', manageView: 'groups', title: '先切到「分组」视图', body: '在批量管理顶部选择「分组」。这里只展示你自己创建的组，不会重复列出三大来源组；切回「列表」仍只显示内置、实验性和社区插件。', note: '本步只预览分组视图，不会改变你原来的视图、搜索或勾选。' },
      { target: 'manage-group-create', tab: 'manage', manageView: 'groups', title: '新建自己的分组', body: '点击「新建自定义组」填写名称和可选说明。分组只是成员名单，同一插件可以属于多个组；创建、编辑或删除组关系都不会启用、停用或删除插件本身。', note: '分组名称最长 40 个字，说明最长 200 个字；同名或保留名称会提示修改。' },
      { target: 'manage-groups-list', tab: 'manage', manageView: 'groups', title: '维护每个组的成员', body: '建好的组会显示为独立卡片。在卡片上点「管理成员」勾选社区插件，并保留当前独有的全部管理动作：折叠、全选本组、启用、停用、删除和查看详情。插件可同时出现在多个组中。', note: '尚未安装或已失效的成员会单独列出，可以移除成员，但不会自动安装缺失插件。' },
      { target: 'manage-toolbar', tab: 'manage', manageView: 'groups', title: '筛选后批量启用、停用或删除', body: '输入组名或其成员的名称会筛选分组视图；关键词必须全部命中。「全选当前结果」只选中当前可见且可操作的插件，即使同一插件属于多个组也只计一次。删除仍会先弹出确认并复核状态，不会自动重启。', note: '切换回列表后，已选插件仍保留，并显示隐藏已选数量。' },
    ],
  },
  {
    id: 'workbench',
    title: '策略、流程与恢复',
    summary: '用工作台把更新策略、维护流程、历史与恢复集中起来。以下功能需要 Host 状态服务在线。',
    steps: [
      { target: 'workbench-policy', tab: 'workbench', title: '更新策略与覆盖', body: '现在「策略与安全工作台」是批量操作下的独立页面，与其他子页面切换时会保留这里的控件状态。全局策略默认是 major，允许所有稳定新版本；minor 限制在同主版本，patch 只允许补丁，locked 锁定不更新。还能为单个插件选择继承、覆盖或排除确切版本。预发布和不兼容版本始终跳过。', note: '策略只会约束自动选择的更新目标，不会自行安装插件。' },
      { target: 'workbench-workflow', tab: 'workbench', title: '先预览安全维护流程', body: '「预览维护流程」汇总将要停用的不兼容插件、策略允许且已勾选的更新和重启提示。只有核对后点「确认执行维护流程」才会运行；不会删除、不会批准构建脚本、不会自动重启。' },
      { target: 'workbench-smart', tab: 'workbench', title: '用智能组找出插件', body: '智能组按启用状态、更新状态、兼容性、运行错误、名称或手动组成员等条件匹配，多个条件必须全部满足。未知扫描结果不会被当成“没有更新”。匹配后可带入批量管理的列表视图，带入只改变选择，不直接启用或停用。' },
      { target: 'workbench-history', tab: 'workbench', title: '查看历史并导出诊断', body: '运行控制与历史会保存最近操作的逐项结果，可按状态和关键词筛选，导出诊断 JSON。仅成功执行的启用／停用才提供安全撤销入口；撤销前会再次核对资格，更新和删除不提供撤销。' },
      { target: 'workbench-inbox', tab: 'workbench', title: '处理未知与重启事项', body: '失败、未知和需要重启的操作会进入问题收件箱，保留跨页面或重启后的跟进线索。核对当前状态后可关闭或忽略；系统不会自动重试未完成的写入。' },
      { target: 'workbench-backup', tab: 'workbench', title: '备份与迁移设置', body: '可以导出配置 JSON，包含策略、智能组和页面偏好，不包含插件代码、安装包、凭据或历史。导入会先解析摘要并要求确认，不会把备份当作插件安装包。' },
    ],
  },
]

export function guideById(id) {
  return GUIDES.find((guide) => guide.id === id) || null
}

export function targetQuery(target) {
  return `[data-dshbo-guide="${String(target).replace(/"/g, '\\"')}"]`
}

export function firstVisibleGuideTarget(nodes) {
  return Array.from(nodes || []).find((node) => {
    try {
      const box = node.getBoundingClientRect?.()
      return box && box.width > 0 && box.height > 0
    } catch { return false }
  }) || null
}

function Inline({ nodes, onAnchor }) {
  return (nodes || []).map((node, index) => {
    if (node.type === 'text') return node.value
    if (node.type === 'br') return h('br', { key: index })
    if (node.type === 'code') return h('code', { key: index }, node.value)
    if (node.type === 'strong') return h('strong', { key: index }, h(Inline, { nodes: node.children, onAnchor }))
    if (node.type === 'em') return h('em', { key: index }, h(Inline, { nodes: node.children, onAnchor }))
    if (node.type === 'link') {
      const href = String(node.href || '')
      if (href.startsWith('#')) {
        return h('a', {
          key: index, href, title: node.title || undefined,
          onClick: (event) => { event.preventDefault(); onAnchor(href.slice(1)) },
        }, h(Inline, { nodes: node.children, onAnchor }))
      }
      return h('a', { key: index, href, title: node.title || undefined, target: '_blank', rel: 'noreferrer noopener' }, h(Inline, { nodes: node.children, onAnchor }))
    }
    return node.value || null
  })
}

function Blocks({ blocks, onAnchor }) {
  return (blocks || []).map((block, index) => {
    if (block.type === 'heading') {
      const tag = block.level === 2 ? 'h2' : block.level === 3 ? 'h3' : 'h4'
      return h(tag, { key: index }, h(Inline, { nodes: block.children, onAnchor }))
    }
    if (block.type === 'paragraph') return h('p', { key: index }, h(Inline, { nodes: block.inline, onAnchor }))
    if (block.type === 'list') {
      return h(block.ordered ? 'ol' : 'ul', { key: index, start: block.ordered ? block.start : undefined },
        block.items.map((item, itemIndex) => h('li', { key: itemIndex }, h(Blocks, { blocks: item.children, onAnchor }))))
    }
    if (block.type === 'table') {
      return h('div', { key: index, className: 'dshbo-help-table-wrap' },
        h('table', null,
          h('thead', null, h('tr', null, block.header.map((cell, cellIndex) => h('th', { key: cellIndex, scope: 'col' }, cell)))),
          h('tbody', null, block.rows.map((row, rowIndex) => h('tr', { key: rowIndex }, row.map((cell, cellIndex) => h('td', { key: cellIndex }, cell)))))))
    }
    if (block.type === 'quote') return h('blockquote', { key: index }, h(Blocks, { blocks: block.children, onAnchor }))
    if (block.type === 'code') return h('pre', { key: index }, h('code', null, block.value))
    if (block.type === 'hr') return h('hr', { key: index })
    return null
  })
}

function closeOnBackdrop(event, onClose) {
  if (event.target === event.currentTarget) onClose()
}

function handleDialogKeys(event, dialogRef, onClose) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    onClose()
    return
  }
  if (event.key !== 'Tab' || !dialogRef?.current) return
  const root = dialogRef.current
  const nodes = Array.from(root.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]')).filter((node) => node.getClientRects?.().length > 0 || node === root)
  if (nodes.length === 0) { event.preventDefault(); return }
  const first = nodes[0]
  const last = nodes[nodes.length - 1]
  if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) { event.preventDefault(); last.focus() }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
}

function GuidePicker({ onStart }) {
  return h('div', { className: 'dshbo-help-guide-picker' },
    h('p', { className: 'dshbo-help-lead' }, '选择一条操作路径。每一步会切换到需要的子页面，滚动并高亮页面上的真实控件；高亮只是预览，不会点击按钮或发送写入请求。'),
    GUIDES.map((guide) => h('article', { className: 'dshbo-guide-card', key: guide.id },
      h('div', null,
        h('h3', null, guide.title, guide.badge ? h('span', { className: 'dshbo-guide-badge' }, guide.badge) : null),
        h('p', null, guide.summary),
        h('small', null, `共 ${guide.steps.length} 步`)
      ),
      h('button', { type: 'button', className: 'dshbu-btn dshbu-primary', onClick: () => onStart(guide.id) }, '开始指导')
    )))
}

function TourPopover({ tour, guide, dialogRef, onClose, onBackToGuides, onStep }) {
  const step = guide.steps[tour.index]
  const last = tour.index === guide.steps.length - 1
  return h('aside', {
    className: 'dshbo-guide-popover', role: 'dialog', 'aria-modal': 'true', 'aria-label': `操作指导：${guide.title}`,
    'data-dshbo-guide-popover': tour.guideId, tabIndex: -1, ref: dialogRef,
    onKeyDown: (event) => handleDialogKeys(event, dialogRef, onClose),
  },
  h('div', { className: 'dshbo-guide-popover-top' },
    h('span', { className: 'dshbo-guide-kicker' }, `操作指导 · ${tour.index + 1}/${guide.steps.length}`),
    h('button', { type: 'button', className: 'dshbu-btn', onClick: onClose, 'aria-label': '退出操作指导' }, '退出指导')
  ),
  h('h2', null, step.title),
  h('p', null, step.body),
  step.note ? h('p', { className: 'dshbo-guide-note' }, step.note) : null,
  tour.missing ? h('p', { className: 'dshbu-notice dshbu-notice-warn', role: 'status' }, '当前目标在页面上暂不可用，可能仍在加载。可以先跳过此步继续，或退出后加载完成再试。') : null,
  h('div', { className: 'dshbo-guide-progress', 'aria-hidden': 'true' }, guide.steps.map((_, index) => h('span', { key: index, className: index === tour.index ? 'active' : index < tour.index ? 'done' : '' }))),
  h('div', { className: 'dshbo-guide-controls' },
    h('button', { type: 'button', className: 'dshbu-btn', disabled: tour.index === 0, onClick: () => onStep(-1) }, '上一步'),
    last
      ? h('button', { type: 'button', className: 'dshbu-btn dshbu-primary', onClick: onClose }, '完成指导')
      : h('button', { type: 'button', className: 'dshbu-btn dshbu-primary', onClick: () => onStep(1) }, '下一步'),
    h('button', { type: 'button', className: 'dshbu-btn', onClick: onBackToGuides }, '全部指导')
  ))
}

export function HelpCenter({ mode = null, onClose, onPreviewTab, onPreviewView, previewTab, previewView, onPreviewWorkbench }) {
  const [query, setQuery] = React.useState('')
  const [articleId, setArticleId] = React.useState(MANUAL_DATA.sections[0]?.id || '')
  const [tour, setTour] = React.useState(null)
  const [rect, setRect] = React.useState(null)
  const dialogRef = useRefSafe(null)
  const articleRef = useRefSafe(null)
  const modeRef = useRefSafe(mode)
  const open = Boolean(mode)
  const guide = tour ? guideById(tour.guideId) : null
  modeRef.current = mode

  React.useEffect(() => {
    if (!open) return undefined
    const previous = globalThis.document?.activeElement
    const timer = globalThis.setTimeout?.(() => {
      try { dialogRef.current?.focus() } catch { /* focus is best effort in embedded browsers */ }
    }, 0)
    return () => {
      if (timer != null) globalThis.clearTimeout?.(timer)
      globalThis.setTimeout?.(() => {
        try { previous?.focus?.() } catch { /* ignore */ }
      }, 0)
    }
  }, [open, mode])

  React.useEffect(() => {
    if (mode !== 'manual') return
    setQuery('')
    setArticleId((current) => current || MANUAL_DATA.sections[0]?.id || '')
  }, [mode])

  React.useEffect(() => {
    if (!open) {
      setTour(null)
      onPreviewTab?.(null)
      onPreviewView?.(null)
      onPreviewWorkbench?.(null)
    }
  }, [open])

  React.useEffect(() => {
    if (mode !== 'guides' || !tour) return undefined
    const timer = globalThis.setTimeout?.(() => {
      try { dialogRef.current?.focus?.() } catch { /* focus is best effort in embedded browsers */ }
    }, 0)
    return () => { if (timer != null) globalThis.clearTimeout?.(timer) }
  }, [mode, tour?.guideId, tour?.index])

  React.useEffect(() => {
    if (mode !== 'guides' || !tour || !guide) return undefined
    const step = guide.steps[tour.index]
    onPreviewTab?.(step.tab || null)
    onPreviewView?.(step.manageView || null)
    const workbenchTarget = step.tab === 'workbench' && typeof step.target === 'string'
      ? step.target.startsWith('workbench-')
        ? step.target.slice('workbench-'.length)
        : step.target.startsWith('repair-') ? 'repair' : null
      : null
    onPreviewWorkbench?.(workbenchTarget)
    let cancelled = false
    let timer = null
    let retry = null
    const scheduleRetry = () => {
      if (cancelled || retry != null) return
      retry = globalThis.setTimeout?.(() => { retry = null; locate() }, 350)
    }
    const locate = () => {
      if (cancelled) return
      try {
        // Several subpages stay mounted while hidden. The first DOM match can be
        // a zero-sized hidden copy, so prefer the copy that is actually visible.
        const target = firstVisibleGuideTarget(globalThis.document?.querySelectorAll?.(targetQuery(step.target)))
        if (!target) { setRect(null); setTour((current) => current && !current.missing ? { ...current, missing: true } : current); scheduleRetry(); return }
        const details = target.closest?.('details')
        if (details && 'open' in details && !(step.tab === 'workbench' && onPreviewWorkbench)) details.open = true
        try { target.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' }) } catch { /* optional smooth scroll */ }
        const box = target.getBoundingClientRect()
        if (!box || (box.width === 0 && box.height === 0)) { setRect(null); setTour((current) => current && !current.missing ? { ...current, missing: true } : current); scheduleRetry(); return }
        const left = Math.max(4, box.left - 6)
        const top = Math.max(4, box.top - 6)
        const width = Math.min((globalThis.innerWidth || 1280) - left - 4, box.width + 12)
        const height = Math.min((globalThis.innerHeight || 720) - top - 4, box.height + 12)
        setRect({ left, top, width, height })
        setTour((current) => current && current.missing ? { ...current, missing: false } : current)
      } catch { scheduleRetry() /* DOM may be in transition */ }
    }
    timer = globalThis.setTimeout?.(locate, 80)
    globalThis.addEventListener?.('resize', locate)
    globalThis.addEventListener?.('scroll', locate, true)
    return () => {
      cancelled = true
      if (timer != null) globalThis.clearTimeout?.(timer)
      if (retry != null) globalThis.clearTimeout?.(retry)
      globalThis.removeEventListener?.('resize', locate)
      globalThis.removeEventListener?.('scroll', locate, true)
    }
  }, [mode, tour?.guideId, tour?.index, previewTab, previewView])

  if (!open) return null
  const close = () => { setTour(null); onPreviewTab?.(null); onPreviewView?.(null); onPreviewWorkbench?.(null); onClose?.() }
  const results = searchManual(query)
  const article = MANUAL_DATA.sections.find((section) => section.id === articleId) || MANUAL_DATA.sections[0]
  const articleIndex = MANUAL_DATA.sections.indexOf(article)
  const articleBlocks = [article.blocks]
  if (article.level === 2) {
    for (let index = articleIndex + 1; index < MANUAL_DATA.sections.length && MANUAL_DATA.sections[index].level > 2; index += 1) {
      articleBlocks.push(MANUAL_DATA.sections[index].blocks)
    }
  }
  const goAnchor = (id) => {
    if (!MANUAL_DATA.sections.some((section) => section.id === id)) return
    setArticleId(id)
    setQuery('')
    try { articleRef.current?.scrollTo?.({ top: 0 }) } catch { /* ignore */ }
  }
  const backToGuides = () => { setTour(null); setRect(null); onPreviewTab?.(null); onPreviewView?.(null); onPreviewWorkbench?.(null) }
  const startGuide = (guideId) => { setTour({ guideId, index: 0, missing: false }); setRect(null) }
  const step = (delta) => {
    setRect(null)
    setTour((current) => current ? { ...current, index: Math.max(0, Math.min(guide.steps.length - 1, current.index + delta)), missing: false } : current)
  }

  if (mode === 'guides' && guide && tour) {
    return h(React.Fragment, null,
      h('div', { className: 'dshbo-guide-blocker', 'aria-hidden': 'true', onClick: (event) => event.preventDefault() }),
      rect ? h('div', { className: 'dshbo-guide-spotlight', 'aria-hidden': 'true', style: { top: rect.top, left: rect.left, width: rect.width, height: rect.height } }) : null,
      h(TourPopover, { tour, guide, dialogRef, onClose: close, onBackToGuides: backToGuides, onStep: step }))
  }

  return h(React.Fragment, null,
    h('div', { className: 'dshbo-help-backdrop', onMouseDown: (event) => closeOnBackdrop(event, close) }),
    h('aside', {
      className: `dshbo-help-drawer${mode === 'manual' ? ' dshbo-help-manual' : ''}`, role: 'dialog', 'aria-modal': 'true',
      'aria-label': mode === 'manual' ? '批量操作用户手册' : '可视化操作指导', tabIndex: -1, ref: dialogRef,
      onKeyDown: (event) => handleDialogKeys(event, dialogRef, close),
    },
    h('header', { className: 'dshbo-help-drawer-head' },
      h('div', null,
        h('span', { className: 'dshbo-help-kicker' }, mode === 'manual' ? '内置用户手册' : '可视化操作指导'),
        h('h2', null, mode === 'manual' ? MANUAL_DATA.title : '你想完成哪件事？')
      ),
      h('button', { type: 'button', className: 'dshbu-btn', onClick: close, 'aria-label': mode === 'manual' ? '关闭用户手册' : '关闭操作指导' }, '关闭')
    ),
    mode === 'manual'
      ? h('div', { className: 'dshbo-help-manual-body' },
          h('nav', { className: 'dshbo-help-nav', 'aria-label': '手册搜索与章节' },
            h('label', { htmlFor: 'dshbo-help-search', className: 'dshbo-help-search-label' }, '搜索功能、按钮或问题'),
            h('input', {
              id: 'dshbo-help-search', className: 'dshbu-input dshbo-help-search', type: 'search', value: query,
              placeholder: '例如：删除、停止检查、撤销', autoComplete: 'off', spellCheck: false,
              onChange: (event) => setQuery(event.target.value),
            }),
            h('p', { className: 'dshbo-help-result-count', role: 'status' }, query ? `找到 ${results.length} 个相关章节` : `共 ${results.length} 个章节`),
            results.length === 0 ? h('div', { className: 'dshbu-empty' }, h('strong', null, '没有匹配的章节'), '试试更短的关键词，或清空搜索浏览全部章节。')
              : h('div', { className: 'dshbo-help-results' }, results.map((section) => h('button', {
                type: 'button', key: section.id, className: `dshbo-help-result${section.id === article.id ? ' active' : ''}`,
                'aria-current': section.id === article.id ? 'true' : undefined, onClick: () => setArticleId(section.id),
              }, h('strong', null, section.title), h('span', null, manualExcerpt(section, query)))))),
          h('article', { className: 'dshbo-help-article', ref: articleRef, 'aria-label': article.title, tabIndex: 0 },
            h('div', { className: 'dshbo-help-article-top' }, h('h2', null, article.title), h('button', { type: 'button', className: 'dshbu-btn', onClick: () => goAnchor('quick-start') }, '回到快速开始')),
            h('div', { className: 'dshbo-help-prose' }, h(Blocks, { blocks: articleBlocks.flat(), onAnchor: goAnchor }))))
          : h('div', { className: 'dshbo-help-guides-body' }, h(GuidePicker, { onStart: startGuide })))
  )
}

export const HELP_CSS = `
.dshbo-help-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.dshbo-help-launchers{display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding-top:2px}
.dshbo-help-launchers .dshbu-btn{background:color-mix(in srgb,var(--dsw-alias-button-primary-fill,#2563eb) 7%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-button-primary-fill,#2563eb) 32%,var(--dshbu-border))}
.dshbo-help-backdrop{position:fixed;inset:0;z-index:1010;background:rgba(15,23,42,.42)}
.dshbo-help-drawer{box-sizing:border-box;position:fixed;z-index:1011;top:max(52px,calc(env(titlebar-area-height,0px) + 12px));right:0;bottom:0;width:min(960px,96vw);max-width:96vw;display:flex;flex-direction:column;background-color:var(--dsw-alias-button-elevated-fill,#fff);background-image:linear-gradient(var(--dsw-alias-bg-base,transparent),var(--dsw-alias-bg-base,transparent));color:var(--dshbu-text,#111);border-top:1px solid var(--dshbu-border);border-left:1px solid var(--dshbu-border);border-top-left-radius:16px;box-shadow:-14px 0 48px rgba(15,23,42,.18);outline:none;font-size:13px;line-height:1.6}
.dshbo-help-drawer *{box-sizing:border-box}
.dshbo-help-drawer-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:18px 22px 14px;border-bottom:1px solid var(--dshbu-border);flex:0 0 auto}
.dshbo-help-drawer-head h2{margin:2px 0 0;font-size:20px;line-height:1.3}
.dshbo-help-kicker{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--dshbu-muted);font-weight:650}
.dshbo-help-manual-body{display:grid;grid-template-columns:260px minmax(0,1fr);min-height:0;flex:1 1 auto}
.dshbo-help-nav{display:flex;flex-direction:column;gap:7px;min-height:0;padding:14px 12px 14px 18px;border-right:1px solid var(--dshbu-border);overflow:auto}
.dshbo-help-search-label{font-size:11.5px;font-weight:650;color:var(--dshbu-muted)}
.dshbo-help-search{width:100%!important}
.dshbo-help-result-count{margin:1px 0;color:var(--dshbu-muted);font-size:11.5px}
.dshbo-help-results{display:flex;flex-direction:column;gap:4px}
.dshbo-help-result{display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:100%;padding:8px 9px;border:1px solid transparent;border-radius:8px;background:transparent;color:inherit;text-align:left;cursor:pointer;font:inherit;line-height:1.4}
.dshbo-help-result:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.045))}
.dshbo-help-result.active{border-color:color-mix(in srgb,var(--dsw-alias-interactive-border-focus,#2563eb) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-button-primary-fill,#2563eb) 8%,transparent)}
.dshbo-help-result strong{font-size:12px}
.dshbo-help-result span{font-size:11px;color:var(--dshbu-muted);overflow-wrap:anywhere}
.dshbo-help-article{min-width:0;overflow:auto;padding:18px 26px 40px;outline-offset:-3px}
.dshbo-help-article-top{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.dshbo-help-article-top h2{font-size:19px;margin:0;line-height:1.35}
.dshbo-help-prose{max-width:760px}
.dshbo-help-prose h2{font-size:19px;line-height:1.4;margin:20px 0 8px;padding-top:4px;border-top:1px solid var(--dshbu-border)}
.dshbo-help-prose h2:first-child{border-top:0;margin-top:0;padding-top:0}
.dshbo-help-prose h3{font-size:15px;line-height:1.5;margin:17px 0 6px}
.dshbo-help-prose h4{font-size:13.5px;margin:12px 0 5px}
.dshbo-help-prose p{margin:7px 0}
.dshbo-help-prose ul,.dshbo-help-prose ol{padding-left:23px;margin:7px 0}
.dshbo-help-prose li{margin:3px 0}
.dshbo-help-prose li>p{margin:3px 0}
.dshbo-help-prose a{color:var(--dsw-alias-label-link,#247bbf);text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere}
.dshbo-help-prose code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.92em;padding:1px 4px;border-radius:4px;background:color-mix(in srgb,var(--dshbu-text,#111) 6%,transparent);overflow-wrap:anywhere}
.dshbo-help-prose pre{padding:10px;border-radius:8px;overflow:auto;background:color-mix(in srgb,var(--dshbu-text,#111) 5%,transparent)}
.dshbo-help-prose pre code{padding:0;background:none}
.dshbo-help-prose blockquote{margin:9px 0;padding:8px 12px;border-left:3px solid var(--dsw-alias-border-l,var(--dshbu-border));background:color-mix(in srgb,var(--dshbu-text,#111) 3%,transparent);border-radius:0 8px 8px 0}
.dshbo-help-prose blockquote p{margin:4px 0}
.dshbo-help-table-wrap{overflow-x:auto;margin:10px 0;border:1px solid var(--dshbu-border);border-radius:8px}
.dshbo-help-prose table{width:100%;border-collapse:collapse;font-size:12px}
.dshbo-help-prose th,.dshbo-help-prose td{padding:7px 9px;text-align:left;vertical-align:top;border-bottom:1px solid var(--dshbu-border);overflow-wrap:anywhere}
.dshbo-help-prose th{font-weight:650;background:color-mix(in srgb,var(--dshbu-text,#111) 4%,transparent)}
.dshbo-help-prose tr:last-child td{border-bottom:0}
.dshbo-help-guides-body{padding:20px 22px 32px;overflow:auto}
.dshbo-help-lead{margin:0 0 14px;color:var(--dshbu-muted);max-width:720px}
.dshbo-help-guide-picker{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px}
.dshbo-guide-card{display:flex;flex-direction:column;justify-content:space-between;gap:12px;padding:15px;border:1px solid var(--dshbu-border);border-radius:12px;background:color-mix(in srgb,var(--dshbu-text,#111) 2%,transparent)}
.dshbo-guide-card h3{margin:0 0 6px;font-size:16px}
.dshbo-guide-badge{display:inline-block;vertical-align:middle;margin-left:7px;padding:1px 7px;border-radius:99px;font-size:10px;font-weight:650;letter-spacing:.02em;background:color-mix(in srgb,var(--dsw-alias-button-primary-fill,#2563eb) 12%,transparent);color:var(--dsw-alias-label-link,#1d6fc0)}
.dshbo-guide-card p{margin:0 0 7px;color:var(--dshbu-muted)}
.dshbo-guide-card small{color:var(--dshbu-muted)}
.dshbo-guide-blocker{position:fixed;inset:0;z-index:1009;background:transparent}
.dshbo-guide-spotlight{position:fixed;z-index:1010;border:2px solid #4493f8;border-radius:10px;box-shadow:0 0 0 9999px rgba(15,23,42,.56);pointer-events:none;transition:top .18s ease,left .18s ease,width .18s ease,height .18s ease}
.dshbo-guide-popover{box-sizing:border-box;position:fixed;z-index:1011;right:max(24px,calc(env(safe-area-inset-right,0px) + 136px));bottom:24px;width:min(450px,calc(100vw - 172px));max-height:min(66vh,550px);overflow:auto;padding:17px 19px;border:1px solid var(--dshbu-border);border-radius:15px;background-color:var(--dsw-alias-button-elevated-fill,#fff);background-image:linear-gradient(var(--dsw-alias-bg-base,transparent),var(--dsw-alias-bg-base,transparent));color:var(--dshbu-text,#111);box-shadow:0 18px 60px rgba(15,23,42,.3);outline:none;font-size:13px;line-height:1.6}
.dshbo-guide-popover *{box-sizing:border-box}
.dshbo-guide-popover-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.dshbo-guide-kicker{font-size:11px;font-weight:650;letter-spacing:.04em;color:var(--dshbu-muted)}
.dshbo-guide-popover h2{font-size:18px;margin:0 0 7px;line-height:1.35}
.dshbo-guide-popover p{margin:6px 0}
.dshbo-guide-note{padding:8px 10px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-button-primary-fill,#2563eb) 8%,transparent);color:var(--dshbu-muted);font-size:12px}
.dshbo-guide-progress{display:flex;gap:5px;align-items:center;margin:12px 0 10px}
.dshbo-guide-progress span{display:block;height:4px;flex:1 1 0;border-radius:99px;background:var(--dshbu-border)}
.dshbo-guide-progress span.done{background:color-mix(in srgb,var(--dsw-alias-button-primary-fill,#2563eb) 45%,var(--dshbu-border))}
.dshbo-guide-progress span.active{background:var(--dsw-alias-button-primary-fill,#2563eb)}
.dshbo-guide-controls{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:4px}
.dshbo-help-drawer .dshbu-btn:focus-visible,.dshbo-guide-popover .dshbu-btn:focus-visible,.dshbo-help-result:focus-visible,.dshbo-help-article:focus-visible{outline:2px solid var(--dsw-alias-interactive-border-focus,#4493f8);outline-offset:2px}
@media (max-width:700px){.dshbo-help-manual-body{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}.dshbo-help-nav{border-right:0;border-bottom:1px solid var(--dshbu-border);max-height:34vh;padding:12px 15px}.dshbo-help-results{flex-direction:row;flex-wrap:nowrap;overflow-x:auto;padding-bottom:3px}.dshbo-help-result{min-width:180px}.dshbo-help-article{padding:15px 16px 30px}.dshbo-help-drawer-head{padding:14px 16px}.dshbo-guide-popover{right:14px;bottom:calc(162px + env(safe-area-inset-bottom,0px));left:14px;width:auto;max-height:min(56vh,550px)}}
`

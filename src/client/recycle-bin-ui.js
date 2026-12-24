import React from 'react'
import {
  isTrashRecordRestorable, searchTrashRecords, trashDaysRemaining,
} from '../shared/recycle-bin.mjs'
import { displayForPlugin } from '../shared/plugin-name.mjs'

const h = React.createElement

const RECYCLE_BIN_CSS = `
.dshrb-root{color:var(--dshbu-text);font-size:13px}
.dshrb-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:2px 0 12px}
.dshrb-title{margin:0;font-size:15px;font-weight:650}
.dshrb-copy{margin:4px 0 0;color:var(--dshbu-muted);font-size:12px;line-height:1.65;max-width:760px}
.dshrb-toolbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0}
.dshrb-search{flex:1 1 260px;min-width:180px;height:34px;padding:0 11px;border:1px solid var(--dshbu-border);border-radius:8px;background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit}
.dshrb-btn{min-height:32px;padding:0 12px;border:1px solid var(--dshbu-border);border-radius:8px;background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer}
.dshrb-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}
.dshrb-btn:disabled{opacity:.48;cursor:not-allowed}
.dshrb-btn-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,#247bbf);color:var(--dsw-alias-button-primary-ink,#fff)}
.dshrb-btn-danger{color:var(--dsw-alias-state-error-primary,#b42318)}
.dshrb-search:focus-visible,.dshrb-btn:focus-visible{outline:2px solid var(--dsw-alias-interactive-border-focus,#247bbf);outline-offset:2px}
.dshrb-meta{display:flex;gap:8px 14px;flex-wrap:wrap;align-items:center;color:var(--dshbu-muted);font-size:12px;margin:0 0 12px}
.dshrb-notice{padding:9px 11px;border:1px solid var(--dshbu-border);border-radius:9px;margin:10px 0;font-size:12px;line-height:1.6;overflow-wrap:anywhere}
.dshrb-notice-warning{border-color:color-mix(in srgb,#d68a00 32%,transparent);background:color-mix(in srgb,#d68a00 9%,transparent)}
.dshrb-notice-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d33) 32%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d33) 9%,transparent);color:var(--dsw-alias-state-error-primary,#b42318)}
.dshrb-notice-success{border-color:color-mix(in srgb,#1d9a63 32%,transparent);background:color-mix(in srgb,#1d9a63 9%,transparent)}
.dshrb-observer{display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding:8px 11px;margin:0 0 11px;border:1px solid var(--dshbu-border);border-radius:9px;color:var(--dshbu-muted);font-size:12px;line-height:1.6}
.dshrb-observer-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#1d9a63;flex:none}
.dshrb-observer-dot-pending{background:#d68a00}
.dshrb-observer-dot-off{background:var(--dshbu-muted)}
.dshrb-list{display:flex;flex-direction:column;gap:10px;margin:0;padding:0;list-style:none}
.dshrb-card{display:flex;gap:12px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;padding:13px 14px;border:1px solid var(--dshbu-border);border-radius:12px;background:var(--dsw-alias-bg-base,transparent)}
.dshrb-main{min-width:0;flex:1 1 320px}
.dshrb-name{font-weight:650;font-size:14px;line-height:1.5;overflow-wrap:anywhere}
.dshrb-name-en{margin-left:8px;font-size:11.5px;font-weight:400;color:var(--dshbu-muted)}
.dshrb-line{display:flex;flex-wrap:wrap;align-items:center;gap:6px 9px;margin-top:5px;color:var(--dshbu-muted);font-size:12px;overflow-wrap:anywhere}
.dshrb-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px}
.dshrb-badge{display:inline-flex;align-items:center;min-height:24px;padding:0 8px;border-radius:6px;font-size:11px;font-weight:600;background:color-mix(in srgb,var(--dshbu-text) 6%,transparent)}
.dshrb-badge-good{background:color-mix(in srgb,#1d9a63 13%,transparent);color:#168253}
.dshrb-badge-warn{background:color-mix(in srgb,#d68a00 14%,transparent);color:#986000}
.dshrb-badge-err{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d33) 12%,transparent);color:var(--dsw-alias-state-error-primary,#b42318)}
.dshrb-origin-badge{color:var(--dsw-alias-label-link,#1d6fc0);background:color-mix(in srgb,var(--dsw-alias-button-primary-fill,#247bbf) 10%,transparent)}
.dshrb-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:0 1 auto}
.dshrb-empty{padding:28px 18px;text-align:center;border:1px dashed var(--dshbu-border);border-radius:12px;color:var(--dshbu-muted);line-height:1.8}
.dshrb-empty strong{display:block;color:var(--dshbu-text);font-size:14px;margin-bottom:4px}
.dshrb-overlay{position:fixed;inset:0;z-index:1100;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(15,23,42,.42);backdrop-filter:blur(2px)}
.dshrb-dialog{width:min(520px,100%);max-height:min(82vh,680px);overflow:auto;padding:20px;border:1px solid var(--dshbu-border);border-radius:16px;background:var(--dsw-alias-bg-base,#fff);color:var(--dshbu-text);box-shadow:0 18px 60px rgba(0,0,0,.28)}
.dshrb-dialog h3{margin:0 0 8px;font-size:17px;font-weight:650}
.dshrb-dialog p{margin:0 0 10px;color:var(--dshbu-muted);font-size:12.5px;line-height:1.75;overflow-wrap:anywhere}
.dshrb-dialog .dshrb-dialog-subject{color:var(--dshbu-text);font-weight:600;font-size:14px;margin-bottom:10px}
.dshrb-dialog-actions{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:16px}
.dshrb-modal-error{margin:8px 0 0;color:var(--dsw-alias-state-error-primary,#b42318);font-size:12px;line-height:1.6}
@media(max-width:640px){.dshrb-actions{flex:1 1 100%;justify-content:flex-start}.dshrb-card{padding:11px}.dshrb-dialog{padding:16px}}
`

function bridgeState(bridge) {
  const [, refresh] = React.useState(0)
  React.useEffect(() => bridge.subscribe(() => refresh((value) => value + 1)), [bridge])
  return bridge.getState()
}

function sourceDescription(record) {
  if (record.sourceKind === 'registry') return '注册表精确版本重新下载'
  if (record.sourceKind === 'git-pinned') return '固定提交的 Git 重新下载'
  if (record.sourceKind === 'remote-tarball') return '原远程安装包地址重新下载'
  if (record.sourceKind === 'local') return '本地来源，回收站未保存源文件，不能重新下载'
  return '来源未知，不能重新下载'
}

function RetainedPluginName({ record }) {
  const display = displayForPlugin(record, record.name)
  return h('div', { className: 'dshrb-name' }, display.primary,
    display.secondary && display.secondary !== display.primary
      ? h('span', { className: 'dshrb-name-en' }, display.secondary) : null)
}

function formatDate(value) {
  if (!Number.isFinite(value)) return '尚未完成'
  try { return new Date(value).toLocaleString('zh-CN', { hour12: false }) } catch { return String(value) }
}

function retentionLabel(record, now) {
  if (record.status === 'deleting') return '正在处理删除'
  if (record.status === 'restoring') return '正在恢复，完成后移出回收站'
  const days = trashDaysRemaining(record, now)
  return days > 0 ? `保留中，剩余 ${days} 天 · ${formatDate(record.expiresAt)} 到期` : '记录已到期，等待清除'
}

export function TrashConfirmDialog({ pending, record, busy, error, onCancel, onConfirm }) {
  const cancelRef = React.useRef(null)
  React.useEffect(() => {
    if (!pending) return undefined
    try { cancelRef.current?.focus?.() } catch { /* focus is best effort */ }
    const onKey = (event) => { if (event.key === 'Escape' && !busy) { event.preventDefault(); onCancel() } }
    globalThis.addEventListener?.('keydown', onKey)
    return () => globalThis.removeEventListener?.('keydown', onKey)
  }, [pending, busy, onCancel])
  if (!pending || !record) return null
  const restore = pending === 'restore'
  return h('div', { className: 'dshrb-overlay', role: 'presentation', onMouseDown: (event) => { if (event.target === event.currentTarget && !busy) onCancel() } },
    h('div', { className: 'dshrb-dialog', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'dshrb-confirm-title', 'aria-describedby': 'dshrb-confirm-description' },
      h('h3', { id: 'dshrb-confirm-title' }, restore ? '恢复这个插件？' : '清除这条回收站记录？'),
      h('div', { className: 'dshrb-dialog-subject' }, h(RetainedPluginName, { record }), h('span', { className: 'dshrb-code', style: { marginLeft: 8, fontWeight: 400, color: 'var(--dshbu-muted)' } }, `v${record.version}`)),
      h('p', { id: 'dshrb-confirm-description' }, restore
        ? `将按记录的精确版本从${sourceDescription(record)}并安装。删除前的启用状态是「${record.wasEnabled ? '启用' : '停用'}」，恢复时会保留；不会使用已被删除的本地文件。`
        : '只删除这条回收站记录，不会卸载或再次删除当前已安装的插件。清除后无法再从此回收站恢复。'),
      restore ? h('p', null, '重新下载可能覆盖同名插件或需要确认构建脚本；不会自动批准脚本，也不会自动重启 DSH。如安装器报告需重启，请稍后手动重启。') : null,
      error ? h('div', { className: 'dshrb-modal-error', role: 'alert' }, error) : null,
      h('div', { className: 'dshrb-dialog-actions' },
        h('button', { type: 'button', className: 'dshrb-btn', ref: cancelRef, disabled: busy, onClick: onCancel }, '取消'),
        h('button', { type: 'button', className: `dshrb-btn ${restore ? 'dshrb-btn-primary' : 'dshrb-btn-danger'}`, disabled: busy, onClick: onConfirm }, busy ? '正在处理…' : restore ? '确认恢复' : '确认清除'),
      ),
    ),
  )
}

export function RecycleBinIndicator({ bridge }) {
  const snapshot = bridgeState(bridge)
  const working = snapshot.trash?.records?.some((record) => ['restoring', 'deleting'].includes(record.status))
  return working ? h('span', { className: 'dshbo-tab-dot', role: 'img', 'aria-label': '回收站正在处理', title: '回收站正在处理' }) : null
}

export function RecycleBinPanel({ bridge, managementEngine = null, active = true }) {
  const snapshot = bridgeState(bridge)
  const [query, setQuery] = React.useState('')
  const [pending, setPending] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [modalError, setModalError] = React.useState(null)
  const [notice, setNotice] = React.useState(null)
  React.useEffect(() => {
    if (!active) return undefined
    void bridge.load()
    const timer = setInterval(() => { void bridge.load() }, 2500)
    return () => clearInterval(timer)
  }, [bridge, active])
  const now = Date.now()
  const records = snapshot.trash?.records || []
  const pendingRemovals = snapshot.trash?.pending || []
  const observer = snapshot.trash?.observer || null
  const visible = records.filter((record) => {
    if (record.status === 'deleting') return false
    if (record.status === 'restoring') return true
    return Number.isFinite(record.expiresAt) && record.expiresAt > now
  })
  const matched = searchTrashRecords(visible, query)
  const working = records.some((record) => ['deleting', 'restoring'].includes(record.status)) || busy
  const globallyLocked = working || Boolean(snapshot.lease) || Boolean(snapshot.repair?.active)
  const offline = Boolean(snapshot.offline)
  const selected = pending ? records.find((record) => record.id === pending.id) : null

  function openConfirm(kind, record) {
    if (globallyLocked || offline) return
    setNotice(null); setModalError(null); setPending({ kind, id: record.id })
  }
  function closeConfirm() {
    if (busy) return
    setModalError(null); setPending(null)
  }
  async function confirm() {
    if (!pending || !selected || busy) return
    setBusy(true); setModalError(null); setNotice(null)
    try {
      if (pending.kind === 'restore') {
        const body = await bridge.restoreTrash(selected.id)
        const outcome = body?.value?.outcome
        setNotice(outcome === 'needs-restart'
          ? { tone: 'warning', text: `已从回收站安装 ${selected.name}。DSH 报告需要重启后生效；没有自动重启或批准构建脚本。` }
          : outcome === 'success' ? { tone: 'success', text: `已从回收站恢复 ${selected.name} v${selected.version}，请刷新或确认插件状态。` }
            : { tone: 'error', text: `调整 ${selected.name} 未完成；记录仍保留并显示上次结果，请查看卡片说明。` })
      } else {
        await bridge.clearTrash(selected.id)
        setNotice({ tone: 'success', text: `已清除 ${selected.name} 的回收站记录。` })
      }
      setPending(null)
      if (managementEngine && typeof managementEngine.refresh === 'function' && !managementEngine.isBusy()) void managementEngine.refresh()
    } catch (error) {
      setModalError(String(error?.message || error || '请求失败'))
    } finally { setBusy(false) }
  }

  return h('div', { className: 'dshrb-root', 'data-dsh-batch-operations': 'recycle-bin' },
    h('style', null, RECYCLE_BIN_CSS),
    h('div', { className: 'dshrb-head' }, h('div', { 'data-dshbo-guide': 'recycle-overview' },
      h('h3', { className: 'dshrb-title' }, '插件回收站'),
      h('p', { className: 'dshrb-copy' }, '这里只保留最近30天确认删除的插件名称和轻量安装信息，不保存任何插件源文件或安装包。通过「批量管理」、DSH 的已安装页面或插件市场经插件管理器实际移除的删除会自动记录；恢复会从原始精确来源重新下载，到期记录会由 Host 自动清除。'),
      h('p', { className: 'dshrb-copy', 'data-dshbo-guide': 'recycle-actions' }, '记录出现后，每条右侧的「恢复插件」会按原精确来源重新下载并安装，「清除记录」只删除这一条回收站记录。两个操作都会先显示确认对话框，取消不会发送请求。'),
    ), h('button', { type: 'button', className: 'dshrb-btn', disabled: working || offline, onClick: () => { setNotice(null); void bridge.load() } }, '刷新记录')),
    h('div', { className: 'dshrb-toolbar', role: 'search' },
      h('input', { className: 'dshrb-search', type: 'search', value: query, placeholder: '搜索30天内删除的插件名称、英文名或模块名…', 'aria-label': '搜索回收站插件', 'data-dshbo-guide': 'recycle-search', onChange: (event) => setQuery(event.target.value) }),
      query ? h('button', { type: 'button', className: 'dshrb-btn', onClick: () => setQuery('') }, '清除搜索') : null,
      h('span', { className: 'dshrb-meta', style: { margin: 0 } }, `当前显示 ${matched.length} / ${visible.length} 条记录`),
    ),
    observer ? h('div', { className: 'dshrb-observer', 'data-dshbo-guide': 'recycle-observer', role: 'status' },
      h('span', { className: `dshrb-observer-dot ${observer.enabled ? (pendingRemovals.length || observer.lastError ? 'dshrb-observer-dot-pending' : '') : 'dshrb-observer-dot-off'}` }),
      observer.enabled
        ? h('span', null, pendingRemovals.length
          ? `自动记录已开启 · 正在确认 ${pendingRemovals.length} 项最近删除，确认未重新安装后才加入回收站。`
          : '自动记录已开启 · DSH 页面或插件市场经插件管理器删除的插件会自动核对并记录。')
        : h('span', null, '自动记录当前未启用（只显示通过「批量管理」删除的插件）。'),
      observer.lastError ? h('span', { style: { color: 'var(--dsw-alias-state-error-primary,#b42318)' } }, `最近一次核对未成功：${observer.lastError}。记录保留，等待下次核对。`) : null,
    ) : null,
    offline ? h('div', { className: 'dshrb-notice dshrb-notice-warning', role: 'status' }, 'Host 状态服务暂时不可用，回收站记录无法核对或操作。已删除的插件记录仍保存在 Host；不会把离线误解为空回收站。') : null,
    snapshot.lease || snapshot.repair?.active || working ? h('div', { className: 'dshrb-notice', role: 'status' }, working ? '回收站正在处理，其他写操作已锁定。已开始的恢复会继续到返回，请勿重复点击。' : '有其他批量操作正在进行，回收站按钮暂时锁定；浏览和搜索仍可使用。') : null,
    notice ? h('div', { className: `dshrb-notice dshrb-notice-${notice.tone}`, role: 'status' }, notice.text) : null,
    h('div', { 'data-dshbo-guide': 'recycle-records' }, matched.length === 0
      ? h('div', { className: 'dshrb-empty' }, h('strong', null, visible.length === 0 ? (pendingRemovals.length ? '正在确认最近删除的插件' : '回收站是空的') : '没有匹配的删除记录'),
          visible.length === 0 ? (pendingRemovals.length
            ? '短暂等待后会再次检查插件清单；如果已经更新成新版本、重新安装或回退，不会留下删除记录。'
            : '通过「批量管理」或 DSH 页面、插件市场实际删除的插件会在这里保留记录30天。清除记录或到期后不再显示。')
            : '请调整关键词，或清除搜索查看30天内删除的全部记录。')
      : h('ul', { className: 'dshrb-list', 'aria-label': '已删除插件记录' }, matched.map((record) => {
          const restorable = isTrashRecordRestorable(record)
          const statusBadge = record.status === 'restoring' ? '正在恢复' : record.status === 'restore-unknown' ? '上次恢复未确认' : restorable ? '保留中' : '仅保留记录'
          const tone = record.status === 'restore-unknown' ? 'err' : record.status === 'restoring' ? 'warn' : restorable ? 'good' : ''
          const observed = record.captureOrigin === 'observed'
          return h('li', { key: record.id, className: 'dshrb-card', 'data-trash-record': record.id, 'data-trash-origin': record.captureOrigin || 'batch' },
            h('div', { className: 'dshrb-main' },
              h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px' } }, h(RetainedPluginName, { record }), h('span', { className: `dshrb-badge dshrb-badge-${tone}` }, statusBadge), observed ? h('span', { className: 'dshrb-badge dshrb-origin-badge' }, '自动记录 · DSH 页面或插件市场') : null),
              h('div', { className: 'dshrb-line' }, h('span', { className: 'dshrb-code' }, 'v' + (record.version || '未知')), h('span', null, '删除前：' + (record.wasEnabled ? '已启用' : '已停用')), h('span', null, sourceDescription(record))),
              h('div', { className: 'dshrb-line' }, h('span', null, '删除于 ' + formatDate(record.deletedAt || record.createdAt)), h('span', null, retentionLabel(record, now))),
              record.lastError ? h('div', { className: 'dshrb-notice dshrb-notice-warning' }, record.lastError) : null,
              record.pendingBuilds?.length ? h('div', { className: 'dshrb-notice dshrb-notice-warning' }, `尚未批准的构建脚本：${record.pendingBuilds.join('、')}`) : null,
            ),
            h('div', { className: 'dshrb-actions' },
              record.status === 'available'
                ? h('button', { type: 'button', className: 'dshrb-btn dshrb-btn-primary', disabled: offline || globallyLocked || !restorable, title: restorable ? '重新下载并安装这个插件' : '没有可以精确重新下载的来源', onClick: () => openConfirm('restore', record) }, '恢复插件')
                : null,
              record.status !== 'restoring'
                ? h('button', { type: 'button', className: 'dshrb-btn dshrb-btn-danger', disabled: offline || globallyLocked, onClick: () => openConfirm('clear', record) }, '清除记录')
                : null,
            ),
          )
        })),
    ),
    pending && selected ? h(TrashConfirmDialog, { pending: pending.kind, record: selected, busy, error: modalError, onCancel: closeConfirm, onConfirm: confirm }) : null,
  )
}

export { RECYCLE_BIN_CSS }

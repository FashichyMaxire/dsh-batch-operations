/**
 * dsh-batch-operations — Client half.
 *
 * Adds one "Batch operations" tab with update and management subpages.
 * Detection and mutations use only the public pluginManager Remote API;
 * every install, compatibility check, rollback and removal stays on the Host.
 */
import { runPool } from '../shared/pool.mjs'
import { repairEligibility } from '../shared/compat-repair.mjs'
import {
  accessiblePluginName,
  displayForPlugin,
  normalizeSearchText,
  normalizePluginDisplay,
  pluginDisplayText,
  pluginMatchesQuery,
  pluginStartsWithToken,
  searchTokens,
} from '../shared/plugin-name.mjs'
import { HelpCenter, HELP_CSS, MANUAL_DATA, GUIDES, guideById, searchManual, manualExcerpt, firstVisibleGuideTarget } from './help.js'
let activePluginStorage = null

export function createLegacyPlugin(require) {
    const React = require('react')
    const h = React.createElement
    const SELF = 'dsh-batch-operations'
    const PLUGIN_VERSION = '2.10.0'

    const zh = (() => {
      try {
        return String(navigator.language || navigator.userLanguage || '').toLowerCase().startsWith('zh')
      } catch {
        return true
      }
    })()

    const COPY = zh
      ? {
          tab: '批量更新',
          title: '批量更新插件',
          subtitle: '勾选要更新的插件，可选择并行或顺序更新；实际写入由宿主安排，不会自动重启 DSH。',
          fetching: '正在获取已安装插件…',
          checking: '正在检查 {done} / {total}：{name}',
          recheck: '重新检查',
          checkingButton: '检查中…',
          selectAll: '全选',
          selectNone: '全不选',
          updateSelected: '更新所选 ({count})',
          updatingButton: '正在更新…',
          selectedOf: '已选 {selected} / {total} · 共 {total} 个可更新',
          allCurrent: '当前没有可更新的注册表插件。',
          modeLabel: '更新方式',
          modeParallel: '并行更新',
          modeSequential: '顺序更新',
          modeParallelHint: '并行：最多同时发起 {limit} 个更新请求，由宿主串行执行实际写入；已开始的请求不会中途取消。',
          modeSequentialHint: '顺序：按列表顺序逐个等待完成；连接中断时停止启动后续项。',
          checkModeLabel: '检查方式',
          checkModeOnEnter: '每次进入「批量更新」时检查插件状态',
          checkModeManual: '保留最近一次页面结果，手动检查插件状态',
          checkModeOnEnterHint: '每次打开「批量更新」都会重新检查；已有检查进行中时不会重复发起。',
          checkModeManualHint: '再次进入时直接显示上次保留的结果；仅在点击检查，或完成更新、停用后刷新。',
          autoEnableLabel: '更新后自动启用',
          autoEnableHint: '可选，默认关闭。仅对更新前已停用、仍被宿主报告为不兼容的更新候选生效：更新成功后尝试重新启用。不会启用因其他原因停用的插件，不会自动批准构建脚本或重启 DSH；结果未知时停止派发后续更新。',
          autoEnableMatched: '已勾选中符合条件的有 {count} 个；这些插件更新成功后才会尝试启用。',
          autoEnableSuccessCount: '自动启用成功 {count}',
          autoEnableIssueCount: '自动启用异常 {count}',
          autoEnableIssueNotice: '有 {count} 个插件已更新，但自动启用失败、被覆盖、取消或结果未知；请核对逐项状态，本插件不会自动重试。',
          autoEnableStatus: {
            pending: '待更新后启用',
            enabling: '正在自动启用…',
            done: '已自动启用',
            unchanged: '已启用，无需变更',
            restart: '自动启用已保存，需重启',
            failed: '自动启用失败',
            overridden: '自动启用被覆盖',
            cancelled: '自动启用已取消',
            unknown: '自动启用结果未知',
            skipped: '未自动启用',
          },
          checkNow: '检查插件状态',
          lastChecked: '上次检查：{time}',
          retainedStale: '这是保留的结果，可能已过期。',
          notChecked: '尚未检查插件状态。',
          notCheckedHint: '当前为手动检查；点击「检查插件状态」获取插件更新与兼容性。',
          persistFailed: '检查结果无法保存到本地，刷新页面后将丢失；本次窗口内仍会保留。',
          pickOne: '请至少勾选一个插件。',
          selectPlugin: '选择更新',
          candidatesTitle: '可更新插件',
          reportTitle: '本次批量更新',
          reportRunning: '正在更新 {current} / {total}',
          reportRunningParallel: '正在并行更新 · 已结束 {done} / {total} · 进行中 {active}',
          reportComplete: '本次批量更新结果',
          reportInterrupted: '批量更新已中断',
          reportDoneSub: '本次共选择 {count} 个插件。',
          waiting: '等待中',
          runningHint: '本次批次使用「{mode}」，勾选与模式已冻结；切换标签不会中断本次更新，已开始的请求不会中途取消。',
          successCount: '完成 {count}',
          restartCount: '需重启生效 {count}',
          failedCount: '失败 {count}',
          unknownCount: '结果未知 {count}',
          pendingCount: '未启动 {count}',
          restartNotice: '有 {count} 个插件需重启 DSH 后生效；本插件不会自动重启。',
          interruptedNoticeSequential: '请求中断，已停止启动后续项。当前项的结果未知，可能已由 Host 完成；请检查连接后手动重新检查，本插件不会自动重试。',
          interruptedNoticeParallel: '有更新请求中断，已停止启动后续项；已开始的其他请求仍会继续到返回。标记为「结果未知」的插件可能已由 Host 完成；请检查连接后重新检查，本插件不会自动重试。',
          checkFailed: '无法检查更新',
          partialWarning: '有 {count} 个插件的版本查询未完成；下面只列出已确认的候选，检测结果不完整。',
          diagnostics: '未进入更新列表的插件 ({count})',
          skipped: '无需更新或暂不可更新',
          queryFailed: '版本查询失败',
          unknownVersion: '未知',
          defaultRegistry: '默认注册表',
          noCandidatesTitle: '暂时没有可更新的插件',
          noCandidatesBody: '检查已经完成。安装或发布新版本后，点击「重新检查」再查看。',
          incompatibleTitle: '版本兼容性',
          incompatibleCheck: '正在检查插件与当前 DSH 的兼容性…',
          incompatibleUnknown: '无法确认不兼容插件状态，请先处理上面的检查错误。',
          incompatibleClear: '当前没有仍需停用的不兼容插件。',
          incompatibleFound: '检测到 {count} 个仍启用的不兼容插件。停用只改变启用状态，不会卸载插件。',
          incompatibleFoundProtected: '另有 {count} 个不兼容插件受保护，需在 DSH 中手动处理。',
          incompatibleDisabled: '此前已停用的不兼容插件 ({count})',
          disableIncompatible: '停用 {count} 个不兼容插件',
          disablingIncompatible: '正在停用…',
          incompatibleProgress: '正在逐个停用 {current} / {total}：{name}',
          incompatibleNeedDisable: '需停用',
          incompatibleProtected: '受保护，需手动处理',
          incompatibleAlreadyDisabled: '已停用',
          incompatibleRequirement: '要求 {requirement} · 当前 DSH {runtime}',
          incompatibleRuntime: '当前 DSH {runtime}',
          incompatibleFallback: '宿主报告此插件与当前 DSH 版本不兼容。',
          disableReportTitle: '停用不兼容插件',
          disableReportRunning: '正在停用不兼容插件',
          disableReportComplete: '本次停用不兼容插件结果',
          disableReportInterrupted: '停用不兼容插件已中断',
          disableRunningSub: '共 {count} 个目标，按列表顺序逐个停用；不会卸载插件。',
          disableDoneSub: '本次处理了 {count} 个仍启用的不兼容插件；结果以 DSH 保存的状态为准。',
          disableRunningHint: '停用期间批量更新、扫描和方式切换均已锁定。',
          disableDoneCount: '已停用 {count}',
          disableRestartCount: '已保存、待重启 {count}',
          disableSkippedCount: '跳过 {count}',
          disableFailedCount: '失败 {count}',
          disableUnknownCount: '结果未知 {count}',
          disableUnprocessedCount: '未处理 {count}',
          disableRestartNotice: '有 {count} 个插件的选择已保存，但需重启 DSH 后生效；本插件不会自动重启。',
          disableInterruptedNotice: '停用请求中断或响应无法确认，已停止处理后续项。结果未知的插件可能已被宿主停用；请解决连接问题后重新检查，本插件不会自动重试。',
          disableRefreshFailed: '停用操作已结束，但最后一次刷新失败，下面的列表可能不是最新状态：{reason}',
          disableStatus: {
            pending: '等待中',
            disabling: '停用中…',
            disabled: '已停用',
            restart: '已保存，需重启',
            skipped: '无需处理',
            failed: '停用失败',
            overridden: '被覆盖，未生效',
            cancelled: '已取消，未生效',
            unknown: '结果未知',
            unprocessed: '未处理',
          },
          status: {
            pending: '等待中',
            updating: '更新中…',
            updated: '已更新',
            restart: '已更新，需重启',
            rejected: 'Host 拒绝更新，未改动',
            'remove-failed': '移除旧版失败',
            restored: '更新失败，已恢复旧版',
            failed: '更新失败，旧版保留',
            approval: '等待批准构建脚本',
            manual: '需手动处理',
            unknown: '结果未知',
          },
          statusShort: {
            pending: '等待中',
            updating: '更新中…',
            updated: '已更新',
            restart: '需重启',
            rejected: '已拒绝',
            'remove-failed': '移除失败',
            restored: '已恢复旧版',
            failed: '更新失败',
            approval: '待批准脚本',
            manual: '需手动处理',
            unknown: '结果未知',
          },
        }
      : {
          tab: 'Batch update',
          title: 'Batch update plugins',
          subtitle: 'Tick the plugins to update, then choose parallel or sequential mode. The Host still schedules the actual writes, and DSH is not restarted automatically.',
          fetching: 'Loading installed plugins…',
          checking: 'Checking {done} / {total}: {name}',
          recheck: 'Check again',
          checkingButton: 'Checking…',
          selectAll: 'Select all',
          selectNone: 'Select none',
          updateSelected: 'Update selected ({count})',
          updatingButton: 'Updating…',
          selectedOf: '{selected} of {total} selected · {total} updatable',
          allCurrent: 'No registry plugins have an available update.',
          modeLabel: 'Update mode',
          modeParallel: 'Parallel',
          modeSequential: 'Sequential',
          modeParallelHint: 'Parallel: send up to {limit} update requests at once; the Host serializes actual profile writes. Requests already sent are not cancelled.',
          modeSequentialHint: 'Sequential: wait for each plugin in list order. A lost connection stops later items from starting.',
          checkModeLabel: 'Check schedule',
          checkModeOnEnter: 'Check plugin status every time I enter Batch update',
          checkModeManual: 'Keep the latest page result and check plugin status manually',
          checkModeOnEnterHint: 'Every visit to Batch update starts a new check; an in-progress check is never duplicated.',
          checkModeManualHint: 'Show the last retained result when you return. Refresh only when you check, or after updates or disabling finish.',
          autoEnableLabel: 'Enable again after a compatible update',
          autoEnableHint: 'Optional and off by default. Applies only to update candidates that were disabled before this batch and still have a Host-reported incompatibility: after a successful update, try to enable them again. It does not enable plugins disabled for other reasons, approve build scripts or restart DSH; an unknown result stops later updates from being dispatched.',
          autoEnableMatched: '{count} checked candidate(s) qualify; enabling is attempted only after those updates succeed.',
          autoEnableSuccessCount: '{count} enabled automatically',
          autoEnableIssueCount: '{count} auto-enable issue(s)',
          autoEnableIssueNotice: 'Updates succeeded for {count} plugin(s), but enabling them again failed, was overridden or cancelled, or has an unknown result. Check each result; nothing is retried automatically.',
          autoEnableStatus: {
            pending: 'Will enable after update',
            enabling: 'Enabling automatically…',
            done: 'Enabled automatically',
            unchanged: 'Already enabled; no change needed',
            restart: 'Auto-enabled; restart needed',
            failed: 'Auto-enable failed',
            overridden: 'Auto-enable overridden',
            cancelled: 'Auto-enable cancelled',
            unknown: 'Auto-enable result unknown',
            skipped: 'Not auto-enabled',
          },
          checkNow: 'Check plugin status',
          lastChecked: 'Last checked: {time}',
          retainedStale: 'This retained result may be out of date.',
          notChecked: 'Plugin status has not been checked yet.',
          notCheckedHint: 'Manual checking is on. Choose “Check plugin status” to load updates and compatibility.',
          persistFailed: 'The check result could not be saved locally and will be lost after a page refresh; it is still kept for this window.',
          pickOne: 'Select at least one plugin.',
          selectPlugin: 'Select for update',
          candidatesTitle: 'Plugins with updates',
          reportTitle: 'This batch',
          reportRunning: 'Updating {current} / {total}',
          reportRunningParallel: 'Updating in parallel · finished {done} / {total} · active {active}',
          reportComplete: 'Batch result',
          reportInterrupted: 'Batch interrupted',
          reportDoneSub: 'Selected {count} plugin(s) in this batch.',
          waiting: 'Waiting',
          runningHint: 'This batch uses “{mode}”; selection and mode are frozen. Changing tabs does not interrupt it, and requests already sent are not cancelled.',
          successCount: '{count} updated',
          restartCount: '{count} need restart',
          failedCount: '{count} failed',
          unknownCount: '{count} unknown',
          pendingCount: '{count} not started',
          restartNotice: '{count} plugin(s) take effect only after DSH restarts. This plugin will not restart DSH.',
          interruptedNoticeSequential: 'The request was interrupted, so no later item was started. The current item has an unknown result and may have completed on the Host. Reconnect and check again; nothing is retried automatically.',
          interruptedNoticeParallel: 'An update request was interrupted, so no later item was started; other requests already sent continue until they return. Items marked unknown may have completed on the Host. Reconnect and check again; nothing is retried automatically.',
          checkFailed: 'Could not check for updates',
          partialWarning: 'The version query did not finish for {count} plugin(s). Only confirmed candidates are listed; this check is incomplete.',
          diagnostics: 'Plugins not queued ({count})',
          skipped: 'Already current or no installable update',
          queryFailed: 'Version query failed',
          unknownVersion: 'unknown',
          defaultRegistry: 'Default registry',
          noCandidatesTitle: 'No updatable plugins right now',
          noCandidatesBody: 'The check is complete. Install or publish a new version, then choose “Check again”.',
          incompatibleTitle: 'Version compatibility',
          incompatibleCheck: 'Checking plugin compatibility with this DSH version…',
          incompatibleUnknown: 'Could not confirm incompatible plugins. Resolve the check error above first.',
          incompatibleClear: 'No incompatible plugins still need to be disabled.',
          incompatibleFound: '{count} enabled plugin(s) are incompatible with this DSH version. Disabling changes only their enabled state; nothing is uninstalled.',
          incompatibleFoundProtected: '{count} more incompatible plugin(s) are protected and must be handled manually in DSH.',
          incompatibleDisabled: 'Previously disabled incompatible plugins ({count})',
          disableIncompatible: 'Disable {count} incompatible plugins',
          disablingIncompatible: 'Disabling…',
          incompatibleProgress: 'Disabling one at a time · {current} / {total}: {name}',
          incompatibleNeedDisable: 'Needs disabling',
          incompatibleProtected: 'Protected; handle manually',
          incompatibleAlreadyDisabled: 'Disabled',
          incompatibleRequirement: 'Requires {requirement} · current DSH {runtime}',
          incompatibleRuntime: 'current DSH {runtime}',
          incompatibleFallback: 'The Host reports this plugin as incompatible with the current DSH version.',
          disableReportTitle: 'Disable incompatible plugins',
          disableReportRunning: 'Disabling incompatible plugins',
          disableReportComplete: 'Incompatible-plugin disable result',
          disableReportInterrupted: 'Disabling incompatible plugins was interrupted',
          disableRunningSub: '{count} target(s), disabled one at a time in list order; nothing is uninstalled.',
          disableDoneSub: 'Processed {count} enabled incompatible plugin(s); the final state is what DSH saved.',
          disableRunningHint: 'Batch updates, scans and mode changes are locked while plugins are being disabled.',
          disableDoneCount: '{count} disabled',
          disableRestartCount: '{count} saved; restart needed',
          disableSkippedCount: '{count} skipped',
          disableFailedCount: '{count} failed',
          disableUnknownCount: '{count} unknown',
          disableUnprocessedCount: '{count} unprocessed',
          disableRestartNotice: 'The selection for {count} plugin(s) was saved but takes effect only after DSH restarts. This plugin will not restart DSH.',
          disableInterruptedNotice: 'A disable request was interrupted or its response could not be understood, so no later item was started. An item marked unknown may already be disabled on the Host. Restore the connection and check again; nothing is retried automatically.',
          disableRefreshFailed: 'The disable operation ended, but the final refresh failed. The list below may be stale: {reason}',
          disableStatus: {
            pending: 'Waiting',
            disabling: 'Disabling…',
            disabled: 'Disabled',
            restart: 'Saved; restart needed',
            skipped: 'No action needed',
            failed: 'Disable failed',
            overridden: 'Overridden; not applied',
            cancelled: 'Cancelled; not applied',
            unknown: 'Result unknown',
            unprocessed: 'Not processed',
          },
          status: {
            pending: 'Waiting',
            updating: 'Updating…',
            updated: 'Updated',
            restart: 'Updated; restart needed',
            rejected: 'Refused by Host; unchanged',
            'remove-failed': 'Could not remove old version',
            restored: 'Failed; old version restored',
            failed: 'Failed; old version kept',
            approval: 'Waiting for build-script approval',
            manual: 'Needs manual recovery',
            unknown: 'Result unknown',
          },
          statusShort: {
            pending: 'Waiting',
            updating: 'Updating…',
            updated: 'Updated',
            restart: 'Restart needed',
            rejected: 'Refused',
            'remove-failed': 'Remove failed',
            restored: 'Old version restored',
            failed: 'Failed',
            approval: 'Build approval needed',
            manual: 'Manual recovery',
            unknown: 'Unknown',
          },
        }

    const SHELL_COPY = zh
      ? {
          tab: '批量操作',
          title: '批量操作',
          subtitle: '在一个页面里批量更新插件，或搜索、勾选已有插件并批量启用、停用、删除。实际写入由宿主执行。',
          updates: '批量更新',
          manage: '批量管理',
          workbench: '策略与安全工作台',
          running: '操作进行中',
        }
      : {
          tab: 'Batch operations',
          title: 'Batch operations',
          subtitle: 'Update plugins in batches, or search, multi-select and enable, disable or remove existing plugins from one page. The Host performs every write.',
          updates: 'Batch update',
          manage: 'Batch manage',
          workbench: 'Policy and safety workbench',
          running: 'Work in progress',
        }

    const MANAGE_COPY = zh
      ? {
          loading: '正在读取已安装插件…',
          refresh: '刷新列表',
          searchLabel: '搜索插件',
          placeholder: '搜索插件中文名、英文名或模块名，多个关键词用空格分隔…',
          groupSearchLabel: '搜索自定义组或成员',
          groupPlaceholder: '搜索自定义组名或成员插件的中英文名称，多个关键词用空格分隔…',
          clearSearch: '清除',
          suggestions: '插件名称建议',
          groupSuggestions: '自定义组与成员建议',
          viewLabel: '显示方式',
          viewList: '列表',
          viewGroups: '分组',
          viewListHint: '列表只按插件来源显示内置、实验性和社区插件。',
          viewGroupsHint: '分组只显示自定义组；一个插件可以同时出现在多个组里。',
          viewListEmpty: '这个来源分类暂无插件。',
          viewListEmptySearch: '这个来源分类没有匹配当前搜索的插件。',
          viewGroupCount: '当前显示 {count} 个自定义组',
          allPlugins: '全部插件',
          groups: { builtin: '内置插件', experimental: '实验性插件', community: '社区插件' },
          viewDetails: '查看详情',
          openDetails: '查看 {name} 的详情',
          backToList: '返回批量管理',
          localDetail: '插件详情',
          localDetailNote: '该内置组件没有 DSH 原生详情页；以下信息来自当前插件列表，仅供查看。',
          detailVersion: '版本',
          detailSource: '来源',
          detailDescription: '描述',
          detailModules: '包含的模块（{count}）',
          detailNoDescription: '暂无描述。',
          detailEmbedded: '随 DSH 安装提供',
          selectAllVisible: '全选当前结果',
          clearSelection: '清空选择',
          selectedSummary: '已选择 {selected} 个插件 · 当前显示 {visible} / {total} 个',
          hiddenSelected: '其中 {count} 个已选插件不在当前搜索结果中（仍保留选择）',
          enableSelected: '启用所选 ({count})',
          disableSelected: '停用所选 ({count})',
          deleteSelected: '删除所选 ({count})',
          pickOne: '请先勾选满足操作条件的插件。',
          enableEmpty: '所选中没有可启用的插件。',
          disableEmpty: '所选中没有可停用的插件。',
          deleteEmpty: '所选中没有可删除的插件。',
          noBundles: '没有读取到已安装插件。',
          noBundlesBody: '点击「刷新列表」重新读取当前 profile。',
          noMatches: '没有匹配的插件',
          noMatchesBody: '请调整关键词，或清除搜索查看全部内置、实验性和社区插件。',
          noCustomGroups: '还没有自定义组',
          noCustomGroupsBody: '点击「新建自定义组」，再为这个组命名并管理插件成员。自定义组只整理成员，不代表启停状态。',
          noGroupMatches: '没有匹配的自定义组',
          noGroupMatchesBody: '请调整组名或成员关键词，或清除搜索查看全部自定义组。',
          loadFailed: '无法读取已安装插件',
          lastLoaded: '列表读取于 {time}',
          enabled: '已启用',
          disabled: '已停用',
          self: '当前批量操作插件',
          protected: '受保护',
          protectedReason: '受保护：{reason}',
          missing: '来源不可用',
          broken: '存在错误：{reason}',
          hiddenModule: '模块 {name}',
          selectBundle: '选择 {name}',
          locked: '有批量操作正在进行，插件列表、搜索与选择已锁定。',
          reportTitle: '本次批量管理',
          actions: { enable: '批量启用', disable: '批量停用', delete: '批量删除' },
          singleActions: { enable: '启用此插件', disable: '停用此插件' },
          singleAria: { enable: '启用插件 {name}', disable: '停用插件 {name}' },
          singleReportTitle: '本次单插件操作',
          singleSub: '本次只处理这 1 个插件；你当前的勾选保持不变。',
          reportRunning: '正在{action} · 已处理 {done} / {total}',
          reportComplete: '{action}结果',
          reportInterrupted: '{action}已中断',
          reportCancelled: '{action}未执行',
          reportSub: '本次共处理 {count} 个插件，按列表顺序逐个发送请求。',
          doneCount: '成功 {count}',
          unchangedCount: '无需改动 {count}',
          restartCount: '需重启生效 {count}',
          failedCount: '失败 {count}',
          unknownCount: '结果未知 {count}',
          unprocessedCount: '未处理 {count}',
          skippedCount: '跳过 {count}',
          restartNotice: '有 {count} 个插件的变更已保存，但需重启 DSH 后生效；本插件不会自动重启。',
          unknownNotice: '请求中断或响应无法确认，已停止处理后续项。结果未知的插件可能已在 Host 生效；请核对列表后重试，本插件不会自动重试。',
          refreshFailed: '操作已结束，但最后一次刷新失败，下面的列表可能不是最新状态：{reason}',
          stopReason: '停止原因：{reason}',
          status: {
            pending: '等待中',
            working: '处理中…',
            doneEnable: '已启用',
            doneDisable: '已停用',
            doneDelete: '已删除',
            unchanged: '无需改动',
            restart: '已保存，需重启',
            failed: '失败',
            cancelled: '已取消，未生效',
            overridden: '被覆盖，未生效',
            skipped: '已跳过',
            unknown: '结果未知',
            unprocessed: '未处理',
          },
          deleteTitle: '确认批量删除插件',
          deleteDesc: '以下 {count} 个插件将从 DSH 插件配置中移除。请核对名称与版本：',
          deleteWarning: '删除会从 DSH 中移除这些插件；部分变更可能需要重启 DSH 后生效。本页无法撤销删除，也不会直接删除外部链接目录中的源代码。',
          deleteSkipped: '另有 {count} 个已选插件不满足删除条件，不会发送删除请求。',
          cancel: '取消',
          confirmDelete: '确认删除 {count} 个插件',
          recheckDelete: '重新核对并删除',
          checkingDelete: '正在核对插件列表…',
          deleteError: '{reason}',
          escHint: '按 Esc 取消',
          custom: {
            title: '自定义插件组',
            hint: '一个插件可以同时属于多个不同的自定义组；在这里增删归属不会启用、停用或卸载插件。',
            newGroup: '新建自定义组',
            edit: '编辑',
            manageMembers: '管理插件',
            deleteGroup: '删除分组',
            deleteTitle: '确认删除自定义组「{name}」？',
            deleteDesc: '只会删除这个自定义组及其成员记录。插件本身不会被启用、停用或卸载，也不会改变这些插件在其他自定义组中的归属。',
            confirmDeleteGroup: '删除这个分组',
            createTitle: '新建自定义组',
            editTitle: '编辑自定义组',
            groupName: '组名',
            groupDescription: '简介（可选）',
            namePlaceholder: '输入组名',
            descriptionPlaceholder: '描述这个分组的用途（可选，最多 200 字）',
            create: '创建分组',
            save: '保存修改',
            rules: '组名 1–40 字且不能与已有组或内置组重名；简介最多 200 字。',
            membersTitle: '管理「{name}」的插件',
            membersHint: '勾选只改变这个组的成员。一个插件可以同时属于多个自定义组。',
            membersSearch: '筛选可加入的社区插件',
            membersSearchPlaceholder: '按中英文插件名或模块名筛选…',
            membersEmpty: '没有符合条件的社区插件。',
            membersCommunityEmpty: '当前没有可加入自定义组的社区插件。',
            membersOtherGroups: '同时属于其他组：{groups}',
            membersUnavailable: '暂不可用成员（{count}）',
            membersUnavailableHint: '这些成员仍保留在本组记录中，但当前不可用；它们不参与分组操作或更新提醒。',
            removeFromGroup: '移出本组',
            membersDone: '完成',
            fold: '折叠分组 {name}',
            unfold: '展开分组 {name}',
            foldShort: '折叠',
            unfoldShort: '展开',
            selectGroup: '全选本组',
            unselectGroup: '取消本组全选',
            groupPicked: '{selected} / {total} 已选',
            enableGroup: '启用本组 ({count})',
            disableGroup: '停用本组 ({count})',
            deleteGroupSelected: '删除本组 ({count})',
            reminderTitle: '自定义组更新提醒',
            reminderStale: '依据最近保留的检查结果，可能已过期。',
            reminderCount: '{count} 个可更新',
            candidateGroups: '自定义组：{groups}',
            reportGroups: '所属自定义组：{groups}',
            exportErrors: '导出错误报告',
            exportFailed: '导出错误报告失败：{reason}',
            groupEmpty: '这个组还没有成员。点击「管理插件」添加插件。',
            groupEmptySearch: '这个组没有匹配当前搜索的插件。',
            groupCount: '本组 {total} 个成员',
            suggestionGroup: '自定义组',
            suggestionPlugin: '插件',
            groupError: '无法保存自定义组：{reason}',
          },
        }
      : {
          loading: 'Loading installed plugins…',
          refresh: 'Refresh list',
          searchLabel: 'Search plugins',
          placeholder: 'Search Chinese or English plugin names, or module names; separate terms with spaces…',
          groupSearchLabel: 'Search custom groups or members',
          groupPlaceholder: 'Search custom groups or member plugins by Chinese or English name; separate terms with spaces…',
          clearSearch: 'Clear',
          suggestions: 'Plugin name suggestions',
          groupSuggestions: 'Custom group and member suggestions',
          viewLabel: 'Display mode',
          viewList: 'List',
          viewGroups: 'Groups',
          viewListHint: 'List shows built-in, experimental and community plugins by source only.',
          viewGroupsHint: 'Groups shows only custom groups; a plugin can appear in several groups.',
          viewListEmpty: 'No plugins in this source group.',
          viewListEmptySearch: 'No plugins in this source group match the current search.',
          viewGroupCount: '{count} custom group(s) shown',
          allPlugins: 'All plugins',
          groups: { builtin: 'Built-in plugins', experimental: 'Experimental plugins', community: 'Community plugins' },
          viewDetails: 'View details',
          openDetails: 'View details for {name}',
          backToList: 'Back to batch manage',
          localDetail: 'Plugin details',
          localDetailNote: 'This built-in component has no native DSH details page. The information below comes from the current plugin list and is read-only.',
          detailVersion: 'Version',
          detailSource: 'Source',
          detailDescription: 'Description',
          detailModules: 'Included modules ({count})',
          detailNoDescription: 'No description provided.',
          detailEmbedded: 'Included with DSH',
          selectAllVisible: 'Select all visible',
          clearSelection: 'Clear selection',
          selectedSummary: '{selected} plugin(s) selected · showing {visible} of {total}',
          hiddenSelected: '{count} selected plugin(s) are outside this search and stay selected',
          enableSelected: 'Enable selected ({count})',
          disableSelected: 'Disable selected ({count})',
          deleteSelected: 'Remove selected ({count})',
          pickOne: 'Select at least one eligible plugin first.',
          enableEmpty: 'None of the selected plugins can be enabled.',
          disableEmpty: 'None of the selected plugins can be disabled.',
          deleteEmpty: 'None of the selected plugins can be removed.',
          noBundles: 'No installed plugins were returned.',
          noBundlesBody: 'Choose “Refresh list” to read the current profile again.',
          noMatches: 'No matching plugins',
          noMatchesBody: 'Adjust the search terms or clear it to see built-in, experimental and community plugins.',
          noCustomGroups: 'No custom groups yet',
          noCustomGroupsBody: 'Choose “New custom group”, name it, then manage its members. A custom group organizes plugins and does not represent enabled state.',
          noGroupMatches: 'No matching custom groups',
          noGroupMatchesBody: 'Adjust the group or member search, or clear it to see every custom group.',
          loadFailed: 'Could not load installed plugins',
          lastLoaded: 'List loaded at {time}',
          enabled: 'Enabled',
          disabled: 'Disabled',
          self: 'This batch-operations plugin',
          protected: 'Protected',
          protectedReason: 'Protected: {reason}',
          missing: 'Source unavailable',
          broken: 'Error: {reason}',
          hiddenModule: 'Module {name}',
          selectBundle: 'Select {name}',
          locked: 'A batch operation is running; the plugin list, search and selection are locked.',
          reportTitle: 'This management run',
          actions: { enable: 'Batch enable', disable: 'Batch disable', delete: 'Batch remove' },
          singleActions: { enable: 'Enable this plugin', disable: 'Disable this plugin' },
          singleAria: { enable: 'Enable plugin {name}', disable: 'Disable plugin {name}' },
          singleReportTitle: 'This single-plugin operation',
          singleSub: 'Only this one plugin is handled; your current selection is kept.',
          reportRunning: '{action} · finished {done} / {total}',
          reportComplete: '{action} result',
          reportInterrupted: '{action} interrupted',
          reportCancelled: '{action} not started',
          reportSub: 'Processed {count} plugin(s), sending one request at a time in list order.',
          doneCount: '{count} succeeded',
          unchangedCount: '{count} unchanged',
          restartCount: '{count} need restart',
          failedCount: '{count} failed',
          unknownCount: '{count} unknown',
          unprocessedCount: '{count} not processed',
          skippedCount: '{count} skipped',
          restartNotice: 'Changes for {count} plugin(s) were saved but take effect only after DSH restarts; this plugin will not restart DSH.',
          unknownNotice: 'A request was interrupted or its response could not be confirmed, so no later item was started. Unknown items may already have taken effect on the Host. Verify the list before retrying; nothing is retried automatically.',
          refreshFailed: 'The operation ended, but the final refresh failed. The list below may be stale: {reason}',
          stopReason: 'Stopped because: {reason}',
          status: {
            pending: 'Waiting',
            working: 'Working…',
            doneEnable: 'Enabled',
            doneDisable: 'Disabled',
            doneDelete: 'Removed',
            unchanged: 'Unchanged',
            restart: 'Saved; restart needed',
            failed: 'Failed',
            cancelled: 'Cancelled; not applied',
            overridden: 'Overridden; not applied',
            skipped: 'Skipped',
            unknown: 'Result unknown',
            unprocessed: 'Not processed',
          },
          deleteTitle: 'Confirm batch removal',
          deleteDesc: 'These {count} plugin(s) will be removed from the DSH plugin configuration. Check each name and version:',
          deleteWarning: 'Removal takes the plugins out of DSH; some changes may need a DSH restart. Removal cannot be undone from this page and does not directly delete source code in externally linked directories.',
          deleteSkipped: '{count} other selected plugin(s) are not removable and will not be sent.',
          cancel: 'Cancel',
          confirmDelete: 'Remove {count} plugin(s)',
          recheckDelete: 'Check again and remove',
          checkingDelete: 'Checking the plugin list…',
          deleteError: '{reason}',
          escHint: 'Press Esc to cancel',
          custom: {
            title: 'Custom plugin groups',
            hint: 'A plugin can belong to any number of custom groups. Changing memberships here never enables, disables or uninstalls plugins.',
            newGroup: 'New custom group',
            edit: 'Edit',
            manageMembers: 'Manage plugins',
            deleteGroup: 'Delete group',
            deleteTitle: 'Delete custom group “{name}”?',
            deleteDesc: 'Only this custom group and its membership record are removed. Plugins are not enabled, disabled or uninstalled, and their membership in every other custom group is kept.',
            confirmDeleteGroup: 'Delete this group',
            createTitle: 'New custom group',
            editTitle: 'Edit custom group',
            groupName: 'Group name',
            groupDescription: 'Description (optional)',
            namePlaceholder: 'Enter a group name',
            descriptionPlaceholder: 'Describe what this group is for (optional, up to 200 characters)',
            create: 'Create group',
            save: 'Save changes',
            rules: 'Use 1–40 characters and avoid an existing or built-in group name. The description allows up to 200 characters.',
            membersTitle: 'Manage plugins in “{name}”',
            membersHint: 'Ticking changes membership in this group only. A plugin may belong to several custom groups.',
            membersSearch: 'Filter community plugins',
            membersSearchPlaceholder: 'Filter by Chinese or English plugin name or module name…',
            membersEmpty: 'No community plugins match this filter.',
            membersCommunityEmpty: 'There are no community plugins available for custom groups right now.',
            membersOtherGroups: 'Also in: {groups}',
            membersUnavailable: 'Unavailable members ({count})',
            membersUnavailableHint: 'These records stay in this group but are unavailable now. They are excluded from group actions and update reminders.',
            removeFromGroup: 'Remove from this group',
            membersDone: 'Done',
            fold: 'Collapse {name}',
            unfold: 'Expand {name}',
            foldShort: 'Collapse',
            unfoldShort: 'Expand',
            selectGroup: 'Select group',
            unselectGroup: 'Unselect group',
            groupPicked: '{selected} / {total} selected',
            enableGroup: 'Enable group ({count})',
            disableGroup: 'Disable group ({count})',
            deleteGroupSelected: 'Remove group ({count})',
            reminderTitle: 'Custom group update reminders',
            reminderStale: 'Based on the latest retained check result; it may be stale.',
            reminderCount: '{count} updatable',
            candidateGroups: 'Custom groups: {groups}',
            reportGroups: 'Custom groups: {groups}',
            exportErrors: 'Export error report',
            exportFailed: 'Could not export the error report: {reason}',
            groupEmpty: 'This group has no members yet. Choose “Manage plugins” to add some.',
            groupEmptySearch: 'No members of this group match the current search.',
            groupCount: '{total} member(s) in this group',
            suggestionGroup: 'Custom group',
            suggestionPlugin: 'Plugin',
            groupError: 'Could not save custom groups: {reason}',
          },
        }

    function format(template, values) {
      return String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
      )
    }

    function changeFailed(change) {
      return change?.application === 'failed' || change?.application === 'cancelled'
    }

    function errorText(error) {
      if (error == null) return 'Host 未提供错误详情'
      if (typeof error === 'string') return error
      const parts = []
      if (typeof error.code === 'string' && error.code) parts.push(error.code)
      const message = error.message ?? error.reason ?? error.detail
      if (message != null) {
        const text = typeof message === 'string' ? message : (() => {
          try {
            return JSON.stringify(message)
          } catch {
            return String(message)
          }
        })()
        if (text && !parts.includes(text)) parts.push(text)
      }
      if (parts.length) return parts.join('：')
      try {
        const json = JSON.stringify(error)
        if (json && json !== '{}') return json.slice(0, 400)
      } catch {
        /* fall through to String */
      }
      return String(error).slice(0, 400) || '未知错误'
    }

    // Generated remotes resolve with { ok: true, value } or { ok: false, error }
    // instead of the Host payload itself. Keep raw payloads accepted so the
    // engine stays usable with simple adapters and unit-test fakes.
    function unwrapRemote(answer) {
      if (!answer || typeof answer !== 'object' || typeof answer.ok !== 'boolean') return answer
      if (answer.ok) return answer.value
      const error = new Error(errorText(answer.error))
      error.cause = answer.error
      throw error
    }

    function updateCandidate(list, selector = null, name = undefined) {
      if (!list || list.status !== 'listed' || !Array.isArray(list.versions)) return undefined
      if (typeof selector === 'function') {
        const selected = selector(list, name)
        if (selected === null || selected === undefined) return undefined
        if (typeof selected === 'object') return selected
        return list.versions.find((version) => String(version?.version) === String(selected))
      }
      return list.versions.find(
        (version) =>
          version &&
          version.bundle === true &&
          version.incompatible === undefined &&
          version.deprecated === undefined &&
          version.prerelease !== true,
      )
    }

    function skipReason(list) {
      const versions = Array.isArray(list?.versions) ? list.versions : []
      if (versions.length === 0) return '已是最新版本'
      if (!versions.some((version) => !version.prerelease)) return '目前只有预发布版本'
      if (!versions.some((version) => version.bundle === true && !version.prerelease)) {
        return '没有提供稳定版本的插件组合包'
      }
      return '没有同时满足稳定版、未弃用、兼容当前 DSH 且为插件组合包的版本'
    }

    function normalizeIncompatibility(issue) {
      if (!issue || typeof issue !== 'object' || Array.isArray(issue)) return undefined
      const name = typeof issue.name === 'string' && issue.name ? issue.name : ''
      const version = typeof issue.version === 'string' && issue.version ? issue.version : ''
      const runtimeVersion =
        typeof issue.runtimeVersion === 'string' && issue.runtimeVersion ? issue.runtimeVersion : ''
      const requirements = []
      if (issue.requirements && typeof issue.requirements === 'object' && !Array.isArray(issue.requirements)) {
        for (const [requirement, rawValue] of Object.entries(issue.requirements)) {
          if (!requirement || rawValue == null) continue
          let value
          if (typeof rawValue === 'string' || typeof rawValue === 'number' || typeof rawValue === 'boolean') {
            value = String(rawValue)
          } else {
            try {
              value = JSON.stringify(rawValue)
            } catch {
              value = String(rawValue)
            }
          }
          if (value) requirements.push({ requirement, value })
        }
      }
      if (!name && !version && !runtimeVersion && requirements.length === 0) return undefined
      return { name, version, runtimeVersion, requirements }
    }

    // Version incompatibility is a package-level diagnosis from the public
    // pluginManager API. Never infer it from a disabled row or a missing entry.
    function incompatibilityGroups(bundles) {
      const groups = { active: [], protected: [], disabled: [] }
      const seen = new Set()
      for (const bundle of Array.isArray(bundles) ? bundles : []) {
        if (
          !bundle ||
          typeof bundle !== 'object' ||
          typeof bundle.name !== 'string' ||
          !bundle.name ||
          bundle.error?.code !== 'incompatible-version' ||
          seen.has(bundle.name)
        ) {
          continue
        }
        seen.add(bundle.name)
        const rawIssues = Array.isArray(bundle.error.incompatible) ? bundle.error.incompatible : []
        const item = {
          name: bundle.name,
          display: displayForPlugin(bundle),
          version: typeof bundle.version === 'string' ? bundle.version : '',
          issues: rawIssues.map(normalizeIncompatibility).filter(Boolean),
          diagnostic: errorText(bundle.error),
          // A disabled plugin can be a legitimate compatibility-repair target
          // when the Host still reports a package-level diagnosis. Keep this as
          // a safe UI hint only; the Host revalidates every selected target.
          repairEligible: repairEligibility(bundle, rawIssues[0]?.runtimeVersion || 'current').eligible,
          // Eligible for the opt-in enable-after-update step. This is only a
          // hint derived from the last authoritative scan; the Host performs
          // the actual eligibility and compatibility checks again.
          autoEnableEligible: bundle.enabled !== true && bundle.readOnlyReason == null,
        }
        if (bundle.enabled !== true) groups.disabled.push(item)
        else if (bundle.readOnlyReason != null) groups.protected.push(item)
        else groups.active.push(item)
      }
      return groups
    }

    function incompatibilitySkipReason(groups, name) {
      if (groups.disabled.some((item) => item.name === name)) return '目标已停用，无需再处理'
      if (groups.protected.some((item) => item.name === name)) return '目标受保护，需在 DSH 中手动处理，未发送停用请求'
      return '插件状态或兼容性已变化，不再需要停用'
    }

    function classifyDisableResult(result) {
      if (!result || typeof result !== 'object' || Array.isArray(result)) {
        return { status: 'unknown', detail: 'Host 返回了无法识别的停用结果' }
      }
      const application = result.application
      if (application === 'applied' && result.error == null) {
        return { status: 'disabled', detail: '已停用' }
      }
      if (application === 'restart-required' && result.error == null) {
        return {
          status: 'restart',
          detail: result.restartReason
            ? `停用选择已保存，需要重启 DSH 后生效（${result.restartReason}）`
            : '停用选择已保存，需要重启 DSH 后生效',
        }
      }
      if (application === 'failed') {
        return { status: 'failed', detail: `停用失败：${errorText(result.error ?? result)}` }
      }
      if (application === 'overridden') {
        return {
          status: 'overridden',
          detail: `停用未生效，被更高层配置覆盖：${errorText(result.error ?? result)}`,
        }
      }
      if (application === 'cancelled') {
        return { status: 'cancelled', detail: `停用已取消，未生效：${errorText(result.error ?? result)}` }
      }
      return { status: 'unknown', detail: 'Host 返回了无法识别的停用结果' }
    }

    function versionQueryProblem(list) {
      const parts = []
      if (list?.problem) parts.push(String(list.problem))
      if (list?.reason != null) parts.push(errorText(list.reason))
      return parts.join('：') || 'Host 未返回可用的版本信息'
    }

    function classifyUpdateResult(result) {
      if (
        !result ||
        typeof result !== 'object' ||
        !result.result ||
        !['check', 'remove', 'install'].includes(result.step)
      ) {
        return { status: 'unknown', detail: 'Host 返回了无法识别的更新结果' }
      }
      const change = result.result
      if (result.step === 'check') {
        return { status: 'rejected', detail: `Host 拒绝目标：${errorText(change)}` }
      }
      if (result.step === 'remove') {
        return { status: 'remove-failed', detail: `移除旧版失败：${errorText(change)}` }
      }
      if (!changeFailed(change)) {
        if (change.application === 'restart-required') {
          return {
            status: 'restart',
            detail: change.restartReason
              ? `已更新，需要重启 DSH 后生效（${change.restartReason}）`
              : '已更新，需要重启 DSH 后生效',
          }
        }
        return { status: 'updated', detail: '已更新并应用' }
      }
      if (result.restore) {
        if (changeFailed(result.restore)) {
          return {
            status: 'manual',
            detail: `更新失败，恢复旧版也失败：${errorText(change)}；恢复错误：${errorText(result.restore)}`,
          }
        }
        return { status: 'restored', detail: `更新失败，已恢复旧版：${errorText(change)}` }
      }
      const pendingBuilds = Array.isArray(change.pendingBuilds)
        ? change.pendingBuilds.filter((name) => typeof name === 'string' && name)
        : []
      if (pendingBuilds.length) {
        return {
          status: 'approval',
          detail: `等待批准构建脚本：${pendingBuilds.join('、')}。请到内置插件页处理，本插件不会代批准。`,
          pendingBuilds,
        }
      }
      return { status: 'failed', detail: `更新失败，旧版保留：${errorText(change)}` }
    }

    function classifyAutoEnableResult(result) {
      const outcome = classifyChangeResult('enable', result)
      if (outcome.status === 'done') {
        return { status: 'done', detail: '更新后已自动启用' }
      }
      if (outcome.status === 'unchanged') {
        return { status: 'unchanged', detail: '更新成功，插件已处于启用状态，无需再次启用' }
      }
      if (outcome.status === 'unknown') {
        return { status: 'unknown', detail: `自动启用结果未知：${outcome.detail}` }
      }
      return outcome
    }

    function defaultRequestId() {
      try {
        if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
        if (globalThis.crypto?.getRandomValues) {
          const bytes = new Uint8Array(16)
          globalThis.crypto.getRandomValues(bytes)
          return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
        }
      } catch {
        /* fall back to time + random */
      }
      return `${Date.now()}-${Math.random().toString(36).slice(2)}`
    }

    const UPDATE_MODES = new Set(['parallel', 'sequential'])
    const DEFAULT_MODE = 'parallel'
    const DEFAULT_PARALLEL_LIMIT = 3
    const STORAGE_PREFIX = 'dsh-batch-operations:'
    const LEGACY_STORAGE_PREFIX = 'dsh-batch-update:'
    const MODE_STORAGE_KEY = `${STORAGE_PREFIX}update-mode`
    const LEGACY_MODE_STORAGE_KEY = `${LEGACY_STORAGE_PREFIX}update-mode`

    function isUpdateMode(value) {
      return UPDATE_MODES.has(value)
    }

    function readStoredMode() {
      try {
        const storage = globalThis.localStorage
        for (const key of [MODE_STORAGE_KEY, LEGACY_MODE_STORAGE_KEY]) {
          const stored = storage?.getItem(key)
          if (isUpdateMode(stored)) return stored
        }
        return DEFAULT_MODE
      } catch {
        return DEFAULT_MODE
      }
    }

    function rememberMode(mode, target = null) {
      if (!isUpdateMode(mode)) return false
      try {
        const storage = target || globalThis.localStorage
        if (!storage) return false
        storage.setItem(MODE_STORAGE_KEY, mode)
        return true
      } catch {
        return false
      }
    }

    const CHECK_MODES = new Set(['on-enter', 'manual'])
    const DEFAULT_CHECK_MODE = 'on-enter'
    const CHECK_MODE_STORAGE_KEY = `${STORAGE_PREFIX}check-mode`
    const LEGACY_CHECK_MODE_STORAGE_KEY = `${LEGACY_STORAGE_PREFIX}check-mode`
    const SNAPSHOT_STORAGE_KEY = `${STORAGE_PREFIX}last-result:v1`
    const LEGACY_SNAPSHOT_STORAGE_KEY = `${LEGACY_STORAGE_PREFIX}last-result:v1`
    const SNAPSHOT_VERSION = 1

    function isCheckMode(value) {
      return CHECK_MODES.has(value)
    }

    function readStoredCheckMode() {
      try {
        const storage = globalThis.localStorage
        for (const key of [CHECK_MODE_STORAGE_KEY, LEGACY_CHECK_MODE_STORAGE_KEY]) {
          const stored = storage?.getItem(key)
          if (isCheckMode(stored)) return stored
        }
        return DEFAULT_CHECK_MODE
      } catch {
        return DEFAULT_CHECK_MODE
      }
    }

    function rememberCheckMode(mode, target = null) {
      if (!isCheckMode(mode)) return false
      try {
        const storage = target || globalThis.localStorage
        if (!storage) return false
        storage.setItem(CHECK_MODE_STORAGE_KEY, mode)
        return true
      } catch {
        return false
      }
    }

    const DEFAULT_AUTO_ENABLE_COMPATIBLE = false
    const AUTO_ENABLE_STORAGE_KEY = `${STORAGE_PREFIX}auto-enable-compatible`

    function readStoredAutoEnableCompatible() {
      try {
        const stored = globalThis.localStorage?.getItem(AUTO_ENABLE_STORAGE_KEY)
        if (stored === 'true') return true
        if (stored === 'false') return false
      } catch {
        /* preferences are optional */
      }
      return DEFAULT_AUTO_ENABLE_COMPATIBLE
    }

    function rememberAutoEnableCompatible(enabled, target = null) {
      if (typeof enabled !== 'boolean') return false
      try {
        const storage = target || globalThis.localStorage
        if (!storage) return false
        storage.setItem(AUTO_ENABLE_STORAGE_KEY, String(enabled))
        return true
      } catch {
        return false
      }
    }

    function isPlainRecord(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    function normalizeStoredScan(raw) {
      if (!isPlainRecord(raw) || (raw.phase !== 'done' && raw.phase !== 'error')) return null
      if (typeof raw.checkedAt !== 'number' || !Number.isFinite(raw.checkedAt)) return null
      if (
        !Array.isArray(raw.skipped) ||
        !Array.isArray(raw.failures) ||
        raw.skipped.length > 2000 ||
        raw.failures.length > 2000
      ) {
        return null
      }
      const normalizeProblems = (entries) => {
        const result = []
        for (const entry of entries) {
          if (
            !isPlainRecord(entry) ||
            typeof entry.name !== 'string' ||
            !entry.name ||
            typeof entry.reason !== 'string'
          ) {
            return null
          }
          result.push({
            name: entry.name.slice(0, 4096),
            display: normalizePluginDisplay(entry.display, entry.name),
            reason: entry.reason.slice(0, 4096),
          })
        }
        return result
      }
      const skipped = normalizeProblems(raw.skipped)
      const failures = normalizeProblems(raw.failures)
      if (!skipped || !failures) return null
      if (raw.phase === 'error' && typeof raw.error !== 'string') return null
      const count = (value) =>
        typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
      return {
        phase: raw.phase,
        done: count(raw.done),
        total: count(raw.total),
        current: '',
        skipped,
        failures,
        error: raw.phase === 'error' ? raw.error.slice(0, 4096) : null,
        checkedAt: raw.checkedAt,
      }
    }

    function normalizeStoredCandidates(raw) {
      if (!Array.isArray(raw) || raw.length > 2000) return null
      const result = []
      const names = new Set()
      for (const entry of raw) {
        if (
          !isPlainRecord(entry) ||
          typeof entry.name !== 'string' ||
          !entry.name ||
          typeof entry.title !== 'string' ||
          !entry.title ||
          typeof entry.current !== 'string' ||
          !entry.current ||
          typeof entry.target !== 'string' ||
          !entry.target ||
          names.has(entry.name) ||
          (entry.registry !== null && entry.registry !== undefined && typeof entry.registry !== 'string')
        ) {
          return null
        }
        names.add(entry.name)
        result.push({
          name: entry.name.slice(0, 4096),
          title: entry.title.slice(0, 4096),
          display: normalizePluginDisplay(entry.display, entry.name),
          current: entry.current.slice(0, 1024),
          target: entry.target.slice(0, 1024),
          registry: typeof entry.registry === 'string' ? entry.registry.slice(0, 8192) : null,
        })
      }
      return result
    }

    function normalizeStoredIncompatibility(raw) {
      if (!isPlainRecord(raw)) return null
      const groups = {}
      const seen = new Set()
      for (const group of ['active', 'protected', 'disabled']) {
        if (!Array.isArray(raw[group]) || raw[group].length > 2000) return null
        const items = []
        for (const item of raw[group]) {
          if (
            !isPlainRecord(item) ||
            typeof item.name !== 'string' ||
            !item.name ||
            typeof item.version !== 'string' ||
            typeof item.diagnostic !== 'string' ||
            !Array.isArray(item.issues) ||
            item.issues.length > 200 ||
            seen.has(item.name)
          ) {
            return null
          }
          const issues = []
          for (const issue of item.issues) {
            if (
              !isPlainRecord(issue) ||
              typeof issue.name !== 'string' ||
              typeof issue.version !== 'string' ||
              typeof issue.runtimeVersion !== 'string' ||
              !Array.isArray(issue.requirements) ||
              issue.requirements.length > 200
            ) {
              return null
            }
            const requirements = []
            for (const requirement of issue.requirements) {
              if (
                !isPlainRecord(requirement) ||
                typeof requirement.requirement !== 'string' ||
                !requirement.requirement ||
                typeof requirement.value !== 'string' ||
                requirement.requirement.length > 1024 ||
                requirement.value.length > 4096
              ) {
                return null
              }
              requirements.push({
                requirement: requirement.requirement,
                value: requirement.value,
              })
            }
            issues.push({
              name: issue.name.slice(0, 4096),
              version: issue.version.slice(0, 1024),
              runtimeVersion: issue.runtimeVersion.slice(0, 1024),
              requirements,
            })
          }
          seen.add(item.name)
          items.push({
            name: item.name.slice(0, 4096),
            display: normalizePluginDisplay(item.display, item.name),
            version: item.version.slice(0, 1024),
            issues,
            diagnostic: item.diagnostic.slice(0, 4096),
            repairEligible: item.repairEligible === true,
            // Snapshots written before this option existed did not store the
            // hint. Treat their disabled diagnoses as eligible, then let the
            // Host reject protected or stale targets at the actual write.
            autoEnableEligible: group === 'disabled' && item.autoEnableEligible !== false,
          })
        }
        groups[group] = items
      }
      return groups
    }

    function normalizeSnapshot(raw) {
      if (!isPlainRecord(raw) || raw.version !== SNAPSHOT_VERSION) return null
      const scan = normalizeStoredScan(raw.scan)
      const candidates = normalizeStoredCandidates(raw.candidates)
      const incompatible = normalizeStoredIncompatibility(raw.incompatible)
      if (!scan || !candidates || !incompatible || !Array.isArray(raw.selected) || raw.selected.length > 2000) {
        return null
      }
      if (!raw.selected.every((name) => typeof name === 'string')) return null
      const candidateNames = new Set(candidates.map((candidate) => candidate.name))
      const selected = []
      const selectedNames = new Set()
      for (const name of raw.selected) {
        if (candidateNames.has(name) && !selectedNames.has(name)) {
          selectedNames.add(name)
          selected.push(name)
        }
      }
      return { version: SNAPSHOT_VERSION, scan, candidates, selected, incompatible }
    }

    function snapshotFromState(state) {
      if (!state || (state.scan.phase !== 'done' && state.scan.phase !== 'error')) return null
      return normalizeSnapshot({
        version: SNAPSHOT_VERSION,
        scan: state.scan,
        candidates: state.candidates,
        selected: Array.from(state.selected),
        incompatible: state.incompatible,
      })
    }

    function readStoredSnapshot() {
      try {
        const storage = globalThis.localStorage
        for (const key of [SNAPSHOT_STORAGE_KEY, LEGACY_SNAPSHOT_STORAGE_KEY]) {
          const raw = storage?.getItem(key)
          if (!raw) continue
          const normalized = normalizeSnapshot(JSON.parse(raw))
          if (normalized) return normalized
        }
        return null
      } catch {
        return null
      }
    }

    function writeStoredSnapshot(snapshot) {
      try {
        const storage = globalThis.localStorage
        const normalized = normalizeSnapshot(snapshot)
        if (!storage || !normalized) return false
        storage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(normalized))
        return true
      } catch {
        return false
      }
    }

    const CUSTOM_GROUPS_STORAGE_KEY = `${STORAGE_PREFIX}custom-groups:v1`
    const FOLDED_GROUPS_STORAGE_KEY = `${STORAGE_PREFIX}folded-groups:v1`
    const WORKBENCH_FOLDS_STORAGE_KEY = `${STORAGE_PREFIX}workbench-folds:v1`
    const DEFAULT_COLLAPSED_WORKBENCH_FOLDS = ['history', 'inbox', 'backup']
    const CUSTOM_GROUPS_VERSION = 1
    const MAX_CUSTOM_GROUPS = 100
    const MAX_GROUP_MEMBERS = 500
    const MAX_GROUP_NAME = 40
    const MAX_GROUP_DESCRIPTION = 200
    const RESERVED_GROUP_NAMES = new Set(
      [
        '内置插件',
        '实验性插件',
        '社区插件',
        'built-in plugins',
        'experimental plugins',
        'community plugins',
      ].map((name) => name.toLowerCase()),
    )

    const GROUP_ERROR_MESSAGES = zh
      ? {
          'name-required': '组名不能为空',
          'name-too-long': '组名不能超过 40 个字',
          'description-too-long': '简介不能超过 200 个字',
          'name-reserved': '组名不能与内置分组重名',
          'name-duplicate': '已有同名自定义组',
          'group-limit': '最多只能创建 100 个自定义组',
          'member-limit': '每个自定义组最多保存 500 个成员',
          'member-invalid': '只能把当前可用的社区插件加入自定义组',
          'group-not-found': '这个自定义组已不存在',
          busy: '有批量操作正在进行，请稍后再试',
          'storage-unavailable': '浏览器本地存储不可用',
          'storage-read-failed': '读取浏览器本地存储失败',
          'storage-write-failed': '写入浏览器本地存储失败',
          'corrupt-data': '本地自定义组数据无效，已保留为空列表',
          unknown: '未知错误',
        }
      : {
          'name-required': 'Enter a group name',
          'name-too-long': 'The group name cannot exceed 40 characters',
          'description-too-long': 'The description cannot exceed 200 characters',
          'name-reserved': 'That name belongs to a built-in group',
          'name-duplicate': 'A custom group with that name already exists',
          'group-limit': 'At most 100 custom groups can be created',
          'member-limit': 'A custom group can store at most 500 members',
          'member-invalid': 'Only available community plugins can be added to a custom group',
          'group-not-found': 'This custom group no longer exists',
          busy: 'A batch operation is running; try again when it finishes',
          'storage-unavailable': 'Browser local storage is unavailable',
          'storage-read-failed': 'Could not read browser local storage',
          'storage-write-failed': 'Could not write browser local storage',
          'corrupt-data': 'Stored custom group data was invalid and was replaced with an empty list',
          unknown: 'Unknown error',
        }

    function groupErrorReason(error) {
      if (!error) return ''
      if (typeof error === 'string') return error
      if (isPlainRecord(error) && typeof error.code === 'string') {
        return GROUP_ERROR_MESSAGES[error.code] || error.message || GROUP_ERROR_MESSAGES.unknown
      }
      return errorText(error)
    }

    function normalizeGroupName(value) {
      return String(value ?? '').trim().replace(/\s+/g, ' ')
    }

    function normalizeGroupDescription(value) {
      return String(value ?? '').trim()
    }

    function normalizeCustomGroupData(raw) {
      if (!isPlainRecord(raw) || raw.version !== CUSTOM_GROUPS_VERSION || !Array.isArray(raw.groups)) return null
      if (raw.groups.length > MAX_CUSTOM_GROUPS) return null
      const groups = []
      const ids = new Set()
      const names = new Set()
      for (const entry of raw.groups) {
        if (!isPlainRecord(entry) || typeof entry.id !== 'string' || !entry.id || entry.id.length > 200) return null
        const name = normalizeGroupName(entry.name)
        const description = normalizeGroupDescription(entry.description)
        if (!name || name.length > MAX_GROUP_NAME || description.length > MAX_GROUP_DESCRIPTION) return null
        const foldedName = name.toLowerCase()
        if (ids.has(entry.id) || names.has(foldedName) || RESERVED_GROUP_NAMES.has(foldedName)) return null
        if (!Array.isArray(entry.members) || entry.members.length > MAX_GROUP_MEMBERS * 4) return null
        const members = []
        const memberSet = new Set()
        for (const value of entry.members) {
          if (typeof value !== 'string' || !value.trim() || value.length > 4096) return null
          const member = value.trim()
          if (!memberSet.has(member) && members.length < MAX_GROUP_MEMBERS) {
            memberSet.add(member)
            members.push(member)
          }
        }
        if (members.length === 0 && entry.members.length > 0) return null
        const createdAt =
          typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt) ? entry.createdAt : 0
        ids.add(entry.id)
        names.add(foldedName)
        groups.push({ id: entry.id, name, description, members, createdAt })
      }
      return { version: CUSTOM_GROUPS_VERSION, groups }
    }

    function defaultLocalStorage() {
      try {
        return globalThis.localStorage || null
      } catch {
        return null
      }
    }

    function createCustomGroupStore({ storage, now = Date.now, createId = defaultRequestId } = {}) {
      const targetStorage = storage === undefined ? defaultLocalStorage() : storage
      let state = {
        groups: [],
        storageAvailable: Boolean(targetStorage),
        loadError: null,
        persistError: null,
      }
      const listeners = new Set()
      function notify() {
        for (const listener of Array.from(listeners)) {
          try {
            listener()
          } catch {
            /* one broken subscriber must not block the group store */
          }
        }
      }
      function setState(patch) {
        state = { ...state, ...patch }
        notify()
      }
      if (!targetStorage) {
        state.loadError = { code: 'storage-unavailable' }
      } else {
        try {
          const stored = targetStorage.getItem(CUSTOM_GROUPS_STORAGE_KEY)
          if (stored != null) {
            const normalized = normalizeCustomGroupData(JSON.parse(stored))
            if (normalized) state.groups = normalized.groups
            else state.loadError = { code: 'corrupt-data' }
          }
        } catch {
          state.loadError = { code: 'storage-read-failed' }
        }
      }
      const getState = () => state
      function subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
      function commit(nextGroups) {
        if (!targetStorage) {
          setState({ persistError: { code: 'storage-unavailable' } })
          return { ok: false, code: 'storage-unavailable' }
        }
        try {
          targetStorage.setItem(
            CUSTOM_GROUPS_STORAGE_KEY,
            JSON.stringify({ version: CUSTOM_GROUPS_VERSION, groups: nextGroups }),
          )
        } catch {
          setState({ persistError: { code: 'storage-write-failed' } })
          return { ok: false, code: 'storage-write-failed' }
        }
        setState({ groups: nextGroups, loadError: null, persistError: null })
        return { ok: true }
      }
      function validateFields(nameValue, descriptionValue, ignoreId = null) {
        const name = normalizeGroupName(nameValue)
        const description = normalizeGroupDescription(descriptionValue)
        if (!name) return { ok: false, code: 'name-required' }
        if (name.length > MAX_GROUP_NAME) return { ok: false, code: 'name-too-long' }
        if (description.length > MAX_GROUP_DESCRIPTION) return { ok: false, code: 'description-too-long' }
        const folded = name.toLowerCase()
        if (RESERVED_GROUP_NAMES.has(folded)) return { ok: false, code: 'name-reserved' }
        if (state.groups.some((group) => group.id !== ignoreId && group.name.toLowerCase() === folded)) {
          return { ok: false, code: 'name-duplicate' }
        }
        return { ok: true, name, description }
      }
      function createGroup(nameValue, descriptionValue = '') {
        if (state.groups.length >= MAX_CUSTOM_GROUPS) return { ok: false, code: 'group-limit' }
        const fields = validateFields(nameValue, descriptionValue)
        if (!fields.ok) return fields
        let id
        let attempts = 0
        do {
          id = `group-${createId()}`
          attempts += 1
          if (attempts > 8) return { ok: false, code: 'unknown' }
        } while (state.groups.some((group) => group.id === id))
        const group = {
          id,
          name: fields.name,
          description: fields.description,
          members: [],
          createdAt: now(),
        }
        const saved = commit([...state.groups, group])
        return saved.ok ? { ok: true, id, group } : saved
      }
      function updateGroup(id, patch = {}) {
        const current = state.groups.find((group) => group.id === id)
        if (!current) return { ok: false, code: 'group-not-found' }
        const fields = validateFields(
          patch.name === undefined ? current.name : patch.name,
          patch.description === undefined ? current.description : patch.description,
          id,
        )
        if (!fields.ok) return fields
        const next = state.groups.map((group) =>
          group.id === id ? { ...group, name: fields.name, description: fields.description } : group,
        )
        return commit(next)
      }
      function deleteGroup(id) {
        if (!state.groups.some((group) => group.id === id)) return { ok: false, code: 'group-not-found' }
        return commit(state.groups.filter((group) => group.id !== id))
      }
      function setMember(id, nameValue, checked, { allowedNames = null } = {}) {
        const group = state.groups.find((entry) => entry.id === id)
        if (!group) return { ok: false, code: 'group-not-found' }
        const name = String(nameValue ?? '').trim()
        if (!name || name.length > 4096) return { ok: false, code: 'member-invalid' }
        const present = group.members.includes(name)
        if (checked) {
          if (present) return { ok: true, changed: false }
          if (allowedNames && !allowedNames.has(name)) return { ok: false, code: 'member-invalid' }
          if (group.members.length >= MAX_GROUP_MEMBERS) return { ok: false, code: 'member-limit' }
        } else if (!present) {
          return { ok: true, changed: false }
        }
        const members = checked ? [...group.members, name] : group.members.filter((member) => member !== name)
        const saved = commit(state.groups.map((entry) => (entry.id === id ? { ...entry, members } : entry)))
        return saved.ok ? { ok: true, changed: true } : saved
      }
      function removeFromAll(nameValue) {
        const name = String(nameValue ?? '').trim()
        if (!name || !state.groups.some((group) => group.members.includes(name))) {
          return { ok: true, changed: false }
        }
        const next = state.groups.map((group) =>
          group.members.includes(name)
            ? { ...group, members: group.members.filter((member) => member !== name) }
            : group,
        )
        const saved = commit(next)
        return saved.ok ? { ok: true, changed: true } : saved
      }
      const groupsFor = (name) => state.groups.filter((group) => group.members.includes(name))
      const groupNamesFor = (name) => groupsFor(name).map((group) => group.name)
      return {
        getState,
        subscribe,
        createGroup,
        updateGroup,
        deleteGroup,
        setMember,
        removeFromAll,
        groupsFor,
        groupNamesFor,
        getGroup: (id) => state.groups.find((group) => group.id === id) || null,
      }
    }

    function createFoldStore({ storage, storageKey = FOLDED_GROUPS_STORAGE_KEY, defaultCollapsed = [] } = {}) {
      const targetStorage = storage === undefined ? defaultLocalStorage() : storage
      let collapsed = new Set(Array.isArray(defaultCollapsed) ? defaultCollapsed.filter((value) => typeof value === 'string' && value && value.length <= 200) : [])
      let state = { collapsed, persistError: null }
      const listeners = new Set()
      function notify() {
        for (const listener of Array.from(listeners)) {
          try {
            listener()
          } catch {
            /* ignore */
          }
        }
      }
      function setState(patch) {
        state = { ...state, ...patch }
        notify()
      }
      if (targetStorage) {
        try {
          const saved = targetStorage.getItem(storageKey)
          if (saved != null) {
            const raw = JSON.parse(saved)
            if (Array.isArray(raw) && raw.length <= 512) {
              collapsed = new Set(raw.filter((value) => typeof value === 'string' && value.length <= 200))
              state.collapsed = collapsed
            }
          }
        } catch {
          /* fold preferences are optional and fall back to the configured defaults */
        }
      }
      function commit(next) {
        let persistError = null
        if (!targetStorage) persistError = { code: 'storage-unavailable' }
        else {
          try {
            targetStorage.setItem(storageKey, JSON.stringify(Array.from(next)))
          } catch {
            persistError = { code: 'storage-write-failed' }
          }
        }
        setState({ collapsed: next, persistError })
      }
      return {
        getState: () => state,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        isCollapsed: (key) => state.collapsed.has(key),
        toggle(key) {
          if (typeof key !== 'string' || !key) return false
          const next = new Set(state.collapsed)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          commit(next)
          return true
        },
        setCollapsed(key, value) {
          if (typeof key !== 'string' || !key) return false
          if (state.collapsed.has(key) === Boolean(value)) return false
          const next = new Set(state.collapsed)
          if (value) next.add(key)
          else next.delete(key)
          commit(next)
          return true
        },
        remove(key) {
          if (!state.collapsed.has(key)) return false
          const next = new Set(state.collapsed)
          next.delete(key)
          commit(next)
          return true
        },
        prune(validKeys) {
          const valid = new Set(validKeys)
          const next = new Set(Array.from(state.collapsed).filter((key) => valid.has(key)))
          if (next.size === state.collapsed.size) return false
          commit(next)
          return true
        },
      }
    }

    function groupMatchesTokens(name, tokens) {
      if (!Array.isArray(tokens) || tokens.length === 0) return true
      const lower = normalizeSearchText(String(name || ''))
      return tokens.every((token) => lower.includes(token))
    }

    function missingGroupMember(name) {
      return {
        name,
        display: normalizePluginDisplay(null, name),
        version: '',
        moduleName: '',
        enabled: false,
        availability: 'missing',
        official: false,
        optional: false,
        installed: false,
        listedByDefault: false,
        description: '',
        source: '',
        rows: [],
        removable: false,
        readOnlyReason: null,
        error: null,
        placeholder: true,
      }
    }

    function buildManagedSections(bundles, groups, query = '') {
      const base = groupManagedBundles(bundles, query)
      const tokens = queryTokens(query)
      const byName = new Map((Array.isArray(bundles) ? bundles : []).map((bundle) => [bundle.name, bundle]))
      const custom = []
      for (const group of Array.isArray(groups) ? groups : []) {
        const groupNameMatched = groupMatchesTokens(group.name, tokens)
        const members = []
        for (const name of group.members) {
          const bundle = byName.get(name)
          const matchesMember =
            tokens.length === 0 ||
            groupNameMatched ||
            pluginMatchesQuery(bundle || { name }, tokens)
          if (!matchesMember) continue
          members.push(bundle || missingGroupMember(name))
        }
        if (tokens.length === 0 || groupNameMatched || members.length > 0) {
          custom.push({
            id: `custom:${group.id}`,
            custom: true,
            group,
            bundles: members,
          })
        }
      }
      return [...base.map((group) => ({ ...group, custom: false })), ...custom]
    }

    const MANAGE_VIEWS = Object.freeze(['list', 'groups'])

    function isManageView(value) {
      return MANAGE_VIEWS.includes(value)
    }

    function customMemberBundles(bundles, groups) {
      const byName = new Map((Array.isArray(bundles) ? bundles : []).map((bundle) => [bundle.name, bundle]))
      const names = new Set()
      for (const group of Array.isArray(groups) ? groups : []) {
        for (const name of group.members) names.add(name)
      }
      return Array.from(names).map((name) => byName.get(name) || missingGroupMember(name))
    }

    function managedSectionsForView(view, bundles, groups, query = '') {
      if (view === 'groups') return buildManagedSections(bundles, groups, query).filter((section) => section.custom)
      return groupManagedBundles(bundles, query).map((section) => ({ ...section, custom: false }))
    }

    function visibleBundlesForView(view, bundles, groups, query = '') {
      if (view !== 'groups') return (Array.isArray(bundles) ? bundles : []).filter((bundle) => bundleMatchesQuery(bundle, query))
      const seen = new Set()
      const visible = []
      for (const section of managedSectionsForView('groups', bundles, groups, query)) {
        for (const bundle of section.bundles) {
          if (seen.has(bundle.name)) continue
          seen.add(bundle.name)
          visible.push(bundle)
        }
      }
      return visible
    }

    function suggestionsForView(view, groups, bundles, query, limit = 8) {
      const tokens = queryTokens(query)
      if (tokens.length === 0) return []
      if (view !== 'groups') {
        return suggestionNames(bundles, query, limit).map((value) => ({ value, kind: 'plugin' }))
      }
      const first = tokens[0]
      const groupMatches = (Array.isArray(groups) ? groups : [])
        .filter((group) => groupMatchesTokens(group.name, tokens))
        .map((group) => ({ value: group.name, kind: 'group', id: group.id }))
        .sort((a, b) => {
          const ap = a.value.toLowerCase().startsWith(first) ? 0 : 1
          const bp = b.value.toLowerCase().startsWith(first) ? 0 : 1
          return ap - bp || a.value.localeCompare(b.value)
        })
      const members = customMemberBundles(bundles, groups)
      const memberMatches = suggestionNames(members, query, limit).map((value) => ({ value, kind: 'plugin' }))
      const result = []
      for (const item of [...groupMatches, ...memberMatches]) {
        if (result.some((entry) => entry.kind === item.kind && entry.value === item.value)) continue
        result.push(item)
        if (result.length >= limit) break
      }
      return result
    }

    function suggestManagedItems(groups, bundles, query, limit = 8) {
      const tokens = queryTokens(query)
      if (!Array.isArray(bundles) || tokens.length === 0) return []
      const first = tokens[0]
      const groupMatches = (Array.isArray(groups) ? groups : [])
        .filter((group) => groupMatchesTokens(group.name, tokens))
        .map((group) => ({ value: group.name, kind: 'group', id: group.id }))
        .sort((a, b) => {
          const ap = a.value.toLowerCase().startsWith(first) ? 0 : 1
          const bp = b.value.toLowerCase().startsWith(first) ? 0 : 1
          return ap - bp || a.value.localeCompare(b.value)
        })
      const pluginMatches = suggestionNames(bundles, query, limit)
        .map((value) => ({ value, kind: 'plugin' }))
      const result = []
      for (const item of [...groupMatches, ...pluginMatches]) {
        if (result.some((entry) => entry.kind === item.kind && entry.value === item.value)) continue
        result.push(item)
        if (result.length >= limit) break
      }
      return result
    }

    function customGroupNamesFor(groups, name) {
      return (Array.isArray(groups) ? groups : [])
        .filter((group) => group.members.includes(name))
        .map((group) => group.name)
    }

    function customGroupReminders(groups, candidates) {
      const names = new Set((Array.isArray(candidates) ? candidates : []).map((candidate) => candidate.name))
      return (Array.isArray(groups) ? groups : []).map((group) => ({
        id: group.id,
        name: group.name,
        count: group.members.filter((name) => names.has(name)).length,
      }))
    }

    function isoTime(value) {
      if (typeof value !== 'number' && typeof value !== 'string') return null
      const date = new Date(value)
      return Number.isNaN(date.getTime()) ? null : date.toISOString()
    }

    function hasUpdateErrors(batch) {
      if (!batch || batch.phase === 'running' || !Array.isArray(batch.items)) return false
      return batch.items.some((item) => FAILED_STATUSES.has(item.status) || item.status === 'unknown')
    }

    function buildUpdateErrorReport(batch, { generatedAt = Date.now(), appVersion = PLUGIN_VERSION } = {}) {
      const items = Array.isArray(batch?.items) ? batch.items : []
      const base = (item) => ({
        name: item.name,
        customGroupNames: Array.isArray(item.customGroupNames) ? [...item.customGroupNames] : [],
        from: item.from ?? null,
        to: item.to ?? null,
        registry: item.registry ?? null,
      })
      const failures = items
        .filter((item) => FAILED_STATUSES.has(item.status) || item.status === 'unknown')
        .map((item) => ({
          ...base(item),
          title: item.title ?? null,
          status: item.status,
          detail: item.detail ?? null,
          requestId: item.requestId ?? null,
          startedAt: isoTime(item.startedAt),
          finishedAt: isoTime(item.finishedAt),
          pendingBuilds: Array.isArray(item.pendingBuilds) ? [...item.pendingBuilds] : [],
        }))
      const unprocessed = items
        .filter((item) => item.status === 'pending')
        .map((item) => ({ ...base(item), status: item.status }))
      return {
        schemaVersion: 1,
        generatedAt: isoTime(generatedAt) || new Date(0).toISOString(),
        appVersion,
        batch: {
          mode: batch?.mode ?? null,
          phase: batch?.phase ?? null,
          startedAt: isoTime(batch?.startedAt),
          finishedAt: isoTime(batch?.finishedAt),
        },
        summary: {
          total: items.length,
          updated: items.filter((item) => item.status === 'updated').length,
          restart: items.filter((item) => item.status === 'restart').length,
          failed: items.filter((item) => FAILED_STATUSES.has(item.status)).length,
          unknown: items.filter((item) => item.status === 'unknown').length,
          failures: failures.length,
          unprocessed: unprocessed.length,
        },
        failures,
        unprocessed,
      }
    }

    function updateErrorReportFilename(value = Date.now()) {
      const date = value instanceof Date ? value : new Date(value)
      const safe = Number.isNaN(date.getTime()) ? new Date(0) : date
      const pad = (number) => String(number).padStart(2, '0')
      return `dsh-batch-update-errors-${safe.getFullYear()}${pad(safe.getMonth() + 1)}${pad(safe.getDate())}-${pad(safe.getHours())}${pad(safe.getMinutes())}${pad(safe.getSeconds())}.json`
    }

    function downloadUpdateErrorReport(report, options = {}) {
      const doc = options.document ?? globalThis.document
      const BlobCtor = options.Blob ?? globalThis.Blob
      const URLType = options.URL ?? globalThis.URL
      if (!doc || typeof doc.createElement !== 'function' || !BlobCtor || !URLType || typeof URLType.createObjectURL !== 'function') {
        throw new Error(zh ? '当前环境不支持文件下载' : 'File downloads are not supported in this environment')
      }
      const filename = options.filename || updateErrorReportFilename(report.generatedAt)
      const blob = new BlobCtor([JSON.stringify(report, null, 2)], { type: 'application/json;charset=utf-8' })
      const href = URLType.createObjectURL(blob)
      let anchor = null
      try {
        anchor = doc.createElement('a')
        anchor.href = href
        anchor.download = filename
        anchor.style.display = 'none'
        doc.body?.appendChild?.(anchor)
        anchor.click()
      } finally {
        anchor?.remove?.()
        URLType.revokeObjectURL?.(href)
      }
      return filename
    }

    function createBatchEngine({
      manager,
      createRequestId = defaultRequestId,
      now = Date.now,
      mode = DEFAULT_MODE,
      parallelLimit = DEFAULT_PARALLEL_LIMIT,
      checkMode = DEFAULT_CHECK_MODE,
      autoEnableCompatible = DEFAULT_AUTO_ENABLE_COMPATIBLE,
      initialSnapshot = null,
      onPersist = null,
      externallyBusy = null,
      groupStore = null,
      getCustomGroupNames = null,
      resolveScope = null,
      selectUpdateVersion = null,
    } = {}) {
      const initialMode = isUpdateMode(mode) ? mode : DEFAULT_MODE
      const initialCheckMode = isCheckMode(checkMode) ? checkMode : DEFAULT_CHECK_MODE
      const restored = normalizeSnapshot(initialSnapshot)
      const normalizedLimit =
        typeof parallelLimit === 'number' && Number.isFinite(parallelLimit)
          ? Math.max(1, Math.floor(parallelLimit))
          : DEFAULT_PARALLEL_LIMIT
      let state = {
        mode: initialMode,
        checkMode: initialCheckMode,
        autoEnableCompatible: autoEnableCompatible === true,
        parallelLimit: normalizedLimit,
        scan: restored
          ? restored.scan
          : {
              phase: 'idle',
              done: 0,
              total: 0,
              current: '',
              currentDisplay: '',
              skipped: [],
              failures: [],
              error: null,
              checkedAt: null,
            },
        candidates: restored ? restored.candidates : [],
        selected: new Set(restored ? restored.selected : []),
        batch: null,
        incompatible: restored ? restored.incompatible : { active: [], protected: [], disabled: [] },
        disable: null,
        persistError: null,
        customGroups: groupStore?.getState?.().groups ?? [],
      }
      const listeners = new Set()
      let scanPromise = null
      let scanCancelled = false
      if (groupStore && typeof groupStore.subscribe === 'function') {
        groupStore.subscribe(() => {
          setState({ customGroups: groupStore.getState().groups })
        })
      }

      const getState = () => state

      function setState(patch) {
        state = { ...state, ...patch }
        for (const listener of Array.from(listeners)) {
          try {
            listener()
          } catch {
            /* one broken subscriber must not stop the engine or other subscribers */
          }
        }
      }

      function subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }

      const isChecking = () => state.scan.phase === 'checking'
      const isUpdating = () => state.batch?.phase === 'running'
      const isDisabling = () => state.disable?.phase === 'running'
      const isExternalBusy = () => {
        try {
          return typeof externallyBusy === 'function' && externallyBusy() === true
        } catch {
          return true
        }
      }
      const isInternallyBusy = () => isChecking() || isUpdating() || isDisabling()
      const isLocked = () => isUpdating() || isDisabling() || isExternalBusy()
      const isBusy = () => isInternallyBusy() || isExternalBusy()

      function persistCurrentState() {
        if (typeof onPersist !== 'function') return true
        const snapshot = snapshotFromState(state)
        if (!snapshot) return true
        let saved = false
        try {
          saved = onPersist(snapshot) !== false
        } catch {
          saved = false
        }
        const persistError = saved ? null : COPY.persistFailed
        if (state.persistError !== persistError) setState({ persistError })
        return saved
      }

      function setMode(nextMode) {
        if (!isUpdateMode(nextMode) || isLocked() || nextMode === state.mode) return false
        setState({ mode: nextMode })
        return true
      }

      function setCheckMode(nextCheckMode) {
        if (
          !isCheckMode(nextCheckMode) ||
          isLocked() ||
          nextCheckMode === state.checkMode
        ) {
          return false
        }
        setState({ checkMode: nextCheckMode })
        // Switching back to automatic checking should take effect immediately.
        // An already-running check is reused by scan(), and switching to manual
        // never cancels it.
        if (nextCheckMode === 'on-enter' && !isChecking()) void scan()
        return true
      }

      function setAutoEnableCompatible(enabled) {
        if (typeof enabled !== 'boolean' || isLocked() || enabled === state.autoEnableCompatible) return false
        setState({ autoEnableCompatible: enabled })
        return true
      }

      function enterPage() {
        if (state.checkMode !== 'on-enter') return Promise.resolve(state)
        return scan()
      }

      function scan() {
        if (isLocked()) return Promise.resolve(null)
        if (scanPromise) return scanPromise
        scanCancelled = false

        const previousCandidates = new Set(state.candidates.map((candidate) => candidate.name))
        const previousSelected = new Set(state.selected)

        setState({
          scan: {
            phase: 'checking',
            done: 0,
            total: 0,
            current: '',
            currentDisplay: '',
            skipped: [],
            failures: [],
            error: null,
            checkedAt: null,
          },
          candidates: [],
          selected: new Set(),
          incompatible: { active: [], protected: [], disabled: [] },
        })

        scanPromise = (async () => {
          let bundles
          try {
            bundles = unwrapRemote(await manager.listBundles({}))
          } catch (error) {
            setState({
              scan: {
                ...state.scan,
                phase: 'error',
                error: errorText(error),
                checkedAt: now(),
              },
            })
            persistCurrentState()
            return null
          }

          setState({ incompatible: incompatibilityGroups(bundles) })

          const eligible = (Array.isArray(bundles) ? bundles : []).filter(
            (bundle) => bundle && bundle.update === 'registry' && bundle.name !== SELF,
          )
          const candidates = []
          const skipped = []
          const failures = []

          setState({
            scan: {
              ...state.scan,
              phase: 'checking',
              done: 0,
              total: eligible.length,
              current: eligible[0]?.name ?? '',
              currentDisplay: eligible[0] ? displayForPlugin(eligible[0], eligible[0].name) : null,
            },
          })

          const scanLimit = Math.max(1, Math.min(8, Number(parallelLimit) || 4))
          await runPool(eligible, async (info) => {
            const name = String(info.name)
            const display = displayForPlugin(info, name)
            if (scanCancelled) return
            setState({
              scan: {
                ...state.scan,
                current: state.scan.current || name,
                currentDisplay: state.scan.currentDisplay || display,
              },
            })
            try {
              const list = unwrapRemote(await manager.listVersions(name, {}))
              if (scanCancelled) return
              if (list?.status === 'listed') {
                const candidate = updateCandidate(list, selectUpdateVersion, name)
                if (candidate) {
                  candidates.push({ name, title: name, display, current: String(list.installed ?? info.version ?? COPY.unknownVersion), target: String(candidate.version), registry: list.registry ?? null })
                } else skipped.push({ name, display, reason: skipReason(list) })
              } else failures.push({ name, display, reason: versionQueryProblem(list) })
            } catch (error) {
              if (!scanCancelled) failures.push({ name, display, reason: errorText(error) })
            }
          }, {
            limit: scanLimit,
            isCancelled: () => scanCancelled || isLocked(),
            onProgress: (done) => {
              if (scanCancelled || isLocked()) return
              const next = eligible[Math.min(done, eligible.length - 1)]
              setState({
                scan: {
                  ...state.scan,
                  done,
                  total: eligible.length,
                  current: next?.name ?? '',
                  currentDisplay: next ? displayForPlugin(next, next.name) : null,
                },
              })
            },
          })
          if (scanCancelled) {
            setState({ scan: { ...state.scan, phase: 'idle', done: 0, total: 0, current: '', currentDisplay: '', error: null }, candidates: [], selected: new Set() })
            return null
          }

          const selected = new Set()
          for (const candidate of candidates) {
            const keepSelected = previousCandidates.has(candidate.name)
              ? previousSelected.has(candidate.name)
              : true
            if (keepSelected) selected.add(candidate.name)
          }

          setState({
            scan: {
              phase: 'done',
              done: eligible.length,
              total: eligible.length,
              current: '',
              currentDisplay: '',
              skipped,
              failures,
              error: null,
              checkedAt: now(),
            },
            candidates,
            selected,
          })
          persistCurrentState()
          return state
        })().finally(() => {
          scanPromise = null
        })

        return scanPromise
      }

      function toggle(name, checked) {
        if (isBusy() || state.scan.phase !== 'done') return false
        if (!state.candidates.some((candidate) => candidate.name === name)) return false
        const shouldSelect = checked === undefined ? !state.selected.has(name) : Boolean(checked)
        if (shouldSelect === state.selected.has(name)) return false
        const next = new Set(state.selected)
        if (shouldSelect) next.add(name)
        else next.delete(name)
        setState({ selected: next })
        persistCurrentState()
        return true
      }

      function selectAll() {
        if (isBusy() || state.scan.phase !== 'done') return
        setState({ selected: new Set(state.candidates.map((candidate) => candidate.name)) })
        persistCurrentState()
      }

      function selectNone() {
        if (isBusy() || state.scan.phase !== 'done') return
        setState({ selected: new Set() })
        persistCurrentState()
      }

      function scopedCandidates(scope) {
        if (!scope) return state.candidates.slice()
        if (typeof resolveScope !== 'function') return []
        try {
          const names = resolveScope(scope)
          if (!Array.isArray(names)) return []
          const allowed = new Set(names)
          return state.candidates.filter((candidate) => allowed.has(candidate.name))
        } catch {
          return []
        }
      }

      function selectScope(scope, checked) {
        if (isBusy() || state.scan.phase !== 'done' || !scope) return false
        const names = scopedCandidates(scope).map((candidate) => candidate.name)
        if (names.length === 0) return false
        const next = new Set(state.selected)
        for (const name of names) {
          if (checked) next.add(name)
          else next.delete(name)
        }
        setState({ selected: next })
        persistCurrentState()
        return true
      }

      function replaceBatchItem(batch, index, patch) {
        return {
          ...batch,
          items: batch.items.map((item, itemIndex) =>
            itemIndex === index ? { ...item, ...patch } : item,
          ),
        }
      }

      async function startBatch(scope = null) {
        if (isBusy()) return null
        const chosen = scopedCandidates(scope).filter((candidate) => state.selected.has(candidate.name))
        if (chosen.length === 0) return null

        const batchMode = state.mode
        const parallelLimit = state.parallelLimit
        const batchAutoEnableCompatible = state.autoEnableCompatible === true
        const previouslyDisabledIncompatible = new Set(
          batchAutoEnableCompatible
            ? (state.incompatible.disabled || [])
                .filter((item) => item.autoEnableEligible !== false)
                .map((item) => item.name)
            : [],
        )
        let batch = {
          phase: 'running',
          mode: batchMode,
          autoEnableCompatible: batchAutoEnableCompatible,
          items: chosen.map((candidate) => ({
            name: candidate.name,
            title: candidate.title,
            display: candidate.display || normalizePluginDisplay(null, candidate.name),
            from: candidate.current,
            to: candidate.target,
            registry: candidate.registry,
            customGroupNames: (() => {
              if (typeof getCustomGroupNames !== 'function') return []
              try {
                const names = getCustomGroupNames(candidate.name)
                return Array.from(new Set(Array.isArray(names) ? names : []))
              } catch {
                return []
              }
            })(),
            status: 'pending',
            detail: null,
            pendingBuilds: [],
            requestId: null,
            startedAt: null,
            finishedAt: null,
            autoEnableStatus:
              batchAutoEnableCompatible && previouslyDisabledIncompatible.has(candidate.name)
                ? 'pending'
                : null,
            autoEnableDetail: null,
          })),
          currentIndex: -1,
          startedAt: now(),
          finishedAt: null,
        }
        setState({ batch })

        function updateItem(index, patch) {
          batch = replaceBatchItem(batch, index, patch)
          setState({ batch })
        }

        function finishItem(index, result) {
          const outcome = classifyUpdateResult(result)
          updateItem(index, {
            status: outcome.status,
            detail: outcome.detail,
            pendingBuilds: outcome.pendingBuilds ?? [],
            finishedAt: now(),
          })
          if (batch.items[index]?.autoEnableStatus === 'pending' && !['updated', 'restart'].includes(outcome.status)) {
            updateItem(index, {
              autoEnableStatus: 'skipped',
              autoEnableDetail: '更新未成功，未尝试自动启用',
            })
          }
          return outcome
        }

        function markUpdateUnknown(index, detail) {
          const current = batch.items[index]
          const patch = {
            status: 'unknown',
            detail,
            finishedAt: now(),
          }
          if (current?.autoEnableStatus === 'pending') {
            patch.autoEnableStatus = 'skipped'
            patch.autoEnableDetail = '更新请求中断，未尝试自动启用'
          }
          updateItem(index, patch)
        }

        async function autoEnableAfterUpdate(index, outcome) {
          const item = batch.items[index]
          if (!item || item.autoEnableStatus !== 'pending') return true
          if (!['updated', 'restart'].includes(outcome.status)) {
            updateItem(index, {
              autoEnableStatus: 'skipped',
              autoEnableDetail: '更新未成功，未尝试自动启用',
            })
            return true
          }
          updateItem(index, { autoEnableStatus: 'enabling', autoEnableDetail: null })
          let result
          try {
            result = unwrapRemote(await manager.setBundleEnabled(item.name, true))
          } catch (error) {
            updateItem(index, {
              autoEnableStatus: 'unknown',
              autoEnableDetail: `请求中断，自动启用结果未知：${errorText(error)}`,
            })
            return false
          }
          const autoOutcome = classifyAutoEnableResult(result)
          updateItem(index, {
            autoEnableStatus: autoOutcome.status,
            autoEnableDetail: autoOutcome.detail,
          })
          return autoOutcome.status !== 'unknown'
        }

        function finishInterrupted() {
          batch = {
            ...batch,
            phase: 'interrupted',
            finishedAt: now(),
            items: batch.items.map((item) =>
              item.autoEnableStatus === 'pending'
                ? {
                    ...item,
                    autoEnableStatus: 'skipped',
                    autoEnableDetail: '批量更新已中断，未尝试自动启用',
                  }
                : item,
            ),
          }
          setState({ batch, candidates: [], selected: new Set() })
          return batch
        }

        async function finishComplete() {
          batch = { ...batch, phase: 'complete', finishedAt: now() }
          setState({ batch })
          await scan()
          return state.batch
        }

        if (batchMode === 'sequential') {
          for (let index = 0; index < batch.items.length; index += 1) {
            const item = batch.items[index]
            const requestId = createRequestId()
            batch = replaceBatchItem(batch, index, {
              status: 'updating',
              detail: null,
              requestId,
              startedAt: now(),
            })
            batch = { ...batch, currentIndex: index }
            setState({ batch })

            let result
            try {
              result = unwrapRemote(
                await manager.updateBundle(item.name, item.to, {
                  registry: item.registry,
                  requestId,
                }),
              )
            } catch (error) {
              markUpdateUnknown(index, `请求中断，更新结果未知：${errorText(error)}`)
              return finishInterrupted()
            }
            const outcome = finishItem(index, result)
            const continueAfterAutoEnable = await autoEnableAfterUpdate(index, outcome)
            if (!continueAfterAutoEnable) return finishInterrupted()
          }
          return await finishComplete()
        }

        let nextIndex = 0
        let stopLaunching = false
        async function worker() {
          while (!stopLaunching) {
            const index = nextIndex
            if (index >= batch.items.length) return
            nextIndex += 1

            const item = batch.items[index]
            const requestId = createRequestId()
            updateItem(index, {
              status: 'updating',
              detail: null,
              requestId,
              startedAt: now(),
            })

            let result
            try {
              result = unwrapRemote(
                await manager.updateBundle(item.name, item.to, {
                  registry: item.registry,
                  requestId,
                }),
              )
            } catch (error) {
              stopLaunching = true
              markUpdateUnknown(index, `请求中断，更新结果未知：${errorText(error)}`)
              continue
            }
            const outcome = finishItem(index, result)
            const continueAfterAutoEnable = await autoEnableAfterUpdate(index, outcome)
            if (!continueAfterAutoEnable) stopLaunching = true
          }
        }

        const workers = Array.from(
          { length: Math.min(parallelLimit, batch.items.length) },
          () => worker(),
        )
        await Promise.all(workers)
        if (stopLaunching) return finishInterrupted()
        return await finishComplete()
      }

      async function disableIncompatible() {
        if (isBusy() || state.scan.phase !== 'done') return null
        const chosen = state.incompatible.active
        if (chosen.length === 0) return null

        let report = {
          phase: 'running',
          items: chosen.map((item) => ({
            name: item.name,
            display: item.display || normalizePluginDisplay(null, item.name),
            version: item.version,
            status: 'pending',
            detail: null,
            startedAt: null,
            finishedAt: null,
          })),
          currentIndex: -1,
          startedAt: now(),
          finishedAt: null,
          stopReason: null,
          refreshError: null,
        }

        function publish() {
          setState({ disable: report })
        }

        function patchItem(index, patch) {
          report = {
            ...report,
            items: report.items.map((item, itemIndex) =>
              itemIndex === index ? { ...item, ...patch } : item,
            ),
          }
        }

        function stopAfterUnknown(index, detail) {
          report = {
            ...report,
            items: report.items.map((item, itemIndex) => {
              if (itemIndex === index) return { ...item, status: 'unknown', detail, finishedAt: now() }
              if (itemIndex > index && item.status === 'pending') {
                return { ...item, status: 'unprocessed', detail: '前一项结果未知，已停止处理后续项' }
              }
              return item
            }),
            currentIndex: index,
            phase: 'interrupted',
            stopReason: detail,
            finishedAt: now(),
          }
          publish()
        }

        publish()

        for (let index = 0; index < report.items.length; index += 1) {
          const item = report.items[index]

          // Re-read the authoritative inventory before every mutation. A target
          // that is already off, protected, or no longer incompatible is not
          // sent to setBundleEnabled at all.
          let bundles
          try {
            bundles = unwrapRemote(await manager.listBundles({}))
          } catch (error) {
            const detail = `无法重新读取插件列表，未发送停用请求：${errorText(error)}`
            report = {
              ...report,
              items: report.items.map((entry, entryIndex) => {
                if (entryIndex === index) {
                  return { ...entry, status: 'unprocessed', detail, finishedAt: now() }
                }
                if (entryIndex > index && entry.status === 'pending') {
                  return { ...entry, status: 'unprocessed', detail: '前序步骤未能完成，已停止处理后续项' }
                }
                return entry
              }),
              currentIndex: index,
              phase: 'interrupted',
              stopReason: detail,
              finishedAt: now(),
            }
            publish()
            break
          }

          const fresh = incompatibilityGroups(bundles)
          setState({ incompatible: fresh })
          if (!fresh.active.some((entry) => entry.name === item.name)) {
            patchItem(index, {
              status: 'skipped',
              detail: incompatibilitySkipReason(fresh, item.name),
              finishedAt: now(),
            })
            publish()
            continue
          }

          patchItem(index, { status: 'disabling', startedAt: now(), detail: null })
          report = { ...report, currentIndex: index }
          publish()

          let result
          try {
            result = unwrapRemote(await manager.setBundleEnabled(item.name, false))
          } catch (error) {
            stopAfterUnknown(index, `请求中断，停用结果未知：${errorText(error)}`)
            break
          }

          const outcome = classifyDisableResult(result)
          if (outcome.status === 'unknown') {
            stopAfterUnknown(index, outcome.detail)
            break
          }
          patchItem(index, { status: outcome.status, detail: outcome.detail, finishedAt: now() })
          publish()
        }

        if (report.phase === 'running') {
          report = { ...report, phase: 'complete', finishedAt: now() }
          publish()
        }

        // The disable loop has released its exclusive lock. Reuse the normal
        // scan for the final authoritative inventory and updated candidates.
        await scan()
        if (state.scan.phase !== 'done') {
          report = { ...report, refreshError: state.scan.error || '最终刷新未完成' }
          publish()
        }
        return state.disable
      }

      return {
        getState,
        subscribe,
        isBusy,
        isInternallyBusy,
        setMode,
        setCheckMode,
        setAutoEnableCompatible,
        enterPage,
        scan,
        cancelScan: () => { if (isChecking()) scanCancelled = true },
        toggle,
        selectAll,
        selectNone,
        selectScope,
        startBatch,
        disableIncompatible,
      }
    }

    function bundleEligibility(bundle) {
      const name = typeof bundle?.name === 'string' ? bundle.name : ''
      const readOnly = Boolean(bundle?.readOnlyReason != null && String(bundle.readOnlyReason).trim())
      const missing = bundle?.availability === 'missing'
      const hasError = bundle?.error != null
      const isSelf = name === SELF
      const canEnable = !isSelf && bundle?.enabled !== true && !readOnly && !missing && !hasError
      const canDisable = !isSelf && bundle?.enabled === true && !readOnly
      const canDelete = !isSelf && bundle?.removable === true && !readOnly
      return {
        canEnable,
        canDisable,
        canDelete,
        selectable: canEnable || canDisable || canDelete,
        readOnly,
        missing,
        hasError,
        isSelf,
      }
    }

    function normalizeManagedBundles(raw) {
      const result = []
      const seen = new Set()
      for (const entry of Array.isArray(raw) ? raw : []) {
        if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string' || !entry.name) continue
        if (seen.has(entry.name)) continue
        seen.add(entry.name)
        result.push({
          name: entry.name,
          display: displayForPlugin(entry),
          version: typeof entry.version === 'string' ? entry.version : '',
          moduleName: typeof entry.moduleName === 'string' ? entry.moduleName : '',
          enabled: entry.enabled === true,
          availability: typeof entry.availability === 'string' ? entry.availability : '',
          official: entry.official === true,
          optional: entry.optional === true,
          installed: entry.installed === true,
          listedByDefault: entry.listedByDefault !== false,
          description: typeof entry.description === 'string' ? entry.description : '',
          source: typeof entry.source === 'string' ? entry.source : '',
          rows: Array.isArray(entry.rows)
            ? entry.rows
                .filter((row) => row && typeof row === 'object')
                .map((row) => ({
                  rowId: typeof row.rowId === 'string' ? row.rowId : '',
                  moduleName: typeof row.moduleName === 'string' ? row.moduleName : '',
                  enabled: typeof row.enabled === 'boolean' ? row.enabled : null,
                }))
            : [],
          removable: entry.removable === true,
          readOnlyReason:
            entry.readOnlyReason == null || entry.readOnlyReason === ''
              ? null
              : typeof entry.readOnlyReason === 'string'
                ? entry.readOnlyReason
                : errorText(entry.readOnlyReason),
          error: entry.error ?? null,
        })
      }
      return result
    }

    const BUNDLE_GROUP_ORDER = Object.freeze(['builtin', 'experimental', 'community'])
    // The native Plugins page filters these out of its card/detail view. Keep
    // this aligned with the native HIDDEN_BUNDLES metadata set.
    const NATIVE_HIDDEN_BUNDLES = new Set([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      '@deepseek-ai/dsh-desktop-host',
      '@deepseek-ai/dsh-headless',
      '@deepseek-ai/dsh-sdk-app',
      '@deepseek-ai/dsh-sdk-preset',
      '@deepseek-ai/dsh-acp-app',
      '@deepseek-ai/dsh-sdk-minimal',
      '@deepseek-ai/dsh-cua-mcp',
      '@deepseek-ai/dsh-experimental-tool-worktree',
      '@deepseek-ai/dsh-client-ui-exec-host',
    ])
    const NATIVE_DESKTOP_ONLY_BUNDLES = new Set(['@deepseek-ai/dsh-office-frame-forwarding-bundle'])

    function classifyManagedBundle(bundle) {
      if (bundle?.official === true) return bundle?.optional === true ? 'experimental' : 'builtin'
      if (bundle?.availability === 'profile' && bundle?.installed === true) return 'community'
      return 'builtin'
    }

    function nativeDetailEligible(bundle, desktop = typeof globalThis !== 'undefined' && 'dshDesktop' in globalThis) {
      if (!bundle || typeof bundle.name !== 'string' || NATIVE_HIDDEN_BUNDLES.has(bundle.name)) return false
      if (!desktop && NATIVE_DESKTOP_ONLY_BUNDLES.has(bundle.name)) return false
      const shownByDefault =
        bundle.listedByDefault !== false ||
        bundle.enabled === true ||
        bundle.installed === true ||
        (Array.isArray(bundle.rows) && bundle.rows.some((row) => row?.enabled === true))
      return shownByDefault && (bundle.installed === true || bundle.official === true || bundle.error != null)
    }

    function detailDestination(bundle, hasOpenPackage, desktop = typeof globalThis !== 'undefined' && 'dshDesktop' in globalThis) {
      return hasOpenPackage === true && nativeDetailEligible(bundle, desktop) ? 'native' : 'local'
    }

    function groupManagedBundles(bundles, query = '') {
      const groups = new Map(BUNDLE_GROUP_ORDER.map((id) => [id, []]))
      for (const bundle of Array.isArray(bundles) ? bundles : []) {
        if (!bundle || !bundleMatchesQuery(bundle, query)) continue
        groups.get(classifyManagedBundle(bundle))?.push(bundle)
      }
      return BUNDLE_GROUP_ORDER.map((id) => ({ id, bundles: groups.get(id) }))
    }

    function queryTokens(query) {
      return searchTokens(query)
    }

    function bundleMatchesQuery(bundle, query) {
      const tokens = queryTokens(query)
      if (tokens.length === 0) return true
      return pluginMatchesQuery(bundle, tokens)
    }

    function suggestionNames(bundles, query, limit = 8) {
      const tokens = queryTokens(query)
      if (!Array.isArray(bundles) || tokens.length === 0) return []
      const names = new Set()
      for (const bundle of bundles) {
        const value = bundle?.name
        if (typeof value !== 'string' || !value) continue
        if (pluginMatchesQuery(bundle, tokens)) names.add(value)
      }
      const first = tokens[0]
      return Array.from(names)
        .sort((a, b) => {
          const bundleA = bundles.find((bundle) => bundle?.name === a)
          const bundleB = bundles.find((bundle) => bundle?.name === b)
          const ap = pluginStartsWithToken(bundleA, first) ? 0 : 1
          const bp = pluginStartsWithToken(bundleB, first) ? 0 : 1
          return ap - bp || a.localeCompare(b)
        })
        .slice(0, limit)
    }

    function classifyChangeResult(action, result) {
      if (!result || typeof result !== 'object' || Array.isArray(result)) {
        return { status: 'unknown', detail: 'Host 返回了无法识别的操作结果' }
      }
      const application = result.application
      const verb = action === 'enable' ? '启用' : action === 'delete' ? '删除' : '停用'
      if (result.error != null && application !== 'failed' && application !== 'cancelled' && application !== 'overridden') {
        return { status: 'unknown', detail: 'Host 返回了带有冲突错误字段的操作结果' }
      }
      if (application === 'applied' && result.error == null) {
        if (result.changed === false) return { status: 'unchanged', detail: `状态未变化（${verb}未改动）` }
        return { status: 'done', detail: `已${verb}` }
      }
      if (application === 'restart-required' && result.error == null) {
        return {
          status: 'restart',
          detail: result.restartReason
            ? `操作已保存，需要重启 DSH 后生效（${result.restartReason}）`
            : '操作已保存，需要重启 DSH 后生效',
        }
      }
      if (application === 'failed') {
        return { status: 'failed', detail: `${verb}失败：${errorText(result.error ?? result)}` }
      }
      if (application === 'cancelled') {
        return { status: 'cancelled', detail: `${verb}已取消，未生效：${errorText(result.error ?? result)}` }
      }
      if (application === 'overridden') {
        return { status: 'overridden', detail: `${verb}未生效，被更高层配置覆盖：${errorText(result.error ?? result)}` }
      }
      return { status: 'unknown', detail: 'Host 返回了无法识别的操作结果' }
    }

    function createManagementEngine({
      manager,
      now = Date.now,
      externallyBusy = null,
      groupStore = null,
      groupStorage,
      foldStorage,
      removeBundle = null,
    } = {}) {
      const customStore = groupStore || createCustomGroupStore({ storage: groupStorage, now })
      const foldStore = createFoldStore({ storage: foldStorage })
      foldStore.prune([
        ...BUNDLE_GROUP_ORDER,
        ...customStore.getState().groups.map((group) => `custom:${group.id}`),
      ])
      const initialGroupState = customStore.getState()
      const initialFoldState = foldStore.getState()
      let state = {
        phase: 'idle',
        bundles: [],
        query: '',
        manageView: 'list',
        manageQueries: { list: '', groups: '' },
        selected: new Set(),
        report: null,
        confirmDelete: null,
        detailName: null,
        error: null,
        loadedAt: null,
        customGroups: initialGroupState.groups,
        groupStoreState: initialGroupState,
        folds: initialFoldState.collapsed,
        foldStoreState: initialFoldState,
      }
      const listeners = new Set()
      let loadingPromise = null
      let finalizing = false

      const getState = () => state
      function setState(patch) {
        state = { ...state, ...patch }
        for (const listener of Array.from(listeners)) {
          try {
            listener()
          } catch {
            /* one broken subscriber must not stop other subscribers */
          }
        }
      }
      function subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }
      customStore.subscribe(() => {
        const groupStoreState = customStore.getState()
        setState({ customGroups: groupStoreState.groups, groupStoreState })
      })
      foldStore.subscribe(() => {
        const foldStoreState = foldStore.getState()
        setState({ folds: foldStoreState.collapsed, foldStoreState })
      })
      function isExternalBusy() {
        try {
          return typeof externallyBusy === 'function' && externallyBusy() === true
        } catch {
          return true
        }
      }
      const isRunning = () => state.report?.phase === 'running'
      const isConfirming = () => state.confirmDelete?.phase === 'checking'
      const isInternallyBusy = () =>
        loadingPromise !== null || finalizing || isRunning() || isConfirming()
      const isBusy = () => isInternallyBusy() || isExternalBusy()
      const isDialogOpen = () => state.confirmDelete !== null

      function reconcileSelection(bundles, selected) {
        const allowed = new Set(
          bundles.filter((bundle) => bundleEligibility(bundle).selectable).map((bundle) => bundle.name),
        )
        return new Set(Array.from(selected).filter((name) => allowed.has(name)))
      }

      async function refreshInternal() {
        setState({ phase: 'loading', error: null })
        let bundles
        try {
          bundles = normalizeManagedBundles(unwrapRemote(await manager.listBundles({})))
        } catch (error) {
          setState({ phase: 'error', error: errorText(error) })
          return false
        }
        setState({
          phase: 'ready',
          bundles,
          selected: reconcileSelection(bundles, state.selected),
          detailName: state.detailName && bundles.some((bundle) => bundle.name === state.detailName) ? state.detailName : null,
          error: null,
          loadedAt: now(),
        })
        return true
      }

      function refresh() {
        if (loadingPromise) return loadingPromise
        if (finalizing || isRunning() || isConfirming() || isExternalBusy()) return Promise.resolve(null)
        loadingPromise = refreshInternal().finally(() => {
          loadingPromise = null
          if (state.phase === 'error') state = { ...state }
          for (const listener of Array.from(listeners)) {
            try {
              listener()
            } catch {
              /* ignore */
            }
          }
        })
        return loadingPromise
      }

      function enterPage() {
        return refresh()
      }

      function setQuery(query) {
        if (isBusy()) return false
        const next = String(query ?? '').slice(0, 2000)
        if (next === state.query) return false
        setState({
          query: next,
          manageQueries: { ...state.manageQueries, [state.manageView]: next },
        })
        return true
      }

      function setManageView(view) {
        if (!isManageView(view) || view === state.manageView) return false
        const query = state.manageQueries[view] ?? ''
        setState({ manageView: view, query })
        return true
      }

      function visibleBundles() {
        return visibleBundlesForView(state.manageView, state.bundles, state.customGroups, state.query)
      }

      function bundlesForScope(bundles, scope) {
        if (!scope) return Array.isArray(bundles) ? bundles.slice() : []
        if (typeof scope !== 'string') return []
        if (scope.startsWith('canonical:')) {
          const id = scope.slice('canonical:'.length)
          if (!BUNDLE_GROUP_ORDER.includes(id)) return []
          return (Array.isArray(bundles) ? bundles : []).filter((bundle) => classifyManagedBundle(bundle) === id)
        }
        if (scope.startsWith('custom:')) {
          const id = scope.slice('custom:'.length)
          const group = customStore.getGroup(id)
          if (!group) return []
          const members = new Set(group.members)
          return (Array.isArray(bundles) ? bundles : []).filter((bundle) => members.has(bundle.name))
        }
        return []
      }

      function scopeBundles(scope) {
        if (!scope) return state.bundles.slice()
        const section = buildManagedSections(state.bundles, state.customGroups, state.query).find((entry) => entry.id === scope)
        return section ? section.bundles.slice() : []
      }

      function suggestions() {
        return suggestionsForView(state.manageView, customStore.getState().groups, state.bundles, state.query, 8)
      }

      function toggle(name, checked) {
        if (isBusy() || state.phase !== 'ready') return false
        const bundle = state.bundles.find((entry) => entry.name === name)
        if (!bundle || !bundleEligibility(bundle).selectable) return false
        const shouldSelect = checked === undefined ? !state.selected.has(name) : Boolean(checked)
        if (shouldSelect === state.selected.has(name)) return false
        const next = new Set(state.selected)
        if (shouldSelect) next.add(name)
        else next.delete(name)
        setState({ selected: next })
        return true
      }

      function selectAllVisible() {
        if (isBusy() || state.phase !== 'ready') return false
        const next = new Set(state.selected)
        for (const bundle of visibleBundles()) {
          if (bundleEligibility(bundle).selectable) next.add(bundle.name)
        }
        if (next.size === state.selected.size) return false
        setState({ selected: next })
        return true
      }

      function selectNone() {
        if (isBusy() || state.phase !== 'ready' || state.selected.size === 0) return false
        setState({ selected: new Set() })
        return true
      }

      function selectGroup(scope, checked) {
        if (isBusy() || state.phase !== 'ready') return false
        const shouldSelect = checked === undefined ? null : Boolean(checked)
        const names = scopeBundles(scope)
          .filter((bundle) => bundleEligibility(bundle).selectable)
          .map((bundle) => bundle.name)
        if (names.length === 0) return false
        const next = new Set(state.selected)
        let changed = false
        for (const name of names) {
          const before = next.has(name)
          const after = shouldSelect === null ? !before : shouldSelect
          if (after) next.add(name)
          else next.delete(name)
          if (before !== after) changed = true
        }
        if (!changed) return false
        setState({ selected: next })
        return true
      }

      function isGroupCollapsed(key) {
        return state.folds.has(key)
      }

      function toggleGroupFold(key) {
        if (isBusy() || state.phase !== 'ready' || typeof key !== 'string' || !key) return false
        return foldStore.toggle(key)
      }

      function createCustomGroup(name, description = '') {
        if (isBusy() || isDialogOpen()) return { ok: false, code: 'busy' }
        return customStore.createGroup(name, description)
      }

      function updateCustomGroup(id, patch = {}) {
        if (isBusy() || isDialogOpen()) return { ok: false, code: 'busy' }
        return customStore.updateGroup(id, patch)
      }

      function deleteCustomGroup(id) {
        if (isBusy() || isDialogOpen()) return { ok: false, code: 'busy' }
        const result = customStore.deleteGroup(id)
        if (result.ok) foldStore.remove(`custom:${id}`)
        return result
      }

      function isCommunityMemberEligible(bundle) {
        return Boolean(
          bundle &&
            classifyManagedBundle(bundle) === 'community' &&
            bundle.error == null &&
            !bundleEligibility(bundle).missing,
        )
      }

      function eligibleCommunityMembers() {
        return state.bundles.filter(isCommunityMemberEligible)
      }

      function setCustomGroupMember(groupId, name, checked) {
        if (isBusy() || isDialogOpen()) return { ok: false, code: 'busy' }
        const allowedNames = new Set(eligibleCommunityMembers().map((bundle) => bundle.name))
        return customStore.setMember(groupId, name, checked, { allowedNames })
      }

      function removeCustomGroupMember(groupId, name) {
        if (isBusy() || isDialogOpen()) return { ok: false, code: 'busy' }
        return customStore.setMember(groupId, name, false)
      }

      function openDetail(name) {
        if (isBusy() || state.phase !== 'ready') return false
        if (!state.bundles.some((bundle) => bundle.name === name)) return false
        if (state.detailName === name) return false
        setState({ detailName: name })
        return true
      }

      function closeDetail() {
        if (state.detailName == null) return false
        setState({ detailName: null })
        return true
      }

      function eligibleSelected(action, scope = null) {
        const key = action === 'enable' ? 'canEnable' : action === 'disable' ? 'canDisable' : action === 'delete' ? 'canDelete' : null
        if (!key) return []
        return scopeBundles(scope).filter(
          (bundle) => state.selected.has(bundle.name) && bundleEligibility(bundle)[key],
        )
      }

      function skipDetail(action, bundle) {
        if (!bundle) return '插件已不在当前列表中，未发送请求'
        const eligibility = bundleEligibility(bundle)
        if (eligibility.isSelf) return '当前批量操作插件不会操作自身'
        if (eligibility.readOnly) return `受保护，未发送请求：${bundle.readOnlyReason}`
        if (action === 'enable') {
          if (bundle.enabled) return '插件已启用，无需启用'
          if (eligibility.missing) return '插件来源不可用，无法启用'
          if (eligibility.hasError) return `插件当前有错误，无法启用：${errorText(bundle.error)}`
        }
        if (action === 'disable' && !bundle.enabled) return '插件已停用，无需停用'
        if (action === 'delete' && !bundle.removable) return '该插件不可由本页删除，未发送请求'
        return '当前状态不满足此操作条件，未发送请求'
      }

      async function executeOperation(action, targets, options = {}) {
        const nowValue = now()
        let report = {
          action,
          single: options.single === true,
          phase: 'running',
          items: targets.map((target) => ({
            name: target.name,
            display: target.display || normalizePluginDisplay(null, target.name),
            version: target.version || '',
            customGroupNames: customStore.groupNamesFor(target.name),
            status: 'pending',
            detail: null,
            startedAt: null,
            finishedAt: null,
          })),
          currentIndex: -1,
          startedAt: nowValue,
          finishedAt: null,
          stopReason: null,
          refreshError: null,
        }
        setState({ report, confirmDelete: null })
        const publish = () => setState({ report })
        const patchItem = (index, patch) => {
          report = {
            ...report,
            items: report.items.map((item, itemIndex) =>
              itemIndex === index ? { ...item, ...patch } : item,
            ),
          }
        }
        const stopAfterUnknown = (index, detail) => {
          report = {
            ...report,
            items: report.items.map((item, itemIndex) => {
              if (itemIndex === index) return { ...item, status: 'unknown', detail, finishedAt: now() }
              if (item.status === 'pending') {
                return { ...item, status: 'unprocessed', detail: '前一项结果未知，已停止处理后续项' }
              }
              return item
            }),
            currentIndex: index,
            phase: 'interrupted',
            stopReason: detail,
            finishedAt: now(),
          }
          publish()
        }

        for (let index = 0; index < report.items.length; index += 1) {
          const item = report.items[index]
          patchItem(index, { status: 'working', startedAt: now() })
          report = { ...report, currentIndex: index }
          publish()

          let raw
          try {
            if (action === 'delete') {
              raw = await (removeBundle || ((name) => manager.removeBundle(name)))(item.name, item.version)
            } else {
              raw = await manager.setBundleEnabled(item.name, action === 'enable')
            }
          } catch (error) {
            stopAfterUnknown(index, `请求中断，操作结果未知：${errorText(error)}`)
            break
          }

          let outcome
          if (raw && typeof raw === 'object' && typeof raw.ok === 'boolean') {
            if (!raw.ok) {
              outcome = { status: 'failed', detail: `Host 拒绝${action === 'delete' ? '删除' : '操作'}：${errorText(raw.error)}` }
            } else {
              outcome = classifyChangeResult(action, raw.value)
            }
          } else {
            outcome = classifyChangeResult(action, raw)
          }
          patchItem(index, { status: outcome.status, detail: outcome.detail, finishedAt: now() })
          publish()
          if (outcome.status === 'unknown') {
            stopAfterUnknown(index, outcome.detail)
            break
          }
        }

        if (report.phase === 'running') {
          report = { ...report, phase: 'complete', finishedAt: now() }
          publish()
        }
        if (action === 'delete') {
          for (const item of report.items) {
            if (item.status === 'done') customStore.removeFromAll(item.name)
          }
        }
        finalizing = true
        if (!options.preserveSelection) setState({ selected: new Set() })
        const refreshed = await refreshInternal()
        if (!refreshed) report = { ...report, refreshError: state.error || '最终刷新未完成' }
        finalizing = false
        publish()
        return state.report
      }

      function startAction(action, scope = null) {
        if (isBusy() || state.phase !== 'ready' || !['enable', 'disable'].includes(action)) return null
        const chosen = eligibleSelected(action, scope)
        if (chosen.length === 0) return null
        return executeOperation(action, chosen)
      }

      function startBundleToggle(name) {
        if (isBusy() || state.phase !== 'ready' || typeof name !== 'string') return null
        const bundle = state.bundles.find((entry) => entry.name === name)
        if (!bundle) return null
        const action = bundle.enabled ? 'disable' : 'enable'
        const eligibility = bundleEligibility(bundle)
        if (action === 'enable' ? !eligibility.canEnable : !eligibility.canDisable) return null
        return executeOperation(action, [bundle], { preserveSelection: true, single: true })
      }

      function requestDelete(scope = null) {
        if (isBusy() || state.phase !== 'ready') return false
        const chosen = eligibleSelected('delete', scope)
        if (chosen.length === 0) return false
        setState({
          confirmDelete: {
            targets: chosen.map((bundle) => ({ name: bundle.name, display: bundle.display, version: bundle.version })),
            scope: scope || null,
            phase: 'ready',
            message: null,
            error: null,
          },
        })
        return true
      }

      function cancelDelete() {
        if (!state.confirmDelete || state.confirmDelete.phase === 'checking') return false
        setState({ confirmDelete: null })
        return true
      }

      async function confirmDelete() {
        const dialog = state.confirmDelete
        if (!dialog || isConfirming() || finalizing || isRunning() || isExternalBusy()) return null
        setState({ confirmDelete: { ...dialog, phase: 'checking', message: null, error: null } })
        let raw
        try {
          raw = unwrapRemote(await manager.listBundles({}))
        } catch (error) {
          setState({
            confirmDelete: { ...dialog, phase: 'error', error: `无法重新核对插件列表：${errorText(error)}` },
          })
          return null
        }
        const fresh = normalizeManagedBundles(raw)
        const nextSelected = reconcileSelection(fresh, state.selected)
        setState({ phase: 'ready', bundles: fresh, selected: nextSelected, loadedAt: now(), error: null })
        const freshByName = new Map(fresh.map((bundle) => [bundle.name, bundle]))
        const unchanged =
          dialog.targets.length > 0 &&
          dialog.targets.every((target) => {
            const current = freshByName.get(target.name)
            return current && current.version === target.version && bundleEligibility(current).canDelete
          })
        if (!unchanged) {
          const freshTargets = bundlesForScope(fresh, dialog.scope)
            .filter((bundle) => nextSelected.has(bundle.name) && bundleEligibility(bundle).canDelete)
            .map((bundle) => ({ name: bundle.name, display: bundle.display, version: bundle.version }))
          if (freshTargets.length === 0) {
            setState({
              confirmDelete: null,
              report: {
                action: 'delete',
                phase: 'cancelled',
                items: dialog.targets.map((target) => ({
                  ...target,
                  status: 'skipped',
                  detail: '插件列表已变化，当前没有仍可删除的所选插件',
                })),
                currentIndex: -1,
                startedAt: now(),
                finishedAt: now(),
                stopReason: '待删除列表已变化，未发送任何删除请求。',
                refreshError: null,
              },
            })
          } else {
            setState({
              confirmDelete: {
                targets: freshTargets,
                phase: 'stale',
                message: '插件列表已变化，已重新核对待删除项；请再次确认后才会发送删除请求。',
                error: null,
              },
            })
          }
          return null
        }
        return executeOperation('delete', dialog.targets)
      }

      return {
        getState,
        subscribe,
        isBusy,
        isInternallyBusy,
        refresh,
        enterPage,
        setQuery,
        setManageView,
        visibleBundles,
        scopeBundles,
        suggestions,
        toggle,
        selectAllVisible,
        selectNone,
        selectGroup,
        isGroupCollapsed,
        toggleGroupFold,
        createCustomGroup,
        updateCustomGroup,
        deleteCustomGroup,
        isCommunityMemberEligible,
        eligibleCommunityMembers,
        setCustomGroupMember,
        removeCustomGroupMember,
        customStore,
        foldStore,
        openDetail,
        closeDetail,
        eligibleSelected,
        startAction,
        startBundleToggle,
        requestDelete,
        cancelDelete,
        confirmDelete,
        skipDetail,
      }
    }

    const CSS = `
.dshbu-root{--dshbu-border:var(--dsw-alias-border-l,rgba(0,0,0,.1));--dshbu-muted:var(--dsw-alias-label-secondary,#5c6470);--dshbu-text:var(--dsw-alias-label-primary,#111);box-sizing:border-box;width:100%;max-width:1040px;margin:0 auto;padding:4px 0 28px;color:var(--dshbu-text);font-size:13px;line-height:1.55}
.dshbu-root *{box-sizing:border-box}
.dshbu-title{margin:0 0 4px;font-size:19px;font-weight:650;letter-spacing:-.01em}
.dshbu-subtitle{margin:0;color:var(--dshbu-muted);max-width:760px}
.dshbu-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:16px 0 10px}
.dshbu-spacer{flex:1 1 auto}
.dshbu-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:0 12px;border:1px solid var(--dshbu-border);border-radius:8px;background:transparent;color:var(--dshbu-text);font:inherit;font-size:12px;line-height:1;cursor:pointer;white-space:nowrap;transition:background .14s ease,opacity .14s ease}
.dshbu-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.dshbu-btn:focus-visible,.dshbu-check:focus-visible,.dshbu-mode-option input:focus-visible,.dshbu-details summary:focus-visible{outline:2px solid var(--dsw-alias-interactive-border-focus,#247bbf);outline-offset:2px}
.dshbu-btn:disabled{opacity:.48;cursor:not-allowed}
.dshbu-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,#247bbf);color:var(--dsw-alias-button-primary-ink,#fff);font-weight:600;padding:0 16px}
.dshbu-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,#1f6aa5)}
.dshbu-hint{margin:0 0 12px;color:var(--dshbu-muted);font-size:12px}
.dshbu-mode{display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;margin:14px 0 0}
.dshbu-mode-label{color:var(--dshbu-muted);font-size:12px;font-weight:600}
.dshbu-mode-options{display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px 14px}
.dshbu-mode-option{display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;user-select:none;color:var(--dshbu-text)}
.dshbu-mode-option input{width:14px;height:14px;margin:0;accent-color:var(--dsw-alias-button-primary-fill,#247bbf);cursor:pointer}
.dshbu-mode-option-frozen{opacity:.55;cursor:not-allowed}
.dshbu-mode-option-frozen input{cursor:not-allowed}
.dshbu-mode-hint{margin-top:6px}
.dshbu-check-mode{margin-top:10px}
.dshbu-auto-enable{margin-top:12px}
.dshbu-auto-enable .dshbu-mode-label{font-size:12.5px;letter-spacing:0}
.dshbu-check-meta{margin-top:4px;font-variant-numeric:tabular-nums}
.dshbu-status{padding:11px 12px;border:1px solid var(--dshbu-border);border-radius:10px;background:color-mix(in srgb,var(--dshbu-text) 2%,transparent);display:flex;align-items:center;gap:8px;min-height:42px;margin-bottom:12px;overflow-wrap:anywhere}
.dshbu-spinner{flex:0 0 auto;width:13px;height:13px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;display:inline-block;animation:dshbu-spin .8s linear infinite}
.dshbu-notice{padding:10px 12px;border:1px solid transparent;border-radius:10px;margin:0 0 12px;overflow-wrap:anywhere}
.dshbu-notice strong{display:block;margin-bottom:2px}
.dshbu-notice-info{background:color-mix(in srgb,var(--dsw-alias-label-link,#247bbf) 9%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-label-link,#247bbf) 24%,transparent)}
.dshbu-notice-warn{background:color-mix(in srgb,#d68a00 11%,transparent);border-color:color-mix(in srgb,#d68a00 28%,transparent)}
.dshbu-notice-error{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d33) 10%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d33) 26%,transparent);color:var(--dsw-alias-state-error-primary,#b42318)}
.dshbu-section-title{margin:18px 0 8px;font-size:12px;font-weight:650;color:var(--dshbu-muted);letter-spacing:.02em}
.dshbu-list,.dshbu-report{display:flex;flex-direction:column;gap:7px}
.dshbu-list[hidden]{display:none!important}
.dshbu-item{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--dshbu-border);border-radius:10px;background:var(--dsw-alias-bg-base,transparent);cursor:pointer;transition:background .14s ease}
.dshbu-item:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.035))}
.dshbu-item-off{background:color-mix(in srgb,var(--dshbu-text) 1.5%,transparent)}
.dshbu-item-frozen{cursor:default}
.dshbu-check{width:16px;height:16px;margin:0;accent-color:var(--dsw-alias-button-primary-fill,#247bbf);cursor:pointer}
.dshbu-check:disabled{cursor:not-allowed}
.dshbu-pkg{min-width:0;display:flex;flex-direction:column;gap:2px}
.dshbu-plugin-name{display:inline-flex;align-items:baseline;flex-wrap:wrap;gap:2px 7px;min-width:0;max-width:100%;vertical-align:baseline}
.dshbu-name-primary{font-family:inherit;font-size:inherit;font-weight:600;overflow-wrap:anywhere}
.dshbu-name-secondary{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.82em;font-weight:400;line-height:1.35;color:var(--dsw-alias-label-secondary,#777);overflow-wrap:anywhere}
.dshbu-version{display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px;color:var(--dshbu-muted);font-size:12px;font-variant-numeric:tabular-nums}
.dshbu-arrow{opacity:.7}
.dshbu-target{color:var(--dshbu-text);font-weight:600}
.dshbu-registry{font-size:11px;color:var(--dshbu-muted);border:1px solid var(--dshbu-border);border-radius:999px;padding:2px 8px;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshbu-empty{padding:22px 16px;text-align:center;border:1px dashed var(--dshbu-border);border-radius:12px;color:var(--dshbu-muted)}
.dshbu-empty strong{display:block;color:var(--dshbu-text);margin-bottom:3px;font-size:14px}
.dshbu-incompat{margin:0 0 14px;padding:12px;border:1px solid var(--dshbu-border);border-left:3px solid var(--dshbu-border);border-radius:12px;background:color-mix(in srgb,var(--dshbu-text) 1.5%,transparent);overflow-wrap:anywhere}
.dshbu-incompat-warn{border-left-color:#d68a00;background:color-mix(in srgb,#d68a00 6%,transparent)}
.dshbu-incompat-ok{border-left-color:#1a9c65}
.dshbu-incompat-head{display:flex;align-items:flex-start;flex-wrap:wrap;gap:10px 14px}
.dshbu-incompat-copy{flex:1 1 300px;min-width:0}
.dshbu-incompat-title{margin:0;font-size:13px;font-weight:650}
.dshbu-incompat-desc{margin:3px 0 0;color:var(--dshbu-muted);font-size:12px}
.dshbu-incompat-progress{display:flex;align-items:center;gap:7px;margin:9px 0 0;font-size:12px;color:var(--dshbu-muted)}
.dshbu-incompat-list{display:flex;flex-direction:column;gap:6px;margin-top:11px}
.dshbu-incompat-item{padding:8px 10px;border:1px solid var(--dshbu-border);border-radius:9px;background:var(--dsw-alias-bg-base,transparent)}
.dshbu-incompat-item-head{display:flex;align-items:center;flex-wrap:wrap;gap:5px 8px}
.dshbu-incompat-item-head .dshbu-badge{margin-left:auto}
.dshbu-incompat-version{color:var(--dshbu-muted);font-size:11px;font-variant-numeric:tabular-nums}
.dshbu-incompat-reasons{display:flex;flex-direction:column;gap:3px;margin-top:6px;padding-top:5px;border-top:1px dashed var(--dshbu-border);color:var(--dshbu-muted);font-size:11.5px}
.dshbu-incompat-reason{display:flex;flex-wrap:wrap;gap:3px 8px;align-items:baseline}
.dshbu-incompat-reason code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--dshbu-text);font-size:11px}
.dshbu-incompat-detail{margin:6px 0 0;padding-top:5px;border-top:1px dashed var(--dshbu-border);color:var(--dshbu-muted);font-size:11.5px}
.dshbu-incompat-more{margin-top:9px;color:var(--dshbu-muted);font-size:12px}
.dshbu-incompat-more summary{cursor:pointer;width:fit-content;max-width:100%;user-select:none}
.dshbu-incompat-more-list{display:flex;flex-wrap:wrap;gap:5px 7px;margin-top:6px}
.dshbu-incompat-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 8px;border:1px solid var(--dshbu-border);border-radius:999px;font-size:11px;color:var(--dshbu-muted)}
.dshbu-incompat-chip code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--dshbu-text)}
.dshbu-report-panel.dshbu-disable-report{margin-top:0;margin-bottom:16px}
.dshbu-notice-detail{margin-top:4px;padding-top:4px;border-top:1px dashed color-mix(in srgb,currentColor 28%,transparent);font-size:12px}
.dshbu-report-panel{margin-top:18px;padding:12px;border:1px solid var(--dshbu-border);border-radius:12px;background:color-mix(in srgb,var(--dshbu-text) 1.5%,transparent)}
.dshbu-report-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:0 0 4px}
.dshbu-report-head strong{font-size:14px}
.dshbu-report-sub{margin:0 0 10px;color:var(--dshbu-muted);font-size:12px;overflow-wrap:anywhere}
.dshbu-report-summary{display:flex;flex-wrap:wrap;gap:6px 12px;margin:0 0 10px;color:var(--dshbu-muted);font-size:12px}
.dshbu-report-summary b{color:var(--dshbu-text);font-weight:650}
.dshbu-report-item{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 10px;align-items:center;padding:9px 11px;border:1px solid var(--dshbu-border);border-radius:9px;background:var(--dsw-alias-bg-base,transparent)}
.dshbu-report-badges{display:flex;flex-direction:column;align-items:flex-end;gap:5px;min-width:0}
.dshbu-auto-enable-result{display:flex;flex-direction:column;align-items:flex-end;gap:3px;max-width:280px}
.dshbu-auto-enable-badge{font-size:10.5px}
.dshbu-auto-enable-detail{color:var(--dshbu-muted);font-size:11px;line-height:1.4;text-align:right;overflow-wrap:anywhere}
.dshbu-report-main{min-width:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px}
.dshbu-detail{grid-column:1 / -1;margin:2px 0 0;padding-top:4px;border-top:1px dashed var(--dshbu-border);color:var(--dshbu-muted);font-size:12px;overflow-wrap:anywhere;white-space:pre-wrap}
.dshbu-badge{display:inline-flex;align-items:center;justify-content:center;padding:2px 8px;border-radius:999px;font-size:11px;line-height:1.5;font-weight:600;white-space:nowrap;background:rgba(128,128,128,.12);color:var(--dshbu-muted)}
.dshbu-badge-ok{background:color-mix(in srgb,#1a9c65 13%,transparent);color:var(--dsw-alias-state-success-primary,#157f54)}
.dshbu-badge-warn{background:color-mix(in srgb,#d68a00 15%,transparent);color:var(--dsw-alias-state-warning-primary,#9a6200)}
.dshbu-badge-err{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d33) 13%,transparent);color:var(--dsw-alias-state-error-primary,#b42318)}
.dshbu-badge-info{background:color-mix(in srgb,var(--dsw-alias-label-link,#247bbf) 12%,transparent);color:var(--dsw-alias-label-link,#247bbf)}
.dshbu-details{margin-top:16px;border-top:1px solid var(--dshbu-border);padding-top:10px;color:var(--dshbu-muted);font-size:12px}
.dshbu-details summary{cursor:pointer;width:fit-content;max-width:100%;user-select:none;font-weight:600}
.dshbu-diag-group{margin:8px 0 0}
.dshbu-diag-title{margin:0 0 4px;font-weight:600;color:var(--dshbu-text)}
.dshbu-diag-row{display:flex;flex-wrap:wrap;gap:4px 8px;padding:4px 0;border-bottom:1px solid color-mix(in srgb,var(--dshbu-border) 60%,transparent);overflow-wrap:anywhere}
.dshbu-diag-row:last-child{border-bottom:0}
.dshbu-diag-row code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
@keyframes dshbu-spin{to{transform:rotate(360deg)}}
@media (max-width:640px){.dshbu-item{grid-template-columns:auto minmax(0,1fr)}.dshbu-registry{grid-column:2;justify-self:start;max-width:100%}.dshbu-toolbar{gap:6px}.dshbu-btn.padding-compact{padding:0 9px}.dshbu-report-item{grid-template-columns:minmax(0,1fr)}.dshbu-badge{justify-self:start}.dshbu-incompat-item-head .dshbu-badge{margin-left:0}}
@media (prefers-reduced-motion:reduce){.dshbu-spinner{animation:none}.dshbu-btn,.dshbu-item{transition:none}}
.dshbo-shell{min-width:0}
.dshbo-tabs{display:inline-flex;align-items:center;gap:4px;margin:14px 0 16px;padding:4px;border:1px solid var(--dshbu-border);border-radius:11px;background:color-mix(in srgb,var(--dshbu-text) 3%,transparent)}
.dshbo-tab{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 15px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--dshbu-muted);font:inherit;font-size:12.5px;font-weight:600;cursor:pointer}
.dshbo-tab:hover{color:var(--dshbu-text);background:color-mix(in srgb,var(--dshbu-text) 4%,transparent)}
.dshbo-tab:focus-visible,.dshbo-input:focus-visible,.dshbo-dialog button:focus-visible{outline:2px solid var(--dsw-alias-interactive-border-focus,#247bbf);outline-offset:2px}
.dshbo-tab[aria-selected="true"]{color:var(--dshbu-text);background:var(--dsw-alias-bg-base,#fff);border-color:var(--dshbu-border);box-shadow:0 1px 3px rgba(0,0,0,.08)}
.dshbo-tab-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-link,#247bbf);flex:0 0 auto}
.dshbo-pane[hidden]{display:none}
.dshbo-mgmt{margin-top:2px}
.dshbo-view-switch{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;margin:0 0 12px}
.dshbo-view-options{display:inline-flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--dshbu-border);border-radius:9px;background:color-mix(in srgb,var(--dshbu-text) 3%,transparent)}
.dshbo-view-button{min-height:28px;padding:0 12px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dshbu-muted);font:inherit;font-size:12px;font-weight:600;cursor:pointer}
.dshbo-view-button:hover{color:var(--dshbu-text);background:color-mix(in srgb,var(--dshbu-text) 5%,transparent)}
.dshbo-view-button:focus-visible{outline:2px solid var(--dsw-alias-interactive-border-focus,#247bbf);outline-offset:2px}
.dshbo-view-button-active{color:var(--dshbu-text);background:var(--dsw-alias-bg-base,#fff);border-color:var(--dshbu-border);box-shadow:0 1px 3px rgba(0,0,0,.08)}
.dshbo-view-hint{color:var(--dshbu-muted);font-size:11.5px}
.dshbo-groups{display:flex;flex-direction:column;gap:18px}
.dshbo-group{display:flex;flex-direction:column;gap:8px}
.dshbo-group-title{display:flex;align-items:center;gap:8px;margin:0;font-size:13px;font-weight:650;color:var(--dshbu-text)}
.dshbo-group-count{display:inline-flex;align-items:center;justify-content:center;min-width:21px;height:19px;padding:0 6px;border-radius:999px;background:color-mix(in srgb,var(--dshbu-text) 7%,transparent);color:var(--dshbu-muted);font-size:10.5px;font-weight:600;font-variant-numeric:tabular-nums}
.dshbo-plugin-card{display:flex;align-items:flex-start;gap:10px;padding:0 12px;border:1px solid var(--dshbu-border);border-radius:10px;background:var(--dsw-alias-bg-base,transparent);transition:background .14s ease,border-color .14s ease}
.dshbo-plugin-card:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.035));border-color:color-mix(in srgb,var(--dshbu-text) 18%,var(--dshbu-border))}
.dshbo-plugin-select{flex:1;min-width:0;display:flex;align-items:flex-start;gap:10px;padding:11px 0;border-radius:8px;cursor:pointer}
.dshbo-plugin-select>.dshbu-check{flex:0 0 auto;margin-top:2px}
.dshbo-plugin-select-disabled{cursor:default}
.dshbo-plugin-actions{flex:0 0 auto;display:flex;flex-direction:column;align-items:stretch;gap:6px;min-width:108px;padding:11px 0}
.dshbo-plugin-action{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:34px;padding:6px 10px;border:1px solid var(--dshbu-border);border-radius:8px;background:transparent;color:var(--dshbu-text);font:inherit;font-size:13px;line-height:1.25;font-weight:600;white-space:nowrap;cursor:pointer;transition:background .14s ease,border-color .14s ease}
.dshbo-plugin-action:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));border-color:color-mix(in srgb,var(--dshbu-text) 22%,var(--dshbu-border))}
.dshbo-plugin-action:focus-visible{outline:2px solid var(--dsw-alias-interactive-border-focus,#247bbf);outline-offset:2px}
.dshbo-plugin-action:disabled{opacity:.48;cursor:not-allowed}
.dshbo-plugin-details,.dshbo-plugin-action-enable{color:var(--dsw-alias-label-link,#247bbf)}
.dshbo-action-icon{display:inline-block;font-size:17px;line-height:1;font-weight:500}
.dshbo-plugin-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.dshbo-plugin-top{display:flex;align-items:flex-start;flex-wrap:wrap;gap:6px 10px}
.dshbo-plugin-top .dshbo-badges{margin-left:auto}
.dshbo-plugin-desc{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:var(--dshbu-muted);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.dshbo-plugin-card .dshbo-bundle-note{display:block}
.dshbu-local-detail{max-width:880px}
.dshbo-back{margin:4px 0 16px}
.dshbo-detail-kicker{margin:0 0 8px;color:var(--dshbu-muted);font-size:12px;font-weight:600;letter-spacing:.02em}
.dshbo-detail-head{padding:16px;border:1px solid var(--dshbu-border);border-radius:14px;background:color-mix(in srgb,var(--dshbu-text) 1.5%,transparent)}
.dshbo-detail-title{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.dshbo-detail-title h3{margin:0;font-family:inherit;font-size:17px;overflow-wrap:anywhere}
.dshbo-detail-note{margin:8px 0 0;color:var(--dshbu-muted);font-size:12px}
.dshbo-detail-grid{display:grid;grid-template-columns:minmax(80px,130px) minmax(0,1fr);gap:10px 18px;margin:14px 0;padding:14px 16px;border:1px solid var(--dshbu-border);border-radius:12px;font-size:12.5px}
.dshbo-detail-grid dt{color:var(--dshbu-muted);font-weight:600}
.dshbo-detail-grid dd{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}
.dshbo-detail-source{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px}
.dshbo-detail-modules h4{margin:0 0 8px;font-size:13px}
.dshbo-detail-module-list{display:flex;flex-direction:column;gap:5px}
.dshbo-detail-module{display:flex;align-items:center;gap:10px;padding:7px 10px;border:1px solid var(--dshbu-border);border-radius:8px;background:var(--dsw-alias-bg-base,transparent)}
.dshbo-detail-module code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;overflow-wrap:anywhere}
.dshbo-detail-module .dshbu-badge{margin-left:auto}
.dshbo-search-row{display:flex;align-items:flex-start;gap:8px;margin:0 0 10px}
.dshbo-combo{position:relative;flex:1 1 360px;max-width:620px;min-width:0}
.dshbo-input{width:100%;min-height:36px;padding:0 12px;border:1px solid var(--dshbu-border);border-radius:9px;background:var(--dsw-alias-bg-base,#fff);color:var(--dshbu-text);font:inherit;font-size:13px}
.dshbo-input::placeholder{color:var(--dshbu-muted);opacity:.8}
.dshbo-suggestions{position:absolute;z-index:30;left:0;right:0;top:calc(100% + 4px);margin:0;padding:4px;list-style:none;border:1px solid var(--dshbu-border);border-radius:10px;background:var(--dsw-alias-bg-base,#fff);box-shadow:0 8px 24px rgba(0,0,0,.14);max-height:260px;overflow:auto}
.dshbo-suggestion{display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:7px;cursor:pointer;font-family:inherit;font-size:13px;overflow-wrap:anywhere}
.dshbo-suggestion-plugin{display:inline-flex;min-width:0;max-width:100%}
.dshbo-suggestion small{margin-left:auto;color:var(--dshbu-muted);font-family:inherit;font-size:10.5px;white-space:nowrap}
.dshbo-suggestion:hover,.dshbo-suggestion-active{background:color-mix(in srgb,var(--dsw-alias-label-link,#247bbf) 10%,transparent)}
.dshbo-mgmt-info{display:flex;align-items:center;flex-wrap:wrap;gap:7px 12px;margin:0 0 12px;color:var(--dshbu-muted);font-size:12px}
.dshbo-linkbtn{border:0;background:transparent;color:var(--dsw-alias-label-link,#247bbf);font:inherit;font-size:12px;cursor:pointer;padding:2px 0}
.dshbo-linkbtn:hover{text-decoration:underline}
.dshbo-badges{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:4px;max-width:310px}
.dshbo-badges .dshbu-badge{font-weight:500;font-size:12.5px;line-height:1.45;padding:4px 9px;gap:5px}
.dshbo-bundle-note{grid-column:2 / -1;color:var(--dshbu-muted);font-size:11.5px;overflow-wrap:anywhere}
.dshbo-selected-row{display:flex;align-items:center;flex-wrap:wrap;gap:7px 10px;margin:0 0 10px;color:var(--dshbu-muted);font-size:12px}
.dshbo-selected-row b{color:var(--dshbu-text)}
.dshbo-search-empty{margin-top:8px}
.dshbo-reference{color:var(--dshbu-muted);font-size:11px;overflow-wrap:anywhere}
.dshbo-dialog-overlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(15,23,42,.42);backdrop-filter:blur(2px)}
.dshbo-dialog{width:min(560px,100%);max-height:min(80vh,680px);overflow:auto;padding:20px;border:1px solid var(--dshbu-border);border-radius:16px;background:var(--dsw-alias-bg-base,#fff);color:var(--dshbu-text);box-shadow:0 18px 60px rgba(0,0,0,.28)}
.dshbo-dialog h3{margin:0 0 6px;font-size:17px;font-weight:650}
.dshbo-dialog p{margin:0 0 10px;color:var(--dshbu-muted);font-size:12.5px;overflow-wrap:anywhere}
.dshbo-dialog-warning{margin:0 0 12px;padding:9px 11px;border:1px solid color-mix(in srgb,#d68a00 30%,transparent);border-radius:9px;background:color-mix(in srgb,#d68a00 10%,transparent);color:var(--dshbu-text);font-size:12px;overflow-wrap:anywhere}
.dshbo-dialog-error{margin:0 0 12px;padding:9px 11px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary,#d33) 30%,transparent);border-radius:9px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#d33) 9%,transparent);font-size:12px;overflow-wrap:anywhere}
.dshbo-dialog-list{display:flex;flex-direction:column;gap:5px;margin:10px 0 14px;padding:0;list-style:none}
.dshbo-dialog-list li{display:flex;align-items:center;flex-wrap:wrap;gap:5px 10px;padding:8px 10px;border:1px solid var(--dshbu-border);border-radius:8px;background:color-mix(in srgb,var(--dshbu-text) 1.5%,transparent)}
.dshbo-dialog-list code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;overflow-wrap:anywhere}
.dshbo-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}
.dshbo-danger{border-color:transparent;background:var(--dsw-alias-state-error-primary,#c4322b);color:#fff;font-weight:600}
.dshbo-danger:hover:not(:disabled){filter:brightness(.94)}
.dshbo-report-cancelled{margin-top:14px}
.dshbo-group-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:7px 10px;min-height:28px}
.dshbo-group-heading{display:flex;align-items:center;flex-wrap:wrap;gap:5px 7px;min-width:0}
.dshbo-group-select{display:inline-flex;align-items:center;gap:4px;flex:0 0 auto;color:var(--dshbu-muted);font-size:11px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;user-select:none}
.dshbo-group-select>.dshbu-check{flex:0 0 auto;margin:0}
.dshbo-group-select.dshbo-disabled{opacity:.55;cursor:default}
.dshbo-fold-toggle{display:inline-flex;align-items:center;justify-content:center;gap:3px;width:auto;min-width:0;height:24px;flex:0 0 auto;padding:0 6px;border:0;border-radius:6px;background:transparent;color:var(--dshbu-muted);font:inherit;font-size:11px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer}
.dshbo-fold-toggle:hover{background:color-mix(in srgb,var(--dshbu-text) 6%,transparent);color:var(--dshbu-text)}
.dshbo-fold-toggle:focus-visible{outline:2px solid var(--dsw-alias-interactive-border-focus,#247bbf);outline-offset:2px}
.dshbo-fold-toggle:disabled{opacity:.55;cursor:default}
.dshbo-fold-toggle:disabled:hover{background:transparent;color:var(--dshbu-muted)}
.dshbo-group-title{min-width:0;overflow-wrap:anywhere}
.dshbo-custom-group-title{color:var(--dshbu-text)}
.dshbo-group-picked{color:var(--dshbu-muted);font-size:11px;font-weight:500;white-space:nowrap}
.dshbo-custom-group-desc{max-width:420px;overflow:hidden;color:var(--dshbu-muted);font-size:11.5px;text-overflow:ellipsis;white-space:nowrap}
.dshbo-group-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-left:auto}
.dshbo-group-action{min-height:27px;padding:0 9px;font-size:11.5px}
.dshbo-custom-group{padding:10px 12px 12px;border:1px solid var(--dshbu-border);border-left:3px solid color-mix(in srgb,var(--dsw-alias-label-link,#247bbf) 60%,var(--dshbu-border));border-radius:12px;background:color-mix(in srgb,var(--dsw-alias-label-link,#247bbf) 2.5%,transparent)}
.dshbo-custom-group .dshbo-group-heading{gap:5px 8px}
.dshbo-custom-tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:2px}
.dshbo-group-tag{display:inline-flex;align-items:center;max-width:100%;padding:1px 7px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-link,#247bbf) 9%,transparent);color:var(--dsw-alias-label-link,#247bbf);font-size:10.5px;font-weight:500;line-height:1.55;overflow-wrap:anywhere}
.dshbo-group-empty{grid-column:1 / -1}
.dshbo-custom-dialog{width:min(500px,100%)}
.dshbo-custom-form{display:flex;flex-direction:column}
.dshbo-field{display:flex;flex-direction:column;gap:5px;margin:8px 0;color:var(--dshbu-text);font-size:12px;font-weight:600}
.dshbo-field>.dshbo-input{font-weight:400}
.dshbo-textarea{min-height:76px;padding:8px 12px;line-height:1.5;resize:vertical}
.dshbo-members-dialog{width:min(680px,100%)}
.dshbo-members-filter{flex:0 0 auto;margin:2px 0 10px}
.dshbo-member-list{display:flex;flex-direction:column;gap:5px;max-height:min(42vh,360px);margin:3px 0 10px;padding:2px;overflow:auto}
.dshbo-member-row{display:flex;align-items:flex-start;gap:8px;padding:8px 9px;border:1px solid var(--dshbu-border);border-radius:8px;background:var(--dsw-alias-bg-base,transparent);cursor:pointer}
.dshbo-member-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.035))}
.dshbo-member-row>.dshbu-check{flex:0 0 auto;margin-top:2px}
.dshbo-member-info{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 8px;min-width:0}
.dshbo-member-info code{color:var(--dshbu-text);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;overflow-wrap:anywhere}
.dshbo-member-info small{color:var(--dshbu-muted);font-size:11px}
.dshbo-member-other{flex-basis:100%}
.dshbo-unavailable-members{margin-top:8px;padding-top:8px;border-top:1px dashed var(--dshbu-border);color:var(--dshbu-muted);font-size:11.5px}
.dshbo-unavailable-members summary{cursor:pointer;width:fit-content;max-width:100%;user-select:none}
.dshbo-unavailable-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:5px;padding:6px 8px;border:1px dashed var(--dshbu-border);border-radius:8px}
.dshbo-unavailable-row code{color:var(--dshbu-text);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;overflow-wrap:anywhere}
.dshbo-suggestion-group{display:flex;align-items:center;gap:6px;min-width:0}
.dshbo-suggestion-kind{display:inline-flex;align-items:center;padding:1px 6px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-label-link,#247bbf) 11%,transparent);color:var(--dsw-alias-label-link,#247bbf);font-family:inherit;font-size:10px;font-weight:600;line-height:1.5;white-space:nowrap}
@media (max-width:640px){.dshbo-badges{justify-content:flex-start;grid-column:2;max-width:100%}.dshbo-plugin-top .dshbo-badges{margin-left:0}.dshbo-plugin-card{flex-wrap:wrap;padding:0 10px 10px}.dshbo-plugin-select{flex:1 1 100%;padding:11px 0 8px}.dshbo-plugin-actions{flex:1 1 100%;flex-direction:row;flex-wrap:wrap;padding:0 0 0 26px}.dshbo-plugin-action{flex:1 1 128px}.dshbo-detail-grid{grid-template-columns:minmax(0,1fr);gap:4px}.dshbo-detail-grid dd{margin-bottom:9px}.dshbo-search-row{flex-wrap:wrap}.dshbo-dialog{padding:16px}.dshbo-tabs{display:flex;width:100%}.dshbo-tab{flex:1;justify-content:center}.dshbo-group-actions{margin-left:0;width:100%}.dshbo-custom-group-desc{max-width:100%;white-space:normal}.dshbo-custom-group{padding:9px 9px 11px}}
` + HELP_CSS

    const STATUS_TONE = {
      pending: 'muted',
      updating: 'info',
      updated: 'ok',
      restart: 'warn',
      rejected: 'err',
      'remove-failed': 'err',
      restored: 'warn',
      failed: 'err',
      approval: 'warn',
      manual: 'err',
      unknown: 'err',
    }

    const FAILED_STATUSES = new Set([
      'rejected',
      'remove-failed',
      'restored',
      'failed',
      'approval',
      'manual',
    ])

    const AUTO_ENABLE_STATUS_TONE = {
      pending: 'muted',
      enabling: 'info',
      done: 'ok',
      unchanged: 'ok',
      restart: 'warn',
      failed: 'err',
      overridden: 'err',
      cancelled: 'err',
      unknown: 'err',
      skipped: 'muted',
    }

    const DISABLE_STATUS_TONE = {
      pending: 'muted',
      disabling: 'info',
      disabled: 'ok',
      restart: 'warn',
      skipped: 'muted',
      failed: 'err',
      overridden: 'err',
      cancelled: 'err',
      unknown: 'err',
      unprocessed: 'muted',
    }

    const FAILED_DISABLE_STATUSES = new Set(['failed', 'overridden', 'cancelled'])

    function shortRegistry(registry) {
      if (!registry) return COPY.defaultRegistry
      try {
        return new URL(String(registry)).host || String(registry)
      } catch {
        return String(registry)
      }
    }

    function formatCheckedAt(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      try {
        return new Intl.DateTimeFormat(zh ? 'zh-CN' : 'en-US', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }).format(date)
      } catch {
        try {
          return date.toLocaleString()
        } catch {
          return date.toISOString()
        }
      }
    }

    function useEngine(engine) {
      const [snapshot, setSnapshot] = React.useState(() => engine.getState())
      React.useEffect(() => {
        let active = true
        const unsubscribe = engine.subscribe(() => {
          if (active) setSnapshot(engine.getState())
        })
        setSnapshot(engine.getState())
        return () => {
          active = false
          unsubscribe()
        }
      }, [engine])
      return snapshot
    }

    function Badge({ status, short }) {
      const labels = short ? COPY.statusShort : COPY.status
      return h(
        'span',
        { className: `dshbu-badge dshbu-badge-${STATUS_TONE[status] || 'muted'}` },
        labels[status] || status,
      )
    }

    function AutoEnableBadge({ status }) {
      return h(
        'span',
        {
          className: `dshbu-badge dshbu-auto-enable-badge dshbu-badge-${AUTO_ENABLE_STATUS_TONE[status] || 'muted'}`,
          'data-dshbu-auto-enable-status': status,
        },
        COPY.autoEnableStatus[status] || status,
      )
    }

    // One label treatment for every live list, report and dialog. The raw
    // package name remains the stable identity for state and Host calls.
    function PluginName({ plugin, name, className = '' }) {
      const raw = plugin && typeof plugin === 'object' ? plugin.name : name
      const display = displayForPlugin(plugin || { name: raw }, raw)
      return h(
        'span',
        {
          className: `dshbu-plugin-name${className ? ` ${className}` : ''}`,
          title: accessiblePluginName(plugin || { name: raw }, raw),
          'aria-label': accessiblePluginName(plugin || { name: raw }, raw),
        },
        h('span', { className: 'dshbu-name dshbu-name-primary' }, display.primary),
        display.secondary
          ? h('span', { className: 'dshbu-name-secondary', lang: 'en' }, display.secondary)
          : null,
      )
    }

    function DisableBadge({ status }) {
      return h(
        'span',
        { className: `dshbu-badge dshbu-badge-${DISABLE_STATUS_TONE[status] || 'muted'}` },
        COPY.disableStatus[status] || status,
      )
    }

    function CompatibilityDetails({ item }) {
      if (!Array.isArray(item.issues) || item.issues.length === 0) {
        return h('p', { className: 'dshbu-incompat-detail' }, item.diagnostic || COPY.incompatibleFallback)
      }
      return h(
        'div',
        { className: 'dshbu-incompat-reasons' },
        item.issues.map((issue, index) => {
          const identity = `${issue.name}${issue.version ? `@${issue.version}` : ''}`
          const requirements = issue.requirements.map((entry) => `${entry.requirement} ${entry.value}`)
          let constraint = ''
          if (requirements.length > 0) {
            constraint = issue.runtimeVersion
              ? format(COPY.incompatibleRequirement, {
                  requirement: requirements.join(' / '),
                  runtime: issue.runtimeVersion,
                })
              : requirements.join(' / ')
          } else if (issue.runtimeVersion) {
            constraint = format(COPY.incompatibleRuntime, { runtime: issue.runtimeVersion })
          }
          if (!identity && !constraint) return null
          return h(
            'div',
            { className: 'dshbu-incompat-reason', key: `${identity}:${index}` },
            identity ? h('code', null, identity) : null,
            constraint ? h('span', null, constraint) : null,
          )
        }),
      )
    }

    function CompatibilityItem({ item, tone, label, detailed }) {
      return h(
        'div',
        { className: `dshbu-incompat-item dshbu-incompat-item-${tone}` },
        h(
          'div',
          { className: 'dshbu-incompat-item-head' },
          h(PluginName, { plugin: item }),
          item.version ? h('span', { className: 'dshbu-incompat-version' }, `v${item.version}`) : null,
          h('span', { className: `dshbu-badge dshbu-badge-${tone}` }, label),
        ),
        detailed ? h(CompatibilityDetails, { item }) : null,
      )
    }

    function DisableReport({ report }) {
      const running = report.phase === 'running'
      const disabledCount = report.items.filter((item) => item.status === 'disabled').length
      const restartCount = report.items.filter((item) => item.status === 'restart').length
      const skippedCount = report.items.filter((item) => item.status === 'skipped').length
      const failedCount = report.items.filter((item) => FAILED_DISABLE_STATUSES.has(item.status)).length
      const unknownCount = report.items.filter((item) => item.status === 'unknown').length
      const unprocessedCount = report.items.filter((item) => item.status === 'unprocessed').length
      const title = running
        ? COPY.disableReportRunning
        : report.phase === 'interrupted'
          ? COPY.disableReportInterrupted
          : COPY.disableReportComplete

      return h(
        'section',
        { className: 'dshbu-report-panel dshbu-disable-report', 'aria-label': COPY.disableReportTitle },
        h(
          'div',
          { className: 'dshbu-report-head' },
          h('strong', null, title),
          running ? h(DisableBadge, { status: 'disabling' }) : null,
        ),
        h(
          'p',
          { className: 'dshbu-report-sub', role: running ? 'status' : undefined },
          running
            ? format(COPY.disableRunningSub, { count: report.items.length })
            : format(COPY.disableDoneSub, { count: report.items.length }),
        ),
        !running
          ? h(
              'div',
              { className: 'dshbu-report-summary', role: 'status', 'aria-live': 'polite' },
              h('span', null, format(COPY.disableDoneCount, { count: disabledCount })),
              h('span', null, format(COPY.disableRestartCount, { count: restartCount })),
              h('span', null, format(COPY.disableSkippedCount, { count: skippedCount })),
              h('span', null, format(COPY.disableFailedCount, { count: failedCount })),
              h('span', null, format(COPY.disableUnknownCount, { count: unknownCount })),
              h('span', null, format(COPY.disableUnprocessedCount, { count: unprocessedCount })),
            )
          : null,
        restartCount > 0
          ? h('div', { className: 'dshbu-notice dshbu-notice-warn' }, format(COPY.disableRestartNotice, { count: restartCount }))
          : null,
        report.phase === 'interrupted'
          ? h(
              'div',
              { className: 'dshbu-notice dshbu-notice-error', role: 'alert' },
              COPY.disableInterruptedNotice,
              report.stopReason ? h('div', { className: 'dshbu-notice-detail' }, report.stopReason) : null,
            )
          : null,
        report.refreshError
          ? h(
              'div',
              { className: 'dshbu-notice dshbu-notice-warn', role: 'status' },
              format(COPY.disableRefreshFailed, { reason: report.refreshError }),
            )
          : null,
        h(
          'div',
          { className: 'dshbu-report' },
          report.items.map((item) =>
            h(
              'div',
              { className: 'dshbu-report-item', key: item.name },
              h(
                'div',
                { className: 'dshbu-report-main' },
                h(PluginName, { plugin: item }),
                item.version ? h('span', { className: 'dshbu-incompat-version' }, `v${item.version}`) : null,
              ),
              h(DisableBadge, { status: item.status }),
              item.detail ? h('div', { className: 'dshbu-detail' }, item.detail) : null,
            ),
          ),
        ),
      )
    }

    function VersionLine({ from, to }) {
      return h(
        'span',
        { className: 'dshbu-version' },
        h('span', null, from),
        h('span', { className: 'dshbu-arrow', 'aria-hidden': 'true' }, '→'),
        h('span', { className: 'dshbu-target' }, to),
      )
    }

    function GroupSelectCheckbox({ checked, indeterminate = false, disabled = false, label, name, onChange }) {
      const ref = React.useRef ? React.useRef(null) : null
      React.useEffect(() => {
        if (ref?.current) ref.current.indeterminate = Boolean(indeterminate && !checked)
      }, [checked, indeterminate])
      return h('input', {
        ref,
        type: 'checkbox',
        className: 'dshbu-check',
        name,
        checked,
        disabled,
        'aria-label': label,
        onChange: (event) => onChange(event.target.checked),
      })
    }

    function CustomGroupTags({ names, label = MANAGE_COPY.custom.candidateGroups }) {
      const unique = Array.from(new Set(Array.isArray(names) ? names.filter(Boolean) : []))
      if (unique.length === 0) return null
      return h(
        'span',
        { className: 'dshbo-custom-tags', 'aria-label': format(label, { groups: unique.join('、') }), title: format(label, { groups: unique.join('、') }) },
        unique.map((name) => h('span', { className: 'dshbo-group-tag', key: name }, name)),
      )
    }

    function GroupSectionHeader({
      section,
      bundles,
      selectableNames = null,
      selected,
      busy,
      ready,
      onToggleFold,
      collapsed,
      foldable = true,
      onToggleSelect,
      action,
      actionCount,
      onAction,
      actions = [],
      onEdit,
      onMembers,
      onDelete,
    }) {
      const selectable = Array.isArray(selectableNames)
        ? selectableNames
        : bundles.filter((bundle) => bundleEligibility(bundle).selectable).map((bundle) => bundle.name)
      const selectedCount = selectable.filter((name) => selected.has(name)).length
      const allSelected = selectable.length > 0 && selectedCount === selectable.length
      const partiallySelected = selectedCount > 0 && !allSelected
      const custom = section.custom
      const groupDisplayName = custom ? section.group.name : MANAGE_COPY.groups[section.id]
      const id = section.id
      const titleId = `dshbo-group-title-${id}`
      const selectionDisabled = !ready || busy || selectable.length === 0
      const selectionLabel = format(allSelected ? MANAGE_COPY.custom.unselectGroup : MANAGE_COPY.custom.selectGroup, {})
      return h(
        'div',
        { className: `dshbo-group-head${custom ? ' dshbo-custom-group-head' : ''}` },
        h(
          'div',
          { className: 'dshbo-group-heading' },
          foldable
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshbo-fold-toggle',
                  'aria-expanded': !collapsed,
                  'aria-controls': `dshbo-group-body-${id}`,
                  'aria-label': format(collapsed ? MANAGE_COPY.custom.unfold : MANAGE_COPY.custom.fold, { name: groupDisplayName }),
                  title: format(collapsed ? MANAGE_COPY.custom.unfold : MANAGE_COPY.custom.fold, { name: groupDisplayName }),
                  disabled: !ready || busy,
                  onClick: onToggleFold,
                },
                h('span', { 'aria-hidden': 'true' }, collapsed ? '▸' : '▾'),
                h('span', null, collapsed ? MANAGE_COPY.custom.unfoldShort : MANAGE_COPY.custom.foldShort),
              )
            : null,
          h(
            'label',
            {
              className: `dshbo-group-select${selectionDisabled ? ' dshbo-disabled' : ''}`,
              title: selectionLabel,
            },
            h(GroupSelectCheckbox, {
              checked: allSelected,
              indeterminate: partiallySelected,
              disabled: selectionDisabled,
              label: selectionLabel,
              name: `dshbo-group-select-${id}`,
              onChange: onToggleSelect,
            }),
            h('span', { 'aria-hidden': 'true' }, selectionLabel),
          ),
          h(
            'h3',
            { className: `dshbo-group-title${custom ? ' dshbo-custom-group-title' : ''}`, id: titleId },
            custom ? section.group.name : MANAGE_COPY.groups[section.id],
            custom ? h('span', { className: 'dshbu-badge dshbu-badge-info' }, MANAGE_COPY.custom.suggestionGroup) : null,
            h('span', { className: 'dshbo-group-count' }, bundles.length),
            selectedCount > 0 && selectedCount < selectable.length
              ? h('span', { className: 'dshbo-group-picked' }, format(MANAGE_COPY.custom.groupPicked, { selected: selectedCount, total: selectable.length }))
              : null,
          ),
          custom && section.group.description
            ? h('span', { className: 'dshbo-custom-group-desc', title: section.group.description }, section.group.description)
            : null,
        ),
        h(
          'div',
          { className: 'dshbo-group-actions' },
          custom
            ? [
                ['edit', MANAGE_COPY.custom.edit, onEdit],
                ['members', MANAGE_COPY.custom.manageMembers, onMembers],
                ['deleteGroup', MANAGE_COPY.custom.deleteGroup, onDelete],
              ].map(([key, label, handler]) =>
                h(
                  'button',
                  {
                    type: 'button',
                    key,
                    className: 'dshbu-btn dshbo-group-action',
                    disabled: !ready || busy,
                    onClick: handler,
                  },
                  label,
                ),
              )
            : null,
          action
            ? h(
                'button',
                {
                  type: 'button',
                  className: `dshbu-btn${action === 'delete' ? ' dshbo-danger' : action === 'enable' ? ' dshbu-primary' : ''} dshbo-group-action`,
                  disabled: !ready || busy || actionCount === 0,
                  onClick: onAction,
                },
                action === 'update'
                  ? format(COPY.updateSelected, { count: actionCount })
                  : action === 'enable'
                    ? format(MANAGE_COPY.custom.enableGroup, { count: actionCount })
                    : action === 'disable'
                      ? format(MANAGE_COPY.custom.disableGroup, { count: actionCount })
                      : format(MANAGE_COPY.custom.deleteGroupSelected, { count: actionCount }),
              )
            : null,
          ...(Array.isArray(actions) ? actions : []).map((entry) =>
            h(
              'button',
              {
                type: 'button',
                key: entry.action,
                className: `dshbu-btn${entry.action === 'delete' ? ' dshbo-danger' : entry.action === 'enable' ? ' dshbu-primary' : ''} dshbo-group-action`,
                disabled: !ready || busy || entry.count === 0,
                title: entry.count === 0 ? entry.emptyText : undefined,
                onClick: entry.onClick,
              },
              format(entry.label, { count: entry.count }),
            ),
          ),
        ),
      )
    }

    function BatchUpdateView({ engine, active = true, canEnter = true, repairPanel = null }) {
      const state = useEngine(engine)
      const customGroups = Array.isArray(state.customGroups) ? state.customGroups : []
      const scan = state.scan
      const checking = scan.phase === 'checking'
      const running = state.batch?.phase === 'running'
      const disabling = state.disable?.phase === 'running'
      const busy = checking || running || disabling
      const total = state.candidates.length
      const selectedCount = state.selected.size
      const allSelected = total > 0 && selectedCount === total
      const canSelect = scan.phase === 'done' && !running && !disabling && total > 0
      const canRescan = !checking && !running && !disabling
      const mode = state.mode
      const checkMode = state.checkMode
      const manualCheck = checkMode === 'manual'
      const autoEnableCompatible = state.autoEnableCompatible === true
      const autoEnableMatched =
        autoEnableCompatible && scan.phase === 'done'
          ? ((state.incompatible && state.incompatible.disabled) || []).filter(
              (item) => item.autoEnableEligible !== false && state.selected.has(item.name),
            ).length
          : 0
      const modeHint =
        mode === 'sequential'
          ? COPY.modeSequentialHint
          : format(COPY.modeParallelHint, { limit: state.parallelLimit })
      const checkModeHint = manualCheck ? COPY.checkModeManualHint : COPY.checkModeOnEnterHint
      const checkedAtText =
        (scan.phase === 'done' || scan.phase === 'error') && !checking
          ? formatCheckedAt(scan.checkedAt)
          : ''
      const neverChecked = manualCheck && scan.phase === 'idle'

      function changeMode(nextMode) {
          if (engine.setMode(nextMode)) rememberMode(nextMode, activePluginStorage)
      }

        function changeCheckMode(nextCheckMode) {
          if (engine.setCheckMode(nextCheckMode)) rememberCheckMode(nextCheckMode, activePluginStorage)
        }

        function changeAutoEnableCompatible(enabled) {
          if (engine.setAutoEnableCompatible(enabled)) {
            rememberAutoEnableCompatible(enabled, activePluginStorage)
          }
        }

        // Enter is keyed to the tab becoming active, not to transient busy state.
        // The lock gate previously made canEnter flip true again after a completed
        // scan and automatically started another scan on every completion.
        React.useEffect(() => {
          if (active) void engine.enterPage()
        }, [engine, active])

      let statusLine = null
      if (checking) {
        statusLine = h(
          'div',
          { className: 'dshbu-status', role: 'status', 'aria-live': 'polite' },
          h('span', { className: 'dshbu-spinner', 'aria-hidden': 'true' }),
          h(
            'span',
            null,
            scan.total > 0
              ? format(COPY.checking, {
                  done: Math.min(scan.done + 1, scan.total),
                  total: scan.total,
                  name: pluginDisplayText(
                    { name: scan.current, display: scan.currentDisplay },
                    scan.current,
                  ),
                })
              : COPY.fetching,
          ),
        )
      } else if (scan.phase === 'done') {
        statusLine = h(
          'div',
          { className: 'dshbu-status', role: 'status', 'aria-live': 'polite' },
          h('span', null, total > 0 ? format(COPY.selectedOf, { selected: selectedCount, total }) : COPY.allCurrent),
        )
      } else if (neverChecked) {
        statusLine = h(
          'div',
          { className: 'dshbu-status', role: 'status', 'aria-live': 'polite' },
          h('span', null, format('{title} {hint}', { title: COPY.notChecked, hint: COPY.notCheckedHint })),
        )
      }

      const reminderGroups = customGroupReminders(customGroups, state.candidates).filter((entry) => entry.count > 0)
      const updateGroupSections = customGroups
        .map((group) => {
          const entries = group.members
            .map((name) => state.candidates.find((candidate) => candidate.name === name))
            .filter(Boolean)
          return { id: `custom:${group.id}`, custom: true, group, candidates: entries }
        })
        .filter((section) => section.candidates.length > 0)
      const memberNames = new Set(customGroups.flatMap((group) => group.members))
      const ungroupedCandidates = state.candidates.filter((candidate) => !memberNames.has(candidate.name))

      function renderUpdateCandidate(candidate, key) {
        const checked = state.selected.has(candidate.name)
        const groupNames = customGroupNamesFor(customGroups, candidate.name)
        return h(
          'label',
          {
            key,
            className: `dshbu-item${checked ? '' : ' dshbu-item-off'}${busy ? ' dshbu-item-frozen' : ''}`,
          },
          h('input', {
            type: 'checkbox',
            className: 'dshbu-check',
            checked,
            disabled: !canSelect,
            'aria-label': `${COPY.selectPlugin}: ${accessiblePluginName(candidate)}`,
            onChange: (event) => engine.toggle(candidate.name, event.target.checked),
          }),
          h(
            'span',
            { className: 'dshbu-pkg' },
            h(PluginName, { plugin: candidate }),
            h(VersionLine, { from: candidate.current, to: candidate.target }),
            h(CustomGroupTags, { names: groupNames }),
          ),
          h(
            'span',
            {
              className: 'dshbu-registry',
              title: candidate.registry || COPY.defaultRegistry,
            },
            shortRegistry(candidate.registry),
          ),
        )
      }

      const reminderPanel =
        scan.phase === 'done' && reminderGroups.length > 0
          ? h(
              'div',
              { className: 'dshbo-reminders', role: 'status' },
              h('strong', null, MANAGE_COPY.custom.reminderTitle),
              reminderGroups.map((entry) =>
                h(
                  'span',
                  { className: 'dshbo-reminder-chip', key: entry.id },
                  `${entry.name} · ${format(MANAGE_COPY.custom.reminderCount, { count: entry.count })}`,
                ),
              ),
              manualCheck ? h('small', null, MANAGE_COPY.custom.reminderStale) : null,
            )
          : null

      const candidates = total > 0
        ? h(
            React.Fragment,
            null,
            reminderPanel,
            updateGroupSections.map((section) => {
              const selectedInGroup = section.candidates.filter((candidate) => state.selected.has(candidate.name)).length
              return h(
                'section',
                { className: 'dshbo-custom-update-group', key: section.id, 'data-dshbo-custom-group': section.group.id },
                h(GroupSectionHeader, {
                  section,
                  bundles: section.candidates,
                  selectableNames: section.candidates.map((candidate) => candidate.name),
                  selected: state.selected,
                  busy: !canSelect,
                  ready: scan.phase === 'done',
                  collapsed: false,
                  foldable: false,
                  onToggleSelect: (value) => engine.selectScope(section.id, value),
                  action: 'update',
                  actionCount: selectedInGroup,
                  onAction: () => void engine.startBatch(section.id),
                  onEdit: () => {},
                  onMembers: () => {},
                  onDelete: () => {},
                }),
                h(
                  'div',
                  { className: 'dshbu-list', role: 'group', 'aria-label': section.group.name },
                  section.candidates.map((candidate) => renderUpdateCandidate(candidate, `${section.id}:${candidate.name}`)),
                ),
              )
            }),
            ungroupedCandidates.length > 0
              ? h(
                  React.Fragment,
                  null,
                  h('div', { className: 'dshbu-section-title' }, COPY.candidatesTitle),
                  h(
                    'div',
                    { className: 'dshbu-list', role: 'group', 'aria-label': COPY.candidatesTitle },
                    ungroupedCandidates.map((candidate) => renderUpdateCandidate(candidate, candidate.name)),
                  ),
                )
              : null,
          )
        : scan.phase === 'done' && scan.failures.length === 0
          ? h(
              'div',
              { className: 'dshbu-empty' },
              h('strong', null, COPY.noCandidatesTitle),
              COPY.noCandidatesBody,
            )
          : reminderPanel

      const diagnosticCount = scan.skipped.length + scan.failures.length
      const diagnostics = scan.phase === 'done' && diagnosticCount > 0
        ? h(
            'details',
            { className: 'dshbu-details' },
            h('summary', null, format(COPY.diagnostics, { count: diagnosticCount })),
            scan.failures.length > 0
              ? h(
                  'div',
                  { className: 'dshbu-diag-group' },
                  h('div', { className: 'dshbu-diag-title' }, COPY.queryFailed),
                  scan.failures.map((failure) =>
                    h(
                      'div',
                      { className: 'dshbu-diag-row', key: `failure:${failure.name}` },
                      h(PluginName, { plugin: failure }),
                      h('span', null, failure.reason),
                    ),
                  ),
                )
              : null,
            scan.skipped.length > 0
              ? h(
                  'div',
                  { className: 'dshbu-diag-group' },
                  h('div', { className: 'dshbu-diag-title' }, COPY.skipped),
                  scan.skipped.map((entry) =>
                    h(
                      'div',
                      { className: 'dshbu-diag-row', key: `skip:${entry.name}` },
                      h(PluginName, { plugin: entry }),
                      h('span', null, entry.reason),
                    ),
                  ),
                )
              : null,
          )
        : null

      let report = null
      if (state.batch) {
        const batch = state.batch
        const batchRunning = batch.phase === 'running'
        const updatedCount = batch.items.filter((item) => item.status === 'updated').length
        const restartCount = batch.items.filter(
          (item) => item.status === 'restart' || item.autoEnableStatus === 'restart',
        ).length
        const failedCount = batch.items.filter((item) => FAILED_STATUSES.has(item.status)).length
        const unknownCount = batch.items.filter((item) => item.status === 'unknown').length
        const autoEnableSuccessCount = batch.items.filter(
          (item) => item.autoEnableStatus === 'done' || item.autoEnableStatus === 'unchanged',
        ).length
        const autoEnableIssueCount = batch.items.filter((item) =>
          ['failed', 'overridden', 'cancelled', 'unknown'].includes(item.autoEnableStatus),
        ).length
        const pendingCount = batch.items.filter((item) => item.status === 'pending').length
        const activeCount = batch.items.filter((item) => item.status === 'updating').length
        const endedCount = batch.items.length - pendingCount - activeCount
        const batchModeLabel =
          batch.mode === 'sequential' ? COPY.modeSequential : COPY.modeParallel
        const reportTitle = batchRunning
          ? batch.mode === 'parallel'
            ? format(COPY.reportRunningParallel, {
                done: endedCount,
                total: batch.items.length,
                active: activeCount,
              })
            : format(COPY.reportRunning, {
                current: Math.min(batch.currentIndex + 1, batch.items.length),
                total: batch.items.length,
              })
          : batch.phase === 'interrupted'
            ? COPY.reportInterrupted
            : COPY.reportComplete

        report = h(
          'section',
          { className: 'dshbu-report-panel', 'aria-label': COPY.reportTitle },
          h(
            'div',
            { className: 'dshbu-report-head' },
            h('strong', null, reportTitle),
            batchRunning ? h(Badge, { status: 'updating', short: true }) : null,
          ),
          h(
            'p',
            { className: 'dshbu-report-sub', role: batchRunning ? 'status' : undefined },
            batchRunning
              ? format(COPY.runningHint, { mode: batchModeLabel })
              : format(COPY.reportDoneSub, { count: batch.items.length }),
          ),
          !batchRunning
            ? h(
                'div',
                { className: 'dshbu-report-summary', role: 'status', 'aria-live': 'polite' },
                h('span', null, format(COPY.successCount, { count: updatedCount })),
                h('span', null, format(COPY.restartCount, { count: restartCount })),
                h('span', null, format(COPY.failedCount, { count: failedCount })),
                h('span', null, format(COPY.unknownCount, { count: unknownCount })),
                h('span', null, format(COPY.pendingCount, { count: pendingCount })),
                autoEnableSuccessCount > 0
                  ? h('span', null, format(COPY.autoEnableSuccessCount, { count: autoEnableSuccessCount }))
                  : null,
                autoEnableIssueCount > 0
                  ? h('span', null, format(COPY.autoEnableIssueCount, { count: autoEnableIssueCount }))
                  : null,
              )
            : null,
          restartCount > 0
            ? h('div', { className: 'dshbu-notice dshbu-notice-warn' }, format(COPY.restartNotice, { count: restartCount }))
            : null,
          !batchRunning && autoEnableIssueCount > 0
            ? h(
                'div',
                { className: 'dshbu-notice dshbu-notice-warn', role: 'alert' },
                format(COPY.autoEnableIssueNotice, { count: autoEnableIssueCount }),
              )
            : null,
          batch.phase === 'interrupted'
            ? h(
                'div',
                { className: 'dshbu-notice dshbu-notice-error', role: 'alert' },
                batch.mode === 'parallel'
                  ? COPY.interruptedNoticeParallel
                  : COPY.interruptedNoticeSequential,
              )
            : null,
          h(
            'div',
            { className: 'dshbu-report' },
            batch.items.map((item) =>
              h(
                'div',
                { className: 'dshbu-report-item', key: item.name },
                h(
                  'div',
                  { className: 'dshbu-report-main' },
                  h(PluginName, { plugin: item }),
                  h(VersionLine, { from: item.from, to: item.to }),
                  h(CustomGroupTags, {
                    names: item.customGroupNames,
                    label: MANAGE_COPY.custom.candidateGroups,
                  }),
                ),
                h(
                  'div',
                  { className: 'dshbu-report-badges' },
                  h(Badge, { status: item.status, short: true }),
                  item.autoEnableStatus
                    ? h(
                        'div',
                        { className: 'dshbu-auto-enable-result' },
                        h(AutoEnableBadge, { status: item.autoEnableStatus }),
                        item.autoEnableStatus !== 'pending' && item.autoEnableDetail
                          ? h('span', { className: 'dshbu-auto-enable-detail' }, item.autoEnableDetail)
                          : null,
                      )
                    : null,
                ),
                item.detail ? h('div', { className: 'dshbu-detail' }, item.detail) : null,
              ),
            ),
          ),
        )
      }

      const incompatible = state.incompatible || { active: [], protected: [], disabled: [] }
      const activeIncompatible = incompatible.active
      const protectedIncompatible = incompatible.protected
      const disabledIncompatible = incompatible.disabled
      let compatibilityTone = 'neutral'
      let compatibilitySummary = COPY.incompatibleCheck
      if (scan.phase === 'error') {
        compatibilityTone = 'warn'
        compatibilitySummary = COPY.incompatibleUnknown
      } else if (scan.phase === 'done') {
        if (activeIncompatible.length > 0) {
          compatibilityTone = 'warn'
          compatibilitySummary = format(COPY.incompatibleFound, { count: activeIncompatible.length })
        } else if (protectedIncompatible.length > 0) {
          compatibilityTone = 'warn'
          compatibilitySummary = format(COPY.incompatibleFoundProtected, { count: protectedIncompatible.length })
        } else {
          compatibilityTone = 'ok'
          compatibilitySummary = COPY.incompatibleClear
        }
      }

      const incompatibilityCard = h(
        'section',
        {
          className: `dshbu-incompat dshbu-incompat-${compatibilityTone}`,
          'data-dshbo-guide': 'update-compat',
          'aria-label': COPY.incompatibleTitle,
          'aria-busy': checking || disabling ? 'true' : undefined,
        },
        h(
          'div',
          { className: 'dshbu-incompat-head' },
          h(
            'div',
            { className: 'dshbu-incompat-copy' },
            h('h3', { className: 'dshbu-incompat-title' }, COPY.incompatibleTitle),
            h('p', { className: 'dshbu-incompat-desc' }, compatibilitySummary),
            scan.phase === 'done' && activeIncompatible.length > 0 && protectedIncompatible.length > 0
              ? h(
                  'p',
                  { className: 'dshbu-incompat-desc' },
                  format(COPY.incompatibleFoundProtected, { count: protectedIncompatible.length }),
                )
              : null,
          ),
          scan.phase === 'done' || disabling
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'dshbu-btn dshbu-primary',
                  'data-dshbo-guide': 'update-compat-run',
                  disabled: busy || activeIncompatible.length === 0,
                  onClick: () => void engine.disableIncompatible(),
                },
                disabling
                  ? COPY.disablingIncompatible
                  : format(COPY.disableIncompatible, { count: activeIncompatible.length }),
              )
            : null,
        ),
        disabling
          ? h(
              'div',
              { className: 'dshbu-incompat-progress', role: 'status', 'aria-live': 'polite' },
              h('span', { className: 'dshbu-spinner', 'aria-hidden': 'true' }),
              state.disable?.currentIndex >= 0
                ? format(COPY.incompatibleProgress, {
                    current: Math.min(state.disable.currentIndex + 1, state.disable.items.length),
                    total: state.disable.items.length,
                    name: pluginDisplayText(state.disable.items[state.disable.currentIndex], ''),
                  })
                : COPY.disablingIncompatible,
            )
          : null,
        activeIncompatible.length > 0 || protectedIncompatible.length > 0
          ? h(
              'div',
              { className: 'dshbu-incompat-list' },
              activeIncompatible.map((item) =>
                h(CompatibilityItem, {
                  key: `active:${item.name}`,
                  item,
                  tone: 'warn',
                  label: COPY.incompatibleNeedDisable,
                  detailed: true,
                }),
              ),
              protectedIncompatible.map((item) =>
                h(CompatibilityItem, {
                  key: `protected:${item.name}`,
                  item,
                  tone: 'warn',
                  label: COPY.incompatibleProtected,
                  detailed: true,
                }),
              ),
            )
          : null,
        disabledIncompatible.length > 0
          ? h(
              'details',
              { className: 'dshbu-incompat-more' },
              h(
                'summary',
                null,
                format(COPY.incompatibleDisabled, { count: disabledIncompatible.length }),
              ),
              h(
                'div',
                { className: 'dshbu-incompat-more-list' },
                disabledIncompatible.map((item) =>
                  h(
                    'span',
                    { className: 'dshbu-incompat-chip', key: item.name },
                    h(PluginName, { plugin: item }),
                    item.version ? h('span', null, `v${item.version}`) : null,
                    h('span', null, COPY.incompatibleAlreadyDisabled),
                  ),
                ),
              ),
            )
          : null,
      )

      return h(
        'div',
        { className: 'dshbo-pane', 'data-dsh-batch-operations': 'update', 'data-dshbo-guide': 'update-pane' },
        h(
          'div',
          { className: 'dshbu-mode', 'data-dshbo-guide': 'update-mode' },
          h('span', { className: 'dshbu-mode-label' }, COPY.modeLabel),
          h(
            'div',
            {
              className: 'dshbu-mode-options',
              role: 'radiogroup',
              'aria-label': COPY.modeLabel,
            },
            [
              ['parallel', COPY.modeParallel],
              ['sequential', COPY.modeSequential],
            ].map(([value, label]) =>
              h(
                'label',
                {
                  key: value,
                  className: `dshbu-mode-option${running || disabling ? ' dshbu-mode-option-frozen' : ''}`,
                },
                h('input', {
                  type: 'radio',
                  name: 'dshbu-update-mode',
                  value,
                  'aria-label': label,
                  checked: mode === value,
                  disabled: running || disabling,
                  onChange: (event) => {
                    if (event.target.checked) changeMode(value)
                  },
                }),
                h('span', null, label),
              ),
            ),
          ),
        ),
        h('p', { className: 'dshbu-hint dshbu-mode-hint' }, modeHint),
        h(
          'div',
          { className: 'dshbu-mode dshbu-check-mode', 'data-dshbo-guide': 'update-check-mode' },
          h('span', { className: 'dshbu-mode-label' }, COPY.checkModeLabel),
          h(
            'div',
            {
              className: 'dshbu-mode-options',
              role: 'radiogroup',
              'aria-label': COPY.checkModeLabel,
            },
            [
              ['on-enter', COPY.checkModeOnEnter],
              ['manual', COPY.checkModeManual],
            ].map(([value, label]) =>
              h(
                'label',
                {
                  key: value,
                  className: `dshbu-mode-option${running || disabling ? ' dshbu-mode-option-frozen' : ''}`,
                },
                h('input', {
                  type: 'radio',
                  name: 'dshbu-check-mode',
                  value,
                  'aria-label': label,
                  checked: checkMode === value,
                  disabled: running || disabling,
                  onChange: (event) => {
                    if (event.target.checked) changeCheckMode(value)
                  },
                }),
                h('span', null, label),
              ),
            ),
          ),
        ),
        h('p', { className: 'dshbu-hint dshbu-mode-hint' }, checkModeHint),
        h(
          'div',
          { className: 'dshbu-mode dshbu-auto-enable', 'data-dshbo-guide': 'update-auto-enable' },
          h(
            'label',
            {
              className: `dshbu-mode-option${running || disabling ? ' dshbu-mode-option-frozen' : ''}`,
            },
            h('input', {
              type: 'checkbox',
              name: 'dshbu-auto-enable',
              checked: autoEnableCompatible,
              disabled: running || disabling,
              'aria-label': COPY.autoEnableLabel,
              onChange: (event) => changeAutoEnableCompatible(event.target.checked),
            }),
            h('span', { className: 'dshbu-mode-label' }, COPY.autoEnableLabel),
          ),
        ),
        h(
          'p',
          { className: 'dshbu-hint dshbu-mode-hint' },
          COPY.autoEnableHint,
          autoEnableMatched > 0
            ? ` ${format(COPY.autoEnableMatched, { count: autoEnableMatched })}`
            : '',
        ),
        checkedAtText
          ? h(
              'p',
              { className: 'dshbu-hint dshbu-check-meta' },
              format(COPY.lastChecked, { time: checkedAtText }),
              manualCheck ? ` ${COPY.retainedStale}` : '',
            )
          : null,
        state.persistError
          ? h('div', { className: 'dshbu-notice dshbu-notice-warn', role: 'status' }, state.persistError)
          : null,
        h(
          'div',
          { className: 'dshbu-toolbar', 'data-dshbo-guide': 'update-toolbar' },
          h(
            'button',
            {
              type: 'button',
              className: 'dshbu-btn',
              'data-dshbo-guide': 'update-check',
              disabled: !canSelect || allSelected,
              onClick: () => engine.selectAll(),
            },
            COPY.selectAll,
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshbu-btn',
              disabled: !canSelect || selectedCount === 0,
              onClick: () => engine.selectNone(),
            },
            COPY.selectNone,
          ),
          h('span', { className: 'dshbu-spacer' }),
          h(
            'button',
            {
              type: 'button',
              className: 'dshbu-btn',
              disabled: !canRescan,
              onClick: () => void engine.scan(),
            },
            checking ? COPY.checkingButton : neverChecked ? COPY.checkNow : COPY.recheck,
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'dshbu-btn dshbu-primary',
              'data-dshbo-guide': 'update-run',
              disabled: busy || selectedCount === 0,
              title: selectedCount === 0 ? COPY.pickOne : undefined,
              onClick: () => void engine.startBatch(),
            },
            running ? COPY.updatingButton : format(COPY.updateSelected, { count: selectedCount }),
          ),
        ),
        statusLine,
        scan.phase === 'error'
          ? h(
              'div',
              { className: 'dshbu-notice dshbu-notice-error', role: 'alert' },
              h('strong', null, COPY.checkFailed),
              scan.error,
            )
          : null,
        scan.phase === 'done' && scan.failures.length > 0
          ? h(
              'div',
              { className: 'dshbu-notice dshbu-notice-warn', role: 'status' },
              format(COPY.partialWarning, { count: scan.failures.length }),
            )
          : null,
        incompatibilityCard,
        repairPanel,
        state.disable ? h(DisableReport, { report: state.disable }) : null,
        candidates,
        report,
        diagnostics,
      )
    }

    function managementStatusLabel(action, status) {
      if (status === 'done') {
        const key = action === 'enable' ? 'doneEnable' : action === 'disable' ? 'doneDisable' : 'doneDelete'
        return MANAGE_COPY.status[key]
      }
      return MANAGE_COPY.status[status] || status
    }

    function managementTone(status) {
      if (status === 'done') return 'ok'
      if (status === 'restart') return 'warn'
      if (status === 'pending' || status === 'skipped' || status === 'unprocessed' || status === 'unchanged') return ''
      if (status === 'working') return 'info'
      return 'err'
    }

    function DeleteDialog({ engine, dialog, skippedCount }) {
      const cancelRef = React.useRef ? React.useRef(null) : null
      const dialogRef = React.useRef ? React.useRef(null) : null
      const checking = dialog.phase === 'checking'
      React.useEffect(() => {
        if (!checking && cancelRef?.current?.focus) cancelRef.current.focus()
      }, [dialog.phase, checking])

      function onKeyDown(event) {
        if (event.key === 'Escape') {
          if (!checking) {
            event.preventDefault()
            engine.cancelDelete()
          }
          return
        }
        if (event.key !== 'Tab' || !dialogRef?.current?.querySelectorAll) return
        const nodes = Array.from(dialogRef.current.querySelectorAll('button:not(:disabled), [href], input:not(:disabled)'))
        if (nodes.length === 0) return
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }

      return h(
        'div',
        {
          className: 'dshbo-dialog-overlay',
          onKeyDown,
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && !checking) engine.cancelDelete()
          },
        },
        h(
          'div',
          {
            className: 'dshbo-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'dshbo-delete-title',
            'aria-describedby': 'dshbo-delete-warning',
            ref: dialogRef,
          },
          h('h3', { id: 'dshbo-delete-title' }, MANAGE_COPY.deleteTitle),
          h('p', null, format(MANAGE_COPY.deleteDesc, { count: dialog.targets.length })),
          h('div', { id: 'dshbo-delete-warning', className: 'dshbo-dialog-warning' }, MANAGE_COPY.deleteWarning),
          skippedCount > 0
            ? h('p', null, format(MANAGE_COPY.deleteSkipped, { count: skippedCount }))
            : null,
          dialog.phase === 'stale' && dialog.message
            ? h('div', { className: 'dshbo-dialog-warning', role: 'status' }, dialog.message)
            : null,
          dialog.phase === 'error' && dialog.error
            ? h('div', { className: 'dshbo-dialog-error', role: 'alert' }, dialog.error)
            : null,
          h(
            'ul',
            { className: 'dshbo-dialog-list', 'aria-label': MANAGE_COPY.deleteTitle },
            dialog.targets.map((target) =>
              h(
                'li',
                { key: target.name },
                h(PluginName, { plugin: target }),
                h('span', { className: 'dshbu-incompat-version' }, target.version ? `v${target.version}` : COPY.unknownVersion),
              ),
            ),
          ),
          h(
            'div',
            { className: 'dshbo-dialog-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dshbu-btn',
                ref: cancelRef,
                disabled: checking,
                onClick: () => engine.cancelDelete(),
              },
              MANAGE_COPY.cancel,
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dshbu-btn dshbo-danger',
                disabled: checking,
                onClick: () => void engine.confirmDelete(),
              },
              checking
                ? MANAGE_COPY.checkingDelete
                : dialog.phase === 'stale'
                  ? MANAGE_COPY.recheckDelete
                  : format(MANAGE_COPY.confirmDelete, { count: dialog.targets.length }),
            ),
          ),
          h('p', { className: 'dshbu-hint', style: { margin: '9px 0 0', textAlign: 'right' } }, MANAGE_COPY.escHint),
        ),
      )
    }

    function ManagementReport({ report }) {
      if (!report) return null
      const action = report.action
      const actionLabel = (report.single ? MANAGE_COPY.singleActions : MANAGE_COPY.actions)[action] || action
      const running = report.phase === 'running'
      const counts = {
        done: 0,
        unchanged: 0,
        restart: 0,
        failed: 0,
        unknown: 0,
        unprocessed: 0,
        skipped: 0,
      }
      let finished = 0
      for (const item of report.items) {
        if (item.status === 'done') counts.done += 1
        else if (item.status === 'unchanged') counts.unchanged += 1
        else if (item.status === 'restart') counts.restart += 1
        else if (['failed', 'cancelled', 'overridden'].includes(item.status)) counts.failed += 1
        else if (item.status === 'unknown') counts.unknown += 1
        else if (item.status === 'unprocessed') counts.unprocessed += 1
        else if (item.status === 'skipped') counts.skipped += 1
        if (item.status !== 'pending' && item.status !== 'working') finished += 1
      }
      const title = running
        ? format(MANAGE_COPY.reportRunning, { action: actionLabel, done: finished, total: report.items.length })
        : report.phase === 'interrupted'
          ? format(MANAGE_COPY.reportInterrupted, { action: actionLabel })
          : report.phase === 'cancelled'
            ? format(MANAGE_COPY.reportCancelled, { action: actionLabel })
            : format(MANAGE_COPY.reportComplete, { action: actionLabel })
      const summary = [
        ['done', 'doneCount'],
        ['unchanged', 'unchangedCount'],
        ['restart', 'restartCount'],
        ['failed', 'failedCount'],
        ['unknown', 'unknownCount'],
        ['unprocessed', 'unprocessedCount'],
        ['skipped', 'skippedCount'],
      ].filter(([key]) => counts[key] > 0)

      return h(
        'div',
        {
          className: `dshbu-report-panel${report.phase === 'cancelled' ? ' dshbo-report-cancelled' : ''}`,
          'aria-label': report.single ? MANAGE_COPY.singleReportTitle : MANAGE_COPY.reportTitle,
        },
        h(
          'div',
          { className: 'dshbu-report-head' },
          h('strong', null, title),
          running ? h('span', { className: 'dshbu-spinner', 'aria-hidden': 'true' }) : null,
        ),
        h(
          'p',
          { className: 'dshbu-report-sub', role: running ? 'status' : undefined },
          report.single ? MANAGE_COPY.singleSub : format(MANAGE_COPY.reportSub, { count: report.items.length }),
        ),
        summary.length > 0
          ? h(
              'div',
              { className: 'dshbu-report-summary', role: 'status', 'aria-live': 'polite' },
              summary.map(([key, copyKey]) =>
                h('span', { key }, format(MANAGE_COPY[copyKey], { count: counts[key] })),
              ),
            )
          : null,
        counts.restart > 0
          ? h('div', { className: 'dshbu-notice dshbu-notice-warn' }, format(MANAGE_COPY.restartNotice, { count: counts.restart }))
          : null,
        report.phase === 'interrupted'
          ? h(
              'div',
              { className: 'dshbu-notice dshbu-notice-error', role: 'alert' },
              h('strong', null, MANAGE_COPY.unknownNotice),
              report.stopReason ? h('div', { className: 'dshbu-notice-detail' }, format(MANAGE_COPY.stopReason, { reason: report.stopReason })) : null,
            )
          : report.phase === 'cancelled' && report.stopReason
            ? h('div', { className: 'dshbu-notice dshbu-notice-warn', role: 'status' }, report.stopReason)
            : null,
        report.refreshError
          ? h('div', { className: 'dshbu-notice dshbu-notice-warn', role: 'status' }, format(MANAGE_COPY.refreshFailed, { reason: report.refreshError }))
          : null,
        h(
          'div',
          { className: 'dshbu-report' },
          report.items.map((item) => {
            const label = managementStatusLabel(action, item.status)
            return h(
              'div',
              { className: 'dshbu-report-item', key: item.name },
              h(
                'div',
                { className: 'dshbu-report-main' },
                h(PluginName, { plugin: item }),
                item.version ? h('span', { className: 'dshbu-incompat-version' }, `v${item.version}`) : null,
              ),
              h('span', { className: `dshbu-badge${managementTone(item.status) ? ` dshbu-badge-${managementTone(item.status)}` : ''}` }, label),
              item.detail ? h('div', { className: 'dshbu-detail' }, item.detail) : null,
            )
          }),
        ),
      )
    }

    function LocalBundleDetail({ bundle, engine }) {
      const group = classifyManagedBundle(bundle)
      const rows = Array.isArray(bundle.rows) ? bundle.rows : []
      return h(
        'section',
        { className: 'dshbu-local-detail dshbo-pane', 'data-dsh-batch-operations': 'local-detail', 'aria-label': MANAGE_COPY.localDetail },
        h(
          'button',
          { type: 'button', className: 'dshbu-btn dshbo-back', onClick: () => engine.closeDetail() },
          `← ${MANAGE_COPY.backToList}`,
        ),
        h('div', { className: 'dshbo-detail-kicker' }, MANAGE_COPY.localDetail),
        h(
          'div',
          { className: 'dshbo-detail-head' },
          h(
            'div',
            { className: 'dshbo-detail-title' },
            h('h3', null, h(PluginName, { plugin: bundle })),
            h(
              'span',
              { className: `dshbu-badge${bundle.enabled ? ' dshbu-badge-ok' : ''}` },
              bundle.enabled ? MANAGE_COPY.enabled : MANAGE_COPY.disabled,
            ),
            h('span', { className: 'dshbu-badge dshbu-badge-info' }, MANAGE_COPY.groups[group]),
          ),
          h('p', { className: 'dshbo-detail-note' }, MANAGE_COPY.localDetailNote),
        ),
        h(
          'dl',
          { className: 'dshbo-detail-grid' },
          h('dt', null, MANAGE_COPY.detailVersion),
          h('dd', null, bundle.version ? `v${bundle.version}` : COPY.unknownVersion),
          h('dt', null, MANAGE_COPY.detailSource),
          h('dd', { className: 'dshbo-detail-source' }, bundle.source || (group === 'builtin' ? MANAGE_COPY.detailEmbedded : '—')),
          bundle.moduleName && bundle.moduleName !== bundle.name
            ? [h('dt', null, MANAGE_COPY.hiddenModule.split('{name}')[0].trim() || 'Module'), h('dd', null, bundle.moduleName)]
            : null,
          h('dt', null, MANAGE_COPY.detailDescription),
          h('dd', null, bundle.description || MANAGE_COPY.detailNoDescription),
        ),
        rows.length > 0
          ? h(
              'div',
              { className: 'dshbo-detail-modules' },
              h('h4', null, format(MANAGE_COPY.detailModules, { count: rows.length })),
              h(
                'div',
                { className: 'dshbo-detail-module-list' },
                rows.map((row, index) =>
                  h(
                    'div',
                    { className: 'dshbo-detail-module', key: row.rowId || `${row.moduleName}-${index}` },
                    h('code', null, row.moduleName || row.rowId || '—'),
                    typeof row.enabled === 'boolean'
                      ? h(
                          'span',
                          { className: `dshbu-badge${row.enabled ? ' dshbu-badge-ok' : ''}` },
                          row.enabled ? MANAGE_COPY.enabled : MANAGE_COPY.disabled,
                        )
                      : null,
                  ),
                ),
              ),
            )
          : null,
      )
    }

    function CustomGroupFormDialog({ engine, mode, group, onClose }) {
      const [name, setName] = React.useState(mode === 'edit' && group ? group.name : '')
      const [description, setDescription] = React.useState(mode === 'edit' && group ? group.description : '')
      const [error, setError] = React.useState(null)
      const busy = engine.isBusy()
      const editing = mode === 'edit' && group

      function submit(event) {
        event.preventDefault()
        if (busy) return
        const result = editing
          ? engine.updateCustomGroup(group.id, { name, description })
          : engine.createCustomGroup(name, description)
        if (!result.ok) {
          setError(format(MANAGE_COPY.custom.groupError, { reason: groupErrorReason(result.error) }))
          return
        }
        onClose()
      }

      return h(
        'div',
        {
          className: 'dshbo-dialog-overlay',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && !busy) onClose()
          },
        },
        h(
          'div',
          {
            className: 'dshbo-dialog dshbo-custom-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'dshbo-custom-form-title',
          },
          h(
            'form',
            { className: 'dshbo-custom-form', onSubmit: submit },
            h(
              'h3',
              { id: 'dshbo-custom-form-title' },
              editing ? MANAGE_COPY.custom.editTitle : MANAGE_COPY.custom.createTitle,
            ),
            h('p', null, MANAGE_COPY.custom.hint),
            h('label', { className: 'dshbo-field' }, h('span', null, MANAGE_COPY.custom.groupName), h('input', {
              className: 'dshbo-input',
              type: 'text',
              value: name,
              maxLength: 40,
              autoFocus: true,
              disabled: busy,
              placeholder: MANAGE_COPY.custom.namePlaceholder,
              onChange: (event) => {
                setName(event.target.value)
                setError(null)
              },
            })),
            h('label', { className: 'dshbo-field' }, h('span', null, MANAGE_COPY.custom.groupDescription), h('textarea', {
              className: 'dshbo-input dshbo-textarea',
              value: description,
              rows: 3,
              maxLength: 200,
              disabled: busy,
              placeholder: MANAGE_COPY.custom.descriptionPlaceholder,
              onChange: (event) => {
                setDescription(event.target.value)
                setError(null)
              },
            })),
            h('p', { className: 'dshbo-reference' }, MANAGE_COPY.custom.rules),
            error ? h('div', { className: 'dshbo-dialog-error', role: 'alert' }, error) : null,
            h(
              'div',
              { className: 'dshbo-dialog-actions' },
              h('button', { type: 'button', className: 'dshbu-btn', disabled: busy, onClick: onClose }, MANAGE_COPY.cancel),
              h(
                'button',
                { type: 'submit', className: 'dshbu-btn dshbu-primary', disabled: busy },
                editing ? MANAGE_COPY.custom.save : MANAGE_COPY.custom.create,
              ),
            ),
          ),
        ),
      )
    }

    function CustomGroupMembersDialog({ engine, group, customGroups, onClose }) {
      const [filter, setFilter] = React.useState('')
      const [error, setError] = React.useState(null)
      const busy = engine.isBusy()
      const candidates = engine.eligibleCommunityMembers()
      const eligibleNames = new Set(candidates.map((bundle) => bundle.name))
      const unavailable = group.members.filter((name) => !eligibleNames.has(name))
      const filtered = filter.trim() ? candidates.filter((bundle) => bundleMatchesQuery(bundle, filter)) : candidates
      const memberSet = new Set(group.members)

      function report(result) {
        setError(result.ok ? null : format(MANAGE_COPY.custom.groupError, { reason: groupErrorReason(result.error) }))
        return result.ok
      }

      function otherGroups(name) {
        return customGroups
          .filter((entry) => entry.id !== group.id && entry.members.includes(name))
          .map((entry) => entry.name)
      }

      return h(
        'div',
        {
          className: 'dshbo-dialog-overlay',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && !busy) onClose()
          },
        },
        h(
          'div',
          {
            className: 'dshbo-dialog dshbo-members-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'dshbo-members-title',
          },
          h('h3', { id: 'dshbo-members-title' }, format(MANAGE_COPY.custom.membersTitle, { name: group.name })),
          h('p', null, MANAGE_COPY.custom.membersHint),
          h('input', {
            className: 'dshbo-input dshbo-members-filter',
            type: 'search',
            'aria-label': MANAGE_COPY.custom.membersSearch,
            placeholder: MANAGE_COPY.custom.membersSearchPlaceholder,
            value: filter,
            disabled: busy,
            onChange: (event) => setFilter(event.target.value),
          }),
          error ? h('div', { className: 'dshbo-dialog-error', role: 'alert' }, error) : null,
          h(
            'div',
            { className: 'dshbo-member-list' },
            candidates.length === 0
              ? h('p', { className: 'dshbu-empty' }, MANAGE_COPY.custom.membersCommunityEmpty)
              : filtered.length === 0
                ? h('p', { className: 'dshbu-empty' }, MANAGE_COPY.custom.membersEmpty)
                : filtered.map((bundle) => {
                    const checked = memberSet.has(bundle.name)
                    const others = otherGroups(bundle.name)
                    return h(
                      'label',
                      { className: `dshbo-member-row${checked ? '' : ' dshbu-item-off'}`, key: bundle.name },
                      h('input', {
                        type: 'checkbox',
                        className: 'dshbu-check',
                        checked,
                        disabled: busy,
                        onChange: (event) => report(engine.setCustomGroupMember(group.id, bundle.name, event.target.checked)),
                      }),
                      h(
                        'span',
                        { className: 'dshbo-member-info' },
                        h(PluginName, { plugin: bundle }),
                        bundle.version ? h('small', null, `v${bundle.version}`) : null,
                        others.length > 0
                          ? h('small', { className: 'dshbo-member-other' }, format(MANAGE_COPY.custom.membersOtherGroups, { groups: others.join('、') }))
                          : null,
                      ),
                    )
                  }),
          ),
          unavailable.length > 0
            ? h(
                'details',
                { className: 'dshbo-unavailable-members' },
                h('summary', null, format(MANAGE_COPY.custom.membersUnavailable, { count: unavailable.length })),
                h('p', { className: 'dshbo-reference' }, MANAGE_COPY.custom.membersUnavailableHint),
                unavailable.map((name) =>
                  h(
                    'div',
                    { className: 'dshbo-unavailable-row', key: name },
                    h('code', null, name),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dshbu-btn dshbo-group-action',
                        disabled: busy,
                        onClick: () => report(engine.removeCustomGroupMember(group.id, name)),
                      },
                      MANAGE_COPY.custom.removeFromGroup,
                    ),
                  ),
                ),
              )
            : null,
          h(
            'div',
            { className: 'dshbo-dialog-actions' },
            h('button', { type: 'button', className: 'dshbu-btn dshbu-primary', disabled: busy, onClick: onClose }, MANAGE_COPY.custom.membersDone),
          ),
        ),
      )
    }

    function CustomGroupDeleteDialog({ engine, group, onClose }) {
      const [error, setError] = React.useState(null)
      const busy = engine.isBusy()

      function confirm() {
        const result = engine.deleteCustomGroup(group.id)
        if (!result.ok) {
          setError(format(MANAGE_COPY.custom.groupError, { reason: groupErrorReason(result.error) }))
          return
        }
        onClose()
      }

      return h(
        'div',
        {
          className: 'dshbo-dialog-overlay',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && !busy) onClose()
          },
        },
        h(
          'div',
          {
            className: 'dshbo-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'dshbo-delete-group-title',
          },
          h('h3', { id: 'dshbo-delete-group-title' }, format(MANAGE_COPY.custom.deleteTitle, { name: group.name })),
          h('p', { id: 'dshbo-delete-group-desc', className: 'dshbo-dialog-warning' }, MANAGE_COPY.custom.deleteDesc),
          error ? h('div', { className: 'dshbo-dialog-error', role: 'alert' }, error) : null,
          h(
            'div',
            { className: 'dshbo-dialog-actions' },
            h('button', { type: 'button', className: 'dshbu-btn', disabled: busy, onClick: onClose }, MANAGE_COPY.cancel),
            h(
              'button',
              { type: 'button', className: 'dshbu-btn dshbo-danger', disabled: busy, onClick: confirm },
              MANAGE_COPY.custom.confirmDeleteGroup,
            ),
          ),
        ),
      )
    }

    function BatchManagementView({ engine, active = true, canEnter = true, openPackage, previewView = null }) {
      const state = useEngine(engine)
      const [openSuggestions, setOpenSuggestions] = React.useState(false)
      const [activeIndex, setActiveIndex] = React.useState(-1)
      const [groupForm, setGroupForm] = React.useState(null)
      const [membersGroupId, setMembersGroupId] = React.useState(null)
      const [deleteGroupId, setDeleteGroupId] = React.useState(null)
      const ready = state.phase === 'ready'
      const loading = state.phase === 'loading'
      const busy = engine.isBusy()
      const effectiveView = isManageView(previewView) ? previewView : state.manageView
      const query = state.manageQueries?.[effectiveView] ?? state.query
      const visible = visibleBundlesForView(effectiveView, state.bundles, state.customGroups, query)
      const suggestions = suggestionsForView(effectiveView, state.customGroups, state.bundles, query, 8)
      const showSuggestions = openSuggestions && ready && !busy && suggestions.length > 0
      const selectedCount = state.selected.size
      const selectedNames = state.selected
      const visibleSelected = visible.filter((bundle) => state.selected.has(bundle.name)).length
      const hiddenSelected = Math.max(0, selectedCount - visibleSelected)
      const eligibleNames = {
        enable: new Set(engine.eligibleSelected('enable').map((bundle) => bundle.name)),
        disable: new Set(engine.eligibleSelected('disable').map((bundle) => bundle.name)),
        delete: new Set(engine.eligibleSelected('delete').map((bundle) => bundle.name)),
      }
      const actionCounts = {
        enable: eligibleNames.enable.size,
        disable: eligibleNames.disable.size,
        delete: eligibleNames.delete.size,
      }
      const selectableVisible = visible.filter((bundle) => bundleEligibility(bundle).selectable)
      const allVisibleSelected =
        selectableVisible.length > 0 && selectableVisible.every((bundle) => state.selected.has(bundle.name))
      const loadedText = typeof state.loadedAt === 'number' ? formatCheckedAt(state.loadedAt) : ''
      const operationRunning = state.report?.phase === 'running'
      const groupedSections = managedSectionsForView(effectiveView, state.bundles, state.customGroups, query)
      const detailBundle = state.detailName ? state.bundles.find((bundle) => bundle.name === state.detailName) : null
      const membersGroup = membersGroupId ? state.customGroups.find((group) => group.id === membersGroupId) : null
      const deleteGroup = deleteGroupId ? state.customGroups.find((group) => group.id === deleteGroupId) : null
      const editingGroup = groupForm?.groupId ? state.customGroups.find((group) => group.id === groupForm.groupId) : null

      React.useEffect(() => {
        if (active && canEnter) void engine.enterPage()
      }, [engine, active, canEnter])

      if (detailBundle) return h(LocalBundleDetail, { bundle: detailBundle, engine })

      function openBundle(bundle) {
        if (busy || !ready) return
        if (detailDestination(bundle, typeof openPackage === 'function') === 'native') {
          try {
            openPackage(bundle.name)
            return
          } catch {
            /* fall back to the read-only local details */
          }
        }
        engine.openDetail(bundle.name)
      }

      function suggestionValue(suggestion) {
        return suggestion && typeof suggestion === 'object' ? suggestion.value : suggestion
      }

      function chooseSuggestion(suggestion) {
        engine.setQuery(suggestionValue(suggestion))
        setOpenSuggestions(false)
        setActiveIndex(-1)
      }

      function onSearchKeyDown(event) {
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          if (suggestions.length) {
            setOpenSuggestions(true)
            setActiveIndex((index) => (index + 1) % suggestions.length)
          }
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          if (suggestions.length) {
            setOpenSuggestions(true)
            setActiveIndex((index) => (index <= 0 ? suggestions.length - 1 : index - 1))
          }
        } else if (event.key === 'Enter') {
          if (showSuggestions && suggestions.length) {
            event.preventDefault()
            chooseSuggestion(suggestions[activeIndex >= 0 ? activeIndex : 0])
          }
        } else if (event.key === 'Escape') {
          setOpenSuggestions(false)
          setActiveIndex(-1)
        }
      }

      const viewSwitch = h(
        'div',
        {
          className: 'dshbo-view-switch',
          role: 'group',
          'aria-label': MANAGE_COPY.viewLabel,
          'data-dshbo-guide': 'manage-view-switch',
        },
        h('span', { className: 'dshbu-mode-label' }, MANAGE_COPY.viewLabel),
        h(
          'div',
          { className: 'dshbo-view-options' },
          [
            ['list', MANAGE_COPY.viewList],
            ['groups', MANAGE_COPY.viewGroups],
          ].map(([view, label]) =>
            h(
              'button',
              {
                type: 'button',
                key: view,
                className: `dshbo-view-button${effectiveView === view ? ' dshbo-view-button-active' : ''}`,
                'aria-pressed': effectiveView === view,
                onClick: () => engine.setManageView(view),
              },
              label,
            ),
          ),
        ),
        h('span', { className: 'dshbo-view-hint' }, effectiveView === 'groups' ? MANAGE_COPY.viewGroupsHint : MANAGE_COPY.viewListHint),
      )

      const search = h(
        'div',
        { className: 'dshbo-search-row', 'data-dshbo-guide': 'manage-search' },
        h(
          'div',
          { className: 'dshbo-combo' },
          h('input', {
            id: 'dshbo-search',
            className: 'dshbo-input',
            type: 'search',
            role: 'combobox',
            'aria-label': effectiveView === 'groups' ? MANAGE_COPY.groupSearchLabel : MANAGE_COPY.searchLabel,
            'aria-autocomplete': 'list',
            'aria-expanded': showSuggestions,
            'aria-controls': 'dshbo-suggestions',
            'aria-activedescendant': showSuggestions && activeIndex >= 0 ? `dshbo-suggestion-${activeIndex}` : undefined,
            autoComplete: 'off',
            spellCheck: false,
            placeholder: effectiveView === 'groups' ? MANAGE_COPY.groupPlaceholder : MANAGE_COPY.placeholder,
            value: query,
            disabled: busy,
            onChange: (event) => {
              engine.setQuery(event.target.value)
              setOpenSuggestions(true)
              setActiveIndex(-1)
            },
            onFocus: () => setOpenSuggestions(true),
            onBlur: () => setOpenSuggestions(false),
            onKeyDown: onSearchKeyDown,
          }),
          showSuggestions
            ? h(
                'ul',
                {
                  id: 'dshbo-suggestions',
                  role: 'listbox',
                  className: 'dshbo-suggestions',
                  'aria-label': effectiveView === 'groups' ? MANAGE_COPY.groupSuggestions : MANAGE_COPY.suggestions,
                },
                suggestions.map((suggestion, index) => {
                  const value = suggestionValue(suggestion)
                  const isGroup = suggestion && suggestion.kind === 'group'
                  const plugin =
                    !isGroup && state.bundles.find((bundle) => bundle.name === value) || { name: value }
                  return h(
                    'li',
                    {
                      id: `dshbo-suggestion-${index}`,
                      key: `${isGroup ? 'group' : 'plugin'}:${value}`,
                      role: 'option',
                      'aria-selected': index === activeIndex,
                      className: `dshbo-suggestion${index === activeIndex ? ' dshbo-suggestion-active' : ''}`,
                      onMouseDown: (event) => {
                        event.preventDefault()
                        chooseSuggestion(suggestion)
                      },
                      onMouseEnter: () => setActiveIndex(index),
                    },
                    isGroup
                      ? h(
                          'span',
                          { className: 'dshbo-suggestion-group' },
                          h('span', { className: 'dshbo-suggestion-kind' }, MANAGE_COPY.custom.suggestionGroup),
                          h('span', null, value),
                        )
                      : h(
                          'span',
                          { className: 'dshbo-suggestion-plugin' },
                          h(PluginName, { plugin, name: value }),
                        ),
                  )
                }),
              )
            : null,
        ),
        query
          ? h(
              'button',
              {
                type: 'button',
                className: 'dshbu-btn',
                disabled: busy,
                onClick: () => {
                  engine.setQuery('')
                  setOpenSuggestions(false)
                  setActiveIndex(-1)
                },
              },
              MANAGE_COPY.clearSearch,
            )
          : null,
        effectiveView === 'groups'
          ? h(
              'button',
              {
                type: 'button',
                className: 'dshbu-btn',
                disabled: busy || !ready,
                'data-dshbo-guide': 'manage-group-create',
                onClick: () => {
                  setOpenSuggestions(false)
                  setGroupForm({ mode: 'create' })
                },
              },
              MANAGE_COPY.custom.newGroup,
            )
          : null,
        h(
          'button',
          { type: 'button', className: 'dshbu-btn', disabled: busy || loading, onClick: () => void engine.refresh() },
          loading ? COPY.fetching : MANAGE_COPY.refresh,
        ),
      )

      const toolbar = h(
        'div',
        { className: 'dshbu-toolbar', 'data-dshbo-guide': 'manage-toolbar' },
        h(
          'button',
          {
            type: 'button',
            className: 'dshbu-btn',
            disabled: busy || !ready || selectableVisible.length === 0 || allVisibleSelected,
            onClick: () => engine.selectAllVisible(),
          },
          MANAGE_COPY.selectAllVisible,
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dshbu-btn',
            disabled: busy || !ready || selectedCount === 0,
            onClick: () => engine.selectNone(),
          },
          MANAGE_COPY.clearSelection,
        ),
        h('span', { className: 'dshbu-spacer' }),
        ...[
          ['enable', 'enableSelected', MANAGE_COPY.enableEmpty],
          ['disable', 'disableSelected', MANAGE_COPY.disableEmpty],
          ['delete', 'deleteSelected', MANAGE_COPY.deleteEmpty],
        ].map(([action, copyKey, emptyText]) =>
          h(
            'button',
            {
              type: 'button',
              key: action,
              className: `dshbu-btn${action === 'enable' ? ' dshbu-primary' : action === 'delete' ? ' dshbo-danger' : ''}`,
              'data-dshbo-guide': 'manage-actions',
              disabled: busy || !ready || actionCounts[action] === 0,
              title: actionCounts[action] === 0 ? emptyText : undefined,
              onClick: () => {
                if (action === 'delete') engine.requestDelete()
                else void engine.startAction(action)
              },
            },
            format(MANAGE_COPY[copyKey], { count: actionCounts[action] }),
          ),
        ),
      )

      const rows =
        ready && groupedSections.length > 0
          ? h(
              'div',
              { className: 'dshbo-groups', role: 'group', 'aria-label': MANAGE_COPY.allPlugins },
              groupedSections
                .map((section) => {
                  const sectionBundles = section.bundles
                  const selectableNames = sectionBundles
                    .filter((bundle) => bundleEligibility(bundle).selectable)
                    .map((bundle) => bundle.name)
                  const collapsed = engine.isGroupCollapsed(section.id)
                  const actionDefs = [
                    {
                      action: 'enable',
                      label: MANAGE_COPY.custom.enableGroup,
                      emptyText: MANAGE_COPY.enableEmpty,
                      count: sectionBundles.filter(
                        (bundle) => selectedNames.has(bundle.name) && bundleEligibility(bundle).canEnable,
                      ).length,
                      onClick: () => void engine.startAction('enable', section.id),
                    },
                    {
                      action: 'disable',
                      label: MANAGE_COPY.custom.disableGroup,
                      emptyText: MANAGE_COPY.disableEmpty,
                      count: sectionBundles.filter(
                        (bundle) => selectedNames.has(bundle.name) && bundleEligibility(bundle).canDisable,
                      ).length,
                      onClick: () => void engine.startAction('disable', section.id),
                    },
                    {
                      action: 'delete',
                      label: MANAGE_COPY.custom.deleteGroupSelected,
                      emptyText: MANAGE_COPY.deleteEmpty,
                      count: sectionBundles.filter(
                        (bundle) => selectedNames.has(bundle.name) && bundleEligibility(bundle).canDelete,
                      ).length,
                      onClick: () => engine.requestDelete(section.id),
                    },
                  ]
                  const actions = section.custom ? actionDefs : actionDefs.filter((entry) => entry.count > 0)
                  return h(
                    'section',
                    {
                      key: section.id,
                      className: `dshbo-group${section.custom ? ' dshbo-custom-group' : ''}`,
                      'data-dshbo-group': section.id,
                      'aria-labelledby': `dshbo-group-title-${section.id}`,
                    },
                    h(GroupSectionHeader, {
                      section,
                      bundles: sectionBundles,
                      selectableNames,
                      selected: state.selected,
                      busy,
                      ready,
                      collapsed,
                      onToggleFold: () => engine.toggleGroupFold(section.id),
                      onToggleSelect: (checked) => engine.selectGroup(section.id, checked),
                      actions,
                      onEdit: section.custom ? () => setGroupForm({ mode: 'edit', groupId: section.group.id }) : undefined,
                      onMembers: section.custom ? () => setMembersGroupId(section.group.id) : undefined,
                      onDelete: section.custom ? () => setDeleteGroupId(section.group.id) : undefined,
                    }),
                    h(
                      'div',
                      {
                        id: `dshbo-group-body-${section.id}`,
                        className: 'dshbu-list',
                        hidden: collapsed,
                      },
                      sectionBundles.length === 0
                        ? h(
                          'div',
                          { className: 'dshbu-empty dshbo-group-empty' },
                          section.custom
                            ? query
                              ? MANAGE_COPY.custom.groupEmptySearch
                              : MANAGE_COPY.custom.groupEmpty
                            : query
                              ? MANAGE_COPY.viewListEmptySearch
                              : MANAGE_COPY.viewListEmpty,
                          )
                        : sectionBundles.map((bundle) => {
                            const eligibility = bundleEligibility(bundle)
                            const selected = state.selected.has(bundle.name)
                            const notes = []
                            if (bundle.moduleName && bundle.moduleName !== bundle.name) {
                              notes.push(format(MANAGE_COPY.hiddenModule, { name: bundle.moduleName }))
                            }
                            if (eligibility.readOnly && bundle.readOnlyReason) {
                              notes.push(format(MANAGE_COPY.protectedReason, { reason: bundle.readOnlyReason }))
                            }
                            if (bundle.error != null) notes.push(format(MANAGE_COPY.broken, { reason: errorText(bundle.error) }))
                            const description = bundle.description.trim().replace(/\s+/g, ' ')
                            const toggleAction = bundle.enabled ? 'disable' : 'enable'
                            const canToggle = toggleAction === 'enable' ? eligibility.canEnable : eligibility.canDisable
                            const toggleDisabled = busy || !ready || !canToggle
                            const toggleTitle = busy
                              ? MANAGE_COPY.locked
                              : !ready
                                ? undefined
                                : !canToggle
                                  ? engine.skipDetail(toggleAction, bundle)
                                  : undefined
                            return h(
                              'div',
                              {
                                key: bundle.name,
                                className: `dshbo-plugin-card${selected ? '' : ' dshbu-item-off'}`,
                                'data-dshbo-plugin': bundle.name,
                              },
                              h(
                                'label',
                                {
                                  className: `dshbo-plugin-select${busy || !ready || !eligibility.selectable ? ' dshbo-plugin-select-disabled' : ''}`,
                                },
                                h('input', {
                                  type: 'checkbox',
                                  className: 'dshbu-check',
                                  checked: selected,
                                  disabled: busy || !ready || !eligibility.selectable,
                                  'aria-label': format(MANAGE_COPY.selectBundle, { name: accessiblePluginName(bundle) }),
                                  onChange: (event) => engine.toggle(bundle.name, event.target.checked),
                                }),
                                h(
                                  'span',
                                  { className: 'dshbo-plugin-body' },
                                  h(
                                    'span',
                                    { className: 'dshbo-plugin-top' },
                                    h(
                                      'span',
                                      { className: 'dshbu-pkg' },
                                      h(PluginName, { plugin: bundle }),
                                      h(
                                        'span',
                                        { className: 'dshbu-version' },
                                        bundle.version ? `v${bundle.version}` : COPY.unknownVersion,
                                      ),
                                    ),
                                    h(
                                      'span',
                                      { className: 'dshbo-badges' },
                                      h(
                                        'span',
                                        { className: `dshbu-badge${bundle.enabled ? ' dshbu-badge-ok' : ''}` },
                                        bundle.enabled ? MANAGE_COPY.enabled : MANAGE_COPY.disabled,
                                      ),
                                      eligibility.isSelf
                                        ? h('span', { className: 'dshbu-badge dshbu-badge-info' }, MANAGE_COPY.self)
                                        : null,
                                      eligibility.readOnly
                                        ? h(
                                            'span',
                                            { className: 'dshbu-badge dshbu-badge-warn', title: bundle.readOnlyReason || undefined },
                                            MANAGE_COPY.protected,
                                          )
                                        : null,
                                      eligibility.missing
                                        ? h('span', { className: 'dshbu-badge dshbu-badge-warn' }, MANAGE_COPY.missing)
                                        : null,
                                      eligibility.hasError
                                        ? h('span', { className: 'dshbu-badge dshbu-badge-err' }, COPY.queryFailed)
                                        : null,
                                    ),
                                  ),
                                  h(
                                    'span',
                                    { className: 'dshbo-plugin-desc' },
                                    description ? (description.length > 240 ? `${description.slice(0, 240)}…` : description) : MANAGE_COPY.detailNoDescription,
                                  ),
                                  notes.length > 0 ? h('span', { className: 'dshbo-bundle-note' }, notes.join(' · ')) : null,
                                  section.custom
                                    ? h(CustomGroupTags, {
                                        names: customGroupNamesFor(state.customGroups, bundle.name).filter(
                                          (name) => name !== section.group.name,
                                        ),
                                        label: MANAGE_COPY.custom.candidateGroups,
                                      })
                                    : null,
                                ),
                              ),
                              h(
                                'div',
                                { className: 'dshbo-plugin-actions' },
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: 'dshbo-plugin-action dshbo-plugin-details',
                                    disabled: busy || !ready,
                                    title: busy ? MANAGE_COPY.locked : undefined,
                                    'aria-label': format(MANAGE_COPY.openDetails, { name: accessiblePluginName(bundle) }),
                                    onClick: () => openBundle(bundle),
                                  },
                                  h('span', null, MANAGE_COPY.viewDetails),
                                  h('span', { className: 'dshbo-action-icon', 'aria-hidden': 'true' }, '→'),
                                ),
                                h(
                                  'button',
                                  {
                                    type: 'button',
                                    className: `dshbo-plugin-action dshbo-plugin-action-${toggleAction}`,
                                    disabled: toggleDisabled,
                                    title: toggleTitle,
                                    'aria-label': format(MANAGE_COPY.singleAria[toggleAction], { name: accessiblePluginName(bundle) }),
                                    onClick: () => {
                                      if (!toggleDisabled) void engine.startBundleToggle(bundle.name)
                                    },
                                  },
                                  MANAGE_COPY.singleActions[toggleAction],
                                ),
                              ),
                            )
                          }),
                    ),
                  )
                }),
            )
          : null

      let listBody = null
      if (loading) {
        listBody = h(
          'div',
          { className: 'dshbu-status', role: 'status', 'aria-live': 'polite' },
          h('span', { className: 'dshbu-spinner', 'aria-hidden': 'true' }),
          h('span', null, MANAGE_COPY.loading),
        )
      } else if (state.phase === 'error') {
        listBody = h(
          'div',
          { className: 'dshbu-notice dshbu-notice-error', role: 'alert' },
          h('strong', null, MANAGE_COPY.loadFailed),
          state.error,
        )
      } else if (ready && effectiveView === 'groups' && state.customGroups.length === 0) {
        listBody = h(
          'div',
          { className: 'dshbu-empty dshbo-custom-empty' },
          h('strong', null, MANAGE_COPY.noCustomGroups),
          MANAGE_COPY.noCustomGroupsBody,
        )
      } else if (ready && effectiveView === 'groups' && query && groupedSections.length === 0) {
        listBody = h(
          'div',
          { className: 'dshbu-empty dshbo-search-empty' },
          h('strong', null, MANAGE_COPY.noGroupMatches),
          MANAGE_COPY.noGroupMatchesBody,
        )
      } else if (ready && effectiveView === 'list' && state.bundles.length === 0) {
        listBody = h(
          'div',
          { className: 'dshbu-empty' },
          h('strong', null, MANAGE_COPY.noBundles),
          MANAGE_COPY.noBundlesBody,
        )
      } else if (ready && effectiveView === 'list' && visible.length === 0 && query) {
        listBody = h(
          'div',
          { className: 'dshbu-empty dshbo-search-empty' },
          h('strong', null, MANAGE_COPY.noMatches),
          MANAGE_COPY.noMatchesBody,
        )
      }

      const skippedDeleting = state.confirmDelete
        ? state.bundles.filter(
            (bundle) => state.selected.has(bundle.name) && !bundleEligibility(bundle).canDelete,
          ).length
        : 0

      return h(
        'div',
        { className: 'dshbo-mgmt dshbo-pane', 'data-dsh-batch-operations': 'manage', 'data-dshbo-guide': 'manage-pane' },
        viewSwitch,
        search,
        ready
          ? h(
              'div',
              { className: 'dshbo-mgmt-info' },
              h('span', null, format(MANAGE_COPY.selectedSummary, { selected: selectedCount, visible: visible.length, total: state.bundles.length })),
              effectiveView === 'groups'
                ? h('span', null, format(MANAGE_COPY.viewGroupCount, { count: state.customGroups.length }))
                : null,
              hiddenSelected > 0 ? h('span', null, format(MANAGE_COPY.hiddenSelected, { count: hiddenSelected })) : null,
              loadedText ? h('span', null, format(MANAGE_COPY.lastLoaded, { time: loadedText })) : null,
            )
          : null,
        busy && !loading
          ? h('div', { className: 'dshbu-notice dshbu-notice-info', role: 'status' }, MANAGE_COPY.locked)
          : null,
        toolbar,
        state.report && state.report.phase !== 'running' ? h(ManagementReport, { report: state.report }) : null,
        state.report?.phase === 'running' ? h(ManagementReport, { report: state.report }) : null,
        h(
          'div',
          {
            className: 'dshbo-manage-results',
            'data-dshbo-view': effectiveView,
            ...(effectiveView === 'groups'
              ? { 'data-dshbo-guide': 'manage-groups-list' }
              : { 'data-dshbo-guide': 'manage-groups' }),
          },
          listBody,
          rows,
        ),
        state.confirmDelete
          ? h(DeleteDialog, { engine, dialog: state.confirmDelete, skippedCount: skippedDeleting })
          : null,
        groupForm && (groupForm.mode === 'create' || editingGroup)
          ? h(CustomGroupFormDialog, {
              key: `${groupForm.mode}:${editingGroup?.id || 'new'}`,
              engine,
              mode: groupForm.mode,
              group: editingGroup,
              onClose: () => setGroupForm(null),
            })
          : null,
        membersGroup
          ? h(CustomGroupMembersDialog, {
              key: membersGroup.id,
              engine,
              group: membersGroup,
              customGroups: state.customGroups,
              onClose: () => setMembersGroupId(null),
            })
          : null,
        deleteGroup
          ? h(CustomGroupDeleteDialog, {
              key: deleteGroup.id,
              engine,
              group: deleteGroup,
              onClose: () => setDeleteGroupId(null),
            })
          : null,
      )
    }

    function BatchOperationsView({ updateEngine, managementEngine, initialTab, onTabChange, openPackage, extension = null, compatRepair = null, recycleBin = null, recycleBinIndicator = null }) {
      const hasWorkbench = typeof extension === 'function'
      const hasRecycleBin = typeof recycleBin === 'function'
      const [activeTab, setActiveTab] = React.useState(
        initialTab === 'manage' || (initialTab === 'trash' && hasRecycleBin) || (initialTab === 'workbench' && hasWorkbench) ? initialTab : 'update',
      )
      const [helpMode, setHelpMode] = React.useState(null)
      const [previewTab, setPreviewTab] = React.useState(null)
      const [previewManageView, setPreviewManageView] = React.useState(null)
      const [previewWorkbenchSection, setPreviewWorkbenchSection] = React.useState(null)
      const updateState = useEngine(updateEngine)
      const managementState = useEngine(managementEngine)
      const updateWorking =
        updateState.scan.phase === 'checking' ||
        updateState.batch?.phase === 'running' ||
        updateState.disable?.phase === 'running'
      const managementWorking =
        managementState.report?.phase === 'running' ||
        managementState.confirmDelete?.phase === 'checking'
      const tabs = [
        { id: 'update', label: SHELL_COPY.updates, working: updateWorking },
        { id: 'manage', label: SHELL_COPY.manage, working: managementWorking },
        ...(hasRecycleBin ? [{ id: 'trash', label: '插件回收站', working: false }] : []),
        ...(hasWorkbench ? [{ id: 'workbench', label: SHELL_COPY.workbench, working: false }] : []),
      ]
      const helpOpen = Boolean(helpMode)
      const requestedTab = helpMode === 'guides' && previewTab ? previewTab : activeTab
      const visibleTab = tabs.some((tab) => tab.id === requestedTab) ? requestedTab : 'update'

      function selectTab(id, focus = false) {
        if (helpOpen) return
        setActiveTab(id)
        onTabChange?.(id)
        if (focus) {
          try {
            globalThis.requestAnimationFrame?.(() => globalThis.document?.getElementById(`dshbo-tab-${id}`)?.focus())
          } catch {
            /* focus movement is optional */
          }
        }
      }

      function openHelp(mode) {
        setPreviewTab(null)
        setPreviewManageView(null)
        setPreviewWorkbenchSection(null)
        setHelpMode(mode)
      }

      function closeHelp() {
        setPreviewTab(null)
        setPreviewManageView(null)
        setPreviewWorkbenchSection(null)
        setHelpMode(null)
      }

      return h(
        'section',
        { className: 'dshbu-root dshbo-shell', 'data-dsh-batch-operations': 'root' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'dshbo-shell-content', inert: helpOpen ? true : undefined },
          h(
            'div',
            { className: 'dshbo-help-header' },
            h(
              'div',
              { className: 'dshbo-title-block', 'data-dshbo-guide': 'page-title' },
              h('h2', { className: 'dshbu-title' }, SHELL_COPY.title),
              h('p', { className: 'dshbu-subtitle' }, SHELL_COPY.subtitle),
            ),
            h(
              'div',
              { className: 'dshbo-help-launchers', role: 'group', 'aria-label': '帮助与操作指导' },
              h('button', { type: 'button', className: 'dshbu-btn', 'aria-haspopup': 'dialog', onClick: () => openHelp('manual') }, '用户手册'),
              h('button', { type: 'button', className: 'dshbu-btn', 'aria-haspopup': 'dialog', onClick: () => openHelp('guides') }, '操作指导'),
            ),
          ),
          h(
            'div',
            { className: 'dshbo-tabs', role: 'tablist', 'aria-label': SHELL_COPY.title },
            tabs.map((tab, index) =>
              h(
                'button',
                {
                  type: 'button',
                  key: tab.id,
                  id: `dshbo-tab-${tab.id}`,
                  role: 'tab',
                  className: 'dshbo-tab',
                  'aria-selected': visibleTab === tab.id,
                  'aria-controls': `dshbo-panel-${tab.id}`,
                  tabIndex: visibleTab === tab.id ? 0 : -1,
                  onClick: () => selectTab(tab.id),
                  onKeyDown: (event) => {
                    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                      event.preventDefault()
                      const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
                      selectTab(next.id, true)
                    } else if (event.key === 'Home') {
                      event.preventDefault()
                      selectTab(tabs[0].id, true)
                    } else if (event.key === 'End') {
                      event.preventDefault()
                      selectTab(tabs[tabs.length - 1].id, true)
                    }
                  },
                },
                tab.label,
                tab.working ? h('span', { className: 'dshbo-tab-dot', role: 'img', 'aria-label': SHELL_COPY.running, title: SHELL_COPY.running }) : null,
                tab.id === 'trash' && typeof recycleBinIndicator === 'function' ? h(recycleBinIndicator) : null,
              ),
            ),
          ),
          h(
            'div',
            {
              id: 'dshbo-panel-update',
              role: 'tabpanel',
              'aria-labelledby': 'dshbo-tab-update',
              hidden: visibleTab !== 'update',
            },
            h(BatchUpdateView, {
              engine: updateEngine,
              active: visibleTab === 'update',
              canEnter: !managementEngine.isBusy(),
              repairPanel: compatRepair ? h(compatRepair, { onShowWorkbench: () => selectTab('workbench') }) : null,
            }),
          ),
          h(
            'div',
            {
              id: 'dshbo-panel-manage',
              role: 'tabpanel',
              'aria-labelledby': 'dshbo-tab-manage',
              hidden: visibleTab !== 'manage',
            },
            h(BatchManagementView, {
              engine: managementEngine,
              // A guide may open the management preview without changing the user's
              // selected subpage. A read-only inventory load lets its targets appear.
              active: visibleTab === 'manage',
              canEnter: !updateWorking,
              openPackage,
              previewView: helpMode === 'guides' ? previewManageView : null,
            }),
          ),
          hasRecycleBin
            ? h(
                'div',
                {
                  id: 'dshbo-panel-trash',
                  role: 'tabpanel',
                  'aria-labelledby': 'dshbo-tab-trash',
                  hidden: visibleTab !== 'trash',
                },
                h(recycleBin, { active: visibleTab === 'trash' }),
              )
            : null,
          hasWorkbench
            ? h(
                'div',
                {
                  id: 'dshbo-panel-workbench',
                  role: 'tabpanel',
                  'aria-labelledby': 'dshbo-tab-workbench',
                  hidden: visibleTab !== 'workbench',
                },
                h(extension, {
                  onShowTab: selectTab,
                  guideSection: helpMode === 'guides' ? previewWorkbenchSection : null,
                }),
              )
            : null,
        ),
        h(HelpCenter, {
          mode: helpMode,
          onClose: closeHelp,
          onPreviewTab: setPreviewTab,
          onPreviewView: setPreviewManageView,
          previewTab,
          previewView: previewManageView,
          onPreviewWorkbench: setPreviewWorkbenchSection,
        }),
      )
    }

    const ReactPlugin = {
      inject: ['slots', 'remote', 'remote.pluginManager'],
      apply(ctx, hooks = {}) {
        let updateEngine = null
        let managementEngine = null
        const storage = hooks.storage || defaultLocalStorage()
        activePluginStorage = storage
        const groupStore = createCustomGroupStore({ storage, now: Date.now })
        updateEngine = createBatchEngine({
          manager: ctx.remote.pluginManager,
          mode: hooks.mode || readStoredMode(),
          checkMode: hooks.checkMode || readStoredCheckMode(),
          autoEnableCompatible:
            typeof hooks.autoEnableCompatible === 'boolean'
              ? hooks.autoEnableCompatible
              : readStoredAutoEnableCompatible(),
          initialSnapshot: hooks.initialSnapshot || readStoredSnapshot(),
          onPersist: hooks.persistSnapshot || writeStoredSnapshot,
          groupStore,
          selectUpdateVersion: hooks.selectUpdateVersion || null,
          getCustomGroupNames: (name) => groupStore.groupNamesFor(name),
          resolveScope: (scope) => {
            if (typeof scope !== 'string' || !scope.startsWith('custom:')) return []
            const group = groupStore.getGroup(scope.slice('custom:'.length))
            return group ? group.members : []
          },
          externallyBusy: () => Boolean(managementEngine?.isInternallyBusy()) || Boolean(hooks.externalBusy?.()),
        })
        managementEngine = createManagementEngine({
          manager: ctx.remote.pluginManager,
          now: Date.now,
          groupStore,
          groupStorage: storage,
          foldStorage: storage,
          removeBundle: hooks.removeBundle || null,
          externallyBusy: () => Boolean(updateEngine?.isInternallyBusy()) || Boolean(hooks.externalBusy?.()),
        })
        hooks.onReady?.({ updateEngine, managementEngine, groupStore, storage })
        const uiState = { tab: 'update' }
        function BaseOperationsPanel(props) {
          return h(BatchOperationsView, {
            updateEngine,
            managementEngine,
            initialTab: uiState.tab,
            onTabChange: (tab) => {
              uiState.tab = tab === 'manage' || tab === 'trash' || tab === 'workbench' ? tab : 'update'
            },
            openPackage: props?.openPackage,
            extension: hooks.extension || null,
            compatRepair: hooks.compatRepair || null,
            recycleBin: hooks.recycleBin || null,
            recycleBinIndicator: hooks.recycleBinIndicator || null,
          })
        }
        const BatchOperationsPanel = BaseOperationsPanel
        ctx.slots.inject('plugins.tab', () =>
          ctx.slots.register(
            {
              name: 'plugins.tab',
              id: 'dsh-batch-operations:tab',
              order: 20,
              label: SHELL_COPY.title,
            },
            BatchOperationsPanel,
          ),
        )
      },
      __testing: {
        createBatchEngine,
        createManagementEngine,
        bundleEligibility,
        normalizeManagedBundles,
        classifyManagedBundle,
        groupManagedBundles,
        isManageView,
        managedSectionsForView,
        visibleBundlesForView,
        suggestionsForView,
        nativeDetailEligible,
        detailDestination,
        NATIVE_HIDDEN_BUNDLES,
        NATIVE_DESKTOP_ONLY_BUNDLES,
        classifyChangeResult,
        BatchOperationsView,
        BatchManagementView,
        LocalBundleDetail,
        PluginName,
        pluginDisplayText,
        ManagementReport,
        DeleteDialog,
        updateCandidate,
        classifyUpdateResult,
        classifyAutoEnableResult,
        incompatibilityGroups,
        classifyDisableResult,
        BatchUpdateView,
        DisableReport,
        AutoEnableBadge,
        errorText,
        unwrapRemote,
        readStoredMode,
        rememberMode,
        MODE_STORAGE_KEY,
        readStoredCheckMode,
        rememberCheckMode,
        CHECK_MODE_STORAGE_KEY,
        readStoredAutoEnableCompatible,
        rememberAutoEnableCompatible,
        AUTO_ENABLE_STORAGE_KEY,
        DEFAULT_AUTO_ENABLE_COMPATIBLE,
        SNAPSHOT_STORAGE_KEY,
        normalizeSnapshot,
        readStoredSnapshot,
        writeStoredSnapshot,
        formatCheckedAt,
        createCustomGroupStore,
        createFoldStore,
        buildManagedSections,
        suggestManagedItems,
        customGroupNamesFor,
        customGroupReminders,
        CUSTOM_GROUPS_STORAGE_KEY,
        FOLDED_GROUPS_STORAGE_KEY,
        WORKBENCH_FOLDS_STORAGE_KEY,
        DEFAULT_COLLAPSED_WORKBENCH_FOLDS,
        MAX_CUSTOM_GROUPS,
        MAX_GROUP_MEMBERS,
        SELF,
        HelpCenter,
        HELP_CSS,
        MANUAL_DATA,
        GUIDES,
        guideById,
        firstVisibleGuideTarget,
        searchManual,
        manualExcerpt,
      },
    }
    return ReactPlugin
}

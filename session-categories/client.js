/**
 * Client half of Session categories.
 *
 * Adds a "Session categories" entry to the global sidebar and a management
 * page to the main panel. The page renders only through DSH slots and theme
 * tokens. All durable state and model access live in the Host half; this
 * module talks to the same-origin bridge it registers.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-session-categories',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'sessionCategories'
    const PANEL_ID = 'session-categories'
    const API_URL = '/session-categories/api'
    const PREF_VIEW = 'dsh.sessionCategories.view'
    const PREF_AI_MODE = 'dsh.sessionCategories.aiMode'

    const zh = {
      'panel.label': '会话分类',
      'title': '会话分类',
      'subtitle': '给工作区和单独的会话贴分类。手动指定，或让 AI 根据标题与提问自动整理。',
      'refresh': '刷新',
      'refreshing': '刷新中…',
      'stats': '已归类 {classified} / {total} 个会话',
      'categories': '分类',
      'allSessions': '全部会话',
      'unclassified': '未分类',
      'newCategory': '新建分类',
      'categoryNamePlaceholder': '分类名称',
      'save': '保存',
      'cancel': '取消',
      'rename': '重命名',
      'delete': '删除',
      'categoryAdded': '分类已新建。',
      'categoryRenamed': '已重命名为「{name}」。',
      'categoryDeleted': '已删除分类「{name}」。',
      'confirmDelete': '删除「{name}」？其中的归类会移到未分类。',
      'confirmDeleteYes': '删除分类',
      'loading': '正在读取分类…',
      'retry': '重试',
      'loadFailed': '无法读取分类数据：{message}',
      'pageCrash': '会话分类页面渲染失败：{message}',
      'bucketEmpty': '还没有工作区或会话归入这个分类。在下方为它们选择这个分类，或让 AI 自动整理。',
      'emptyWorkspace': '这个工作区还没有会话。工作区默认分类会用于以后新建的会话。',
      'allOverridden': '这里的会话都已单独归类，没有继承工作区默认分类的会话。',
      'noMatchingSessions': '这个工作区里没有符合当前筛选的会话。',
      'otherSessions': '其他会话',
      'noWorkspaces': '还没有注册工作区或会话。创建会话后，它们会出现在这里。',
      'viewCategories': '分类视图',
      'viewWorkspaces': '工作区视图',
      'workspaceDefault': '工作区默认',
      'unclassifiedOption': '未分类',
      'inheritOption': '继承 · {name}',
      'sessionAria': '{title} 的分类',
      'workspaceAria': '{title} 的工作区默认分类',
      'manualBadge': '手动',
      'aiBadge': 'AI',
      'manualTitle': '手动指定',
      'aiTitle': 'AI 归类',
      'aiTitleReason': 'AI 归类：{reason}',
      'countSessions': '{count} 个会话',
      'standaloneHeading': '单独指定分类的会话',
      'running': '正在运行',
      'aiPanelTitle': 'AI 自动整理',
      'aiWorkspaceDesc': '给每个工作区选一个分类，未单独设置的会话会自动继承。',
      'aiSessionDesc': '逐个会话判断分类，可细化从工作区继承的 AI 分类；不会覆盖任何手动分类。',
      'aiModeWorkspace': '按工作区',
      'aiModeSession': '按会话',
      'aiModeWorkspaceShort': '按工作区',
      'aiModeSessionShort': '按会话',
      'aiReassign': '重新整理已有 AI 结果',
      'aiReassignHint': '只更新 AI 自己的结果，不覆盖手动分类',
      'aiRun': 'AI 整理',
      'aiRunning': 'AI 正在分析…',
      'aiPrivacyWorkspace': '按工作区发送已有分类名称、工作区名称、文件夹名与会话标题；不读取提问节选、工具结果或文件内容。AI 不会覆盖任何手动分类。',
      'aiPrivacySession': '按会话发送已有分类名称、工作区名称、会话标题与首尾提问节选（原文前段，可能包含你粘贴的内容）；不读取助手回复、工具调用或文件内容。AI 不会覆盖任何手动分类。',
      'aiUnitWorkspaceOne': '个工作区',
      'aiUnitWorkspaceMany': '个工作区',
      'aiUnitSessionOne': '个会话',
      'aiUnitSessionMany': '个会话',
      'aiCategoryOne': '个分类',
      'aiCategoryMany': '个分类',
      'aiLastRun': '上次 AI 整理：{time} · {mode} · 归类 {assigned} {assignedUnit} · 新建 {created} {createdUnit}',
      'aiLastRunSkipped': ' · 未改动 {skipped} {skippedUnit}',
      'aiSuccess': 'AI 已归类 {assigned} {assignedUnit}。',
      'aiSuccessCreated': 'AI 已归类 {assigned} {assignedUnit}，并新建 {created} {createdUnit}。',
      'aiSkippedProtected': '另有 {count} {unit}属于手动分类或已有 AI 结果，按规则未改动。',
      'aiSkippedOther': '另有 {count} {unit}没有可用的归类结果，未作改动。',
      'errors.invalid_name': '分类名称不能为空，且最多 24 个字符。',
      'errors.duplicate_name': '已经有同名分类了，换一个名称试试。',
      'errors.too_many_categories': '分类数量已达上限。',
      'errors.category_not_found': '这个分类已不存在，请刷新后重试。',
      'errors.invalid_target': '目标无效，请刷新后重试。',
      'errors.invalid_request': '请求无效。',
      'errors.payload_too_large': '请求内容过大。',
      'errors.storage_error': '分类数据保存失败，请检查数据目录后重试。',
      'errors.ai_unavailable': 'AI 暂不可用：请确认已登录，并在设置里选择了默认模型。',
      'errors.ai_busy': '已有 AI 整理任务在运行，请稍候。',
      'errors.ai_empty': '没有可以整理的工作区或会话。',
      'errors.ai_manual_protected': '选中的目标都已有手动分类，AI 不会改写它们。',
      'errors.ai_ai_protected': '选中的目标都已有 AI 分类。如需重新整理，请勾选「重新整理已有 AI 结果」。',
      'errors.ai_nothing_to_do': '选中的目标都已受保护（手动分类，或未允许重新整理的 AI 结果），没有做改动。',
      'errors.ai_failed': 'AI 请求失败：{message}',
      'errors.ai_empty_response': 'AI 没有返回内容，请稍后重试。',
      'errors.ai_invalid_response': 'AI 返回的内容无法识别，没有修改任何分类。请重试。',
      'errors.ai_no_applicable': 'AI 的结果没有匹配到可修改的项目，没有做更改。',
      'errors.network': '无法连接到插件服务，请刷新页面后重试。',
      'errors.http': '请求失败（HTTP {status}）。',
      'errors.unknown': '出现未知错误。',
      'ui.tokens': 'AI 归类用量',
      'ui.subtitle': '按主题整理会话，手动归类或让 AI 自动整理都更顺手。',
      'ui.moved': '已调整「{name}」的上级分类。',
      'ui.assigned': '已将会话归入「{name}」。',
      'ui.cleared': '已将会话移到未分类。',
      'ui.totalTokens': '累计 Token',
      'ui.inputTokens': '输入',
      'ui.outputTokens': '输出',
      'ui.cacheRead': '缓存命中',
      'ui.cacheWrite': '缓存写入',
      'ui.reasoning': '推理',
      'ui.calls': '模型调用',
      'ui.noRuns': '还没有 AI 归类用量记录。第一次用 AI 归类后，这里会显示 token 消耗。',
      'ui.usageNote': '仅统计本插件归类请求；token 以模型返回的 usage 为准。',
      'ui.unreported': '{count} 次未返回用量',
      'ui.lastRuns': '最近用量',
      'ui.manualRun': '手动整理',
      'ui.autoRun': '自动整理',
      'ui.failedRun': '未完成',
      'ui.organized': '归类 {count} 条',
      'ui.newCategories': '新建 {count} 个分类',
      'ui.classifiedProgress': '归类进度',
      'ui.notClassified': '待归类',
      'ui.searchSessions': '筛选会话标题…',
      'ui.noMatch': '没有匹配的会话',
      'ui.searchCategories': '搜索分类…',
      'ui.assignTitle': '归类会话',
      'ui.assignHint': '选择一个分类，或直接新建分类并归入。',
      'ui.createAndAssign': '新建并归入',
      'ui.noCategoryMatch': '没有匹配的分类',
      'ui.renameTitle': '重命名分类',
      'ui.addTitle': '新建分类',
      'ui.reparentTitle': '改挂分类',
      'ui.reparentHint': '把「{name}」挂到另一个分类下。下方不会列出它自己及子分类。',
      'ui.reparent': '改挂',
      'ui.categoryParent': '挂到',
      'ui.newCategoryQuick': '新分类名称',
      'ui.aiDesc': '只整理未归类的会话；你手动归好的分类不会被改动。',
      'ui.aiReassignDesc': '重新整理会更新已有 AI 结果，仍不会改动手动分类。',
      'ui.aiButtonIdle': 'AI 整理未分类',
      'ui.aiButtonReassign': '重新整理 AI 结果',
      'ui.aiDone': 'AI 已归类 {assigned} 个会话，并新建 {created} 个分类。',
      'ui.aiDoneNoNew': 'AI 已归类 {assigned} 个会话。',
      'ui.aiPartial': '另有 {count} 个会话未改动。',
      'ui.missingTokens': '部分调用未返回用量',
      'ui.editCategory': '编辑分类',
      'ui.deleteHint': '删除后，直接归入它的会话会变为未分类；子分类会上移一层。',
      'ui.assignAria': '归类会话：{title}',
      'ui.dragHint': '拖动会话到分类标题上，即可快速归类',
      'ui.noSessions': '这里还没有会话',
      'ui.openSession': '打开会话',
      'ui.add': '添加',
    }

    const en = {
      'panel.label': 'Categories',
      'title': 'Session categories',
      'subtitle': 'Sort workspaces and individual conversations into categories. Do it yourself or let AI organize them from titles and prompts.',
      'refresh': 'Refresh',
      'refreshing': 'Refreshing…',
      'stats': '{classified} of {total} conversations categorized',
      'categories': 'Categories',
      'allSessions': 'All conversations',
      'unclassified': 'Uncategorized',
      'newCategory': 'New category',
      'categoryNamePlaceholder': 'Category name',
      'save': 'Save',
      'cancel': 'Cancel',
      'rename': 'Rename',
      'delete': 'Delete',
      'categoryAdded': 'Category created.',
      'categoryRenamed': 'Renamed to “{name}”.',
      'categoryDeleted': 'Deleted “{name}”.',
      'confirmDelete': 'Delete “{name}”? Its items will move to Uncategorized.',
      'confirmDeleteYes': 'Delete category',
      'loading': 'Loading categories…',
      'retry': 'Try again',
      'loadFailed': 'Could not load category data: {message}',
      'pageCrash': 'The Session categories page failed to render: {message}',
      'bucketEmpty': 'Nothing is filed here yet. Pick this category on a workspace or conversation below, or let AI organize them.',
      'emptyWorkspace': 'This workspace has no conversations yet. Its default category will apply to new conversations.',
      'allOverridden': 'Every conversation here has its own category, so none inherit the workspace default.',
      'noMatchingSessions': 'No conversations in this workspace match the current filter.',
      'otherSessions': 'Other conversations',
      'noWorkspaces': 'No workspaces or conversations are available yet. They will appear here once created.',
      'viewCategories': 'Category view',
      'viewWorkspaces': 'Workspace view',
      'workspaceDefault': 'Workspace default',
      'unclassifiedOption': 'Uncategorized',
      'inheritOption': 'Inherit · {name}',
      'sessionAria': 'Category for {title}',
      'workspaceAria': 'Default category for workspace {title}',
      'manualBadge': 'Manual',
      'aiBadge': 'AI',
      'manualTitle': 'Assigned manually',
      'aiTitle': 'Assigned by AI',
      'aiTitleReason': 'AI classification: {reason}',
      'countSessions': '{count} conversations',
      'standaloneHeading': 'Individually categorized conversations',
      'running': 'Running',
      'aiPanelTitle': 'Let AI organize',
      'aiWorkspaceDesc': 'Pick one category per workspace. Conversations without an individual setting inherit it.',
      'aiSessionDesc': 'Judge each conversation separately. AI can refine categories it set for a workspace, but never overrides a manual category.',
      'aiModeWorkspace': 'By workspace',
      'aiModeSession': 'By conversation',
      'aiModeWorkspaceShort': 'by workspace',
      'aiModeSessionShort': 'by conversation',
      'aiReassign': 'Reclassify existing AI results',
      'aiReassignHint': 'Updates only AI-owned results; never overwrites manual categories',
      'aiRun': 'Organize with AI',
      'aiRunning': 'AI is analyzing…',
      'aiPrivacyWorkspace': 'Workspace mode sends existing category names, workspace names, folder names and conversation titles to the current default model. It does not read prompt excerpts, tool results or file contents. AI never overrides manual categories.',
      'aiPrivacySession': 'Conversation mode sends existing category names, workspace names, conversation titles and excerpts from the first and last human prompts (verbatim prefixes that may contain text you pasted); assistant replies, tool calls, tool results and file contents are not sent. AI never overrides manual categories.',
      'aiUnitWorkspaceOne': 'workspace',
      'aiUnitWorkspaceMany': 'workspaces',
      'aiUnitSessionOne': 'conversation',
      'aiUnitSessionMany': 'conversations',
      'aiCategoryOne': 'new category',
      'aiCategoryMany': 'new categories',
      'aiLastRun': 'Last AI run: {time} · {mode} · categorized {assigned} {assignedUnit} · created {created} {createdUnit}',
      'aiLastRunSkipped': ' · {skipped} {skippedUnit} left unchanged',
      'aiSuccess': 'AI categorized {assigned} {assignedUnit}.',
      'aiSuccessCreated': 'AI categorized {assigned} {assignedUnit} and created {created} {createdUnit}.',
      'aiSkippedProtected': 'Skipped {count} {unit}: already categorized manually or by AI, left unchanged.',
      'aiSkippedOther': 'No usable classification was returned for {count} {unit}; left unchanged.',
      'errors.invalid_name': 'A category name cannot be empty and can have at most 24 characters.',
      'errors.duplicate_name': 'A category with this name already exists. Try another name.',
      'errors.too_many_categories': 'The category limit has been reached.',
      'errors.category_not_found': 'This category no longer exists. Refresh and try again.',
      'errors.invalid_target': 'The target is invalid. Refresh and try again.',
      'errors.invalid_request': 'The request was invalid.',
      'errors.payload_too_large': 'The request was too large.',
      'errors.storage_error': 'The category data could not be saved. Check the data directory and try again.',
      'errors.ai_unavailable': 'AI is unavailable: sign in and choose a default model in settings first.',
      'errors.ai_busy': 'An AI classification is already running. Please wait.',
      'errors.ai_empty': 'There are no workspaces or conversations to classify.',
      'errors.ai_manual_protected': 'Every selected target is already categorized manually. AI does not overwrite manual categories.',
      'errors.ai_ai_protected': 'Every selected target already has an AI category. Enable “Reclassify existing AI results” to update them.',
      'errors.ai_nothing_to_do': 'Every selected target is protected by a manual category or by an existing AI result you chose not to reassign. Nothing was changed.',
      'errors.ai_failed': 'The AI request failed: {message}',
      'errors.ai_empty_response': 'AI returned no text. Please try again later.',
      'errors.ai_invalid_response': 'AI returned a response that could not be understood, so no categories were changed. Please try again.',
      'errors.ai_no_applicable': 'AI suggestions did not match any editable item, so nothing was changed.',
      'errors.network': 'Could not reach the plugin service. Refresh the page and try again.',
      'errors.http': 'The request failed (HTTP {status}).',
      'errors.unknown': 'An unknown error occurred.',
      'ui.tokens': 'AI classification usage',
      'ui.subtitle': 'Organize conversations by topic. Manual filing and AI classification are both just one step away.',
      'ui.moved': 'Moved “{name}” to a new parent.',
      'ui.assigned': 'Filed the conversation under “{name}”.',
      'ui.cleared': 'Moved the conversation to Uncategorized.',
      'ui.totalTokens': 'Total tokens',
      'ui.inputTokens': 'Input',
      'ui.outputTokens': 'Output',
      'ui.cacheRead': 'Cache read',
      'ui.cacheWrite': 'Cache write',
      'ui.reasoning': 'Reasoning',
      'ui.calls': 'Model calls',
      'ui.noRuns': 'No AI classification usage yet. Token consumption will appear here after the first AI run.',
      'ui.usageNote': 'Only classification requests from this plugin are counted, using the usage reported by the model provider.',
      'ui.unreported': '{count} call(s) reported no usage',
      'ui.lastRuns': 'Recent usage',
      'ui.manualRun': 'Manual run',
      'ui.autoRun': 'Automatic run',
      'ui.failedRun': 'Incomplete',
      'ui.organized': 'Classified {count}',
      'ui.newCategories': '{count} new categories',
      'ui.classifiedProgress': 'Classification progress',
      'ui.notClassified': 'Uncategorized',
      'ui.searchSessions': 'Filter conversation titles…',
      'ui.noMatch': 'No matching conversations',
      'ui.searchCategories': 'Search categories…',
      'ui.assignTitle': 'Classify conversation',
      'ui.assignHint': 'Pick a category, or create one and file this conversation right away.',
      'ui.createAndAssign': 'Create and assign',
      'ui.noCategoryMatch': 'No matching categories',
      'ui.renameTitle': 'Rename category',
      'ui.addTitle': 'New category',
      'ui.reparentTitle': 'Move category',
      'ui.reparentHint': 'Place “{name}” under another category. It and its subcategories are excluded below.',
      'ui.reparent': 'Move',
      'ui.categoryParent': 'Parent',
      'ui.newCategoryQuick': 'New category name',
      'ui.aiDesc': 'Only uncategorized conversations are organized. Your manual categories are never changed.',
      'ui.aiReassignDesc': 'Reclassifying updates existing AI results and still never touches manual categories.',
      'ui.aiButtonIdle': 'Organize uncategorized with AI',
      'ui.aiButtonReassign': 'Reclassify AI results',
      'ui.aiDone': 'AI classified {assigned} conversation(s) and created {created} new category/categories.',
      'ui.aiDoneNoNew': 'AI classified {assigned} conversation(s).',
      'ui.aiPartial': '{count} conversation(s) were left unchanged.',
      'ui.missingTokens': 'Some calls did not report usage',
      'ui.editCategory': 'Edit category',
      'ui.deleteHint': 'Conversations directly in this category become uncategorized; subcategories move up one level.',
      'ui.assignAria': 'Classify conversation: {title}',
      'ui.dragHint': 'Tip: drag a conversation onto a category to classify it quickly',
      'ui.noSessions': 'No conversations here yet',
      'ui.openSession': 'Open conversation',
      'ui.add': 'Add',
    }

    const sidebarZh = {
      'sidebar.title': '对话分类',
      'sidebar.search': '搜索会话与分类',
      'sidebar.searchPlaceholder': '搜索会话或分类…',
      'sidebar.manage': '管理分类',
      'sidebar.autoOn': '自动整理新会话：开',
      'sidebar.autoOff': '自动整理新会话：关',
      'sidebar.aiRunning': 'AI 正在整理会话…',
      'sidebar.loading': '正在读取分类…',
      'sidebar.loadError': '读取分类失败：{message}',
      'sidebar.retry': '重试',
      'sidebar.empty': '还没有会话',
      'sidebar.emptyCategory': '暂无会话',
      'sidebar.emptySearch': '没有匹配的会话',
      'sidebar.organize': 'AI 整理未分类 · {count}',
      'sidebar.organizing': '正在整理…',
      'sidebar.move': '移动到其他分类',
      'sidebar.clear': '移到未分类',
      'sidebar.pin': '置顶会话',
      'sidebar.unpin': '取消置顶',
      'sidebar.pinned': '置顶',
      'sidebar.recent': '最近使用',
      'sidebar.quick': '置顶与最近使用',
      'sidebar.aiBadge': 'AI',
      'sidebar.manualBadge': '手',
      'sidebar.ruleBadge': '规则',
      'sidebar.aiTitle': 'AI 归类',
      'sidebar.aiTitleReason': 'AI 归类：{reason}',
      'sidebar.manualTitle': '手动归类',
      'sidebar.ruleTitle': '按来源规则自动归类',
      'sidebar.justNow': '刚刚',
      'sidebar.minutesAgo': '{n} 分钟前',
      'sidebar.hoursAgo': '{n} 小时前',
      'sidebar.daysAgo': '{n} 天前',
      'sidebar.crash': '分类侧栏渲染失败：{message}',
      'sidebar.expand': '展开侧栏查看分类',
      'sidebar.noCategories': '新会话结束后 AI 会自动建立分类；也可以到管理页预先建好分类，例如「Codex 接入」。',
      'sidebar.close': '关闭',
      'sidebar.inherit': '恢复继承工作区默认',
      'addWorkspace': '添加工作区',
      'addingWorkspace': '正在选择…',
      'workspaceAdded': '已添加工作区「{name}」。',
      'parentCategory': '父分类',
      'topLevelCategory': '作为一级分类',
      'errors.invalid_parent': '父分类必须存在，且不能指向自己或形成循环。',
    }
    const sidebarEn = {
      'sidebar.title': 'Conversations',
      'sidebar.search': 'Search conversations and categories',
      'sidebar.searchPlaceholder': 'Search conversations or categories…',
      'sidebar.manage': 'Manage categories',
      'sidebar.autoOn': 'Auto-organize new conversations: on',
      'sidebar.autoOff': 'Auto-organize new conversations: off',
      'sidebar.aiRunning': 'AI is organizing conversations…',
      'sidebar.loading': 'Loading categories…',
      'sidebar.loadError': 'Could not load categories: {message}',
      'sidebar.retry': 'Try again',
      'sidebar.empty': 'No conversations yet',
      'sidebar.emptyCategory': 'No conversations',
      'sidebar.emptySearch': 'No matching conversations',
      'sidebar.organize': 'Organize {count} uncategorized with AI',
      'sidebar.organizing': 'Organizing…',
      'sidebar.move': 'Move to another category',
      'sidebar.clear': 'Move to Uncategorized',
      'sidebar.pin': 'Pin conversation',
      'sidebar.unpin': 'Unpin conversation',
      'sidebar.pinned': 'Pinned',
      'sidebar.recent': 'Recent',
      'sidebar.quick': 'Pinned and recent',
      'sidebar.aiBadge': 'AI',
      'sidebar.manualBadge': 'M',
      'sidebar.ruleBadge': 'Rule',
      'sidebar.aiTitle': 'Grouped by AI',
      'sidebar.aiTitleReason': 'Grouped by AI: {reason}',
      'sidebar.manualTitle': 'Grouped manually',
      'sidebar.ruleTitle': 'Grouped by a source rule',
      'sidebar.justNow': 'just now',
      'sidebar.minutesAgo': '{n}m ago',
      'sidebar.hoursAgo': '{n}h ago',
      'sidebar.daysAgo': '{n}d ago',
      'sidebar.crash': 'The conversation sidebar failed to render: {message}',
      'sidebar.expand': 'Expand sidebar to view categories',
      'sidebar.noCategories': 'AI creates a category after a new conversation finishes a turn. You can also create the categories you want in advance on the management page, for example “Codex integration”.',
      'sidebar.close': 'Close',
      'sidebar.inherit': 'Follow workspace default',
      'addWorkspace': 'Add workspace',
      'addingWorkspace': 'Choosing…',
      'workspaceAdded': 'Added workspace “{name}”.',
      'parentCategory': 'Parent category',
      'topLevelCategory': 'Top-level category',
      'errors.invalid_parent': 'The parent category must exist and cannot point to itself or create a cycle.',
    }
    Object.assign(zh, sidebarZh)
    Object.assign(en, sidebarEn)

    // --------------------------------------------------------------- helpers

    function isObject(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    function messageOf(error) {
      if (error === undefined || error === null) return ''
      if (typeof error === 'string') return error
      if (typeof error.message === 'string' && error.message) return error.message
      return String(error)
    }

    function fill(template, params) {
      const values = params || {}
      return String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
      )
    }

    function pad2(value) {
      return value < 10 ? '0' + value : String(value)
    }

    function formatTime(stamp) {
      if (typeof stamp !== 'number' || !Number.isFinite(stamp) || stamp <= 0) return ''
      const date = new Date(stamp)
      if (Number.isNaN(date.getTime())) return ''
      const current = new Date()
      const datePart =
        date.getFullYear() === current.getFullYear()
          ? pad2(date.getMonth() + 1) + '-' + pad2(date.getDate())
          : date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate())
      return datePart + ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes())
    }

    function readPref(key, fallback, allowed) {
      try {
        const value = window.localStorage.getItem(key)
        if (allowed.indexOf(value) !== -1) return value
      } catch {
        // Storage can be unavailable in privacy modes; preferences are optional.
      }
      return fallback
    }

    function writePref(key, value) {
      try {
        window.localStorage.setItem(key, value)
      } catch {
        // Ignore quota or disabled storage.
      }
    }

    /** Focus a control after React has committed the next render. */
    function focusLater(target) {
      const run = () => {
        try {
          const node = typeof target === 'function' ? target() : target
          if (node && typeof node.focus === 'function') node.focus()
        } catch {
          // Focus management is best-effort; it must never affect saving.
        }
      }
      try {
        if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run)
        else setTimeout(run, 0)
      } catch {
        // Ignore environments without timers.
      }
    }

    class ApiError extends Error {
      constructor(code, message, status) {
        super(message || code)
        this.name = 'ApiError'
        this.code = code || 'unknown'
        this.status = status || 0
      }
    }

    async function apiRequest(method, payload) {
      let response
      try {
        const options = {
          method,
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        }
        if (payload !== undefined) {
          options.headers['Content-Type'] = 'application/json'
          options.body = JSON.stringify(payload)
        }
        response = await fetch(API_URL, options)
      } catch {
        throw new ApiError('network', '', 0)
      }
      let body = null
      try {
        body = await response.json()
      } catch {
        body = null
      }
      if (!response.ok || !body || body.ok !== true) {
        const failure = body && body.error
        throw new ApiError(
          failure && typeof failure.code === 'string' ? failure.code : response.status === 404 ? 'network' : 'http',
          failure && typeof failure.message === 'string' ? failure.message : '',
          response.status,
        )
      }
      return body
    }

    function errorText(translate, error) {
      const code = error && typeof error.code === 'string' ? error.code : 'unknown'
      let template = translate('errors.' + code)
      if (typeof template !== 'string' || template === 'errors.' + code) template = translate('errors.unknown')
      return fill(template, {
        message: messageOf(error) || translate('errors.unknown'),
        status: error && error.status ? error.status : '',
      })
    }

    function validAssignment(assignment, categoryMeta) {
      if (!isObject(assignment) || typeof assignment.categoryId !== 'string') return null
      return categoryMeta.has(assignment.categoryId) ? assignment : null
    }

    // ------------------------------------------------------------- icon glyphs

    function Glyph(props) {
      const size = props.size || 16
      const paths = {
        plus: ['M8 3.2v9.6', 'M3.2 8h9.6'],
        sparkles: ['M7.2 1.8l1.35 3.85L12.4 7l-3.85 1.35L7.2 12.2 5.85 8.35 2 7l3.85-1.35L7.2 1.8Z', 'M12.5 10.5v3', 'M11 12h3'],
        refresh: ['M13.2 8a5.2 5.2 0 1 1-1.52-3.68', 'M13.2 2.8v3.4h-3.4'],
        pencil: ['M10.9 2.5l2.6 2.6-7.3 7.3-3.3.7.7-3.3 7.3-7.3Z', 'M9.3 4.1l2.6 2.6'],
        trash: ['M3 4.4h10', 'M6.1 4.4V2.9h3.8v1.5', 'M4.5 4.4l.55 8.3h5.9l.55-8.3', 'M6.7 6.8v3.6', 'M9.3 6.8v3.6'],
        check: ['M3.2 8.2l3.1 3.1 6.5-6.7'],
        close: ['M4 4l8 8', 'M12 4l-8 8'],
        folder: [
          'M1.9 4.1c0-.69.56-1.25 1.25-1.25h2.7c.34 0 .66.13.89.37l.73.73h5.33c.69 0 1.25.56 1.25 1.25v6.55c0 .69-.56 1.25-1.25 1.25H3.15c-.69 0-1.25-.56-1.25-1.25V4.1Z',
        ],
        alert: ['M8 2.2l6 10.6H2L8 2.2Z', 'M8 6.2v3.2', 'M8 11.1v.15'],
        info: ['M8 1.9a6.1 6.1 0 1 0 0 12.2A6.1 6.1 0 0 0 8 1.9Z', 'M8 7.1v3.8', 'M8 4.9v.15'],
        search: ['M7 2.2a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 0 0 0-9.6Z', 'M10.6 10.6L14 14'],
        settings: ['M2.5 4.3h5.2', 'M11.1 4.3h2.4', 'M9.6 2.6v3.4', 'M2.5 11.7h2.4', 'M8.3 11.7h5.2', 'M6.4 10v3.4'],
        chevron: ['M6 3.5L10.5 8 6 12.5'],
        chevronDown: ['M3.5 6L8 10.5 12.5 6'],
        more: ['M3.2 8h.01', 'M8 8h.01', 'M12.8 8h.01'],
        arrowRight: ['M2.8 8h10.2', 'M9 4l4 4-4 4'],
        activity: ['M1.5 8.5h2.4l1.6-4.2 2.8 8 1.8-5.2 1.1 1.4h3.3'],
        pin: ['M10.2 2.1l3.7 3.7-1.6 1.6-1.6-.4-3.1 3.1.5 2.4-1 1-2.6-2.6-3.2 3.2', 'M7.1 5.3l3.6 3.6'],
      }
      const list = paths[props.name] || []
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 16 16',
          className: props.className,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.55,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block', flex: '0 0 auto' },
        },
        list.map((d, index) => h('path', { key: index, d })),
      )
    }

    function SidebarIcon(props) {
      const size = props && props.size ? props.size : 20
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block' },
        },
        h('path', {
          d: 'M3.2 10.4V5.5c0-.9.7-1.6 1.6-1.6h4.9c.44 0 .86.18 1.17.49l8.4 8.4c.62.62.62 1.63 0 2.25l-4.03 4.03c-.62.62-1.63.62-2.25 0l-8.4-8.4a1.65 1.65 0 0 1-.49-1.17Z',
        }),
        h('circle', { cx: 7.7, cy: 7.6, r: 1.35, fill: 'currentColor', stroke: 'none' }),
      )
    }

    // ---------------------------------------------------------------- styles

    const css = [
      '.sc-page{box-sizing:border-box;min-height:100%;overflow:auto;padding:32px 36px 96px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;line-height:1.5}',
      '.sc-page *{box-sizing:border-box}',
      '.sc-page button,.sc-page input,.sc-page select{font-family:inherit}',
      '.sc-shell{max-width:1180px;margin:0 auto}',
      '.sc-header{display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap;margin-bottom:24px}',
      '.sc-hero{display:flex;align-items:center;gap:14px;min-width:0}',
      '.sc-hero-icon{width:46px;height:46px;border-radius:14px;display:flex;align-items:center;justify-content:center;flex:0 0 auto;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 11%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 20%,transparent)}',
      '.sc-title{margin:0;font-size:26px;line-height:1.25;font-weight:650;letter-spacing:-.3px}',
      '.sc-subtitle{margin:5px 0 0;font-size:13px;line-height:1.6;color:var(--dsw-alias-label-secondary);max-width:70ch}',
      '.sc-header-side{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.sc-stat{display:inline-flex;align-items:center;gap:5px;padding:6px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.sc-stat b{color:var(--dsw-alias-label-primary);font-weight:600}',
      '.sc-btn{appearance:none;font:inherit;font-size:13px;font-weight:550;line-height:1.35;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:7px 12px;display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;white-space:nowrap;text-decoration:none;transition:background .14s ease,border-color .14s ease,opacity .14s ease}',
      '.sc-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}',
      '.sc-btn:disabled{opacity:.5;cursor:default}',
      '.sc-btn-primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);font-weight:600}',
      '.sc-btn-primary:hover:not(:disabled){background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);opacity:.9}',
      '.sc-btn-soft{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent);color:var(--dsw-alias-brand-primary)}',
      '.sc-btn-danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,transparent)}',
      '.sc-btn-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);border-color:var(--dsw-alias-state-error-primary)}',
      '.sc-btn-sm{font-size:12px;padding:4px 8px;border-radius:7px}',
      '.sc-iconbtn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);border-radius:7px;width:28px;height:28px;padding:0;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto;transition:background .14s ease,color .14s ease}',
      '.sc-iconbtn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.sc-iconbtn-danger:hover:not(:disabled){color:var(--dsw-alias-state-error-primary)}',
      '.sc-iconbtn:disabled{opacity:.45;cursor:default}',
      '.sc-page button:focus-visible,.sc-page input:focus-visible,.sc-page select:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.sc-spin{animation:sc-spin .8s linear infinite}',
      '@keyframes sc-spin{to{transform:rotate(360deg)}}',
      '.sc-banner{display:flex;align-items:flex-start;gap:9px;margin:0 0 16px;padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);font-size:13px;line-height:1.55}',
      '.sc-banner>span:first-child{flex:0 0 auto;margin-top:2px}',
      '.sc-banner>p{flex:1 1 auto;margin:0;overflow-wrap:anywhere}',
      '.sc-banner-success{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 38%,transparent)}',
      '.sc-banner-success>span:first-child{color:var(--dsw-alias-state-success-primary)}',
      '.sc-banner-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 48%,transparent);color:var(--dsw-alias-state-error-primary)}',
      '.sc-loading,.sc-error-card{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;min-height:260px;padding:32px;text-align:center;border:1px solid var(--dsw-alias-border-l1);border-radius:16px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:13px}',
      '.sc-error-card{color:var(--dsw-alias-state-error-primary)}',
      '.sc-overview{display:grid;grid-template-columns:minmax(0,1.32fr) minmax(300px,.88fr);gap:16px;align-items:start;margin-bottom:16px}',
      '.sc-card{border:1px solid var(--dsw-alias-border-l1);border-radius:16px;background:var(--dsw-alias-bg-layer-1);padding:20px;min-width:0}',
      '.sc-ai{display:flex;flex-direction:column;background:linear-gradient(135deg,color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-1)) 0%,var(--dsw-alias-bg-layer-1) 62%)}',
      '.sc-card-head{display:flex;align-items:flex-start;gap:11px;min-width:0}',
      '.sc-card.icon-badge,.sc-badge-icon{width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex:0 0 auto}',
      '.sc-badge-icon{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:var(--dsw-alias-brand-primary)}',
      '.sc-card-titlebox{flex:1 1 auto;min-width:0}',
      '.sc-card-title{margin:0;font-size:15px;font-weight:650;line-height:1.45}',
      '.sc-card-desc{margin:3px 0 0;font-size:12.5px;line-height:1.55;color:var(--dsw-alias-label-secondary)}',
      '.sc-ai-body{display:flex;flex-direction:column;gap:14px;flex:1 1 auto;margin-top:16px}',
      '.sc-ai-row{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}',
      '.sc-auto{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--dsw-alias-label-secondary)}',
      '.sc-switch{appearance:none;width:34px;height:20px;padding:2px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);cursor:pointer;display:inline-flex;align-items:center;transition:background .15s ease,border-color .15s ease}',
      '.sc-switch:disabled{opacity:.5;cursor:default}',
      '.sc-switch i{display:block;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-secondary);transition:transform .15s ease,background .15s ease}',
      '.sc-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      '.sc-switch[aria-checked="true"] i{transform:translateX(14px);background:var(--dsw-alias-bg-base)}',
      '.sc-check{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}',
      '.sc-check input{width:14px;height:14px;margin:0;accent-color:var(--dsw-alias-brand-primary)}',
      '.sc-progress{height:6px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}',
      '.sc-progress>i{display:block;height:100%;border-radius:inherit;background:var(--dsw-alias-brand-primary);transition:width .25s ease}',
      '.sc-progress-meta{display:flex;justify-content:space-between;gap:10px;font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;margin-bottom:6px}',
      '.sc-ai-foot{margin-top:0;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1);font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary)}',
      '.sc-usage{display:flex;flex-direction:column;gap:12px}',
      '.sc-usage-total{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin-top:2px}',
      '.sc-usage-number{font-size:34px;line-height:1.15;font-weight:680;letter-spacing:-.7px;font-variant-numeric:tabular-nums}',
      '.sc-usage-label{font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.sc-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}',
      '.sc-metric{padding:8px 10px;border-radius:9px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);min-width:0}',
      '.sc-metric-label{display:block;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-secondary)}',
      '.sc-metric-value{display:block;font-size:13px;font-weight:600;line-height:1.5;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.sc-runs{display:flex;flex-direction:column;border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px;gap:0;max-height:184px;overflow:auto}',
      '.sc-runs-title{font-size:11px;font-weight:600;letter-spacing:.3px;color:var(--dsw-alias-label-secondary);margin:0 0 4px}',
      '.sc-run{display:flex;align-items:center;gap:8px;padding:6px 1px;min-width:0}',
      '.sc-run+.sc-run{border-top:1px solid var(--dsw-alias-border-l1)}',
      '.sc-run-dot{width:6px;height:6px;border-radius:50%;flex:0 0 auto;background:var(--dsw-alias-state-success-primary)}',
      '.sc-run-failed .sc-run-dot{background:var(--dsw-alias-state-error-primary)}',
      '.sc-run-main{flex:1 1 auto;min-width:0}',
      '.sc-run-title{display:block;font-size:12px;font-weight:550;line-height:1.45;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.sc-run-meta{display:block;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.sc-run-failed .sc-run-title{color:var(--dsw-alias-state-error-primary)}',
      '.sc-run-tokens{font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.sc-usage-foot{font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.55;margin:0}',
      '.sc-empty-note{font-size:12.5px;color:var(--dsw-alias-label-secondary);line-height:1.6;margin:0;padding:10px 0}',
      '.sc-columns{display:grid;grid-template-columns:minmax(270px,310px) minmax(0,1fr);gap:16px;align-items:start}',
      '.sc-panel{min-width:0}',
      '.sc-panel-head{display:flex;align-items:center;gap:8px;margin-bottom:10px;min-width:0}',
      '.sc-panel-title{margin:0;font-size:15px;font-weight:650;line-height:1.45;white-space:nowrap}',
      '.sc-panel-count{font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;flex:1 1 auto}',
      '.sc-cat-list{display:flex;flex-direction:column;gap:1px}',
      '.sc-cat{position:relative;border-radius:9px;min-width:0}',
      '.sc-cat:hover,.sc-cat:focus-within{background:var(--dsw-alias-bg-layer-2)}',
      '.sc-cat-row{display:flex;align-items:center;gap:2px;min-width:0;min-height:36px}',
      '.sc-cat-toggle{width:22px;height:28px;flex:0 0 auto}',
      '.sc-cat-spacer{width:22px;height:28px;flex:0 0 auto}',
      '.sc-cat .sc-cat-toggle svg{transition:transform .15s ease}',
      '.sc-cat .sc-cat-toggle[aria-expanded="true"] svg{transform:rotate(90deg)}',
      '.sc-cat-dot{width:7px;height:7px;border-radius:50%;flex:0 0 auto;background:var(--dsw-alias-brand-primary)}',
      '.sc-cat-dot.sc-color-1{background:var(--dsw-alias-state-success-primary)}',
      '.sc-cat-dot.sc-color-2{background:var(--dsw-alias-state-warn-primary)}',
      '.sc-cat-dot.sc-color-3{background:var(--dsw-alias-label-secondary)}',
      '.sc-cat-name{flex:1 1 auto;min-width:0;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:500;padding:5px 4px;line-height:1.4}',
      '.sc-cat-count{font-size:11.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;min-width:18px;text-align:right;flex:0 0 auto}',
      '.sc-cat-actions{display:flex;align-items:center;flex:0 0 auto}',
      '.sc-cat-actions .sc-iconbtn{width:26px;height:26px}',
      '.sc-menu{position:absolute;right:2px;top:32px;z-index:30;min-width:112px;padding:4px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);box-shadow:0 8px 26px color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent)}',
      '.sc-menu button{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;width:100%;display:flex;align-items:center;gap:7px;padding:6px 8px;border-radius:6px;cursor:pointer;text-align:left}',
      '.sc-menu button:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}',
      '.sc-menu button:disabled{opacity:.45;cursor:default}',
      '.sc-menu .sc-menu-danger{color:var(--dsw-alias-state-error-primary)}',
      '.sc-editbox{margin:2px 0 8px;padding:9px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-base)}',
      '.sc-editbox-title{font-size:12px;font-weight:600;line-height:1.5;margin:0 0 7px;overflow-wrap:anywhere}',
      '.sc-editbox-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
      '.sc-input,.sc-select{min-width:0;font:inherit;font-size:12.5px;line-height:1.4;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:7px;padding:6px 8px;outline:none}',
      '.sc-input{flex:1 1 120px}',
      '.sc-input::placeholder{color:var(--dsw-alias-label-secondary);opacity:.8}',
      '.sc-input:focus,.sc-select:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.sc-input:disabled,.sc-select:disabled{opacity:.5;cursor:default}',
      '.sc-input-sm{font-size:12px;padding:4px 6px}',
      '.sc-input-search{width:100%;padding-left:29px}',
      '.sc-searchwrap{position:relative;min-width:150px;flex:1 1 180px;max-width:300px}',
      '.sc-searchwrap>.sc-searchicon{position:absolute;left:8px;top:50%;transform:translateY(-50%);color:var(--dsw-alias-label-secondary);pointer-events:none}',
      '.sc-edit-actions{display:flex;align-items:center;gap:2px;flex:0 0 auto}',
      '.sc-confirm{margin:2px 0 7px;padding:9px 10px;border-radius:9px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent);background:var(--dsw-alias-bg-base)}',
      '.sc-confirm-text{font-size:12px;line-height:1.55;margin:0 0 4px;overflow-wrap:anywhere}',
      '.sc-confirm-hint{font-size:11.5px;line-height:1.55;margin:0 0 8px;color:var(--dsw-alias-label-secondary)}',
      '.sc-confirm-actions{display:flex;align-items:center;gap:6px}',
      '.sc-addbtn{width:100%;margin-top:8px;justify-content:flex-start;color:var(--dsw-alias-label-secondary);border-style:dashed;background:transparent;padding:6px 9px}',
      '.sc-addbtn:hover:not(:disabled){color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      '.sc-sessions-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px}',
      '.sc-sessions-titlebox{display:flex;align-items:baseline;gap:8px;min-width:0}',
      '.sc-session-list{display:flex;flex-direction:column;gap:1px}',
      '.sc-srow{display:flex;align-items:center;gap:8px;min-width:0;padding:7px 6px;border-radius:10px}',
      '.sc-srow:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.sc-srow-main{appearance:none;border:0;background:transparent;color:inherit;font:inherit;display:flex;align-items:center;gap:9px;flex:1 1 auto;min-width:0;text-align:left;padding:2px;cursor:pointer;border-radius:6px}',
      '.sc-source-dot{width:7px;height:7px;border-radius:50%;flex:0 0 auto;background:var(--dsw-alias-border-l2)}',
      '.sc-source-ai .sc-source-dot{background:var(--dsw-alias-brand-primary)}',
      '.sc-source-manual .sc-source-dot{background:var(--dsw-alias-state-warn-primary)}',
      '.sc-source-rule .sc-source-dot{background:color-mix(in srgb,var(--dsw-alias-label-secondary) 55%,transparent)}',
      '.sc-srow-text{display:flex;flex-direction:column;min-width:0;gap:1px}',
      '.sc-srow-title{font-size:13px;font-weight:500;line-height:1.45;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}',
      '.sc-srow-meta{font-size:11px;line-height:1.4;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}',
      '.sc-srow .sc-select{flex:0 0 auto;max-width:170px;width:auto}',
      '.sc-empty-state{padding:26px 12px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.6}',
      '.sc-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}',
      '.sc-dialog-backdrop{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:20px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 24%,transparent)}',
      '.sc-dialog{width:min(440px,100%);max-height:min(620px,90vh);overflow:auto;border-radius:16px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);box-shadow:0 20px 60px color-mix(in srgb,var(--dsw-alias-label-primary) 24%,transparent);padding:18px}',
      '.sc-dialog-head{display:flex;align-items:flex-start;gap:8px;margin-bottom:12px}',
      '.sc-dialog-title{margin:0;font-size:16px;font-weight:650;line-height:1.45;flex:1 1 auto}',
      '.sc-dialog-desc{font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);margin:-6px 0 12px;overflow-wrap:anywhere}',
      '.sc-picker-search{margin-bottom:8px}',
      '.sc-picker{display:flex;flex-direction:column;gap:2px;max-height:250px;overflow:auto;margin-bottom:12px}',
      '.sc-picker-item{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;display:flex;align-items:center;gap:8px;width:100%;padding:8px 9px;border-radius:8px;text-align:left;cursor:pointer}',
      '.sc-picker-item:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.sc-picker-item[aria-current="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 11%,transparent);color:var(--dsw-alias-brand-primary);font-weight:600}',
      '.sc-picker-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.sc-picker-hint{font-size:11.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap}',
      '.sc-quickcreate{display:flex;flex-wrap:wrap;gap:6px;padding-top:11px;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.sc-quickcreate .sc-input{flex:1 1 160px}',
      '.sc-form-error{font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary);margin:8px 0 0;overflow-wrap:anywhere}',
      '.sc-field-label{display:block;font-size:11.5px;font-weight:600;color:var(--dsw-alias-label-secondary);margin:0 0 4px}',
      '.sc-field{margin-bottom:12px}',
      '.sc-field .sc-select,.sc-field .sc-input{width:100%}',
      '.sc-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}',
      '.sc-drag-over{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent)!important;box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}',
      '@media (max-width:900px){.sc-page{padding:22px 18px 72px}.sc-overview,.sc-columns{grid-template-columns:1fr}}',
      '@media (prefers-reduced-motion:reduce){.sc-page *{transition:none!important;animation-duration:.001ms!important}}',
    ]

    // ------------------------------------------------------------ page helpers

    function formatCount(value) {
      const n = Number(value)
      if (!Number.isFinite(n)) return '0'
      return Math.round(n).toLocaleString('en-US')
    }

    function formatDuration(ms) {
      const value = Math.max(0, Number(ms) || 0)
      if (value < 60000) return (value / 1000).toFixed(value < 10000 ? 1 : 0) + 's'
      const minutes = Math.floor(value / 60000)
      const seconds = Math.round((value % 60000) / 1000)
      return minutes + 'm ' + seconds + 's'
    }

    /** Flatten an arbitrary-depth tree in display order. Unknown parents become roots. */
    function orderCategories(categories) {
      const list = Array.isArray(categories) ? categories : []
      const byId = new Map(list.map((category) => [category.id, category]))
      const children = new Map()
      for (const category of list) {
        const parentId = category.parentId && byId.has(category.parentId) && category.parentId !== category.id ? category.parentId : null
        if (!children.has(parentId)) children.set(parentId, [])
        children.get(parentId).push(category)
      }
      const out = []
      const visited = new Set()
      const visit = (category, depth) => {
        if (!category || visited.has(category.id)) return
        visited.add(category.id)
        out.push({ ...category, depth })
        for (const child of children.get(category.id) || []) visit(child, depth + 1)
      }
      for (const root of children.get(null) || []) visit(root, 0)
      for (const category of list) visit(category, 0)
      return out
    }

    function categoryDescendants(categories, id) {
      const list = Array.isArray(categories) ? categories : []
      const blocked = new Set([id])
      let changed = true
      while (changed) {
        changed = false
        for (const category of list) {
          if (!blocked.has(category.id) && category.parentId && blocked.has(category.parentId)) {
            blocked.add(category.id)
            changed = true
          }
        }
      }
      return blocked
    }

    function categoryOptionLabel(category) {
      return '\u3000'.repeat(category.depth || 0) + (category.depth ? '↳ ' : '') + category.name
    }

    class PageBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { failed: false, message: '' }
      }
      static getDerivedStateFromError(error) {
        return { failed: true, message: messageOf(error) }
      }
      render() {
        if (!this.state.failed) return this.props.children
        const translate = typeof this.props.translate === 'function' ? this.props.translate : (key) => key
        return h(
          'div',
          { className: 'sc-page' },
          h('style', null, css),
          h('div', { className: 'sc-shell' }, h('div', { className: 'sc-error-card', role: 'alert' },
            h('span', null, h(Glyph, { name: 'alert', size: 24 })),
            h('span', null, fill(translate('pageCrash'), { message: this.state.message })),
          )),
        )
      }
    }

    function SessionCategoriesPage(pageProps) {
      const t = typeof pageProps.t === 'function' ? pageProps.t : pageProps.scTranslate
      const tr = React.useCallback((key, params) => fill(t(key), params || {}), [t])
      const openSession = pageProps.openSession
      const workspaceItems = pageProps.useWorkspaces((snapshot) => snapshot.items)
      const archivedIds = pageProps.useWorkspaces((snapshot) => snapshot.archivedSessionIds)
      const summaries = pageProps.useSessions((snapshot) => snapshot.byId)
      const sessionIds = pageProps.useSessions((snapshot) => snapshot.ids)

      // Every hook must run before the loading/error early returns below.
      const [data, setData] = React.useState(null)
      const [loadState, setLoadState] = React.useState('loading')
      const [loadError, setLoadError] = React.useState('')
      const [reloading, setReloading] = React.useState(false)
      const [busyKey, setBusyKey] = React.useState('')
      const [notice, setNotice] = React.useState(null)
      const [reassignAi, setReassignAi] = React.useState(false)
      const [search, setSearch] = React.useState('')
      const [expandedState, setExpandedState] = React.useState({})
      const [collapsed, setCollapsed] = React.useState({})
      const [menuId, setMenuId] = React.useState(null)
      const [editingId, setEditingId] = React.useState(null)
      const [editName, setEditName] = React.useState('')
      const [confirmDelete, setConfirmDelete] = React.useState(null)
      const [newOpen, setNewOpen] = React.useState(false)
      const [newName, setNewName] = React.useState('')
      const [newParent, setNewParent] = React.useState('')
      const [movingId, setMovingId] = React.useState(null)
      const [moveParent, setMoveParent] = React.useState('')
      const [moveError, setMoveError] = React.useState('')
      const [assignId, setAssignId] = React.useState(null)
      const [assignSearch, setAssignSearch] = React.useState('')
      const [quickName, setQuickName] = React.useState('')
      const [assignError, setAssignError] = React.useState('')
      const [dragOverId, setDragOverId] = React.useState(null)
      const dragRef = React.useRef(null)

      function notify(kind, text) {
        setNotice({ kind, text })
      }

      async function load(silent) {
        if (silent) setReloading(true)
        else setLoadState('loading')
        try {
          const result = await apiRequest('GET')
          setData(result.state)
          setLoadState('ready')
          setLoadError('')
        } catch (error) {
          const message = errorText(t, error)
          if (data) notify('error', message)
          else {
            setLoadError(message)
            setLoadState('error')
          }
        } finally {
          setReloading(false)
        }
      }

      React.useEffect(() => {
        load(false)
      }, [])

      React.useEffect(() => {
        if (!menuId && !assignId && !movingId) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          if (menuId) setMenuId(null)
          else if (assignId) setAssignId(null)
          else setMovingId(null)
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [menuId, assignId, movingId])

      React.useEffect(() => {
        if (!menuId) return undefined
        const close = (event) => {
          if (!event.target || !event.target.closest || !event.target.closest('.sc-cat')) setMenuId(null)
        }
        document.addEventListener('click', close)
        return () => document.removeEventListener('click', close)
      }, [menuId])

      const state = data || {}
      const categories = Array.isArray(state.categories) ? state.categories : []
      const ordered = orderCategories(categories)
      const categoryById = new Map(categories.map((category) => [category.id, category]))
      const colorById = new Map(categories.map((category, index) => [category.id, index % 4]))
      const model = buildSidebarModel({ workspaceItems, archivedIds, summaries, sessionIds, state })
      const rows = model.rows
      const byId = new Map(ordered.map((category) => [category.id, category]))
      const visibleCategories = ordered.filter((category) => {
        let cursor = category.parentId
        const seen = new Set()
        while (cursor && byId.has(cursor) && !seen.has(cursor)) {
          if (collapsed[cursor]) return false
          seen.add(cursor)
          cursor = byId.get(cursor).parentId
        }
        return true
      })
      const needle = search.trim().toLowerCase()
      const filteredRows = needle
        ? rows.filter((row) => String(row.title || '').toLowerCase().includes(needle))
        : rows
      const classifiedCount = rows.filter((row) => row.assignment).length
      const progress = rows.length ? Math.round((classifiedCount / rows.length) * 100) : 0
      const ledger = state.meta && state.meta.aiUsage ? state.meta.aiUsage : null
      const totals = ledger && ledger.totals ? ledger.totals : { calls: 0, missingUsageCalls: 0, assigned: 0, createdCategories: 0, skipped: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 }
      const runs = ledger && Array.isArray(ledger.runs) ? ledger.runs : []
      const aiActive = Boolean(state.aiRunning) || busyKey === 'classify'
      const autoOn = !state.settings || state.settings.autoClassify !== false
      const assignRow = assignId ? rows.find((row) => row.id === assignId) || null : null
      const movingCategory = movingId ? categoryById.get(movingId) || null : null

      async function mutate(key, payload, onOk) {
        if (busyKey) return null
        setBusyKey(key)
        setNotice(null)
        try {
          const result = await apiRequest('POST', payload)
          setData(result.state)
          if (onOk) onOk(result)
          return result
        } catch (error) {
          notify('error', errorText(t, error))
          return null
        } finally {
          setBusyKey('')
        }
      }

      async function createCategory(name, parentId, key, onOk) {
        return await mutate(key, { action: 'createCategory', name, parentId: parentId || null }, (result) => {
          notify('success', tr('categoryAdded'))
          if (onOk) onOk(result)
        })
      }

      async function submitNew(event) {
        if (event) event.preventDefault()
        const created = await createCategory(newName.trim(), newParent, 'create', null)
        if (created) {
          setNewName('')
          setNewParent('')
          setNewOpen(false)
        }
      }

      async function submitRename(event, category) {
        if (event) event.preventDefault()
        const name = editName.trim()
        const result = await mutate('rename:' + category.id, { action: 'renameCategory', id: category.id, name }, null)
        if (result) {
          notify('success', tr('categoryRenamed', { name }))
          setEditingId(null)
          setEditName('')
        }
      }

      async function removeCategory(category) {
        const result = await mutate('delete:' + category.id, { action: 'deleteCategory', id: category.id }, null)
        if (result) {
          notify('success', tr('categoryDeleted', { name: category.name }))
          setConfirmDelete(null)
          setMenuId(null)
          if (editingId === category.id) setEditingId(null)
        }
      }

      function openMove(category) {
        setMenuId(null)
        setMoveError('')
        setMoveParent(category.parentId || '')
        setMovingId(category.id)
      }

      async function submitMove(event) {
        if (event) event.preventDefault()
        if (!movingCategory) return
        setMoveError('')
        const key = 'move:' + movingCategory.id
        if (busyKey) return
        setBusyKey(key)
        try {
          const result = await apiRequest('POST', { action: 'moveCategory', id: movingCategory.id, parentId: moveParent || null })
          setData(result.state)
          setMovingId(null)
          notify('success', tr('ui.moved', { name: movingCategory.name }))
        } catch (error) {
          setMoveError(errorText(t, error))
        } finally {
          setBusyKey('')
        }
      }

      async function setAuto(enabled) {
        await mutate('auto', { action: 'setAuto', enabled }, null)
      }

      async function assign(sessionId, categoryId, title) {
        const key = 'assign:' + sessionId
        if (busyKey) return false
        setBusyKey(key)
        setNotice(null)
        try {
          const result = await apiRequest('POST', { action: 'assignSession', sessionId, categoryId: categoryId || null })
          setData(result.state)
          const name = categoryId && categoryById.get(categoryId) ? categoryById.get(categoryId).name : ''
          notify('success', categoryId ? tr('ui.assigned', { name: name || title || '' }) : tr('ui.cleared'))
          return true
        } catch (error) {
          notify('error', errorText(t, error))
          return false
        } finally {
          setBusyKey('')
        }
      }

      async function quickCreateAndAssign() {
        const row = assignRow
        const name = quickName.trim()
        if (!row || busyKey) return
        setAssignError('')
        setBusyKey('quick')
        try {
          const before = new Set((data.categories || []).map((category) => category.id))
          const created = await apiRequest('POST', { action: 'createCategory', name, parentId: null })
          const added = created.state.categories.find((category) => !before.has(category.id))
          if (!added) throw new ApiError('unknown', '', 0)
          const result = await apiRequest('POST', { action: 'assignSession', sessionId: row.id, categoryId: added.id })
          setData(result.state)
          setQuickName('')
          setAssignId(null)
          notify('success', tr('ui.assigned', { name: added.name }))
        } catch (error) {
          setAssignError(errorText(t, error))
        } finally {
          setBusyKey('')
        }
      }

      async function runAi() {
        if (aiActive || busyKey) return
        setBusyKey('classify')
        setNotice(null)
        try {
          const result = await apiRequest('POST', { action: 'classify', mode: 'session', reassignAi })
          setData(result.state)
          const summary = result.summary || {}
          let text = summary.createdCategories > 0
            ? tr('ui.aiDone', { assigned: summary.assigned || 0, created: summary.createdCategories })
            : tr('ui.aiDoneNoNew', { assigned: summary.assigned || 0 })
          if (summary.skipped > 0) text += ' ' + tr('ui.aiPartial', { count: summary.skipped })
          notify('success', text)
        } catch (error) {
          notify('error', errorText(t, error))
          // A failed/partial run can still have consumed tokens. Refresh the
          // ledger so the usage card stays truthful even when no taxonomy changed.
          try {
            const fresh = await apiRequest('GET')
            setData(fresh.state)
          } catch {
            // The original, more useful error stays visible.
          }
        } finally {
          setBusyKey('')
        }
      }

      function openAssign(row) {
        setAssignId(row.id)
        setAssignSearch('')
        setQuickName('')
        setAssignError('')
        setMenuId(null)
      }

      function startDrag(event, row) {
        dragRef.current = row.id
        try {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', row.id)
        } catch {
          // Some embedded browsers expose a partial DataTransfer object.
        }
      }

      async function dropOnCategory(event, category) {
        event.preventDefault()
        const sessionId = dragRef.current || (() => { try { return event.dataTransfer.getData('text/plain') } catch { return '' } })()
        dragRef.current = null
        setDragOverId(null)
        if (!sessionId || typeof sessionId !== 'string') return
        const row = rows.find((item) => item.id === sessionId)
        if (!row || (row.assignment && row.assignment.categoryId === category.id)) return
        await assign(sessionId, category.id, row.title)
      }


      const assignNeedle = assignSearch.trim().toLowerCase()
      const filteredAssignCategories = ordered.filter((category) => !assignNeedle || category.name.toLowerCase().includes(assignNeedle))
      const blockedForMove = movingCategory ? categoryDescendants(categories, movingCategory.id) : new Set()
      const countById = new Map((model.groups || []).map((group) => [group.id, group.totalCount]))
      const pageHeader = h('div', { className: 'sc-header' },
        h('div', { className: 'sc-hero' },
          h('span', { className: 'sc-hero-icon' }, h(Glyph, { name: 'sparkles', size: 24 })),
          h('div', { style: { minWidth: 0 } },
            h('h1', { className: 'sc-title' }, tr('title')),
            h('p', { className: 'sc-subtitle' }, tr('ui.subtitle')),
          ),
        ),
        h('div', { className: 'sc-header-side' },
          data ? h('span', { className: 'sc-stat' }, tr('stats', { classified: classifiedCount, total: rows.length })) : null,
          h('button', { type: 'button', className: 'sc-btn', disabled: reloading || Boolean(busyKey), onClick: () => load(true) },
            h(Glyph, { name: 'refresh', size: 14, className: reloading ? 'sc-spin' : '' }),
            h('span', null, tr(reloading ? 'refreshing' : 'refresh')),
          ),
        ),
      )

      if (loadState === 'loading' && !data) {
        return h('div', { className: 'sc-page' }, h('style', null, css), h('div', { className: 'sc-shell' },
          pageHeader,
          h('div', { className: 'sc-loading', role: 'status' }, h('span', { className: 'sc-spin' }, h(Glyph, { name: 'refresh', size: 18 })), h('span', null, tr('loading'))),
        ))
      }
      if (loadState === 'error' && !data) {
        return h('div', { className: 'sc-page' }, h('style', null, css), h('div', { className: 'sc-shell' },
          pageHeader,
          h('div', { className: 'sc-error-card', role: 'alert' },
            h(Glyph, { name: 'alert', size: 24 }),
            h('span', null, loadError),
            h('button', { type: 'button', className: 'sc-btn', onClick: () => load(false) }, tr('retry')),
          ),
        ))
      }

      function renderMetric(label, value) {
        return h('div', { className: 'sc-metric', key: label },
          h('span', { className: 'sc-metric-label' }, label),
          h('span', { className: 'sc-metric-value', title: formatCount(value) }, formatCount(value)),
        )
      }

      function renderCategory(category) {
        const hasChildren = categories.some((item) => item.parentId === category.id)
        const isCollapsed = Boolean(collapsed[category.id])
        const count = countById.get(category.id) || 0
        const isBusy = Boolean(busyKey)
        const isDropTarget = dragOverId === category.id
        return h('div',
          {
            key: category.id,
            className: 'sc-cat' + (isDropTarget ? ' sc-drag-over' : ''),
            onDragOver: (event) => {
              if (!dragRef.current) return
              event.preventDefault()
              try { event.dataTransfer.dropEffect = 'move' } catch { /* ignore */ }
              if (dragOverId !== category.id) setDragOverId(category.id)
            },
            onDrop: (event) => dropOnCategory(event, category),
          },
          h('div', { className: 'sc-cat-row', style: { paddingLeft: category.depth * 14 + 'px' } },
            hasChildren
              ? h('button', {
                  type: 'button', className: 'sc-iconbtn sc-cat-toggle',
                  'aria-label': category.name, 'aria-expanded': !isCollapsed,
                  onClick: () => setCollapsed({ ...collapsed, [category.id]: !isCollapsed }),
                }, h(Glyph, { name: 'chevron', size: 13 }))
              : h('span', { className: 'sc-cat-spacer', 'aria-hidden': 'true' }),
            h('span', { className: 'sc-cat-dot sc-color-' + (colorById.get(category.id) || 0), 'aria-hidden': 'true' }),
            h('span', { className: 'sc-cat-name', title: category.name }, category.name),
            h('span', { className: 'sc-cat-count', title: tr('countSessions', { count }) }, String(count)),
            h('div', { className: 'sc-cat-actions' },
              h('button', {
                type: 'button', className: 'sc-iconbtn',
                title: tr('ui.editCategory'), 'aria-label': tr('ui.editCategory') + ' ' + category.name,
                'aria-haspopup': 'menu', 'aria-expanded': menuId === category.id, disabled: isBusy,
                onClick: (event) => {
                  event.stopPropagation()
                  setMenuId(menuId === category.id ? null : category.id)
                  setConfirmDelete(null)
                },
              }, h(Glyph, { name: 'more', size: 15 })),
            ),
          ),
          menuId === category.id ? h('div', { className: 'sc-menu', role: 'menu', onClick: (event) => event.stopPropagation() },
            h('button', { type: 'button', role: 'menuitem', disabled: isBusy, onClick: () => { setMenuId(null); setEditingId(category.id); setEditName(category.name); setConfirmDelete(null) } },
              h(Glyph, { name: 'pencil', size: 13 }), h('span', null, tr('rename'))),
            h('button', { type: 'button', role: 'menuitem', disabled: isBusy, onClick: () => openMove(category) },
              h(Glyph, { name: 'arrowRight', size: 13 }), h('span', null, tr('ui.reparent'))),
            h('button', { type: 'button', role: 'menuitem', className: 'sc-menu-danger', disabled: isBusy, onClick: () => { setMenuId(null); setConfirmDelete(category.id) } },
              h(Glyph, { name: 'trash', size: 13 }), h('span', null, tr('delete'))),
          ) : null,
          editingId === category.id ? h('form', { className: 'sc-editbox', onSubmit: (event) => submitRename(event, category) },
            h('label', { className: 'sc-sr-only', htmlFor: 'sc-rename-' + category.id }, tr('ui.renameTitle')),
            h('input', {
              id: 'sc-rename-' + category.id, className: 'sc-input sc-input-sm', value: editName, maxLength: 24, autoFocus: true,
              'aria-label': tr('ui.renameTitle'), disabled: busyKey === 'rename:' + category.id,
              onChange: (event) => setEditName(event.target.value),
            }),
            h('div', { className: 'sc-editbox-row', style: { marginTop: '6px' } },
              h('button', { type: 'submit', className: 'sc-btn sc-btn-primary sc-btn-sm', disabled: Boolean(busyKey) || !editName.trim() }, h(Glyph, { name: 'check', size: 13 }), h('span', null, tr('save'))),
              h('button', { type: 'button', className: 'sc-btn sc-btn-sm', disabled: Boolean(busyKey), onClick: () => { setEditingId(null); setEditName('') } }, tr('cancel')),
            ),
          ) : null,
          confirmDelete === category.id ? h('div', { className: 'sc-confirm', role: 'alertdialog' },
            h('p', { className: 'sc-confirm-text' }, tr('confirmDelete', { name: category.name })),
            h('p', { className: 'sc-confirm-hint' }, tr('ui.deleteHint')),
            h('div', { className: 'sc-confirm-actions' },
              h('button', { type: 'button', className: 'sc-btn sc-btn-danger sc-btn-sm', disabled: Boolean(busyKey), onClick: () => removeCategory(category) }, tr('confirmDeleteYes')),
              h('button', { type: 'button', className: 'sc-btn sc-btn-sm', disabled: Boolean(busyKey), onClick: () => setConfirmDelete(null) }, tr('cancel')),
            ),
          ) : null,
        )
      }

      function renderSession(row) {
        const assignment = row.assignment || null
        const source = assignment && (assignment.source === 'manual' || assignment.source === 'rule') ? assignment.source : assignment ? 'ai' : 'none'
        const sourceLabel = source === 'manual' ? tr('manualTitle') : source === 'rule' ? tr('sidebar.ruleTitle') : source === 'ai' ? tr('aiTitle') : tr('unclassifiedOption')
        const meta = []
        if (row.running) meta.push(tr('running'))
        meta.push(sourceLabel)
        if (row.updatedAt) meta.push(formatTime(row.updatedAt))
        return h('div', { className: 'sc-srow sc-source-' + source, key: row.id },
          h('button', {
            type: 'button', className: 'sc-srow-main', draggable: true, title: assignment && assignment.reason ? tr('aiTitleReason', { reason: assignment.reason }) : row.title,
            onDragStart: (event) => startDrag(event, row),
            onDragEnd: () => { dragRef.current = null; setDragOverId(null) },
            onClick: () => { if (typeof openSession === 'function') openSession(row.id) },
          },
            h('span', { className: 'sc-source-dot', 'aria-hidden': 'true' }),
            h('span', { className: 'sc-srow-text' },
              h('span', { className: 'sc-srow-title' }, row.title),
              h('span', { className: 'sc-srow-meta' }, meta.join(' · ')),
            ),
          ),
          h('select', {
            className: 'sc-select', value: assignment ? assignment.categoryId : '', 'aria-label': tr('sessionAria', { title: row.title }),
            disabled: Boolean(busyKey),
            onChange: (event) => assign(row.id, event.target.value || null, row.title),
          },
            h('option', { value: '' }, tr('unclassifiedOption')),
            ordered.map((category) => h('option', { key: category.id, value: category.id }, categoryOptionLabel(category))),
          ),
        )
      }

      const noticeView = notice ? h('div', { className: 'sc-banner sc-banner-' + notice.kind, role: notice.kind === 'error' ? 'alert' : 'status' },
        h('span', null, h(Glyph, { name: notice.kind === 'error' ? 'alert' : 'check', size: 15 })),
        h('p', null, notice.text),
        h('button', { type: 'button', className: 'sc-iconbtn', title: tr('sidebar.close'), 'aria-label': tr('sidebar.close'), onClick: () => setNotice(null) }, h(Glyph, { name: 'close', size: 14 })),
      ) : null

      const aiCard = h('section', { className: 'sc-card sc-ai', 'aria-labelledby': 'sc-ai-title' },
        h('div', { className: 'sc-card-head' },
          h('span', { className: 'sc-badge-icon' }, h(Glyph, { name: 'sparkles', size: 18 })),
          h('div', { className: 'sc-card-titlebox' },
            h('h2', { className: 'sc-card-title', id: 'sc-ai-title' }, tr('aiPanelTitle')),
            h('p', { className: 'sc-card-desc' }, tr(reassignAi ? 'ui.aiReassignDesc' : 'ui.aiDesc')),
          ),
        ),
        h('div', { className: 'sc-ai-body' },
          h('div', { className: 'sc-ai-row' },
            h('span', { className: 'sc-auto' },
              h('button', {
                type: 'button', className: 'sc-switch', role: 'switch', 'aria-checked': autoOn,
                'aria-label': tr(autoOn ? 'sidebar.autoOn' : 'sidebar.autoOff'),
                title: tr(autoOn ? 'sidebar.autoOn' : 'sidebar.autoOff'),
                disabled: Boolean(busyKey) || aiActive,
                onClick: () => setAuto(!autoOn),
              }, h('i', null)),
              h('span', null, tr(autoOn ? 'sidebar.autoOn' : 'sidebar.autoOff')),
            ),
            h('label', { className: 'sc-check' },
              h('input', { type: 'checkbox', checked: reassignAi, disabled: Boolean(busyKey) || aiActive, onChange: (event) => setReassignAi(event.target.checked) }),
              h('span', { title: tr('aiReassignHint') }, tr('aiReassign')),
            ),
          ),
          h('div', { className: 'sc-ai-row' },
            h('button', { type: 'button', className: 'sc-btn sc-btn-primary', disabled: Boolean(busyKey) || aiActive, onClick: runAi },
              h('span', { className: aiActive ? 'sc-spin' : '' }, h(Glyph, { name: 'sparkles', size: 15 })),
              h('span', null, tr(aiActive ? 'aiRunning' : reassignAi ? 'ui.aiButtonReassign' : 'ui.aiButtonIdle')),
            ),
          ),
          h('div', null,
            h('div', { className: 'sc-progress-meta' },
              h('span', null, tr('ui.classifiedProgress')),
              h('span', null, formatCount(classifiedCount) + ' / ' + formatCount(rows.length) + ' · ' + progress + '%'),
            ),
            h('div', { className: 'sc-progress', role: 'progressbar', 'aria-label': tr('ui.classifiedProgress'), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': progress },
              h('i', { style: { width: progress + '%' } }),
            ),
          ),
          h('div', { className: 'sc-ai-foot' }, tr('aiPrivacySession')),
        ),
      )

      const runViews = runs.map((run, index) => {
        const failed = run.status === 'failed'
        const kindLabel = tr(run.kind === 'auto' ? 'ui.autoRun' : 'ui.manualRun')
        const meta = [formatTime(run.at), run.model || run.provider || '']
        if (run.assigned > 0) meta.push(tr('ui.organized', { count: run.assigned }))
        if (run.createdCategories > 0) meta.push(tr('ui.newCategories', { count: run.createdCategories }))
        const tokenTitle = run.totalTokens > 0 ? formatCount(run.totalTokens) : '—'
        const hasWarning = run.missingUsageCalls > 0
        return h('div', { className: 'sc-run' + (failed ? ' sc-run-failed' : ''), key: String(run.at) + '-' + index },
          h('span', { className: 'sc-run-dot', 'aria-hidden': 'true' }),
          h('div', { className: 'sc-run-main' },
            h('span', { className: 'sc-run-title' }, kindLabel + (failed ? ' · ' + tr('ui.failedRun') : '')),
            h('span', { className: 'sc-run-meta', title: meta.filter(Boolean).join(' · ') }, meta.filter(Boolean).join(' · ')),
          ),
          h('span', {
            className: 'sc-run-tokens',
            title: hasWarning ? tokenTitle + ' · ' + tr('ui.unreported', { count: run.missingUsageCalls }) : tokenTitle + (run.totalTokens > 0 ? ' tokens' : ''),
          }, tokenTitle + (hasWarning ? ' !' : '')),
        )
      })

      const usageCard = h('section', { className: 'sc-card sc-usage', 'aria-labelledby': 'sc-usage-title' },
        h('div', { className: 'sc-card-head' },
          h('span', { className: 'sc-badge-icon' }, h(Glyph, { name: 'activity', size: 18 })),
          h('div', { className: 'sc-card-titlebox' },
            h('h2', { className: 'sc-card-title', id: 'sc-usage-title' }, tr('ui.tokens')),
            h('p', { className: 'sc-card-desc' }, tr('ui.calls') + ' ' + formatCount(totals.calls)),
          ),
        ),
        h('div', { className: 'sc-usage-total' },
          h('span', { className: 'sc-usage-number', title: formatCount(totals.totalTokens) }, formatCount(totals.totalTokens)),
          h('span', { className: 'sc-usage-label' }, tr('ui.totalTokens')),
        ),
        h('div', { className: 'sc-metrics' },
          renderMetric(tr('ui.inputTokens'), totals.inputTokens),
          renderMetric(tr('ui.outputTokens'), totals.outputTokens),
          renderMetric(tr('ui.cacheRead'), totals.cacheReadTokens),
          renderMetric(tr('ui.cacheWrite'), totals.cacheWriteTokens),
          totals.reasoningTokens > 0 ? renderMetric(tr('ui.reasoning'), totals.reasoningTokens) : null,
        ),
        runs.length > 0
          ? h('div', { className: 'sc-runs' }, h('h3', { className: 'sc-runs-title' }, tr('ui.lastRuns')), runViews)
          : h('p', { className: 'sc-empty-note' }, tr('ui.noRuns')),
        h('p', { className: 'sc-usage-foot' }, tr('ui.usageNote')),
        totals.missingUsageCalls > 0 ? h('p', { className: 'sc-form-error' }, tr('ui.unreported', { count: totals.missingUsageCalls })) : null,
      )

      const newCategoryForm = newOpen ? h('form', { className: 'sc-editbox', onSubmit: submitNew },
        h('input', {
          className: 'sc-input', type: 'text', value: newName, maxLength: 24, autoFocus: true,
          placeholder: tr('categoryNamePlaceholder'), 'aria-label': tr('ui.addTitle'),
          disabled: busyKey === 'create', onChange: (event) => setNewName(event.target.value),
        }),
        h('div', { className: 'sc-editbox-row', style: { marginTop: '7px' } },
          h('select', {
            className: 'sc-select', style: { flex: '1 1 130px' }, value: newParent, 'aria-label': tr('parentCategory'),
            disabled: busyKey === 'create', onChange: (event) => setNewParent(event.target.value),
          },
            h('option', { value: '' }, tr('topLevelCategory')),
            ordered.map((category) => h('option', { key: category.id, value: category.id }, categoryOptionLabel(category))),
          ),
          h('button', { type: 'submit', className: 'sc-btn sc-btn-primary sc-btn-sm', disabled: Boolean(busyKey) || !newName.trim() }, h(Glyph, { name: 'check', size: 13 }), h('span', null, tr('save'))),
          h('button', { type: 'button', className: 'sc-btn sc-btn-sm', disabled: Boolean(busyKey), onClick: () => { setNewOpen(false); setNewName(''); setNewParent('') } }, tr('cancel')),
        ),
      ) : null

      const categoriesPanel = h('section', { className: 'sc-card sc-panel', 'aria-labelledby': 'sc-cats-title' },
        h('div', { className: 'sc-panel-head' },
          h('h2', { className: 'sc-panel-title', id: 'sc-cats-title' }, tr('categories')),
          h('span', { className: 'sc-panel-count' }, String(categories.length)),
          h('button', {
            type: 'button', className: 'sc-btn sc-btn-soft sc-btn-sm', 'aria-expanded': newOpen, disabled: Boolean(busyKey),
            onClick: () => { setNewOpen(!newOpen); setEditingId(null); setMenuId(null); setConfirmDelete(null) },
          }, h(Glyph, { name: 'plus', size: 13 }), h('span', null, tr('newCategory'))),
        ),
        newCategoryForm,
        visibleCategories.length > 0
          ? h('div', { className: 'sc-cat-list' }, visibleCategories.map(renderCategory))
          : (newOpen ? null : h('p', { className: 'sc-empty-note' }, tr('sidebar.noCategories'))),
      )

      const sessionsPanel = h('section', { className: 'sc-card sc-panel', 'aria-labelledby': 'sc-sessions-title' },
        h('div', { className: 'sc-sessions-head' },
          h('div', { className: 'sc-sessions-titlebox' },
            h('h2', { className: 'sc-panel-title', id: 'sc-sessions-title' }, tr('allSessions')),
            h('span', { className: 'sc-panel-count', style: { flex: '0 0 auto' } }, tr('countSessions', { count: filteredRows.length })),
          ),
          h('div', { className: 'sc-searchwrap' },
            h('span', { className: 'sc-searchicon', 'aria-hidden': 'true' }, h(Glyph, { name: 'search', size: 13 })),
            h('input', {
              className: 'sc-input sc-input-search', type: 'search', value: search, placeholder: tr('ui.searchSessions'), 'aria-label': tr('ui.searchSessions'),
              onChange: (event) => setSearch(event.target.value),
            }),
          ),
        ),
        filteredRows.length > 0
          ? h('div', { className: 'sc-session-list' }, filteredRows.map(renderSession))
          : h('div', { className: 'sc-empty-state' }, needle ? tr('ui.noMatch') : tr('ui.noSessions')),
      )

      const assignDialog = assignRow ? h('div', {
        className: 'sc-dialog-backdrop',
        onMouseDown: (event) => { if (event.target === event.currentTarget && !busyKey) setAssignId(null) },
      },
        h('div', { className: 'sc-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sc-assign-title' },
          h('div', { className: 'sc-dialog-head' },
            h('h2', { className: 'sc-dialog-title', id: 'sc-assign-title' }, tr('ui.assignTitle')),
            h('button', { type: 'button', className: 'sc-iconbtn', title: tr('sidebar.close'), 'aria-label': tr('sidebar.close'), disabled: Boolean(busyKey), onClick: () => setAssignId(null) }, h(Glyph, { name: 'close', size: 15 })),
          ),
          h('p', { className: 'sc-dialog-desc', title: assignRow.title }, assignRow.title),
          h('p', { className: 'sc-dialog-desc' }, tr('ui.assignHint')),
          h('div', { className: 'sc-searchwrap sc-picker-search', style: { maxWidth: 'none' } },
            h('span', { className: 'sc-searchicon', 'aria-hidden': 'true' }, h(Glyph, { name: 'search', size: 13 })),
            h('input', {
              className: 'sc-input sc-input-search', type: 'search', value: assignSearch, autoFocus: true,
              placeholder: tr('ui.searchCategories'), 'aria-label': tr('ui.searchCategories'),
              onChange: (event) => setAssignSearch(event.target.value),
            }),
          ),
          h('div', { className: 'sc-picker', role: 'listbox', 'aria-label': tr('categories') },
            assignRow.assignment ? h('button', {
              type: 'button', className: 'sc-picker-item', role: 'option', disabled: Boolean(busyKey),
              onClick: async () => { if (await assign(assignRow.id, null, assignRow.title)) setAssignId(null) },
            },
              h('span', { className: 'sc-source-dot', style: { background: 'transparent', border: '1px dashed var(--dsw-alias-label-secondary)' } }),
              h('span', { className: 'sc-picker-name' }, tr('unclassifiedOption')),
            ) : null,
            filteredAssignCategories.map((category) => {
              const current = Boolean(assignRow.assignment && assignRow.assignment.categoryId === category.id)
              return h('button', {
                type: 'button', key: category.id, className: 'sc-picker-item', role: 'option',
                'aria-current': current ? 'true' : undefined, disabled: Boolean(busyKey),
                onClick: async () => { if (await assign(assignRow.id, category.id, assignRow.title)) setAssignId(null) },
              },
                h('span', { className: 'sc-cat-dot sc-color-' + (colorById.get(category.id) || 0), style: { marginLeft: category.depth * 12 + 'px' } }),
                h('span', { className: 'sc-picker-name' }, category.name),
                current ? h('span', { className: 'sc-picker-hint' }, tr('manualBadge')) : null,
              )
            }),
          ),
          filteredAssignCategories.length === 0 && !assignRow.assignment ? h('p', { className: 'sc-empty-note' }, tr('ui.noCategoryMatch')) : null,
          h('form', { className: 'sc-quickcreate', onSubmit: (event) => { event.preventDefault(); quickCreateAndAssign() } },
            h('input', {
              className: 'sc-input sc-input-sm', value: quickName, maxLength: 24, placeholder: tr('ui.newCategoryQuick'), 'aria-label': tr('ui.newCategoryQuick'),
              disabled: Boolean(busyKey), onChange: (event) => setQuickName(event.target.value),
            }),
            h('button', { type: 'submit', className: 'sc-btn sc-btn-soft sc-btn-sm', disabled: Boolean(busyKey) || !quickName.trim() },
              h(Glyph, { name: 'plus', size: 13 }), h('span', null, tr('ui.createAndAssign')),
            ),
          ),
          assignError ? h('p', { className: 'sc-form-error', role: 'alert' }, assignError) : null,
        ),
      ) : null

      const moveDialog = movingCategory ? h('div', {
        className: 'sc-dialog-backdrop',
        onMouseDown: (event) => { if (event.target === event.currentTarget && !busyKey) setMovingId(null) },
      },
        h('form', { className: 'sc-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sc-move-title', onSubmit: submitMove },
          h('div', { className: 'sc-dialog-head' },
            h('h2', { className: 'sc-dialog-title', id: 'sc-move-title' }, tr('ui.reparentTitle')),
            h('button', { type: 'button', className: 'sc-iconbtn', title: tr('sidebar.close'), 'aria-label': tr('sidebar.close'), disabled: Boolean(busyKey), onClick: () => setMovingId(null) }, h(Glyph, { name: 'close', size: 15 })),
          ),
          h('p', { className: 'sc-dialog-desc' }, tr('ui.reparentHint', { name: movingCategory.name })),
          h('div', { className: 'sc-field' },
            h('label', { className: 'sc-field-label', htmlFor: 'sc-move-parent' }, tr('ui.categoryParent')),
            h('select', {
              id: 'sc-move-parent', className: 'sc-select', value: moveParent, autoFocus: true, disabled: Boolean(busyKey),
              onChange: (event) => setMoveParent(event.target.value),
            },
              h('option', { value: '' }, tr('topLevelCategory')),
              ordered.filter((category) => !blockedForMove.has(category.id)).map((category) => h('option', { key: category.id, value: category.id }, categoryOptionLabel(category))),
            ),
          ),
          moveError ? h('p', { className: 'sc-form-error', role: 'alert' }, moveError) : null,
          h('div', { className: 'sc-dialog-actions' },
            h('button', { type: 'button', className: 'sc-btn', disabled: Boolean(busyKey), onClick: () => setMovingId(null) }, tr('cancel')),
            h('button', { type: 'submit', className: 'sc-btn sc-btn-primary', disabled: Boolean(busyKey) || moveParent === (movingCategory.parentId || '') }, tr('ui.reparent')),
          ),
        ),
      ) : null

      return h('div', { className: 'sc-page' },
        h('style', null, css),
        h('div', { className: 'sc-shell' },
          pageHeader,
          noticeView,
          h('div', { className: 'sc-overview' }, aiCard, usageCard),
          h('div', { className: 'sc-columns' }, categoriesPanel, sessionsPanel),
          assignDialog,
          moveDialog,
        ),
      )
    }

    // --------------------------------------------------------- sidebar content

    const PREF_COLLAPSED = 'dsh.sessionCategories.collapsed.v3'
    const ORGANIZE_BATCH = 8
    const SESSION_REFRESH_MS = 5000

    function readCollapsedMap() {
      try {
        const raw = window.localStorage.getItem(PREF_COLLAPSED)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (isObject(parsed)) return parsed
        }
      } catch {
        // Storage can be unavailable; collapse state is optional.
      }
      return {}
    }

    function saveCollapsedMap(map) {
      try {
        window.localStorage.setItem(PREF_COLLAPSED, JSON.stringify(map))
      } catch {
        // Ignore quota or disabled storage.
      }
    }

    function relativeTime(stamp, tr, now) {
      if (typeof stamp !== 'number' || !Number.isFinite(stamp) || stamp <= 0) return ''
      const diff = Math.max(0, (now || Date.now()) - stamp)
      if (diff < 60000) return tr('sidebar.justNow')
      if (diff < 3600000) return tr('sidebar.minutesAgo', { n: Math.floor(diff / 60000) })
      if (diff < 86400000) return tr('sidebar.hoursAgo', { n: Math.floor(diff / 3600000) })
      if (diff < 604800000) return tr('sidebar.daysAgo', { n: Math.floor(diff / 86400000) })
      return formatTime(stamp).split(' ')[0]
    }

    function shouldDefaultCollapse(group) {
      if (!group || typeof group !== 'object') return false
      // Collapse is the user's choice. In particular, never auto-collapse a
      // group merely because it contains many agent-called sessions.
      return false
    }

    /**
     * Build the category groups for the sidebar from live DSH snapshots and
     * the category state. A session's own assignment always wins; a workspace
     * default (the optional legacy feature) is only inherited when the session
     * has no explicit record. Archived and blank sessions are hidden; ordinary,
     * agent-called and subagent sessions all have a row and remain reachable in
     * their category (or 未分类). Agent-called and subagent sessions stay out of
     * the pinned / recent quick-access blocks at the top.
     * Categories form a two-level tree via parentId.
     */
    function buildSidebarModel(input) {
      const items = Array.isArray(input.workspaceItems) ? input.workspaceItems : []
      const archived = new Set((Array.isArray(input.archivedIds) ? input.archivedIds : []).map(String))
      const byId = isObject(input.summaries) ? input.summaries : {}
      const globalIds = Array.isArray(input.sessionIds) ? input.sessionIds : []
      const state = isObject(input.state) ? input.state : {}
      const categories = Array.isArray(state.categories) ? state.categories : []
      const categoriesById = new Map(categories.map((category) => [category.id, category]))
      const sessionAssignments = isObject(state.sessionAssignments) ? state.sessionAssignments : {}
      const pins = isObject(state.pins) ? state.pins : {}
      const seen = new Set()
      const rows = []

      function addSession(rawId, workspace) {
        const id = String(rawId)
        if (seen.has(id) || archived.has(id)) return
        const summary = byId[id]
        if (!summary || summary.blank) return
        seen.add(id)
        const ownRaw = sessionAssignments[id]
        const assignment = ownRaw && categoriesById.has(ownRaw.categoryId) ? ownRaw : null
        rows.push({
          id,
          summary,
          title: summary.displayTitle || summary.title || id,
          updatedAt: Number(summary.updatedAt) || 0,
          running: summary.running === true,
          workspaceId: workspace ? workspace.id : null,
          workspaceTitle: workspace ? workspace.title : '',
          own: assignment,
          // Workspace defaults are a legacy data concept and are no longer
          // inherited. Conversations now have exactly one explicit category.
          inherited: null,
          assignment,
          groupId: assignment ? assignment.categoryId : null,
        })
      }

      for (const item of items) {
        if (!item || !item.workspaceId) continue
        const workspace = {
          id: String(item.workspaceId),
          title: item.title || item.path || String(item.workspaceId),
        }
        for (const rawId of Array.isArray(item.sessionIds) ? item.sessionIds : []) addSession(rawId, workspace)
      }
      for (const rawId of globalIds) addSession(rawId, null)
      // The Session controller can publish a retained/catalogued child in byId
      // without adding it to ids or to a workspace. Include those known rows too.
      for (const rawId of Object.keys(byId)) addSession(rawId, null)
      rows.sort((a, b) => b.updatedAt - a.updatedAt)

      const rowsByGroup = new Map()
      for (const row of rows) {
        const key = row.groupId || '__none__'
        if (!rowsByGroup.has(key)) rowsByGroup.set(key, [])
        rowsByGroup.get(key).push(row)
      }
      const groups = categories.map((category, index) => {
        const groupRows = rowsByGroup.get(category.id) || []
        return {
          id: category.id,
          name: category.name,
          createdAt: Number(category.createdAt) || 0,
          colorClass: 'scs-color-' + (index % 4),
          parentId:
            typeof category.parentId === 'string' &&
            category.parentId !== category.id &&
            categoriesById.has(category.parentId)
              ? category.parentId
              : null,
          rows: groupRows,
          children: [],
          depth: 0,
          latest: 0,
          totalCount: groupRows.length,
        }
      })
      const groupById = new Map(groups.map((group) => [group.id, group]))
      const roots = []
      for (const group of groups) {
        const parent = group.parentId ? groupById.get(group.parentId) : null
        if (parent && parent !== group) {
          parent.children.push(group)
        } else {
          group.parentId = null
          roots.push(group)
        }
      }
      const visitedGroups = new Set()
      function computeTotals(group, depth) {
        if (visitedGroups.has(group.id)) return group
        visitedGroups.add(group.id)
        group.depth = depth
        let latest = group.rows.length ? group.rows[0].updatedAt : 0
        let total = group.rows.length
        for (const child of group.children) {
          computeTotals(child, depth + 1)
          if (child.latest > latest) latest = child.latest
          total += child.totalCount
        }
        group.latest = latest
        group.totalCount = total
        return group
      }
      function sortTree(list) {
        for (const group of list) {
          sortTree(group.children)
        }
        list.sort((a, b) => {
          if (b.latest !== a.latest) return b.latest - a.latest
          return a.createdAt - b.createdAt
        })
      }
      for (const root of roots) computeTotals(root, 0)
      sortTree(roots)
      const flatGroups = []
      ;(function collect(list) {
        for (const group of list) {
          flatGroups.push(group)
          collect(group.children)
        }
      })(roots)
      const pinTime = (id) => {
        const stamp = pins[id]
        return typeof stamp === 'number' && Number.isFinite(stamp) && stamp > 0 ? stamp : 0
      }
      // Agent-called sessions (source rules for Codex / Agent calls, plus
      // subagents and programmatic `dsh headless` calls) stay in their
      // categories, but must not leak into the pinned or recent quick-access
      // block at the top. Apply the filter before the recent slice so hidden
      // sessions do not take up one of its five slots.
      //
      // Codex delegates to `dsh headless` create ordinary sessions with no
      // origin and no source-rule assignment. DSH records their missing preset
      // as the `agentPreset: null` projection; desktop conversations have a
      // recorded preset there. Only an explicit null counts: older summaries
      // without projectionValues must stay visible rather than be guessed away.
      const quickRows = rows.filter(
        (row) =>
          row.summary.origin !== 'subagent' &&
          !(row.assignment && row.assignment.source === 'rule') &&
          !(row.summary.projectionValues && row.summary.projectionValues.agentPreset === null),
      )
      const pinnedRows = quickRows.filter((row) => pinTime(row.id) > 0).sort((a, b) => pinTime(b.id) - pinTime(a.id))
      const recentRows = quickRows.filter((row) => pinTime(row.id) === 0).slice(0, 5)
      return {
        rows,
        groups: flatGroups,
        roots,
        unclassifiedRows: rowsByGroup.get('__none__') || [],
        pins,
        pinnedRows,
        recentRows,
        total: rows.length,
      }
    }

    const sidebarCss = [
      '.scs-root{box-sizing:border-box;display:flex;flex-direction:column;flex:1 1 auto;min-width:0;min-height:0;gap:4px;padding:4px 8px 10px;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;line-height:1.45}',
      '.scs-root *{box-sizing:border-box}',
      '.scs-root button,.scs-root input{font-family:inherit}',
      '.scs-root button:focus-visible,.scs-root input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.scs-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 2px 3px;min-width:0}',
      '.scs-brand{display:flex;align-items:center;gap:6px;min-width:0;font-size:12.5px;font-weight:650;letter-spacing:.1px;color:var(--dsw-alias-label-primary)}',
      '.scs-brand>svg{color:var(--dsw-alias-label-secondary)}',
      '.scs-hactions{display:flex;align-items:center;gap:1px;flex:0 0 auto}',
      '.scs-hbtn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);width:26px;height:26px;border-radius:7px;padding:0;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .13s ease,color .13s ease,opacity .13s ease}',
      '.scs-hbtn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.scs-hbtn.is-on{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent)}',
      '.scs-hbtn:disabled{opacity:.45;cursor:default}',
      '.scs-searchbar{position:relative;min-width:0}',
      '.scs-searchicon{position:absolute;left:8px;top:50%;transform:translateY(-50%);color:var(--dsw-alias-label-secondary);pointer-events:none;display:inline-flex}',
      '.scs-search{appearance:none;width:100%;font:inherit;font-size:12px;line-height:1.4;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:5px 8px 5px 26px;outline:none}',
      '.scs-search::placeholder{color:var(--dsw-alias-label-secondary);opacity:.85}',
      '.scs-search:focus{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-base)}',
      '.scs-notice{display:flex;align-items:flex-start;gap:6px;padding:7px 8px;border-radius:8px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 32%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 6%,transparent);color:var(--dsw-alias-state-error-primary);font-size:11.5px;line-height:1.5;min-width:0}',
      '.scs-notice-text{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}',
      '.scs-notice-close,.scs-notice-action{appearance:none;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:0;flex:0 0 auto;line-height:1.5}',
      '.scs-notice-close{width:17px;height:17px;display:inline-flex;align-items:center;justify-content:center;border-radius:4px}',
      '.scs-notice-close:hover,.scs-notice-action:hover{opacity:.72}',
      '.scs-notice-action{font-size:11.5px;font-weight:600;padding:0 2px}',
      '.scs-running{display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:7px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent);color:var(--dsw-alias-brand-primary);font-size:11.5px;line-height:1.5}',
      '.scs-spinner{width:11px;height:11px;border:1.5px solid currentColor;border-right-color:transparent;border-radius:50%;display:inline-block;flex:0 0 auto;animation:scs-spin .8s linear infinite}',
      '@keyframes scs-spin{to{transform:rotate(360deg)}}',
      '.scs-quick{display:flex;flex-direction:column;gap:1px;padding-bottom:5px;margin-bottom:2px;border-bottom:1px solid var(--dsw-alias-border-l1);min-width:0}',
      '.scs-section-lab{font-size:10.5px;font-weight:600;letter-spacing:.35px;color:var(--dsw-alias-label-secondary);padding:5px 5px 1px;line-height:1.5}',
      '.scs-list{display:flex;flex-direction:column;gap:1px;min-width:0}',
      '.scs-group{display:flex;flex-direction:column;min-width:0}',
      '.scs-group+.scs-group{margin-top:1px}',
      '.scs-gh{display:flex;align-items:center;min-width:0;min-height:29px;border-radius:7px;transition:background .13s ease,box-shadow .13s ease}',
      '.scs-gh:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.scs-gh.scs-drag-over{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent);box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}',
      '.scs-gt{appearance:none;border:0;background:transparent;color:inherit;font:inherit;flex:1 1 auto;min-width:0;min-height:29px;display:flex;align-items:center;gap:5px;padding:4px 5px;text-align:left;cursor:pointer;border-radius:7px}',
      '.scs-gc{display:inline-flex;color:var(--dsw-alias-label-secondary);flex:0 0 auto;transition:transform .14s ease}',
      '.scs-gt[aria-expanded="true"] .scs-gc{transform:rotate(90deg)}',
      '.scs-dot{width:7px;height:7px;border-radius:50%;flex:0 0 auto;display:inline-block;background:var(--dsw-alias-brand-primary)}',
      '.scs-color-0{background:var(--dsw-alias-brand-primary)}',
      '.scs-color-1{background:var(--dsw-alias-state-success-primary)}',
      '.scs-color-2{background:var(--dsw-alias-state-warn-primary)}',
      '.scs-color-3{background:var(--dsw-alias-label-secondary)}',
      '.scs-dot-none{background:transparent!important;border:1px dashed var(--dsw-alias-label-secondary)}',
      '.scs-gn{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;font-weight:600;line-height:1.45;color:var(--dsw-alias-label-primary)}',
      '.scs-gcount{flex:0 0 auto;font-size:10.5px;line-height:1.4;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;padding:0 5px 0 2px;font-weight:500}',
      '.scs-rows{display:flex;flex-direction:column;gap:1px;margin:0 0 3px 11px;padding-left:7px;border-left:1px solid var(--dsw-alias-border-l1);min-width:0}',
      '.scs-rowwrap{min-width:0}',
      '.scs-row{display:flex;align-items:center;gap:1px;min-width:0;min-height:28px;border-radius:7px;padding:0 1px 0 0;transition:background .12s ease}',
      '.scs-row:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.scs-row.is-busy{opacity:.55;pointer-events:none}',
      '.scs-rmain{appearance:none;border:0;background:transparent;color:inherit;font:inherit;flex:1 1 auto;min-width:0;min-height:28px;display:flex;align-items:center;gap:6px;text-align:left;padding:4px 3px 4px 4px;cursor:pointer;border-radius:6px}',
      '.scs-mark{width:5px;height:5px;border-radius:50%;flex:0 0 auto;display:inline-block;background:var(--dsw-alias-label-secondary);opacity:.55}',
      '.scs-src-ai .scs-mark{background:var(--dsw-alias-brand-primary);opacity:.9}',
      '.scs-src-manual .scs-mark{background:var(--dsw-alias-state-warn-primary);opacity:.9}',
      '.scs-src-rule .scs-mark{background:var(--dsw-alias-label-secondary);opacity:.55}',
      '.scs-src-none .scs-mark{background:transparent;border:1px solid var(--dsw-alias-border-l2);opacity:1}',
      '.scs-rtitle{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;font-weight:450;line-height:1.45;color:var(--dsw-alias-label-primary)}',
      '.scs-rowwrap.is-pinned .scs-rtitle{font-weight:550}',
      '.scs-rtime{flex:0 0 auto;font-size:10px;line-height:1.4;color:var(--dsw-alias-label-secondary);white-space:nowrap;font-variant-numeric:tabular-nums;margin-right:1px}',
      '.scs-ractions{display:flex;align-items:center;flex:0 0 auto;gap:0;opacity:.38;transition:opacity .12s ease}',
      '.scs-row:hover .scs-ractions,.scs-row:focus-within .scs-ractions,.scs-rowwrap.is-menu-open .scs-ractions{opacity:1}',
      '.scs-ib{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);width:22px;height:22px;padding:0;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto}',
      '.scs-ib:hover:not(:disabled){color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-label-primary) 8%,transparent)}',
      '.scs-ib.is-active{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);opacity:1}',
      '.scs-ib:disabled{opacity:.4;cursor:default}',
      '.scs-picker{margin:3px 0 6px 3px;padding:7px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);box-shadow:0 7px 20px color-mix(in srgb,var(--dsw-alias-label-primary) 13%,transparent);min-width:0}',
      '.scs-pinput{appearance:none;width:100%;font:inherit;font-size:12px;line-height:1.4;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:5px 7px;outline:none}',
      '.scs-pinput::placeholder{color:var(--dsw-alias-label-secondary);opacity:.85}',
      '.scs-pinput:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.scs-plist{display:flex;flex-direction:column;gap:1px;margin-top:5px;max-height:186px;overflow:auto;min-width:0}',
      '.scs-pitem{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.45;width:100%;min-width:0;display:flex;align-items:center;gap:6px;text-align:left;padding:6px 6px;border-radius:6px;cursor:pointer}',
      '.scs-pitem:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}',
      '.scs-pitem[aria-current="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);color:var(--dsw-alias-brand-primary);font-weight:600}',
      '.scs-pitem:disabled{opacity:.5;cursor:default}',
      '.scs-pname{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.scs-pcheck{flex:0 0 auto;display:inline-flex;color:var(--dsw-alias-brand-primary)}',
      '.scs-pempty{font-size:11.5px;color:var(--dsw-alias-label-secondary);padding:6px;line-height:1.5}',
      '.scs-empty{padding:18px 8px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6}',
      '.scs-emptysub{padding:2px 5px 5px 14px;color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.5}',
      '.scs-hint{padding:8px 7px;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.65}',
      '.scs-footer{padding-top:4px}',
      '.scs-organize{appearance:none;width:100%;font:inherit;font-size:12px;font-weight:550;line-height:1.4;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 20%,transparent);border-radius:8px;padding:6px 8px;display:flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;transition:background .13s ease,opacity .13s ease}',
      '.scs-organize:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent)}',
      '.scs-organize:disabled{opacity:.5;cursor:default}',
      '.scs-rail{padding:5px 3px;background:var(--dsw-alias-bg-base)}',
      '.scs-railbtn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);width:32px;height:32px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;flex:0 0 auto}',
      '.scs-railbtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.scs-loading{display:flex;align-items:center;justify-content:center;gap:7px;padding:26px 10px;color:var(--dsw-alias-label-secondary);font-size:12px}',
      '@media (prefers-reduced-motion:reduce){.scs-root *{transition:none!important;animation-duration:.001ms!important}}',
    ]

    function CategorySidebar(props) {
      const t = props.scTranslate
      const tr = (key, params) => fill(t(key), params || {})
      const openSession = props.openSession
      const openManagement = props.openManagement
      const workspaceItems = props.useWorkspaces((snapshot) => snapshot.items)
      const archivedIds = props.useWorkspaces((snapshot) => snapshot.archivedSessionIds)
      const summaries = props.useSessions((snapshot) => snapshot.byId)
      const sessionIds = props.useSessions((snapshot) => snapshot.ids)

      const [data, setData] = React.useState(null)
      const [loadError, setLoadError] = React.useState(null)
      const [searchOpen, setSearchOpen] = React.useState(false)
      const [query, setQuery] = React.useState('')
      const [collapsed, setCollapsed] = React.useState(readCollapsedMap)
      const [busyId, setBusyId] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [pickerRowId, setPickerRowId] = React.useState(null)
      const [pickerQuery, setPickerQuery] = React.useState('')
      const [dragOverId, setDragOverId] = React.useState(null)
      const aliveRef = React.useRef(true)
      const dragIdRef = React.useRef(null)

      React.useEffect(() => {
        aliveRef.current = true
        let stopped = false
        const tick = () => {
          apiRequest('GET')
            .then((result) => {
              if (stopped) return
              setData(result.state)
              setLoadError(null)
            })
            .catch((error) => {
              if (!stopped) setLoadError(error)
            })
        }
        tick()
        const timer = setInterval(tick, 2500)
        return () => {
          stopped = true
          aliveRef.current = false
          clearInterval(timer)
        }
      }, [])

      React.useEffect(() => {
        // Keep the official Session-list refresh separate from category loading:
        // a slow or failed refresh must never keep this sidebar on its spinner.
        const service = props.scSessions
        if (!service || typeof service.refresh !== 'function') return undefined
        let stopped = false
        let inFlight = false
        const refreshSessions = () => {
          if (stopped || inFlight) return
          inFlight = true
          try {
            // `dsh headless` writes sessions from another process, so they do
            // not arrive over this window's live event connection. This public
            // Host-authoritative pull is what makes those sessions visible.
            // Do not gate it on page visibility: Electron may report the
            // desktop window as hidden while it is still being used.
            Promise.resolve(service.refresh())
              .catch(() => {})
              .finally(() => { inFlight = false })
          } catch {
            inFlight = false
          }
        }
        // Let the first category GET start before touching the Session catalog.
        const initial = setTimeout(refreshSessions, 0)
        const timer = setInterval(refreshSessions, SESSION_REFRESH_MS)
        return () => {
          stopped = true
          clearTimeout(initial)
          clearInterval(timer)
        }
      }, [props.scSessions])

      // Lists refreshed from out-of-process agents first carry sparse cached
      // projection hints, so an unopened headless session may not yet expose
      // its recorded null agentPreset. Ask the public sessions service for that
      // session's projections once; the resulting list snapshot then lets the
      // quick-access filter make the same decision as for an opened session.
      const hydrationRef = React.useRef(new Set())
      React.useEffect(() => {
        const service = props.scSessions
        if (!service || typeof service.refreshProjections !== 'function') return
        const pending = hydrationRef.current
        for (const [id, summary] of Object.entries(summaries || {})) {
          if (!summary || summary.blank) continue
          const values = summary.projectionValues
          if (values && Object.prototype.hasOwnProperty.call(values, 'agentPreset')) continue
          if (pending.has(id)) continue
          pending.add(id)
          try {
            Promise.resolve(service.refreshProjections(id)).catch(() => {
              pending.delete(id)
            })
          } catch {
            pending.delete(id)
          }
        }
      }, [summaries, props.scSessions])

      React.useEffect(() => {
        if (!pickerRowId) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') {
            setPickerRowId(null)
            setPickerQuery('')
          }
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [pickerRowId])

      if (props.wide === false) {
        return h(
          'div',
          { className: 'scs-rail' },
          h('style', null, sidebarCss),
          h('button', {
            type: 'button', className: 'scs-railbtn', title: tr('sidebar.expand'), 'aria-label': tr('sidebar.expand'),
            onClick: props.expandSidebar,
          }, h(SidebarIcon, { size: 18 })),
        )
      }

      const stateView = data || {
        version: 1,
        categories: [],
        sessionAssignments: {},
        settings: { autoClassify: true },
        pins: {},
        meta: {},
        aiRunning: null,
      }
      const model = buildSidebarModel({ workspaceItems, archivedIds, summaries, sessionIds, state: stateView })
      const aiRunning = stateView.aiRunning || null
      const autoOn = !stateView.settings || stateView.settings.autoClassify !== false
      const locked = busyId !== ''
      const q = query.trim().toLowerCase()
      const organizing = busyId === 'organize' || Boolean(aiRunning && aiRunning.kind === 'manual')
      const busyNow = organizing || Boolean(aiRunning)

      async function reload() {
        try {
          const result = await apiRequest('GET')
          if (aliveRef.current) {
            setData(result.state)
            setLoadError(null)
          }
        } catch (error) {
          if (aliveRef.current) setLoadError(error)
        }
      }

      async function post(body, key) {
        if (locked) return null
        setBusyId(key)
        try {
          const result = await apiRequest('POST', body)
          if (aliveRef.current) {
            setData(result.state)
            setLoadError(null)
            setNotice('')
          }
          return result
        } catch (error) {
          if (aliveRef.current) setNotice(errorText(t, error))
          return null
        } finally {
          if (aliveRef.current) setBusyId('')
        }
      }

      function toggleAuto() {
        if (locked || data === null) return
        void post({ action: 'setAuto', enabled: !autoOn }, 'settings')
      }

      async function organize() {
        if (locked || aiRunning || !data) return
        const ids = model.unclassifiedRows.map((row) => row.id)
        if (ids.length === 0) return
        setBusyId('organize')
        try {
          for (let offset = 0; offset < ids.length; offset += ORGANIZE_BATCH) {
            const batch = ids.slice(offset, offset + ORGANIZE_BATCH)
            let result = null
            for (let attempt = 0; attempt < 12; attempt += 1) {
              try {
                result = await apiRequest('POST', {
                  action: 'classify',
                  mode: 'session',
                  targetIds: batch,
                  reassignAi: false,
                })
                break
              } catch (error) {
                if (error && error.code === 'ai_busy' && attempt < 11) {
                  await new Promise((resolve) => setTimeout(resolve, 1500))
                  continue
                }
                if (error && (error.code === 'ai_manual_protected' || error.code === 'ai_ai_protected' || error.code === 'ai_nothing_to_do' || error.code === 'ai_no_applicable')) break
                throw error
              }
            }
            if (!aliveRef.current) return
            if (result) {
              setData(result.state)
              setLoadError(null)
            }
          }
          if (aliveRef.current) setNotice('')
        } catch (error) {
          if (aliveRef.current) {
            setNotice(errorText(t, error))
            void reload()
          }
        } finally {
          if (aliveRef.current) setBusyId('')
        }
      }

      async function assignRow(sessionId, categoryId) {
        const result = await post({ action: 'assignSession', sessionId, categoryId: categoryId || null }, 'move:' + sessionId)
        return Boolean(result)
      }

      function togglePin(row, pinned) {
        if (locked) return
        void post({ action: pinned ? 'unpinSession' : 'pinSession', sessionId: row.id }, 'pin:' + row.id)
      }

      function isGroupCollapsed(group) {
        if (Object.prototype.hasOwnProperty.call(collapsed, group.id)) return collapsed[group.id] === true
        return shouldDefaultCollapse(group)
      }

      function toggleGroup(group) {
        const currentlyCollapsed = isGroupCollapsed(group)
        setCollapsed((previous) => {
          const next = { ...previous, [group.id]: !currentlyCollapsed }
          saveCollapsedMap(next)
          return next
        })
      }

      function toggleSearch() {
        setSearchOpen((open) => {
          if (open) setQuery('')
          return !open
        })
      }

      function openPicker(row) {
        if (locked) return
        if (pickerRowId === row.id) {
          setPickerRowId(null)
          setPickerQuery('')
          return
        }
        setPickerRowId(row.id)
        setPickerQuery('')
      }

      function startDrag(event, row) {
        if (locked) return
        dragIdRef.current = row.id
        try {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', row.id)
        } catch {
          // Native drag data is optional; the ref is the fallback.
        }
      }

      function endDrag() {
        dragIdRef.current = null
        setDragOverId(null)
      }

      function dragOverGroup(event, groupId) {
        if (!dragIdRef.current || locked) return
        event.preventDefault()
        try { event.dataTransfer.dropEffect = 'move' } catch { /* ignore */ }
        if (dragOverId !== groupId) setDragOverId(groupId)
      }

      async function dropOnGroup(event, group) {
        event.preventDefault()
        let sessionId = dragIdRef.current
        try { if (!sessionId) sessionId = event.dataTransfer.getData('text/plain') } catch { /* ignore */ }
        endDrag()
        if (!sessionId || locked) return
        const row = model.rows.find((item) => item.id === sessionId)
        const targetId = group.id === '__none__' ? null : group.id
        if (!row || (row.assignment ? row.assignment.categoryId : null) === targetId) return
        await assignRow(sessionId, targetId)
      }

      function filterTree(group, force) {
        const nameMatch = force === true || String(group.name || '').toLowerCase().includes(q)
        if (nameMatch) return group
        const filteredRows = group.rows.filter((row) => String(row.title || '').toLowerCase().includes(q))
        const children = (group.children || []).map((child) => filterTree(child, false)).filter(Boolean)
        if (filteredRows.length === 0 && children.length === 0) return null
        return {
          ...group,
          rows: filteredRows,
          children,
          totalCount: filteredRows.length + children.reduce((sum, child) => sum + child.totalCount, 0),
        }
      }

      function renderPicker(row) {
        const pq = pickerQuery.trim().toLowerCase()
        const choices = model.groups.filter((group) => !pq || String(group.name || '').toLowerCase().includes(pq))
        return h('div', { className: 'scs-picker' },
          h('input', {
            className: 'scs-pinput', type: 'search', value: pickerQuery, autoFocus: true,
            placeholder: tr('ui.searchCategories'), 'aria-label': tr('ui.searchCategories'),
            onChange: (event) => setPickerQuery(event.target.value),
          }),
          h('div', { className: 'scs-plist', role: 'listbox', 'aria-label': tr('sidebar.move') },
            row.assignment ? h('button', {
              type: 'button', className: 'scs-pitem', role: 'option', disabled: locked,
              onClick: async () => { if (await assignRow(row.id, null)) { setPickerRowId(null); setPickerQuery('') } },
            },
              h('span', { className: 'scs-dot scs-dot-none', 'aria-hidden': 'true' }),
              h('span', { className: 'scs-pname' }, tr('sidebar.clear')),
            ) : null,
            choices.map((group) => {
              const current = Boolean(row.assignment && row.assignment.categoryId === group.id)
              return h('button', {
                key: group.id, type: 'button', className: 'scs-pitem', role: 'option',
                'aria-current': current ? 'true' : undefined, disabled: locked,
                onClick: async () => { if (await assignRow(row.id, group.id)) { setPickerRowId(null); setPickerQuery('') } },
              },
                h('span', { className: 'scs-dot ' + (group.colorClass || 'scs-color-0'), style: { marginLeft: Math.min(Number(group.depth) || 0, 4) * 10 + 'px' }, 'aria-hidden': 'true' }),
                h('span', { className: 'scs-pname' }, group.name),
                current ? h('span', { className: 'scs-pcheck' }, h(Glyph, { name: 'check', size: 12 })) : null,
              )
            }),
            choices.length === 0 ? h('div', { className: 'scs-pempty' }, tr('ui.noCategoryMatch')) : null,
          ),
        )
      }

      function renderRow(row) {
        const source = row.assignment && (row.assignment.source === 'ai' || row.assignment.source === 'manual' || row.assignment.source === 'rule') ? row.assignment.source : 'none'
        const pinned = Number(model.pins[row.id]) > 0
        const pickerOpen = pickerRowId === row.id
        const sourceTitle = source === 'ai' ? (row.assignment.reason ? tr('sidebar.aiTitleReason', { reason: row.assignment.reason }) : tr('sidebar.aiTitle')) : source === 'manual' ? tr('sidebar.manualTitle') : source === 'rule' ? tr('sidebar.ruleTitle') : ''
        return h('div', { key: row.id, className: 'scs-rowwrap' + (pinned ? ' is-pinned' : '') + (pickerOpen ? ' is-menu-open' : '') },
          h('div', { className: 'scs-row scs-src-' + source + (busyId === 'move:' + row.id || busyId === 'pin:' + row.id ? ' is-busy' : '') },
            h('button', {
              type: 'button', className: 'scs-rmain', draggable: !locked,
              title: sourceTitle ? row.title + ' · ' + sourceTitle : row.title,
              onDragStart: (event) => startDrag(event, row), onDragEnd: endDrag,
              onClick: () => { if (typeof openSession === 'function') openSession(row.id) },
            },
              h('span', { className: 'scs-mark', title: sourceTitle || undefined, 'aria-label': sourceTitle || undefined }),
              h('span', { className: 'scs-rtitle' }, row.title),
              h('span', { className: 'scs-rtime' }, relativeTime(row.updatedAt, tr)),
            ),
            h('div', { className: 'scs-ractions' },
              h('button', {
                type: 'button', className: 'scs-ib' + (pinned ? ' is-active' : ''),
                title: tr(pinned ? 'sidebar.unpin' : 'sidebar.pin'), 'aria-label': tr(pinned ? 'sidebar.unpin' : 'sidebar.pin'),
                'aria-pressed': pinned, disabled: locked, onClick: () => togglePin(row, pinned),
              }, h(Glyph, { name: 'pin', size: 12 })),
              h('button', {
                type: 'button', className: 'scs-ib', title: tr('sidebar.move'), 'aria-label': tr('ui.assignAria', { title: row.title }),
                'aria-haspopup': 'listbox', 'aria-expanded': pickerOpen, disabled: locked, onClick: () => openPicker(row),
              }, h(Glyph, { name: 'more', size: 14 })),
            ),
          ),
          pickerOpen ? renderPicker(row) : null,
        )
      }

      function renderGroup(group) {
        const isNone = group.id === '__none__'
        const closed = isGroupCollapsed(group)
        const rowsView = group.rows.map((row) => renderRow(row))
        const childrenView = (group.children || []).map((child) => renderGroup(child))
        const empty = rowsView.length === 0 && childrenView.length === 0
        return h('div', { className: 'scs-group', key: group.id },
          h('div', {
            className: 'scs-gh' + (dragOverId === group.id ? ' scs-drag-over' : ''),
            style: { paddingLeft: Math.min(Number(group.depth) || 0, 6) * 9 + 'px' },
            onDragOver: (event) => dragOverGroup(event, group.id),
            onDrop: (event) => dropOnGroup(event, group),
          },
            h('button', { type: 'button', className: 'scs-gt', 'aria-expanded': !closed, title: group.name, onClick: () => toggleGroup(group) },
              h('span', { className: 'scs-gc' }, h(Glyph, { name: 'chevron', size: 11 })),
              h('span', { className: 'scs-dot ' + (isNone ? 'scs-dot-none' : group.colorClass), 'aria-hidden': 'true' }),
              h('span', { className: 'scs-gn' }, group.name),
              h('span', { className: 'scs-gcount', title: tr('countSessions', { count: group.totalCount }) }, String(group.totalCount)),
            ),
          ),
          !closed ? (empty ? h('div', { className: 'scs-emptysub' }, tr('sidebar.emptyCategory')) : h('div', { className: 'scs-rows' }, rowsView, childrenView)) : null,
        )
      }

      const header = h('div', { className: 'scs-header' },
        h('div', { className: 'scs-brand' }, h(Glyph, { name: 'sparkles', size: 13 }), h('span', null, tr('sidebar.title'))),
        h('div', { className: 'scs-hactions' },
          h('button', {
            type: 'button', className: 'scs-hbtn' + (autoOn ? ' is-on' : ''), title: tr(autoOn ? 'sidebar.autoOn' : 'sidebar.autoOff'),
            'aria-label': tr(autoOn ? 'sidebar.autoOn' : 'sidebar.autoOff'), 'aria-pressed': autoOn, disabled: locked || data === null,
            onClick: toggleAuto,
          }, h(Glyph, { name: 'sparkles', size: 15 })),
          h('button', {
            type: 'button', className: 'scs-hbtn' + (searchOpen ? ' is-on' : ''), title: tr('sidebar.search'), 'aria-label': tr('sidebar.search'),
            'aria-pressed': searchOpen, onClick: toggleSearch,
          }, h(Glyph, { name: 'search', size: 14 })),
          h('button', { type: 'button', className: 'scs-hbtn', title: tr('sidebar.manage'), 'aria-label': tr('sidebar.manage'), onClick: openManagement }, h(Glyph, { name: 'settings', size: 14 })),
        ),
      )

      const searchBar = searchOpen ? h('div', { className: 'scs-searchbar' },
        h('span', { className: 'scs-searchicon', 'aria-hidden': 'true' }, h(Glyph, { name: 'search', size: 12 })),
        h('input', {
          className: 'scs-search', type: 'search', value: query, autoFocus: true,
          placeholder: tr('sidebar.searchPlaceholder'), 'aria-label': tr('sidebar.search'),
          onChange: (event) => setQuery(event.target.value),
        }),
      ) : null

      const notices = []
      if (notice) {
        notices.push(h('div', { className: 'scs-notice', role: 'alert', key: 'notice' },
          h('span', { className: 'scs-notice-text' }, notice),
          h('button', { type: 'button', className: 'scs-notice-close', title: tr('sidebar.close'), 'aria-label': tr('sidebar.close'), onClick: () => setNotice('') }, h(Glyph, { name: 'close', size: 11 })),
        ))
      }
      if (loadError) {
        notices.push(h('div', { className: 'scs-notice', role: 'alert', key: 'load-error' },
          h('span', { className: 'scs-notice-text' }, tr('sidebar.loadError', { message: errorText(t, loadError) })),
          h('button', { type: 'button', className: 'scs-notice-action', onClick: () => { void reload() } }, tr('sidebar.retry')),
        ))
      }

      const runningBar = busyNow ? h('div', { className: 'scs-running', role: 'status' },
        h('span', { className: 'scs-spinner' }),
        h('span', null, tr('sidebar.aiRunning')),
      ) : null

      const quickParts = []
      if (!q && data !== null) {
        if (model.pinnedRows.length > 0) {
          quickParts.push(h('div', { className: 'scs-section-lab', key: 'pinned-label' }, tr('sidebar.pinned')))
          for (const row of model.pinnedRows) quickParts.push(renderRow(row))
        }
        if (model.recentRows.length > 0) {
          quickParts.push(h('div', { className: 'scs-section-lab', key: 'recent-label' }, tr('sidebar.recent')))
          for (const row of model.recentRows) quickParts.push(renderRow(row))
        }
      }
      const quickBlock = quickParts.length > 0 ? h('div', { className: 'scs-quick', role: 'region', 'aria-label': tr('sidebar.quick') }, quickParts) : null

      const groupNodes = []
      if (data !== null) {
        for (const group of model.roots) {
          const filtered = q ? filterTree(group, false) : group
          if (filtered) groupNodes.push(renderGroup(filtered))
        }
        const unclassifiedRows = q ? model.unclassifiedRows.filter((row) => String(row.title || '').toLowerCase().includes(q)) : model.unclassifiedRows
        if (!q || unclassifiedRows.length > 0) {
          groupNodes.push(renderGroup({
            id: '__none__',
            name: tr('unclassified'),
            colorClass: '',
            parentId: null,
            depth: 0,
            children: [],
            totalCount: unclassifiedRows.length,
            rows: unclassifiedRows,
          }))
        }
      }

      let content = null
      if (data === null && !loadError) {
        content = h('div', { className: 'scs-loading' }, h('span', { className: 'scs-spinner' }), tr('sidebar.loading'))
      } else if (model.total === 0) {
        content = h('div', { className: 'scs-empty' }, tr('sidebar.empty'))
      } else if (q && groupNodes.length === 0) {
        content = h('div', { className: 'scs-empty' }, tr('sidebar.emptySearch'))
      } else {
        content = groupNodes
      }

      const unclassifiedCount = model.unclassifiedRows.length
      const footer = unclassifiedCount > 0 || organizing
        ? h('div', { className: 'scs-footer' },
            h('button', {
              type: 'button', className: 'scs-organize', title: tr('sidebar.organize', { count: unclassifiedCount }),
              disabled: locked || Boolean(aiRunning) || data === null || unclassifiedCount === 0,
              onClick: organize,
            },
              organizing ? h('span', { className: 'scs-spinner' }) : h(Glyph, { name: 'sparkles', size: 13 }),
              h('span', null, organizing ? tr('sidebar.organizing') : tr('sidebar.organize', { count: unclassifiedCount })),
            ),
          )
        : null

      return h('div', { className: 'scs-root' },
        h('style', null, sidebarCss),
        header,
        searchBar,
        notices,
        runningBar,
        quickBlock,
        h('div', { className: 'scs-list', role: 'navigation', 'aria-label': tr('sidebar.title') },
          content,
          data && model.groups.length === 0 ? h('div', { className: 'scs-hint' }, tr('sidebar.noCategories')) : null,
        ),
        footer,
      )
    }

    class SidebarBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { failed: false, message: '' }
      }

      static getDerivedStateFromError(error) {
        return { failed: true, message: messageOf(error) }
      }

      render() {
        if (!this.state.failed) return this.props.children
        const translate = this.props.translate
        const text =
          typeof translate === 'function'
            ? fill(translate('sidebar.crash'), { message: this.state.message })
            : 'Session categories: ' + this.state.message
        return h(
          'div',
          { className: 'scs-root' },
          h('style', null, sidebarCss),
          h('div', { className: 'scs-notice', role: 'alert' }, text),
        )
      }
    }

    // --------------------------------------------------------------- plugin
    return {
      inject: ['slots', 'locale', 'uiWorkspace', 'layout', 'sessions'],
      __test: { buildSidebarModel, relativeTime, shouldDefaultCollapse },
      apply(ctx) {
        const uiWorkspace = ctx.get('uiWorkspace')
        const layout = ctx.get('layout')
        const sessions = ctx.get('sessions')
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-categories: dictionaries')
        const translate = ctx.locale.bind(NS)
        const openSession = (sessionId) => {
          try {
            if (uiWorkspace && typeof uiWorkspace.openSession === 'function') uiWorkspace.openSession(sessionId)
          } catch {
            // Opening is a convenience; a failed navigation must not break the page.
          }
        }
        const openManagement = () => {
          try {
            if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(PANEL_ID)
          } catch {
            // Navigation is a convenience; a failed switch must not break the sidebar.
          }
        }
        ctx.slots.inject('main', () =>
          ctx.slots.register(
            { name: 'main', key: PANEL_ID, locale: NS },
            (pageProps) =>
              h(
                PageBoundary,
                { translate },
                h(SessionCategoriesPage, { ...pageProps, scTranslate: translate, openSession }),
              ),
          ),
        )
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 15,
              label: () => translate('panel.label'),
            },
            SidebarIcon,
          ),
        )
        ctx.slots.inject('sidebar.workspaces', () =>
          ctx.slots.register(
            {
              name: 'sidebar.workspaces',
              locale: NS,
              priority: -1,
            },
            (slotProps) =>
              h(
                SidebarBoundary,
                { translate },
                h(CategorySidebar, {
                  ...slotProps,
                  scTranslate: translate,
                  scSessions: sessions,
                  openSession,
                  openManagement,
                }),
              ),
          ),
        )
      },
    }
  },
})

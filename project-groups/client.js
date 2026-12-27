/**
 * Client half of the project-groups bundle.
 *
 * Adds a Projects page (a `main` panel keyed `project-groups` plus its
 * `sidebar.panellist` icon). It reads the index the Host half publishes at
 * `<root>/.dsh-project-groups/index.json` through the existing
 * `workspaceFiles` Remote and groups every conversation by the project it was
 * classified into. A view switch keeps the official Workspace grouping
 * one click away; the shipped sidebar itself is never replaced.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-project-groups',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'projectGroups'
    const PANEL_ID = 'project-groups'
    const INDEX_PATH = '\\.dsh-project-groups\\index.json'
    const MODE_KEY = 'dsh.projectGroups.mode'

    // ------------------------------------------------------------------ i18n
    const zh = {
      'panel.label': '项目',
      'title': '项目',
      'subtitle': '按项目浏览工作区里的会话；归类由插件根据会话中出现的目录自动推断。',
      'rootLabel': '根目录',
      'refresh': '刷新',
      'loading': '正在读取分类索引…',
      'modeProject': '项目分类',
      'modeWorkspace': '官方工作区',
      'projects': '项目',
      'projectsHint': '每个项目下列出归到它的会话。',
      'unclassified': '未归类',
      'unclassifiedHint': '没能从会话内容里判断项目的会话；可用 /project <名称> 手动指定。',
      'registered': '已注册为工作区',
      'register': '注册为项目',
      'registerAndNew': '注册并新建会话',
      'newSession': '新建会话',
      'emptyProjects': '还没有可识别的项目目录。',
      'emptyGroup': '这里还没有会话。',
      'emptyWorkspaces': '还没有注册任何工作区。',
      'sessionCount': '个会话',
      'hint': '纠正归类：在任意会话里输入 /project 查看、/project <名称> 指定、/project off 清除。',
      'officialHint': '这是官方的分组（工作区 → 会话），与侧栏列表一致。',
      'indexMissing': '还没有分类索引：Host 侧插件首次启动会生成它，稍等后点“刷新”。',
      'overrides': '手动指定',
      'auto': '自动推断',
      'cwdSource': '按目录',
      'noRemote': '浏览器端还没有可用的 workspaceFiles 通道，无法读取分类索引。',
      'noSession': '还没有任何会话可用于读取工作区文件。',
      'busy': '处理中…',
    }
    const en = {
      'panel.label': 'Projects',
      'title': 'Projects',
      'subtitle': 'Browse the conversations of your workspace by project. Classifications are inferred from the directories a conversation touched.',
      'rootLabel': 'Root',
      'refresh': 'Refresh',
      'loading': 'Reading the classification index…',
      'modeProject': 'By project',
      'modeWorkspace': 'Official workspaces',
      'projects': 'Projects',
      'projectsHint': 'Each project lists the conversations classified into it.',
      'unclassified': 'Unclassified',
      'unclassifiedHint': 'Conversations whose project could not be inferred; run /project <name> to set one.',
      'registered': 'Registered as a workspace',
      'register': 'Register as project',
      'registerAndNew': 'Register and start a session',
      'newSession': 'New session',
      'emptyProjects': 'No project directory was detected yet.',
      'emptyGroup': 'No conversation here yet.',
      'emptyWorkspaces': 'No workspace is registered yet.',
      'sessionCount': 'sessions',
      'hint': 'Fix a classification: type /project to inspect, /project <name> to set, /project off to clear.',
      'officialHint': 'The official grouping (workspace → conversations), matching the sidebar list.',
      'indexMissing': 'No classification index yet: the Host half writes it on first start. Wait a moment and press Refresh.',
      'overrides': 'manual',
      'auto': 'inferred',
      'cwdSource': 'by directory',
      'noRemote': 'The browser has no workspaceFiles channel, so the classification index cannot be read.',
      'noSession': 'There is no conversation available to authorize a workspace file read.',
      'busy': 'Working…',
    }

    // --------------------------------------------------------------- helpers
    function normPath(value) {
      return String(value || '')
        .replace(/\//g, '\\')
        .replace(/\\+$/, '')
        .toLowerCase()
    }

    function trimPath(value) {
      return String(value || '').replace(/[\\/]+$/, '')
    }

    function isUnder(parent, child) {
      const a = normPath(parent)
      const b = normPath(child)
      if (!a || !b || a === b) return false
      return b.indexOf(a + '\\') === 0
    }

    function deriveRoot(items) {
      const paths = (items || []).map((item) => trimPath(item && item.path)).filter(Boolean)
      if (paths.length === 0) return ''
      const ancestors = paths.filter((candidate) => paths.some((other) => isUnder(candidate, other)))
      const pool = ancestors.length > 0 ? ancestors : paths
      return pool.slice().sort((a, b) => a.length - b.length)[0]
    }

    function messageOf(error) {
      if (error === undefined || error === null) return 'unknown error'
      if (typeof error === 'string') return error
      if (typeof error.message === 'string' && error.message) return error.message
      return String(error)
    }

    function pad2(value) {
      return value < 10 ? '0' + value : String(value)
    }

    function formatTime(stamp) {
      if (!stamp) return ''
      const date = new Date(stamp)
      if (Number.isNaN(date.getTime())) return ''
      return (
        date.getFullYear() +
        '-' +
        pad2(date.getMonth() + 1) +
        '-' +
        pad2(date.getDate()) +
        ' ' +
        pad2(date.getHours()) +
        ':' +
        pad2(date.getMinutes())
      )
    }

    function readMode() {
      try {
        const value = window.localStorage.getItem(MODE_KEY)
        if (value === 'workspace' || value === 'project') return value
      } catch {}
      return 'project'
    }

    function writeMode(mode) {
      try {
        window.localStorage.setItem(MODE_KEY, mode)
      } catch {}
    }

    // -------------------------------------------------------------- styling
    const css = [
      '.pg-page{box-sizing:border-box;height:100%;overflow:auto;padding:28px 32px 96px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.5}',
      '.pg-page *{box-sizing:border-box}',
      '.pg-head{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;margin-bottom:16px;flex-wrap:wrap}',
      '.pg-title{margin:0;font-size:20px;font-weight:600;letter-spacing:.2px}',
      '.pg-sub{margin:6px 0 0;max-width:70ch;color:var(--dsw-alias-label-secondary);font-size:13px}',
      '.pg-tools{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
      '.pg-seg{display:inline-flex;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;overflow:hidden;background:var(--dsw-alias-bg-layer-1)}',
      '.pg-seg button{appearance:none;border:0;background:transparent;font:inherit;font-size:13px;color:var(--dsw-alias-label-secondary);padding:5px 12px;cursor:pointer}',
      '.pg-seg button + button{border-left:1px solid var(--dsw-alias-border-l1)}',
      '.pg-seg button[aria-pressed="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:600}',
      '.pg-root{display:flex;align-items:center;gap:8px}',
      '.pg-root-label{color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.pg-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;padding:2px 6px;max-width:44ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pg-btn{appearance:none;cursor:pointer;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:7px;padding:4px 10px;white-space:nowrap}',
      '.pg-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}',
      '.pg-btn:disabled{opacity:.55;cursor:default}',
      '.pg-btn-primary{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      '.pg-section{margin-bottom:26px}',
      '.pg-section-title{margin:0;font-size:13px;font-weight:600;letter-spacing:.2px}',
      '.pg-section-hint{margin:4px 0 10px;color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.pg-list{display:flex;flex-direction:column;gap:8px}',
      '.pg-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;overflow:hidden}',
      '.pg-row{display:flex;align-items:center;gap:10px;padding:8px 10px;min-height:40px;flex-wrap:wrap}',
      '.pg-rowmain{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto;background:transparent;border:0;padding:0;font:inherit;color:inherit;text-align:left;cursor:pointer}',
      '.pg-chevron{width:12px;flex:0 0 12px;color:var(--dsw-alias-label-secondary);font-size:10px;line-height:1}',
      '.pg-name{font-weight:600;flex:0 0 auto;max-width:36ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pg-path{color:var(--dsw-alias-label-secondary);font-size:12px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}',
      '.pg-badge{flex:0 0 auto;color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.pg-tag{flex:0 0 auto;font-size:11px;padding:1px 6px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary)}',
      '.pg-tag-on{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}',
      '.pg-actions{display:flex;align-items:center;gap:6px;flex:0 0 auto;margin-left:auto}',
      '.pg-sessions{display:flex;flex-direction:column;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.pg-session{display:flex;align-items:center;gap:10px;width:100%;background:transparent;border:0;border-top:1px solid var(--dsw-alias-border-l1);padding:7px 10px 7px 30px;font:inherit;color:inherit;text-align:left;cursor:pointer}',
      '.pg-session:first-child{border-top:0}',
      '.pg-session:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.pg-sessiontitle{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.pg-dot{flex:0 0 auto;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary)}',
      '.pg-time{flex:0 0 auto;color:var(--dsw-alias-label-secondary);font-size:12px;font-variant-numeric:tabular-nums}',
      '.pg-empty{color:var(--dsw-alias-label-secondary);font-size:13px;padding:10px 12px;border:1px dashed var(--dsw-alias-border-l1);border-radius:10px}',
      '.pg-note{margin:0 0 16px;padding:8px 12px;border-radius:8px;font-size:13px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}',
      '.pg-note-error{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}',
      '.pg-hint{margin:8px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px}',
    ].join('\n')

    // ------------------------------------------------------------ components
    function ProjectsIcon(props) {
      const size = props.size || 16
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: size,
          height: size,
          fill: 'none',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block' },
        },
        h('path', {
          d: 'M1.9 4.15c0-.69.56-1.25 1.25-1.25h2.72c.33 0 .65.13.88.37l.7.72h5.35c.69 0 1.25.56 1.25 1.25v6.6c0 .69-.56 1.25-1.25 1.25H3.15c-.69 0-1.25-.56-1.25-1.25v-7.7Z',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }),
        h('path', { d: 'M5.4 9.6h5.2M5.4 7.2h3.1', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' })
      )
    }

    class PageBoundary extends React.Component {
      constructor(boundaryProps) {
        super(boundaryProps)
        this.state = { failed: false, message: '' }
      }

      static getDerivedStateFromError(failure) {
        return { failed: true, message: messageOf(failure) }
      }

      componentDidCatch(failure) {
        console.error('project-groups: page crashed', failure)
      }

      render() {
        if (this.state.failed) {
          return h(
            'div',
            { className: 'pg-page' },
            h('style', null, css),
            h('div', { className: 'pg-note pg-note-error' }, 'Projects page failed to render: ' + this.state.message)
          )
        }
        return this.props.children
      }
    }

    function modeLabel(t, mode) {
      return mode === 'workspace' ? t('modeWorkspace') : t('modeProject')
    }

    function ProjectGroupsPage(pageProps) {
      const props = pageProps
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const useWorkspaces = props.useWorkspaces
      const useSessions = props.useSessions
      const openSession = props.openSession
      const startSession = props.startSession
      const createWorkspace = props.createWorkspace
      const readIndexFile = props.readIndexFile

      const items = useWorkspaces((state) => state.items)
      const archivedIds = useWorkspaces((state) => state.archivedSessionIds)
      const summaries = useSessions((state) => state.byId)
      const sessionIds = useSessions((state) => state.ids)

      const [mode, setMode] = React.useState(readMode)
      const [refreshToken, setRefreshToken] = React.useState(0)
      const [index, setIndex] = React.useState({ state: 'loading' })
      const [expanded, setExpanded] = React.useState({})
      const [busy, setBusy] = React.useState('')
      const [error, setError] = React.useState('')

      const root = React.useMemo(() => {
        if (index.state === 'ready' && index.value && index.value.root) return index.value.root
        return deriveRoot(items)
      }, [items, index])

      const indexCandidates = React.useMemo(() => {
        const paths = []
        const derived = deriveRoot(items)
        if (derived) paths.push(derived)
        for (const item of items || []) if (item && item.path) paths.push(trimPath(item.path))
        const seen = new Set()
        const out = []
        for (const path of paths) {
          const key = normPath(path)
          if (!key || seen.has(key)) continue
          seen.add(key)
          out.push(path + INDEX_PATH)
        }
        return out
      }, [items])

      const authorizer = React.useMemo(() => {
        const ids = sessionIds || []
        const derived = deriveRoot(items)
        for (const id of ids) {
          const summary = (summaries || {})[id]
          if (summary && summary.cwd && derived && isUnder(derived, summary.cwd)) return id
        }
        return ids.length > 0 ? ids[0] : ''
      }, [sessionIds, summaries, items])

      React.useEffect(() => {
        if (!readIndexFile) {
          setIndex({ state: 'error', message: t('noRemote') })
          return undefined
        }
        if (indexCandidates.length === 0) {
          setIndex({ state: 'error', message: t('indexMissing') })
          return undefined
        }
        if (!authorizer) {
          setIndex({ state: 'error', message: t('noSession') })
          return undefined
        }
        let cancelled = false
        setIndex({ state: 'loading' })
        Promise.resolve()
          .then(() => readIndexFile(authorizer, indexCandidates))
          .then((value) => {
            if (!cancelled) setIndex({ state: 'ready', value })
          })
          .catch((failure) => {
            if (!cancelled) setIndex({ state: 'error', message: messageOf(failure) })
          })
        return () => {
          cancelled = true
        }
      }, [indexCandidates, authorizer, refreshToken])

      const archived = React.useMemo(() => new Set(archivedIds || []), [archivedIds])

      const pathToWorkspace = React.useMemo(() => {
        const table = new Map()
        for (const item of items || []) table.set(normPath(item.path), item)
        return table
      }, [items])

      const rows = React.useMemo(() => {
        const list = []
        for (const id of sessionIds || []) {
          const summary = (summaries || {})[id]
          if (!summary) continue
          if (summary.origin === 'subagent') continue
          if (summary.blank) continue
          if (archived.has(id)) continue
          list.push(summary)
        }
        list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        return list
      }, [sessionIds, summaries, archived])

      const projectOf = React.useCallback(
        (id) => {
          if (index.state !== 'ready' || !index.value || !index.value.sessions) return null
          const info = index.value.sessions[id]
          return info && info.project ? info.project : null
        },
        [index]
      )

      const grouped = React.useMemo(() => {
        const map = new Map()
        for (const summary of rows) {
          const project = projectOf(summary.id)
          const key = project || ''
          if (!map.has(key)) map.set(key, [])
          map.get(key).push(summary)
        }
        return map
      }, [rows, projectOf])

      const projects = (index.state === 'ready' && index.value && index.value.projects) || []

      const guard = React.useCallback(async (key, operation) => {
        setBusy(key)
        setError('')
        try {
          await operation()
        } catch (failure) {
          setError(messageOf(failure))
        } finally {
          setBusy('')
        }
      }, [])

      const toggle = React.useCallback((key) => {
        setExpanded((previous) => {
          const next = { ...previous }
          const current = next[key] === undefined ? true : next[key]
          next[key] = !current
          return next
        })
      }, [])

      const doRegister = (path) =>
        guard('register:' + path, async () => {
          await createWorkspace(path)
        })

      const doRegisterAndStart = (path) =>
        guard('start:' + path, async () => {
          const workspace = await createWorkspace(path)
          if (workspace && workspace.workspaceId) startSession(workspace.workspaceId)
        })

      const doStart = (workspaceId) =>
        guard('start:' + workspaceId, async () => {
          startSession(workspaceId)
        })

      const doOpen = (id) => {
        try {
          openSession(id)
        } catch (failure) {
          setError(messageOf(failure))
        }
      }

      function sessionButton(summary) {
        return h(
          'button',
          {
            type: 'button',
            className: 'pg-session',
            key: 's-' + summary.id,
            title: summary.displayTitle,
            onClick: () => doOpen(summary.id),
          },
          summary.running ? h('span', { className: 'pg-dot' }) : null,
          h('span', { className: 'pg-sessiontitle' }, summary.displayTitle || summary.id),
          h('span', { className: 'pg-time' }, formatTime(summary.updatedAt))
        )
      }

      function expandableCard(key, title, subtitle, extra, list, meta) {
        const isOpen = expanded[key] === undefined ? true : expanded[key]
        return h(
          'div',
          { className: 'pg-card', key: 'card-' + key },
          h(
            'div',
            { className: 'pg-row' },
            h(
              'button',
              {
                type: 'button',
                className: 'pg-rowmain',
                onClick: () => toggle(key),
                'aria-expanded': isOpen ? 'true' : 'false',
              },
              h('span', { className: 'pg-chevron' }, isOpen ? '▾' : '▸'),
              h('span', { className: 'pg-name' }, title),
              subtitle ? h('span', { className: 'pg-path', title: subtitle }, subtitle) : null,
              meta ? h('span', { className: 'pg-badge' }, meta) : null
            ),
            extra ? h('div', { className: 'pg-actions' }, extra) : null
          ),
          isOpen
            ? h(
                'div',
                { className: 'pg-sessions' },
                list.length === 0
                  ? h('div', { className: 'pg-empty', style: { margin: '8px 10px' } }, t('emptyGroup'))
                  : list.map(sessionButton)
              )
            : null
        )
      }

      let body = null
      if (mode === 'workspace') {
        const cards = (items || []).map((workspace) => {
          const list = (workspace.sessionIds || [])
            .map((id) => (summaries || {})[id])
            .filter((summary) => summary && summary.origin !== 'subagent' && !summary.blank && !archived.has(summary.id))
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
          const extra = h(
            'button',
            {
              type: 'button',
              className: 'pg-btn',
              disabled: busy !== '',
              onClick: () => doStart(workspace.workspaceId),
              key: 'new-' + workspace.workspaceId,
            },
            t('newSession')
          )
          return expandableCard(
            'ws-' + workspace.workspaceId,
            workspace.title || workspace.path,
            workspace.path,
            extra,
            list,
            String(list.length) + ' ' + t('sessionCount')
          )
        })
        body = [
          h('p', { className: 'pg-section-hint', key: 'hint' }, t('officialHint')),
          h(
            'div',
            { className: 'pg-list', key: 'list' },
            cards.length === 0 ? h('div', { className: 'pg-empty' }, t('emptyWorkspaces')) : cards
          ),
        ]
      } else {
        const projectCards = projects.map((project) => {
          const name = project.name
          const workspace = pathToWorkspace.get(normPath(project.path))
          const list = grouped.get(name) || []
          const extra = [
            workspace
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'pg-btn',
                    disabled: busy !== '',
                    onClick: () => doStart(workspace.workspaceId),
                    key: 'new-' + name,
                  },
                  t('newSession')
                )
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'pg-btn',
                    disabled: busy !== '',
                    onClick: () => doRegister(project.path),
                    key: 'reg-' + name,
                  },
                  t('register')
                ),
            workspace
              ? null
              : h(
                  'button',
                  {
                    type: 'button',
                    className: 'pg-btn pg-btn-primary',
                    disabled: busy !== '',
                    onClick: () => doRegisterAndStart(project.path),
                    key: 'regnew-' + name,
                  },
                  t('registerAndNew')
                ),
            h(
              'span',
              { className: 'pg-tag' + (workspace ? ' pg-tag-on' : ''), key: 'tag-' + name },
              workspace ? t('registered') : ''
            ),
          ].filter(Boolean)
          return expandableCard(
            'p-' + name,
            name,
            project.path,
            extra,
            list,
            String(list.length) + ' ' + t('sessionCount')
          )
        })
        const unclassified = grouped.get('') || []
        const unclassifiedCard =
          unclassified.length > 0
            ? expandableCard('p-', t('unclassified'), '', null, unclassified, String(unclassified.length) + ' ' + t('sessionCount'))
            : null
        body = [
          h('p', { className: 'pg-section-hint', key: 'hint' }, t('projectsHint')),
          index.state === 'error'
            ? h('div', { className: 'pg-note pg-note-error', key: 'idx' }, t('indexMissing') + ' ' + index.message)
            : null,
          index.state === 'loading' ? h('div', { className: 'pg-empty', key: 'loading' }, t('loading')) : null,
          h(
            'div',
            { className: 'pg-list', key: 'list' },
            projectCards.length === 0
              ? h('div', { className: 'pg-empty', key: 'empty' }, t('emptyProjects'))
              : projectCards.concat(unclassifiedCard ? [unclassifiedCard] : [])
          ),
          unclassified.length > 0 ? h('p', { className: 'pg-hint', key: 'uhint' }, t('unclassifiedHint')) : null,
        ]
      }

      return h(
        'div',
        { className: 'pg-page' },
        h('style', null, css),
        h(
          'header',
          { className: 'pg-head' },
          h(
            'div',
            null,
            h('h1', { className: 'pg-title' }, t('title')),
            h('p', { className: 'pg-sub' }, t('subtitle'))
          ),
          h(
            'div',
            { className: 'pg-tools' },
            h(
              'div',
              { className: 'pg-seg' },
              h(
                'button',
                {
                  type: 'button',
                  'aria-pressed': mode === 'project' ? 'true' : 'false',
                  onClick: () => {
                    setMode('project')
                    writeMode('project')
                  },
                },
                t('modeProject')
              ),
              h(
                'button',
                {
                  type: 'button',
                  'aria-pressed': mode === 'workspace' ? 'true' : 'false',
                  onClick: () => {
                    setMode('workspace')
                    writeMode('workspace')
                  },
                },
                t('modeWorkspace')
              )
            ),
            h(
              'div',
              { className: 'pg-root' },
              h('span', { className: 'pg-root-label' }, t('rootLabel')),
              h('code', { className: 'pg-code', title: root }, root || '—')
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'pg-btn',
                disabled: index.state === 'loading',
                onClick: () => setRefreshToken((value) => value + 1),
              },
              index.state === 'loading' ? t('loading') : t('refresh')
            )
          )
        ),
        error ? h('div', { className: 'pg-note pg-note-error' }, error) : null,
        body,
        h('p', { className: 'pg-hint' }, modeLabel(t, mode) + ' · ' + t('hint'))
      )
    }

    // --------------------------------------------------------------- plugin
    return {
      inject: ['slots', 'locale', 'uiWorkspace', 'workspaces', 'remote', 'remote.workspaceFiles'],
      apply(ctx) {
        const uiWorkspace = ctx.get('uiWorkspace')
        const workspaces = ctx.get('workspaces')
        const remote = ctx.get('remote')

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'project-groups: dictionaries')
        const translate = ctx.locale.bind(NS)

        const readIndexFile = async (sessionId, candidatePaths) => {
          if (!remote || !remote.workspaceFiles || typeof remote.workspaceFiles.read !== 'function') {
            throw new Error(translate('noRemote'))
          }
          const candidates = Array.isArray(candidatePaths) ? candidatePaths : [candidatePaths]
          let lastError = null
          for (const path of candidates) {
            if (typeof path !== 'string' || path.length === 0) continue
            try {
              const controller = new AbortController()
              const result = await remote.workspaceFiles.read(sessionId, path, {}, controller.signal)
              if (!result || result.ok !== true) {
                lastError = new Error(messageOf(result && result.error))
                continue
              }
              const text = result.value && result.value.text
              if (typeof text !== 'string' || text.length === 0) {
                lastError = new Error('empty index')
                continue
              }
              return JSON.parse(text)
            } catch (failure) {
              lastError = failure
            }
          }
          throw lastError || new Error('no candidate path for the index')
        }

        const face = () => ({
          openSession: (sessionId) => {
            if (uiWorkspace) uiWorkspace.openSession(sessionId)
          },
          startSession: (workspaceId) => {
            if (uiWorkspace) uiWorkspace.startSession(workspaceId)
          },
          createWorkspace: (path) => {
            if (!workspaces) return Promise.reject(new Error('the workspace controller is unavailable'))
            return workspaces.create({ path })
          },
          readIndexFile,
        })

        ctx.slots.inject('main', () =>
          ctx.slots.register(
            {
              name: 'main',
              key: PANEL_ID,
              locale: NS,
              inject: face,
            },
            (pageProps) => h(PageBoundary, null, h(ProjectGroupsPage, pageProps))
          )
        )

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 20,
              label: () => translate('panel.label'),
            },
            ProjectsIcon
          )
        )
      },
    }
  },
})

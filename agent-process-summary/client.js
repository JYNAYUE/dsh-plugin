/**
 * Client half of the agent-process-summary bundle.
 *
 * Registers a custom Chat row (`agent-process-summary`) that renders exactly
 * one line above each visible assistant reply: the model-generated summary of
 * what the agent did between the previous reply and this one, or a short
 * "summarizing…" line while that request is in flight. The process detail
 * itself never reaches the browser.
 *
 * The Chat row is produced by a Conversation event definition: every visible
 * `assistant/message` append starts one node, anchored just after the last
 * process event of that segment (or just before the reply when no process was
 * observed).
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-agent-process-summary',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'agentProcessSummary'
    const KIND = 'agent-process-summary'
    const PROJECTION = 'agentProcessSummary'
    const POLL_INTERVAL_MS = 1500
    const POLL_ATTEMPTS = 8
    const PREVIEW_CHARS = 100
    const PROMPT_URL = '/agent-process-summary/prompt'

    const zh = {
      'summary.label': '过程概述',
      'summary.boundaryLabel': '插话前的过程',
      'summary.pending': '正在总结这段过程…',
      'summary.expand': '展开',
      'summary.collapse': '收起',
      'usage.label': '过程概述',
      'usage.calls': '次',
      'usage.session': '本会话',
      'usage.total': '总计',
      'settings.label': '过程概述',
      'settings.title': 'Agent 过程概述',
      'settings.total': '累计用量',
      'settings.empty': '还没有任何概述请求。',
      'settings.promptLabel': '自定义提示词',
      'settings.overrideLabel': '完全替换内置提示词（勾选后不保留默认规则，只自动追加数据段落）',
      'settings.promptHint': '会追加到内置提示词之后；留空则使用 cordis.patch.yml 里的 modelSummary.instructions。',
      'settings.promptPlaceholder': '例如：多强调为什么选择这个方案，少罗列文件。',
      'settings.promptPlaceholderOverride': '在这里写完整提示词；插件会在后面附上用户要求、过程记录和回复节选。',
      'settings.save': '保存',
      'settings.clear': '清空',
      'settings.saved': '已保存，下一次概述立即使用',
      'settings.loading': '加载中…',
      'settings.failed': '保存失败',
      'settings.fallback': '当前配置的 instructions',
      'settings.previewLabel': '当前生效的提示词',
      'settings.previewHint': '下面是实际发给模型的提示词结构；尖括号里是每次动态填入的内容。',
      'settings.sourceCustom': '当前使用：自定义提示词',
      'settings.sourceFallback': '当前使用：配置中的 instructions',
      'settings.sourceOverride': '当前使用：自定义提示词（替换内置规则）',
    }
    const en = {
      'summary.label': 'Process summary',
      'summary.boundaryLabel': 'Process before your message',
      'summary.pending': 'Summarizing this process…',
      'summary.expand': 'Expand',
      'summary.collapse': 'Collapse',
      'usage.label': 'Process summary',
      'usage.calls': 'calls',
      'usage.session': 'session',
      'usage.total': 'total',
      'settings.label': 'Process summary',
      'settings.title': 'Agent process summary',
      'settings.total': 'Lifetime usage',
      'settings.empty': 'No summary request has been made yet.',
      'settings.promptLabel': 'Custom prompt',
      'settings.overrideLabel': 'Replace the built-in prompt entirely (only the data block is appended)',
      'settings.promptHint': 'Appended to the built-in prompt. Leave empty to use modelSummary.instructions from cordis.patch.yml.',
      'settings.promptPlaceholder': 'For example: emphasize why a choice was made and list fewer files.',
      'settings.promptPlaceholderOverride': 'Write the complete prompt here; the plugin appends the user request, process record, and reply excerpt.',
      'settings.save': 'Save',
      'settings.clear': 'Clear',
      'settings.saved': 'Saved; the next summary uses it',
      'settings.loading': 'Loading…',
      'settings.failed': 'Save failed',
      'settings.fallback': 'Configured instructions',
      'settings.previewLabel': 'Effective prompt',
      'settings.previewHint': 'This is the prompt structure sent to the model; angle brackets are filled per reply.',
      'settings.sourceCustom': 'Source: custom prompt',
      'settings.sourceFallback': 'Source: modelSummary.instructions',
      'settings.sourceOverride': 'Source: custom prompt (built-in rules replaced)',
    }

    // ---------------------------------------------------- durable cache ----
    // Generated summaries live in Host memory, so they would disappear on a
    // Harness restart. Remember the text in the browser so the row can keep
    // rendering after a restart; the Host stays the only generator.
    const CACHE_KEY = 'dsh.agentProcessSummary.v1'
    const CACHE_PER_SESSION = 200
    let summaryCache = null

    function loadSummaryCache() {
      if (summaryCache !== null) return summaryCache
      summaryCache = {}
      try {
        const raw = window.localStorage.getItem(CACHE_KEY)
        if (typeof raw === 'string' && raw !== '') {
          const parsed = JSON.parse(raw)
          if (parsed && typeof parsed === 'object') summaryCache = parsed
        }
      } catch {
        summaryCache = {}
      }
      return summaryCache
    }

    function cachedSummary(sessionId, messageId) {
      if (sessionId === '' || messageId === '') return ''
      try {
        const bucket = loadSummaryCache()[sessionId]
        const text = bucket && bucket[messageId]
        return typeof text === 'string' ? text.trim() : ''
      } catch {
        return ''
      }
    }

    function rememberSummary(sessionId, messageId, text) {
      if (sessionId === '' || messageId === '' || typeof text !== 'string' || text.trim() === '') return
      try {
        const store = loadSummaryCache()
        const bucket = store[sessionId] && typeof store[sessionId] === 'object' ? store[sessionId] : {}
        const clean = text.trim()
        if (bucket[messageId] === clean) return
        bucket[messageId] = clean
        const order = Array.isArray(bucket.__order) ? bucket.__order.filter((id) => id !== messageId) : []
        order.push(messageId)
        while (order.length > CACHE_PER_SESSION) delete bucket[order.shift()]
        bucket.__order = order
        store[sessionId] = bucket
        window.localStorage.setItem(CACHE_KEY, JSON.stringify(store))
      } catch {
        /* storage may be unavailable or full */
      }
    }

    // ------------------------------------------------------- usage store ----
    // The Host reports per-session usage for its current activation. Bank the
    // last activation of each session when it restarts (the counts decrease),
    // so the plugin page can show a lifetime total across sessions/restarts.
    const USAGE_KEY = 'dsh.agentProcessSummary.usage.v1'
    let usageStore = null

    function loadUsageStore() {
      if (usageStore !== null) return usageStore
      usageStore = { sessions: {} }
      try {
        const raw = window.localStorage.getItem(USAGE_KEY)
        const parsed = raw ? JSON.parse(raw) : null
        if (parsed && typeof parsed === 'object' && parsed.sessions && typeof parsed.sessions === 'object') {
          usageStore = parsed
        }
      } catch {
        usageStore = { sessions: {} }
      }
      return usageStore
    }

    function saveUsageStore() {
      try {
        window.localStorage.setItem(USAGE_KEY, JSON.stringify(usageStore))
      } catch {
        /* storage may be unavailable or full */
      }
    }

    function recordUsage(sessionId, usage) {
      if (sessionId === '' || !usage || typeof usage !== 'object') return
      const total = Number.isFinite(usage.totalTokens) ? usage.totalTokens : 0
      const calls = Number.isFinite(usage.calls) ? usage.calls : 0
      if (total <= 0 && calls <= 0) return
      const store = loadUsageStore()
      const entry =
        store.sessions[sessionId] && typeof store.sessions[sessionId] === 'object'
          ? store.sessions[sessionId]
          : { calls: 0, total: 0, bankedCalls: 0, bankedTotal: 0 }
      if (total < entry.total || calls < entry.calls) {
        entry.bankedTotal = (entry.bankedTotal || 0) + (entry.total || 0)
        entry.bankedCalls = (entry.bankedCalls || 0) + (entry.calls || 0)
        entry.total = 0
        entry.calls = 0
      }
      entry.total = Math.max(entry.total || 0, total)
      entry.calls = Math.max(entry.calls || 0, calls)
      store.sessions[sessionId] = entry
      saveUsageStore()
    }

    /** Lifetime totals across every session this browser has observed. */
    function usageTotals() {
      const store = loadUsageStore()
      const rows = []
      let calls = 0
      let tokens = 0
      for (const [sessionId, entry] of Object.entries(store.sessions)) {
        const sessionCalls = (entry.bankedCalls || 0) + (entry.calls || 0)
        const sessionTokens = (entry.bankedTotal || 0) + (entry.total || 0)
        if (sessionCalls === 0 && sessionTokens === 0) continue
        calls += sessionCalls
        tokens += sessionTokens
        rows.push({ sessionId, calls: sessionCalls, tokens: sessionTokens })
      }
      rows.sort((left, right) => right.tokens - left.tokens)
      return { calls, tokens, rows }
    }

    // ---------------------------------------------------------- helpers ----
    function contentOf(event) {
      const data = event && event.data && typeof event.data === 'object' ? event.data : null
      const message = data && data.message && typeof data.message === 'object' ? data.message : null
      return message && Array.isArray(message.content) ? message.content : null
    }

    function messageIdOf(event) {
      const data = event && event.data && typeof event.data === 'object' ? event.data : null
      const message = data && data.message && typeof data.message === 'object' ? data.message : null
      return message && typeof message.id === 'string' ? message.id : ''
    }

    /** `user/message` carries the message itself as `data`. */
    function userIdOf(event) {
      const data = event && event.data && typeof event.data === 'object' ? event.data : null
      return data && typeof data.id === 'string' ? data.id : ''
    }

    function sourceKindOf(event) {
      const data = event && event.data && typeof event.data === 'object' ? event.data : null
      const message = data && data.message && typeof data.message === 'object' ? data.message : data
      const source = message && message.source && typeof message.source === 'object' ? message.source : null
      return source && typeof source.kind === 'string' ? source.kind : ''
    }

    /** A real user message mid-turn; injected context messages are not boundaries. */
    function isUserInterjection(event) {
      if (!event || event.type !== 'user/message' || event.surfaceOp !== 'append') return false
      const kind = sourceKindOf(event)
      return (kind === '' || kind === 'user' || kind === 'retry') && userIdOf(event) !== ''
    }

    function hasVisibleReply(content) {
      if (!Array.isArray(content)) return false
      for (const block of content) {
        if (!block || typeof block !== 'object') continue
        if (block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') return true
        if (block.type === 'image' || block.type === 'file') return true
      }
      return false
    }

    function isProcessEvent(type) {
      return type === 'tool/call' || type === 'tool/result' || type === 'llm/retry'
    }

    function laneOf(event) {
      if (event && typeof event.sessionId === 'string') return event.sessionId
      const data = event && event.data && typeof event.data === 'object' ? event.data : null
      const message = data && data.message && typeof data.message === 'object' ? data.message : null
      if (message && typeof message.sessionId === 'string') return message.sessionId
      return ''
    }

    // ------------------------------------------------------ components ----
    // The error boundary is a class, so it is created lazily: the factory
    // itself must not depend on class-component support in the runtime React.
    let LazyBoundary = null
    function boundaryClass() {
      if (LazyBoundary === null && React && typeof React.Component === 'function') {
        LazyBoundary = class SummaryBoundary extends React.Component {
          constructor(props) {
            super(props)
            this.state = { failed: false }
          }

          static getDerivedStateFromError() {
            return { failed: true }
          }

          componentDidCatch(error) {
            try {
              console.error('[agent-process-summary] row renderer failed', error)
            } catch {
              /* console may be unavailable */
            }
          }

          render() {
            if (this.state.failed) return null
            return this.props.children
          }
        }
      }
      return LazyBoundary
    }

    function SummaryBoundary(props) {
      const Boundary = boundaryClass()
      if (Boundary === null) return props.children
      return h(Boundary, null, props.children)
    }

    function SummaryBlock(props) {
      const node = props.node && typeof props.node === 'object' ? props.node : null
      const data = node && node.data && typeof node.data === 'object' ? node.data : null
      const id = (data && data.messageId) || ''
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
      const useProjection = props.useProjection
      const translate = typeof props.apsTranslate === 'function' ? props.apsTranslate : (key) => key
      const remoteSession = props.apsRemote

      const entry = typeof useProjection === 'function'
        ? useProjection(PROJECTION, (view) => (id !== '' && view && view.msgs ? view.msgs[id] : undefined))
        : undefined
      const state = entry && typeof entry === 'object' ? entry.aiState : undefined
      const [polled, setPolled] = React.useState(null)
      const [gaveUp, setGaveUp] = React.useState(false)
      const [expanded, setExpanded] = React.useState(false)
      const newestSeq = Number(props.apsNewestReplySeq)
      const replySeq = data && Number.isFinite(data.seq) ? data.seq : NaN
      const isNewest = Number.isFinite(replySeq) && Number.isFinite(newestSeq) && replySeq >= newestSeq - 0.001
      // A user-message row only exists when the Host actually recorded the
      // interrupted process; a plain user turn must never flash a pending line.
      const boundary = data !== null && data.boundary === true
      const entryMissing = entry === undefined
      const entryAi = entry && typeof entry.ai === 'string' ? entry.ai.trim() : ''
      // A record without an AI result yet is unsettled: the Host may have just
      // committed this reply and not published the pending state. Poll instead
      // of waiting for the user's next message to trigger a publication.
      const unsettled = !entryMissing && entryAi === '' && (entry.aiState === undefined || entry.aiState === 'pending')
      const wantPending = boundary
        ? !gaveUp && state === 'pending'
        : !gaveUp && (state === 'pending' || ((entryMissing || unsettled) && isNewest))

      // Reset the polled snapshot and the give-up flag when this row switches.
      React.useEffect(() => {
        setPolled(null)
        setGaveUp(false)
        setExpanded(false)
      }, [id])

      React.useEffect(() => {
        if (!wantPending || id === '' || sessionId === '') return undefined
        if (!remoteSession || typeof remoteSession.projections !== 'function') return undefined
        const controller = new AbortController()
        let cancelled = false
        let timer = null
        let attempts = 0
        const stop = () => {
          cancelled = true
          if (timer !== null) {
            clearTimeout(timer)
            timer = null
          }
          try {
            controller.abort()
          } catch {
            /* already aborted */
          }
        }
        const tick = async () => {
          if (cancelled) return
          attempts += 1
          let found = false
          try {
            const result = await remoteSession.projections({ sessionId }, controller.signal)
            if (cancelled) return
            const values = result && result.ok === true && result.value ? result.value.values : undefined
            const view = values && values[PROJECTION] ? values[PROJECTION] : undefined
            const next = view && view.msgs ? view.msgs[id] : undefined
            if (next && typeof next === 'object') {
              found = true
              setPolled(next)
              const nextAi = typeof next.ai === 'string' && next.ai !== ''
              if (nextAi) return
              if (next.aiState === 'error') return
              // `pending` or no state yet: the Host may still be about to
              // publish the pending state, so keep polling.
            }
          } catch {
            /* a failed poll keeps the pending line and retries below */
          }
          // No entry at all means this reply had no process (or no summary was
          // requested): stop after one probe instead of spinning forever.
          if (!found && entryMissing && attempts >= 1) {
            setGaveUp(true)
            return
          }
          if (cancelled) return
          if (attempts >= POLL_ATTEMPTS) {
            setGaveUp(true)
            return
          }
          timer = setTimeout(tick, POLL_INTERVAL_MS)
        }
        timer = setTimeout(tick, entryMissing ? 800 : 600)
        return stop
      }, [wantPending, entryMissing, id, sessionId, remoteSession])

      const shown = polled && typeof polled === 'object' ? polled : entry
      const shownAi = shown && typeof shown.ai === 'string' ? shown.ai.trim() : ''
      const remembered = shownAi === '' ? cachedSummary(sessionId, id) : ''
      if (shownAi !== '') rememberSummary(sessionId, id, shownAi)
      const ai = shownAi !== '' ? shownAi : remembered
      if (ai !== '') {
        const characters = Array.from(ai)
        const long = characters.length > PREVIEW_CHARS
        const display = long && !expanded ? characters.slice(0, PREVIEW_CHARS).join('') + '…' : ai
        return h(
          'div',
          { className: 'aps-row', title: translate(boundary ? 'summary.boundaryLabel' : 'summary.label') },
          h('style', null, CSS),
          h('span', { className: 'aps-star', 'aria-hidden': 'true' }, '✦'),
          h('span', { className: 'aps-text' }, display),
          long
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'aps-toggle',
                  'aria-expanded': expanded ? 'true' : 'false',
                  onClick: () => setExpanded((value) => !value),
                },
                translate(expanded ? 'summary.collapse' : 'summary.expand'),
              )
            : null,
        )
      }
      if (wantPending && remembered === '') {
        return h(
          'div',
          { className: 'aps-row aps-pending', role: 'status' },
          h('style', null, CSS),
          h('span', { className: 'aps-star', 'aria-hidden': 'true' }, '✦'),
          h('span', { className: 'aps-text' }, translate('summary.pending')),
        )
      }
      return null
    }

    function SummaryUsage(props) {
      const useProjection = typeof props.useProjection === 'function' ? props.useProjection : null
      const view = useProjection === null ? undefined : useProjection(PROJECTION, (value) => value)
      const projected = view && view.usage && typeof view.usage === 'object' ? view.usage : null
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
      const remote = props.apsRemote
      const [polled, setPolled] = React.useState(null)
      const [totals, setTotals] = React.useState(() => usageTotals())

      // The Host writes usage after the reply's last publication, so the
      // projected view may trail. Poll the exact projection for the counter.
      React.useEffect(() => {
        if (!remote || typeof remote.projections !== 'function' || sessionId === '') return undefined
        const controller = new AbortController()
        let cancelled = false
        const tick = async () => {
          try {
            const result = await remote.projections({ sessionId }, controller.signal)
            if (cancelled) return
            const values = result && result.ok === true && result.value ? result.value.values : undefined
            const next = values && values[PROJECTION] ? values[PROJECTION].usage : undefined
            if (next && typeof next === 'object') {
              setPolled(next)
              recordUsage(sessionId, next)
              setTotals(usageTotals())
            }
          } catch {
            /* the next tick retries */
          }
        }
        const first = setTimeout(tick, 1200)
        const timer = setInterval(tick, 3000)
        return () => {
          cancelled = true
          clearTimeout(first)
          clearInterval(timer)
          controller.abort()
        }
      }, [remote, sessionId])

      const usage =
        polled && (!projected || (polled.totalTokens || 0) >= (projected.totalTokens || 0)) ? polled : projected
      const calls = usage && Number.isFinite(usage.calls) ? usage.calls : 0
      const sessionTokens = usage && Number.isFinite(usage.totalTokens) ? usage.totalTokens : 0

      React.useEffect(() => {
        recordUsage(sessionId, usage)
        setTotals(usageTotals())
      }, [sessionId, sessionTokens, calls])

      if (calls <= 0 && totals.tokens <= 0) return null
      const translate = typeof props.apsTranslate === 'function' ? props.apsTranslate : (key) => key
      const suffix = `${translate('usage.session')} ${formatTokens(sessionTokens)} · ${translate('usage.total')} ${formatTokens(totals.tokens)} tokens`
      return h(
        'div',
        { className: 'aps-usage' },
        h('style', null, CSS_USAGE),
        h('span', { className: 'aps-usage-star', 'aria-hidden': 'true' }, '✦'),
        h('span', null, `${translate('usage.label')} · ${calls} ${translate('usage.calls')} · ${suffix}`),
      )
    }

    function SummarySettings(props) {
      const translate = typeof props.apsTranslate === 'function' ? props.apsTranslate : (key) => key
      const [totals, setTotals] = React.useState(() => usageTotals())
      const [prompt, setPrompt] = React.useState('')
      const [mode, setMode] = React.useState('append')
      const [fallback, setFallback] = React.useState('')
      const [template, setTemplate] = React.useState('')
      const [status, setStatus] = React.useState('loading')
      const [error, setError] = React.useState('')

      React.useEffect(() => {
        const timer = setInterval(() => setTotals(usageTotals()), 2000)
        return () => clearInterval(timer)
      }, [])

      React.useEffect(() => {
        let cancelled = false
        fetch(PROMPT_URL, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
          .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
          .then((data) => {
            if (cancelled) return
            setPrompt(data && typeof data.instructions === 'string' ? data.instructions : '')
            setMode(data && data.mode === 'override' ? 'override' : 'append')
            setFallback(data && typeof data.fallback === 'string' ? data.fallback : '')
            setTemplate(data && typeof data.template === 'string' ? data.template : '')
            setStatus('idle')
          })
          .catch((failure) => {
            if (cancelled) return
            setStatus('error')
            setError(String((failure && failure.message) || failure))
          })
        return () => {
          cancelled = true
        }
      }, [])

      const save = (text, nextMode) => {
        setStatus('saving')
        setError('')
        fetch(PROMPT_URL, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ instructions: text, mode: nextMode === 'override' ? 'override' : 'append' }),
        })
          .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
          .then((data) => {
            setPrompt(data && typeof data.instructions === 'string' ? data.instructions : text)
            if (data && typeof data.template === 'string') setTemplate(data.template)
            setStatus('saved')
          })
          .catch((failure) => {
            setStatus('error')
            setError(String((failure && failure.message) || failure))
          })
      }

      const disabled = status === 'loading' || status === 'saving'
      return h(
        'div',
        { className: 'aps-settings' },
        h('style', null, CSS_SETTINGS),
        h('h3', { className: 'aps-settings-title' }, translate('settings.title')),
        h(
          'p',
          { className: 'aps-settings-total' },
          `${translate('settings.total')}: ${totals.calls} ${translate('usage.calls')} · ${formatTokens(totals.tokens)} tokens`,
        ),
        totals.rows.length === 0
          ? h('p', { className: 'aps-settings-note' }, translate('settings.empty'))
          : h(
              'ul',
              { className: 'aps-settings-list' },
              totals.rows.slice(0, 10).map((row) =>
                h(
                  'li',
                  { key: row.sessionId, className: 'aps-settings-row' },
                  `${String(row.sessionId).slice(0, 8)} · ${row.calls} ${translate('usage.calls')} · ${formatTokens(row.tokens)} tokens`,
                ),
              ),
            ),
        h('label', { className: 'aps-settings-label' }, translate('settings.promptLabel')),
        h(
          'label',
          { className: 'aps-settings-check' },
          h('input', {
            type: 'checkbox',
            checked: mode === 'override',
            disabled,
            onChange: (event) => {
              setMode(event.target.checked ? 'override' : 'append')
              if (status === 'saved' || status === 'error') setStatus('idle')
            },
          }),
          h('span', null, translate('settings.overrideLabel')),
        ),
        h('textarea', {
          className: 'aps-settings-textarea',
          value: prompt,
          placeholder:
            mode === 'override'
              ? translate('settings.promptPlaceholderOverride')
              : translate('settings.promptPlaceholder'),
          disabled,
          onChange: (event) => {
            setPrompt(event.target.value)
            if (status === 'saved' || status === 'error') setStatus('idle')
          },
        }),
        h('p', { className: 'aps-settings-note' }, translate('settings.promptHint')),
        fallback !== ''
          ? h('p', { className: 'aps-settings-note' }, `${translate('settings.fallback')}: ${fallback}`)
          : null,
        h(
          'div',
          { className: 'aps-settings-actions' },
          h(
            'button',
            { type: 'button', className: 'aps-settings-button', disabled: disabled, onClick: () => save(prompt, mode) },
            translate('settings.save'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'aps-settings-button',
              disabled: disabled,
              onClick: () => {
                setPrompt('')
                save('', mode)
              },
            },
            translate('settings.clear'),
          ),
          h(
            'span',
            { className: status === 'error' ? 'aps-settings-status aps-settings-error' : 'aps-settings-status' },
            status === 'loading'
              ? translate('settings.loading')
              : status === 'saving'
                ? translate('settings.loading')
                : status === 'saved'
                  ? translate('settings.saved')
                  : status === 'error'
                    ? `${translate('settings.failed')}: ${error}`
                    : '',
          ),
        ),
        h(
          'p',
          { className: 'aps-settings-source' },
          prompt.trim() === ''
            ? translate('settings.sourceFallback')
            : mode === 'override'
              ? translate('settings.sourceOverride')
              : translate('settings.sourceCustom'),
        ),
        h('label', { className: 'aps-settings-label' }, translate('settings.previewLabel')),
        h('p', { className: 'aps-settings-note' }, translate('settings.previewHint')),
        h('pre', { className: 'aps-settings-preview' }, template),
      )
    }

    function formatTokens(value) {
      const number = Number.isFinite(value) ? value : 0
      if (number >= 1000000) return `${(number / 1000000).toFixed(1)}M`
      if (number >= 1000) return `${(number / 1000).toFixed(1)}k`
      return String(number)
    }

    const CSS = [
      '.aps-row{display:flex;align-items:flex-start;gap:7px;margin:4px 0 0;padding:5px 10px;',
      'border:1px solid var(--dsw-alias-border-l1);border-radius:8px;',
      'background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);',
      'font-size:12px;line-height:1.5;letter-spacing:.01em;overflow-wrap:anywhere}',
      '.aps-star{flex:none;color:var(--dsw-alias-brand-primary);font-size:12px;line-height:1.5}',
      '.aps-text{color:var(--dsw-alias-label-primary);min-width:0}',
      '.aps-toggle{flex:none;margin-left:auto;background:none;border:0;padding:0 2px;',
      'color:var(--dsw-alias-brand-primary);font-size:12px;line-height:1.5;cursor:pointer;',
      'font-family:inherit}',
      '.aps-toggle:hover{text-decoration:underline}',
      '.aps-pending .aps-text{color:var(--dsw-alias-label-secondary);animation:aps-pulse 1.6s ease-in-out infinite}',
      '@keyframes aps-pulse{0%,100%{opacity:.55}50%{opacity:1}}',
      '@media (prefers-reduced-motion: reduce){.aps-pending .aps-text{animation:none}}',
    ].join('')

    const CSS_USAGE = [
      '.aps-usage{display:flex;align-items:center;gap:6px;padding:2px 2px 0;',
      'color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.5;',
      'letter-spacing:.01em;user-select:none}',
      '.aps-usage-star{color:var(--dsw-alias-brand-primary);font-size:11px}',
    ].join('')

    const CSS_SETTINGS = [
      '.aps-settings{display:flex;flex-direction:column;gap:8px;padding:4px 0;color:var(--dsw-alias-label-primary)}',
      '.aps-settings-title{margin:0;font-size:15px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.aps-settings-total{margin:0;color:var(--dsw-alias-label-primary);font-size:13px}',
      '.aps-settings-list{margin:0;padding-left:18px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.7}',
      '.aps-settings-row{overflow-wrap:anywhere}',
      '.aps-settings-note{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6}',
      '.aps-settings-label{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:600}',
      '.aps-settings-check{display:flex;align-items:flex-start;gap:8px;color:var(--dsw-alias-label-secondary);',
      'font-size:12px;line-height:1.6;cursor:pointer}',
      '.aps-settings-textarea{box-sizing:border-box;width:100%;min-height:96px;resize:vertical;',
      'border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);',
      'color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.6;padding:8px}',
      '.aps-settings-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.aps-settings-button{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;',
      'background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);',
      'font-size:12px;line-height:1.4;padding:4px 12px;cursor:pointer}',
      '.aps-settings-button:disabled{opacity:.5;cursor:default}',
      '.aps-settings-status{color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.aps-settings-source{color:var(--dsw-alias-label-primary);font-size:12px;margin:0}',
      '.aps-settings-preview{box-sizing:border-box;margin:0;max-height:260px;overflow:auto;white-space:pre-wrap;',
      'overflow-wrap:anywhere;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;',
      'background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);',
      'font-size:11px;line-height:1.6;padding:8px}',
      '.aps-settings-error{color:var(--dsw-alias-state-error-primary)}',
    ].join('')

    // --------------------------------------------------------------- plugin
    return {
      inject: ['slots', 'locale', 'uiConversation', 'remote', 'remote.session'],
      apply(ctx) {
        const uiConversation = ctx.get('uiConversation')
        if (!uiConversation || !uiConversation.events || typeof uiConversation.events.register !== 'function') {
          console.error('[agent-process-summary] uiConversation is unavailable; row is not registered')
          return
        }
        const remote = ctx.get('remote')
        const remoteSession =
          remote && remote.session && typeof remote.session.projections === 'function' ? remote.session : undefined

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'agent-process-summary: dictionaries')
        let translate = (key) => key
        try {
          translate = ctx.locale.bind(NS)
        } catch (error) {
          console.error('[agent-process-summary] locale is unavailable', error)
        }

        // Per-lane memory of the segment that precedes the next reply. Tool
        // events give the last process row; a model attempt gives the earliest
        // streaming start of the reply itself. The row anchors just after the
        // former, or just before the latter when the reply used no tools.
        const lanes = new Map()
        // Reply identity and anchor computed during `match`, read back in
        // `start` so placement does not depend on how much of the match result
        // the Conversation layer forwards.
        const pendingReplies = new Map()
        // Highest visible-reply seq seen so far; the newest reply may show the
        // pending line before the projection publishes its first result.
        let newestReplySeq = -1

        ctx.effect(
          () =>
            uiConversation.events.register({
              kind: KIND,
              target: 'chat',
              match: (event) => {
                if (!event || typeof event !== 'object') return null
                const type = event.type
                const lane = laneOf(event)
                const seq = Number(event.seq)
                if (type === 'assistant/attempt') {
                  if (Number.isFinite(seq)) {
                    const track = lanes.get(lane)
                    if (track === undefined) lanes.set(lane, { firstAttempt: seq, lastProcess: NaN })
                    else if (!Number.isFinite(track.firstAttempt)) track.firstAttempt = seq
                  }
                  return null
                }
                if (isProcessEvent(type)) {
                  if (Number.isFinite(seq)) {
                    const track = lanes.get(lane)
                    if (track === undefined) lanes.set(lane, { firstAttempt: NaN, lastProcess: seq })
                    else track.lastProcess = seq
                  }
                  return null
                }
                // A user turn is a real boundary: a summary for what happened
                // before it must stay above it, not jump back above the user's
                // message. A real user message also starts its own row, so the
                // work interrupted by the interjection is summarized at once.
                if (type === 'user/message') {
                  if (event.surfaceOp === 'append' && Number.isFinite(seq)) {
                    const track = lanes.get(lane)
                    if (track === undefined) lanes.set(lane, { firstAttempt: NaN, lastProcess: seq })
                    else track.lastProcess = seq
                  }
                  if (!isUserInterjection(event) || !Number.isFinite(seq)) return null
                  const userId = userIdOf(event)
                  const nodeId = `user:${userId}`
                  const anchorSeq = seq - 0.05
                  pendingReplies.set(nodeId, { messageId: userId, seq, turn: 0, boundary: true, anchorSeq })
                  return { id: nodeId, role: 'start', anchorSeq }
                }
                if (type !== 'assistant/message') return null
                if (event.surfaceOp !== 'append') return null
                const content = contentOf(event)
                if (!hasVisibleReply(content)) return null
                const messageId = messageIdOf(event)
                const track = lanes.get(lane)
                let anchorSeq = Number.isFinite(seq) ? seq - 0.05 : undefined
                if (track !== undefined) {
                  if (Number.isFinite(track.lastProcess)) anchorSeq = track.lastProcess + 0.05
                  else if (Number.isFinite(track.firstAttempt)) anchorSeq = track.firstAttempt - 0.05
                }
                lanes.delete(lane)
                if (Number.isFinite(seq) && seq > newestReplySeq) newestReplySeq = seq
                const id = messageId !== '' ? messageId : String(event.seq)
                const turn = typeof (event.data && event.data.turn) === 'number' ? event.data.turn : 0
                pendingReplies.set(id, {
                  messageId: id,
                  seq: Number.isFinite(seq) ? seq : 0,
                  turn,
                  anchorSeq: Number.isFinite(anchorSeq) ? anchorSeq : undefined,
                })
                return { id, role: 'start', anchorSeq }
              },
              start: (context, match) => {
                const event = match && match.event ? match.event : {}
                const data = event.data && typeof event.data === 'object' ? event.data : {}
                const matchKey = match && match.id !== undefined && match.id !== null ? String(match.id) : ''
                const eventId = event.type === 'user/message' ? userIdOf(event) : messageIdOf(event)
                const remembered = matchKey !== '' ? pendingReplies.get(matchKey) : undefined
                if (remembered !== undefined && matchKey !== '') pendingReplies.delete(matchKey)
                const seq = Number(event.seq)
                const id = remembered ? remembered.messageId : eventId !== '' ? eventId : matchKey
                const anchorSeq = remembered && Number.isFinite(remembered.anchorSeq)
                  ? remembered.anchorSeq
                  : Number.isFinite(match && match.anchorSeq)
                    ? match.anchorSeq
                    : Number.isFinite(seq)
                      ? seq - 0.05
                      : 0
                const state = {
                  messageId: id,
                  seq: remembered ? remembered.seq : Number.isFinite(seq) ? seq : 0,
                  turn: remembered ? remembered.turn : typeof data.turn === 'number' ? data.turn : 0,
                  anchorSeq,
                }
                if (remembered && remembered.boundary === true) state.boundary = true
                return state
              },
              update: (context) => context.state,
              buildViewNode: (context) => ({
                key: context.key,
                kind: KIND,
                id: context.id,
                target: 'chat',
                anchorSeq: context.state && Number.isFinite(context.state.anchorSeq) ? context.state.anchorSeq : 0,
                location: context.start ? context.start.location : undefined,
                visibility: 'visible',
                groupTree: 'turn',
                data: context.state,
              }),
            }),
          'agent-process-summary: definition',
        )

        ctx.slots.inject('conversation.chat.node', () =>
          ctx.slots.register(
            { name: 'conversation.chat.node', key: KIND, locale: NS },
            (props) =>
              h(
                SummaryBoundary,
                null,
                h(SummaryBlock, {
                  node: props.node,
                  sessionId: props.sessionId,
                  useProjection: props.useProjection,
                  apsTranslate: translate,
                  apsRemote: remoteSession,
                  apsNewestReplySeq: newestReplySeq,
                }),
              ),
          ),
        )

        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.composer.dock',
              id: 'agent-process-summary-usage',
              order: 50,
              locale: NS,
            },
            (props) =>
              h(SummaryUsage, {
                useProjection: props.useProjection,
                sessionId: props.sessionId,
                apsRemote: remoteSession,
                apsTranslate: translate,
              }),
          ),
        )

        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'agent-process-summary',
              order: 100,
              label: () => translate('settings.label'),
            },
            (props) => h(SummarySettings, { apsTranslate: translate }),
          ),
        )

        ctx.slots.inject('settings.plugins.tab', () =>
          ctx.slots.register(
            {
              name: 'settings.plugins.tab',
              id: 'agent-process-summary',
              order: 100,
              label: () => translate('settings.label'),
            },
            (props) => h(SummarySettings, { apsTranslate: translate }),
          ),
        )
      },
    }
  },
})

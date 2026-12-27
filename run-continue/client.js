/**
 * Client half of the `@local/dsh-run-continue` bundle.
 *
 * Adds one compact recovery row directly under a failed Turn: when the agent
 * stopped because the model server, the network, rate limiting, the account
 * balance, or the DSH process itself failed, the row offers a single "continue"
 * action.
 *
 * Two mechanisms are used, in this order:
 * 1. DSH's own manual-continuation policy. `conversationContinuation` names the
 *    latest failed `turn/end` that may be retried with an empty prompt. The
 *    native retry submits an empty `user/message` (source.kind: 'retry'), so the
 *    original request is not duplicated and no extra visible message appears.
 * 2. For failures outside that policy — insufficient balance (`QUOTA` /
 *    `ACCOUNT_QUOTA`), a crash-orphaned Turn (`INTERRUPTED`), and unclassified
 *    `HTTP_5xx` — native admission refuses, so the action sends one short
 *    continuation message through the ordinary Session prompt face.
 *
 * The row only shows for the newest Turn while the Session is idle and open;
 * it disappears as soon as a newer Turn starts.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-run-continue',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'runContinue'
    const KIND = 'run-continue'
    /** Failure codes the Host accepts for empty-prompt manual continuation. */
    const NATIVE_CODES = new Set([
      'RATE_LIMIT',
      'SERVER',
      'TIMEOUT',
      'TRANSPORT',
      'EMPTY_RESPONSE',
      'STREAM_CLOSED',
    ])
    /** Failures that need one visible continuation message instead. */
    const MESSAGE_CODES = new Set(['QUOTA', 'ACCOUNT_QUOTA', 'INTERRUPTED'])

    const zh = {
      'row.transport': '网络中断，已停止生成',
      'row.timeout': '请求超时，已停止生成',
      'row.rateLimit': '请求被限流，已停止生成',
      'row.server': '服务器错误，已停止生成',
      'row.empty': '模型返回了空响应',
      'row.streamClosed': '响应流中断，已停止生成',
      'row.quota': '余额不足，已停止生成',
      'row.interrupted': '上次运行被中断',
      'row.unknown': '运行已停止',
      'hint.quota': '充值后点「继续」再试一次；会发送一条继续消息',
      'hint.interrupted': '继续后会从已有上下文接着处理；会发送一条继续消息',
      'hint.message': '会发送一条可见的「继续」消息',
      'action.native': '继续生成',
      'action.message': '继续',
      'action.sending': '正在继续…',
      'action.sent': '已请求继续',
      'action.failed': '继续失败',
      'action.noSession': '会话尚未就绪，请稍后再试',
      'error.inactive': '这个回合现在无法继续，请手动发送一条消息。',
      'error.busy': '会话正被其他操作占用，请稍后再试。',
      'error.denied': '当前没有发送消息的权限。',
      'error.notReady': '会话状态还在同步，请稍后再试。',
      'continue.text': '继续刚才未完成的内容。',
    }

    const en = {
      'row.transport': 'Network interrupted — generation stopped',
      'row.timeout': 'Request timed out — generation stopped',
      'row.rateLimit': 'Rate limited — generation stopped',
      'row.server': 'Server error — generation stopped',
      'row.empty': 'The model returned an empty response',
      'row.streamClosed': 'The response stream closed early',
      'row.quota': 'Insufficient balance — generation stopped',
      'row.interrupted': 'The previous run was interrupted',
      'row.unknown': 'The run stopped',
      'hint.quota': 'Top up, then click Continue to try again; one continuation message is sent',
      'hint.interrupted': 'Continue to resume from the existing context; one continuation message is sent',
      'hint.message': 'One visible “Continue” message is sent',
      'action.native': 'Continue generating',
      'action.message': 'Continue',
      'action.sending': 'Continuing…',
      'action.sent': 'Continue requested',
      'action.failed': 'Could not continue',
      'action.noSession': 'This Session is not ready yet; try again in a moment',
      'error.inactive': 'This Turn cannot be continued now; send a message manually.',
      'error.busy': 'The Session is busy with another operation; try again in a moment.',
      'error.denied': 'You do not have permission to send messages here.',
      'error.notReady': 'The Session state is still syncing; try again in a moment.',
      'continue.text': 'Continue where you left off.',
    }

    // ------------------------------------------------------------ helpers ----

    /** Read the durable failure from a `turn/end` reason, when it has one. */
    function failureOf(reason) {
      if (reason === null || typeof reason !== 'object') return undefined
      if (reason.kind === 'interrupted') return { code: 'INTERRUPTED', message: '' }
      if (reason.kind !== 'error') return undefined
      const error = reason.error !== null && typeof reason.error === 'object' ? reason.error : {}
      return {
        code: typeof error.code === 'string' && error.code !== '' ? error.code : 'UNKNOWN',
        message: typeof error.message === 'string' ? error.message : '',
      }
    }

    /** Provider HTTP statuses that mean the model server failed. */
    function isHttpServerCode(code) {
      return typeof code === 'string' && /^HTTP_5\d\d$/.test(code)
    }

    /**
     * Decide whether a failure earns a row, and which mechanism can retry it.
     * @returns `{ show, mode }`; `mode` is 'native' for the empty-prompt policy.
     */
    function classify(code) {
      if (NATIVE_CODES.has(code)) return { show: true, mode: 'native' }
      if (MESSAGE_CODES.has(code) || isHttpServerCode(code)) return { show: true, mode: 'message' }
      return { show: false, mode: 'none' }
    }

    /**
     * Choose the action for one failure. Native continuation is used only when
     * the Host's continuation projection names this exact failure. The
     * projection is `null` until (and unless) the Host marks the failure
     * continuable, so a native code without that mark shows nothing instead of
     * guessing with a visible message.
     * @returns `{ mode: 'native' }`, `{ mode: 'message' }`, or null when hidden.
     */
    function continueAction(code, continuation, failureSeq) {
      const decision = classify(code)
      if (!decision.show) return null
      if (decision.mode === 'message') return { mode: 'message' }
      return continuation === failureSeq ? { mode: 'native' } : null
    }

    /** Whether the recovery row may be shown for the current Session state. */
    function rowVisible(flags) {
      return flags.allowed !== false
        && flags.isLatestTurn !== false
        && flags.running !== true
        && flags.removed !== true
        && flags.open !== false
        && flags.subagent !== true
        && flags.pendingSubmissions !== true
        && flags.inputPlain !== false
        && flags.queueEmpty !== false
        && flags.draftEmpty !== false
        && flags.composerBlocked !== true
        && flags.pendingHuman !== true
    }

    function labelKey(code) {
      switch (code) {
        case 'TRANSPORT': return 'row.transport'
        case 'TIMEOUT': return 'row.timeout'
        case 'RATE_LIMIT': return 'row.rateLimit'
        case 'SERVER': return 'row.server'
        case 'EMPTY_RESPONSE': return 'row.empty'
        case 'STREAM_CLOSED': return 'row.streamClosed'
        case 'QUOTA':
        case 'ACCOUNT_QUOTA': return 'row.quota'
        case 'INTERRUPTED': return 'row.interrupted'
        default: return isHttpServerCode(code) ? 'row.server' : 'row.unknown'
      }
    }

    function hintKey(code) {
      if (code === 'QUOTA' || code === 'ACCOUNT_QUOTA') return 'hint.quota'
      if (code === 'INTERRUPTED') return 'hint.interrupted'
      return null
    }

    function errorText(result) {
      if (result !== null && typeof result === 'object' && result.error !== null && typeof result.error === 'object') {
        const message = result.error.message
        if (typeof message === 'string' && message !== '') return message
        const code = result.error.code
        if (typeof code === 'string' && code !== '') return code
      }
      return ''
    }

    /** Turn one failed prompt result into user-facing copy. */
    function friendlyError(result, translate) {
      const error = result !== null && typeof result === 'object' ? result.error : null
      if (error !== null && typeof error === 'object') {
        if (error.code === 'session/agent-busy') return translate('error.inactive')
        if (error.code === 'session/continuation-unavailable') return translate('error.inactive')
        if (error.code === 'session/writer-held') return translate('error.busy')
        if (error.code === 'session/prompt-denied') return translate('error.denied')
      }
      return errorText(result) || translate('action.failed')
    }

    /** Read the Session's live continuation projection; absent means not loaded. */
    function continuationOf(session) {
      try {
        const projections = session !== null && typeof session === 'object' ? session.projections : undefined
        if (projections === undefined || projections === null || typeof projections.faceOf !== 'function') return undefined
        const face = projections.faceOf('conversationContinuation')
        return face !== undefined && face !== null && typeof face.getSnapshot === 'function'
          ? face.getSnapshot()
          : undefined
      } catch {
        return undefined
      }
    }

    /**
     * Re-decide the mechanism at click time. The render-time decision can be
     * stale after a projection update or another submission.
     * @returns 'native', 'message', or null when the state is not readable yet.
     */
    function resolveClickMode(code, session, failureSeq) {
      const decision = classify(code)
      if (!decision.show) return null
      if (decision.mode === 'message') return 'message'
      return continuationOf(session) === failureSeq ? 'native' : null
    }

    const CSS = [
      '.drc-wrap{padding:2px 0}',
      '.drc-row{display:grid;grid-template-columns:10px minmax(0,1fr) auto;gap:8px;align-items:center;',
      'font-size:var(--dsh-content-font-size-secondary,13px);',
      'line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px));',
      'color:var(--dsw-alias-label-secondary)}',
      '.drc-icon{width:10px;height:10px;color:var(--dsw-alias-brand-primary);display:inline-flex}',
      '.drc-text{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;min-width:0}',
      '.drc-label{min-width:0;overflow-wrap:anywhere}',
      '.drc-hint{color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary));min-width:0;overflow-wrap:anywhere}',
      '.drc-button{height:28px;padding:0 12px;border-radius:7px;cursor:pointer;',
      'border:1px solid var(--dsw-alias-brand-primary);background:transparent;',
      'color:var(--dsw-alias-brand-primary);font:inherit;line-height:inherit}',
      '.drc-button:hover:not(:disabled){background:color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent)}',
      '.drc-button:focus-visible{outline:2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));outline-offset:1px}',
      '.drc-button:disabled{opacity:.55;cursor:default}',
      '.drc-button[data-busy="true"]{min-width:96px}',
      '.drc-error{padding:0 0 2px 18px;color:var(--dsw-alias-state-error-primary);',
      'font-size:inherit;line-height:inherit;overflow-wrap:anywhere}',
      '.drc-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;',
      'clip:rect(0,0,0,0);white-space:nowrap;border:0}',
      '.drc-spin{animation:drc-spin 900ms linear infinite}',
      '@keyframes drc-spin{to{transform:rotate(360deg)}}',
      '@media (prefers-reduced-motion: reduce){.drc-spin{animation:none}}',
    ].join('')

    function ContinueIcon(props) {
      return h(
        'svg',
        {
          width: 14,
          height: 14,
          viewBox: '0 0 24 24',
          fill: 'none',
          'aria-hidden': 'true',
          className: props.spin === true ? 'drc-spin' : undefined,
        },
        h('path', {
          d: 'M20.4 12a8.4 8.4 0 1 1-2.46-5.94',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M20.4 4.2v5.1h-5.1',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    // The boundary class is created lazily so the factory only needs the
    // class-component surface when a row actually renders.
    let LazyBoundary = null
    function boundaryClass() {
      if (LazyBoundary === null && React && typeof React.Component === 'function') {
        LazyBoundary = class ContinueBoundary extends React.Component {
          constructor(props) {
            super(props)
            this.state = { failed: false }
          }

          static getDerivedStateFromError() {
            return { failed: true }
          }

          componentDidCatch(error) {
            try {
              console.error('[run-continue] recovery row failed', error)
            } catch {
              /* console may be unavailable */
            }
          }

          render() {
            return this.state.failed ? null : this.props.children
          }
        }
      }
      return LazyBoundary
    }

    function SafeBoundary(props) {
      const Boundary = boundaryClass()
      return Boundary === null ? props.children : h(Boundary, null, props.children)
    }

    function ContinueRow(props) {
      const translate = typeof props.drcTranslate === 'function' ? props.drcTranslate : (key) => key
      const sessions = props.drcSessions
      const node = props.node !== null && typeof props.node === 'object' ? props.node : null
      const data = node !== null && node.data !== null && typeof node.data === 'object' ? node.data : {}
      const code = typeof data.code === 'string' ? data.code : 'UNKNOWN'
      const failureSeq = Number(data.seq)
      const turn = Number(data.turn)
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''

      // Every standard hook is called unconditionally; flags fall back to the
      // permissive value only when an owner omitted the prop entirely.
      const allowed = typeof props.useAccess === 'function' ? props.useAccess('session/prompt') !== false : true
      const latestTurn = typeof props.useChat === 'function'
        ? props.useChat((snapshot) => snapshot && snapshot.timeline ? snapshot.timeline.turnOrder.at(-1) : undefined)
        : undefined
      const running = typeof props.useSession === 'function' ? props.useSession((state) => state.running) === true : false
      const removed = typeof props.useSession === 'function' ? props.useSession((state) => state.removed) === true : false
      const open = typeof props.useSession === 'function' ? props.useSession((state) => state.openState === 'open') : true
      const subagentValue = typeof props.useSession === 'function' ? props.useSession((state) => state.subagent) : null
      const subagent = subagentValue !== null && subagentValue !== undefined
      const pendingSubmissions = typeof props.useSession === 'function'
        ? props.useSession((state) => state.pendingSubmissions.length > 0) === true
        : false
      const inputPlain = typeof props.useInput === 'function' ? props.useInput((state) => state.phase === 'plain') !== false : true
      const queueEmpty = typeof props.useInput === 'function' ? props.useInput((state) => state.queue.length === 0) !== false : true
      const draftEmpty = typeof props.useInput === 'function'
        ? props.useInput((state) => state.draft.trim() === '' && state.attachmentIds.length === 0) !== false
        : true
      const composerBlocked = typeof props.drcComposerBlocked === 'function'
        ? props.drcComposerBlocked(sessionId) === true
        : false
      const pendingHuman = typeof props.useProjection === 'function'
        ? props.useProjection('inbox', (inbox) => inbox !== undefined && inbox !== null
          && Array.isArray(inbox['next-step'])
          && inbox['next-step'].some((message) => message !== null && typeof message === 'object'
            && message.source !== null && typeof message.source === 'object'
            && message.source.kind === 'user')) === true
        : false
      const continuation = typeof props.useProjection === 'function'
        ? props.useProjection('conversationContinuation')
        : undefined

      const [phase, setPhase] = React.useState('idle')
      const [error, setError] = React.useState('')
      const abortRef = React.useRef(null)
      const lockRef = React.useRef(false)

      React.useEffect(() => {
        setPhase('idle')
        setError('')
        lockRef.current = false
        return () => {
          const controller = abortRef.current
          abortRef.current = null
          if (controller !== null) {
            try {
              controller.abort()
            } catch {
              /* already aborted */
            }
          }
        }
      }, [failureSeq])

      const action = continueAction(code, continuation, failureSeq)
      const visible = action !== null && rowVisible({
        allowed,
        isLatestTurn: latestTurn === undefined || latestTurn === turn,
        running,
        removed,
        open,
        subagent,
        pendingSubmissions,
        inputPlain,
        queueEmpty,
        draftEmpty,
        composerBlocked,
        pendingHuman,
      })
      // A hidden row must not keep a stale error for the next time this node
      // becomes visible again. The send lock survives hiding: it is owned by
      // the in-flight request and settles in its own finally block.
      React.useEffect(() => {
        if (visible || lockRef.current) return
        setPhase('idle')
        setError('')
      }, [visible])
      if (!visible) return null

      const busy = phase === 'sending'
      const sent = phase === 'sent'
      const label = translate(labelKey(code))
      const hint = action.mode === 'message' ? (hintKey(code) || 'hint.message') : null

      const onContinue = () => {
        if (lockRef.current || busy || sent) return
        if (sessionId === '') {
          setError(translate('action.noSession'))
          return
        }
        if (typeof props.drcComposerBlocked === 'function' && props.drcComposerBlocked(sessionId) === true) {
          setError(translate('error.inactive'))
          return
        }
        let binding
        try {
          binding = sessions !== undefined && sessions !== null && typeof sessions.binding === 'function'
            ? sessions.binding(sessionId)
            : undefined
        } catch {
          binding = undefined
        }
        if (binding === undefined || binding === null || binding.session === undefined) {
          setError(translate('action.noSession'))
          return
        }
        const session = binding.session
        // Re-check the Session immediately before sending: the render-time
        // snapshot can be one update behind a Turn start, a queue admission, or
        // a removal, and a stale click would start an unintended Turn.
        let now
        try {
          now = typeof session.getSnapshot === 'function' ? session.getSnapshot() : undefined
        } catch {
          now = undefined
        }
        if (now !== null && now !== undefined) {
          const pending = Array.isArray(now.pendingSubmissions) && now.pendingSubmissions.length > 0
          if (now.running === true || now.removed === true || now.openState !== 'open'
            || (now.subagent !== null && now.subagent !== undefined) || pending) {
            setError(translate('error.inactive'))
            return
          }
        }
        const mode = resolveClickMode(code, session, failureSeq)
        if (mode === null) {
          setError(translate('error.notReady'))
          return
        }
        lockRef.current = true
        setPhase('sending')
        setError('')
        const controller = new AbortController()
        abortRef.current = controller
        const run = async () => {
          let handle
          try {
            if (mode === 'native') {
              const result = await session.prompt([], 'queue', controller.signal)
              if (controller.signal.aborted) return
              if (result !== null && typeof result === 'object' && result.ok === true) {
                setPhase('sent')
                return
              }
              // A refusal here means the Host no longer considers this failure
              // continuable (or pending input appeared). Sending a visible
              // message instead could duplicate a retry whose response was lost,
              // so surface the refusal and let the user retry deliberately.
              setPhase('idle')
              setError(friendlyError(result, translate))
              return
            }
            const text = translate('continue.text')
            if (typeof session.beginSubmission === 'function') {
              try {
                handle = session.beginSubmission({ mode: 'queue', text, attachments: [] })
              } catch {
                handle = undefined
              }
            }
            const result = await session.prompt(
              [{ type: 'text', text }],
              'queue',
              controller.signal,
              handle === undefined ? undefined : handle.requestId,
            )
            if (controller.signal.aborted) return
            if (result !== null && typeof result === 'object' && result.ok === true) {
              setPhase('sent')
              return
            }
            if (handle !== undefined) {
              try {
                handle.abandon()
              } catch {
                /* already retired */
              }
            }
            setPhase('idle')
            setError(friendlyError(result, translate))
          } catch (failure) {
            if (controller.signal.aborted) return
            setPhase('idle')
            setError(failure !== null && typeof failure === 'object' && typeof failure.message === 'string'
              ? failure.message
              : String(failure))
          } finally {
            if (abortRef.current === controller) abortRef.current = null
            lockRef.current = false
          }
        }
        void run()
      }

      return h(
        'div',
        { className: 'drc-wrap' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'drc-row' },
          h(
            'span',
            { className: 'drc-icon', 'aria-hidden': 'true' },
            h(ContinueIcon, { spin: busy }),
          ),
          h(
            'span',
            { className: 'drc-text' },
            h('span', { className: 'drc-label' }, label),
            hint === null ? null : h('span', { className: 'drc-hint' }, translate(hint)),
          ),
          h(
            'span',
            { className: 'drc-sr', role: 'status', 'aria-live': 'polite' },
            busy ? translate('action.sending') : sent ? translate('action.sent') : '',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'drc-button',
              disabled: busy || sent,
              'aria-busy': busy ? 'true' : undefined,
              'data-busy': busy ? 'true' : 'false',
              onClick: onContinue,
            },
            busy
              ? translate('action.sending')
              : sent
                ? translate('action.sent')
                : translate(action.mode === 'native' ? 'action.native' : 'action.message'),
          ),
        ),
        error === '' ? null : h('div', { className: 'drc-error', role: 'alert' }, error),
      )
    }

    // ------------------------------------------------------------- plugin ----
    const api = {
      inject: ['slots', 'locale', 'uiConversation', 'sessions', 'conversation'],
      apply(ctx) {
        const uiConversation = ctx.get('uiConversation')
        if (uiConversation === null || uiConversation === undefined
          || uiConversation.events === undefined
          || typeof uiConversation.events.register !== 'function') {
          console.error('[run-continue] uiConversation is unavailable; recovery row is not registered')
          return
        }
        const sessions = ctx.get('sessions')
        if (sessions === null || sessions === undefined || typeof sessions.binding !== 'function') {
          console.error('[run-continue] sessions service is unavailable; recovery row is not registered')
          return
        }
        // A composer block (raised by plan/goal/approval features) also makes
        // the native empty-prompt retry refuse; read it without requiring it.
        const conversation = ctx.get('conversation')
        const composerBlocked = (id) => {
          try {
            return conversation !== null && conversation !== undefined
              && conversation.blocks !== null && conversation.blocks !== undefined
              && typeof conversation.blocks.storeFor === 'function'
              && conversation.blocks.storeFor(id).getSnapshot() !== undefined
          } catch {
            return false
          }
        }

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'run-continue: dictionaries')
        let translate = (key) => key
        try {
          translate = ctx.locale.bind(NS)
        } catch (error) {
          console.error('[run-continue] locale is unavailable', error)
        }

        // One definition per failed Turn. It starts on turn/start and records
        // only the terminal failure; a Turn that completes normally produces no
        // view node, so no empty row is ever laid out.
        ctx.effect(
          () => uiConversation.events.register({
            kind: KIND,
            target: 'chat',
            match: (event) => {
              if (event === null || typeof event !== 'object') return null
              if (event.type === 'turn/start') {
                const turn = event.data !== null && typeof event.data === 'object' ? Number(event.data.turn) : NaN
                return Number.isFinite(turn) ? { id: `turn:${turn}`, role: 'start' } : null
              }
              if (event.type !== 'turn/end') return null
              const data = event.data !== null && typeof event.data === 'object' ? event.data : null
              if (data === null) return null
              const failure = failureOf(data.reason)
              if (failure === undefined || !classify(failure.code).show) return null
              const turn = Number(data.turn)
              return Number.isFinite(turn) ? { id: `turn:${turn}`, role: 'update' } : null
            },
            start: (_context, match) => {
              const event = match !== null && match !== undefined ? match.event : null
              if (event === null || event.type !== 'turn/start') throw new Error('run-continue start requires turn/start')
              const data = event.data !== null && typeof event.data === 'object' ? event.data : {}
              return { turn: Number(data.turn) }
            },
            update: (context, match) => {
              const event = match !== null && match !== undefined ? match.event : null
              if (event === null || event.type !== 'turn/end') return context.state
              const data = event.data !== null && typeof event.data === 'object' ? event.data : {}
              const failure = failureOf(data.reason)
              if (failure === undefined) return context.state
              return {
                ...context.state,
                failure: {
                  seq: Number(event.seq),
                  code: failure.code,
                  message: failure.message,
                },
              }
            },
            buildViewNode: (context) => {
              const matches = Array.isArray(context.matches) ? context.matches : []
              const state = context.state !== null && typeof context.state === 'object' ? context.state : null
              let failure = state !== null && state.failure !== null && typeof state.failure === 'object' ? state.failure : null
              let turn = state !== null ? Number(state.turn) : NaN
              if (failure === null) {
                // A paged window can deliver only the turn/end; recover the
                // failure from the matches collected for this definition.
                for (const item of matches) {
                  const event = item !== null && item !== undefined ? item.event : null
                  if (event === null || event.type !== 'turn/end') continue
                  const data = event.data !== null && typeof event.data === 'object' ? event.data : {}
                  const found = failureOf(data.reason)
                  if (found === undefined || !classify(found.code).show) continue
                  failure = { seq: Number(event.seq), code: found.code, message: found.message }
                  turn = Number(data.turn)
                  break
                }
              }
              if (failure === null || !Number.isFinite(failure.seq) || !Number.isFinite(turn)) return null
              // The 0.07 offset sits between the terminal turn-error row
              // (anchored at the turn/end seq) and the turn-tail footer
              // (anchored at seq + 0.1), so the action follows its error row.
              const location = context.start !== null && context.start !== undefined
                ? context.start.location
                : matches.length > 0 && matches[0] !== null && matches[0] !== undefined
                  ? matches[0].location
                  : { kind: 'unresolved' }
              return {
                key: context.key,
                kind: KIND,
                id: context.id,
                target: 'chat',
                anchorSeq: failure.seq + 0.07,
                location,
                visibility: 'visible',
                groupTree: 'turn',
                data: { turn, seq: failure.seq, code: failure.code, message: failure.message },
              }
            },
          }),
          'run-continue: definition',
        )

        ctx.slots.inject('conversation.chat.node', () =>
          ctx.slots.register(
            { name: 'conversation.chat.node', key: KIND, locale: NS },
            (props) => h(
              SafeBoundary,
              null,
              h(ContinueRow, {
                ...props,
                drcTranslate: translate,
                drcSessions: sessions,
                drcComposerBlocked: composerBlocked,
              }),
            ),
          ),
        )
      },
    }
    if (globalThis.__DSH_RUN_CONTINUE_TEST__ === true) {
      api.__test = {
        failureOf,
        classify,
        continueAction,
        rowVisible,
        labelKey,
        hintKey,
        isHttpServerCode,
      }
    }
    return api
  },
})

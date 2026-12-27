// Client self-test for agent-process-summary/client.js.
//
// The real browser module is evaluated with a fake `window.__ModuleLoader__`,
// a minimal React, and a stub client context. It exercises the registration
// shape and the Chat-row placement logic without a browser.
const registrations = []
let definition = null
let plugin = null

globalThis.window = {
  __ModuleLoader__: {
    load: (entry) => {
      plugin = entry.factory(fakeRequire)
    },
  },
  __APS_DIAG__: { blocks: 0, entries: 0 },
}

function fakeRequire(name) {
  if (name !== 'react') throw new Error(`unexpected module: ${name}`)
  return {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Component: class Component {
      constructor(props) {
        this.props = props
      }
      setState() {}
    },
    useState: (initial) => [initial, () => {}],
    useEffect: () => {},
    useRef: () => ({ current: null }),
    useCallback: (fn) => fn,
  }
}

function replyEvent(seq, id, text) {
  return {
    type: 'assistant/message',
    seq,
    surfaceOp: 'append',
    data: {
      turn: 1,
      step: 2,
      message: {
        id,
        role: 'assistant',
        source: { kind: 'model', provider: 'p', model: 'm' },
        content: text === undefined ? [{ type: 'tool-call', id: 't', name: 'x', arguments: '{}' }] : [{ type: 'text', text }],
      },
    },
  }
}

function toolEvent(type, seq, callId) {
  if (type === 'tool/call') {
    return { type, seq, data: { turn: 1, step: 1, callId, name: 'read', arguments: '{"file_path":"a.js"}' } }
  }
  return {
    type,
    seq,
    data: { turn: 1, step: 1, message: { id: `r${seq}`, role: 'tool', source: { kind: 'tool', callId }, content: [] } },
  }
}

const failures = []
function check(name, condition, detail) {
  if (condition) {
    console.log(`PASS ${name}`)
  } else {
    failures.push(name)
    console.log(`FAIL ${name}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
  }
}

await import('../agent-process-summary/client.js')

check('module registered itself', plugin !== null && typeof plugin.apply === 'function')
check('the row dependencies are injected', Array.isArray(plugin.inject) && plugin.inject.includes('slots') && plugin.inject.includes('locale'), plugin.inject)

const ctx = {
  get(name) {
    if (name === 'uiConversation') {
      return {
        events: {
          register: (value) => {
            definition = value
            return () => {}
          },
        },
      }
    }
    if (name === 'remote') return { session: { projections: async () => ({ ok: true, value: { values: {} } }) } }
    return undefined
  },
  effect(callback) {
    return callback()
  },
  slots: {
    inject(_key, callback) {
      callback()
    },
    register(options, renderer) {
      registrations.push({ options, renderer })
      return () => {}
    },
  },
  locale: {
    register: () => () => {},
    bind: () => (key) => key,
  },
}

plugin.apply(ctx)

check('the definition was registered', definition !== null && definition.kind === 'agent-process-summary')
check('the definition targets chat', definition !== null && definition.target === 'chat')
check('the chat row renderer is registered', registrations.some((item) => item.options.name === 'conversation.chat.node' && item.options.key === 'agent-process-summary'), registrations.map((item) => item.options))

// Tool segment then a visible reply: anchor right after the last process row.
const call = toolEvent('tool/call', 10, 'c1')
const result = toolEvent('tool/result', 11, 'c1')
const attempt = { type: 'assistant/attempt', seq: 12, data: { turn: 1, step: 2, stream: [] } }
const reply = replyEvent(13, 'm1', '回复')
check('process events match nothing', definition.match(call) === null && definition.match(result) === null && definition.match(attempt) === null)
const matched = definition.match(reply)
check('visible reply matches once', matched !== null && matched.role === 'start' && matched.id === 'm1', matched)
check('anchor follows the last tool event', matched !== null && matched.anchorSeq === 11.05, matched)
const state = definition.start({}, { event: reply, id: 'm1', anchorSeq: matched.anchorSeq })
check('start keeps the reply id', state.messageId === 'm1' && state.turn === 1, state)
check('start keeps the anchor', state.anchorSeq === 11.05, state)
const node = definition.buildViewNode({
  key: 'agent-process-summary:m1',
  id: 'm1',
  start: { location: 'turn' },
  state,
})
check('view node carries the state as data', node.kind === 'agent-process-summary' && node.data.messageId === 'm1' && node.anchorSeq === 11.05, node)
check('view node is a visible chat node', node.target === 'chat' && node.visibility === 'visible' && node.groupTree === 'turn')

// A direct reply with no process is anchored just above the reply itself.
const direct = replyEvent(30, 'm2', '直接回答')
const directMatch = definition.match(direct)
check('direct reply anchor is just above the message', directMatch !== null && directMatch.anchorSeq === 29.95, directMatch)

// Reasoning-only reply (attempt before the message, no tools) anchors before the attempt.
const attempt2 = { type: 'assistant/attempt', seq: 40, data: { turn: 1, step: 3, stream: [] } }
definition.match(attempt2)
const reasoningReply = replyEvent(41, 'm3', '思考后回答')
const reasoningMatch = definition.match(reasoningReply)
check('reasoning-only reply anchors before the attempt', reasoningMatch !== null && reasoningMatch.anchorSeq === 39.95, reasoningMatch)

// A user message between a tool and the reply keeps the next summary below it,
// and starts its own row above it for the interrupted process.
const lateUser = {
  type: 'user/message',
  seq: 20,
  surfaceOp: 'append',
  data: { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'answer' }] },
}
definition.match(toolEvent('tool/call', 10, 'c9'))
definition.match(toolEvent('tool/result', 11, 'c9'))
const lateUserMatch = definition.match(lateUser)
check(
  'a real user message starts a row above itself',
  lateUserMatch !== null && lateUserMatch.id === 'user:u1' && lateUserMatch.anchorSeq === 19.95,
  lateUserMatch,
)
const lateUserState = definition.start({}, {
  event: lateUser,
  id: lateUserMatch.id,
  anchorSeq: lateUserMatch.anchorSeq,
})
check(
  'the user row keeps the message id and is marked as a boundary',
  lateUserState.messageId === 'u1' && lateUserState.boundary === true && lateUserState.anchorSeq === 19.95,
  lateUserState,
)
const lateUserNode = definition.buildViewNode({
  key: 'agent-process-summary:user:u1',
  id: 'user:u1',
  start: { location: 'turn' },
  state: lateUserState,
})
check(
  'the user row is a visible chat node',
  lateUserNode.kind === 'agent-process-summary' && lateUserNode.data.boundary === true && lateUserNode.anchorSeq === 19.95,
  lateUserNode,
)
const afterUser = definition.match(replyEvent(21, 'm6', 'reply after user'))
check('the reply after a user message anchors below it', afterUser !== null && afterUser.anchorSeq === 20.05, afterUser)

// Injected context messages are not boundaries.
const contextUser = {
  type: 'user/message',
  seq: 22,
  surfaceOp: 'append',
  data: { id: 'ctx', role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'ctx' }] },
}
check('an injected context message matches nothing', definition.match(contextUser) === null)

// Non-append user messages are ignored.
const replacedUser = {
  type: 'user/message',
  seq: 23,
  surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 },
  data: { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'edited' }] },
}
check('a replaced user message matches nothing', definition.match(replacedUser) === null)

// A step with tool calls and no visible text is not a reply.
const toolOnly = replyEvent(50, 'm4', undefined)
check('a tool-only assistant message is not a reply', definition.match(toolOnly) === null)

// Non-append surfaces are ignored.
const replaced = replyEvent(60, 'm5', '替换')
replaced.surfaceOp = { op: 'replace', startSeq: 1, endSeq: 2 }
check('replace operations are ignored', definition.match(replaced) === null)

// The renderer survives a missing projection hook.
const renderer = registrations.find((item) => item.options.name === 'conversation.chat.node').renderer
let threw = false
try {
  const element = renderer({ node: { data: { messageId: 'm1' } }, sessionId: 's1', useProjection: undefined })
  if (element === null || element === undefined) throw new Error('renderer returned nothing')
} catch (error) {
  threw = true
  console.log(error)
}
check('renderer does not throw without useProjection', threw === false)

if (failures.length > 0) {
  console.log(`\n${failures.length} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall client checks passed')
}

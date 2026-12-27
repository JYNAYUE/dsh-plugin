// Host self-test for agent-process-summary/index.js.
//
// `apply` is exercised against a stubbed context: a projection registry that
// drives the real fold, a fake `llm.stream`, and a captured `session/event`
// listener. No Harness process is involved.
import { apply } from '../agent-process-summary/index.js'
import { createState } from '../agent-process-summary/summary.js'

const failures = []
function check(name, condition, detail) {
  if (condition) {
    console.log(`PASS ${name}`)
  } else {
    failures.push(name)
    console.log(`FAIL ${name}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
  }
}

function replyEvent(seq, id, text) {
  return {
    type: 'assistant/message',
    seq,
    time: seq * 1000,
    surfaceOp: 'append',
    data: {
      turn: 1,
      step: 2,
      message: {
        id,
        role: 'assistant',
        source: { kind: 'model', provider: 'test-provider', model: 'test-model' },
        content: [{ type: 'text', text }],
      },
      stream: [],
    },
  }
}
function toolCall(seq, callId, name, args) {
  return {
    type: 'tool/call',
    seq,
    time: seq * 1000,
    data: { turn: 1, step: 1, callId, name, arguments: JSON.stringify(args) },
  }
}
function toolResult(seq, callId) {
  return {
    type: 'tool/result',
    seq,
    time: seq * 1000,
    data: {
      turn: 1,
      step: 1,
      message: { id: `r${seq}`, role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, content: [] },
    },
  }
}
function userMessage(seq, text, kind = 'user', id = `u${seq}`) {
  return {
    type: 'user/message',
    seq,
    time: seq * 1000,
    surfaceOp: 'append',
    data: { id, role: 'user', source: { kind }, content: [{ type: 'text', text }] },
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function boot(options = {}) {
  const warn = []
  let unit = null
  let state = createState({ id: 's1' })
  let listener = null
  const cleanups = []
  const llmCalls = []
  let failFirst = options.failFirst === true
  const summaryText = options.summaryText === undefined ? 'Read and edited files.' : options.summaryText

  const ctx = {
    logger: { warn: (line) => warn.push(line) },
    sessionProjections: {
      register: async (definition) => {
        unit = definition
        state = definition.init({ id: 's1' })
        return {
          stateOf: () => state,
          dispose: async () => {},
        }
      },
    },
    get: (name) => {
      if (name === 'llm') {
        return {
          stream: (request) => {
            llmCalls.push(request)
            const isRetryFailing = failFirst
            failFirst = false
            return (async function* () {
              if (isRetryFailing) {
                yield { type: 'finish', reason: { kind: 'error', failure: { message: 'boom' } } }
                return
              }
              yield { type: 'text-delta', index: 0, text: summaryText }
              yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      }
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'default-p', model: 'default-m' }) }
      return undefined
    },
    on: (name, handler) => {
      if (name === 'session/event') listener = handler
      return () => {
        if (listener === handler) listener = null
      }
    },
    effect: (callback) => {
      const cleanup = callback()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
  }

  await apply(ctx, options.config ?? {})
  return {
    warn,
    llmCalls,
    get unit() {
      return unit
    },
    get state() {
      return state
    },
    push(event) {
      state = unit.apply(state, event)
    },
    fire(event, session = { id: 's1' }) {
      if (listener === null) throw new Error('session/event listener is not registered')
      listener(session, event)
    },
    view() {
      return unit.wire.view(state)
    },
    cleanup() {
      for (const dispose of cleanups.splice(0)) dispose()
    },
  }
}

// 1. A reply with process gets a generated summary.
{
  const host = await boot()
  host.push(toolCall(1, 'c1', 'read', { file_path: 'src/a.js' }))
  host.push(toolResult(2, 'c1'))
  host.push(replyEvent(3, 'm1', 'reply one'))
  host.fire(replyEvent(3, 'm1', 'reply one'))
  await wait(1500)
  const view = host.view()
  check('view has the reply entry', view.msgs.m1 !== undefined, view)
  check('summary is ready', view.msgs.m1.ai === 'Read and edited files.', view.msgs.m1)
  check('one model call was made', host.llmCalls.length === 1, host.llmCalls.length)
  check(
    'the reply model is used by default',
    host.llmCalls[0].provider === 'test-provider' && host.llmCalls[0].model === 'test-model',
    host.llmCalls[0],
  )
  check('the prompt carries the tool detail', host.llmCalls[0].messages[0].content[0].text.includes('a.js'))
  check('token usage is accumulated per session', view.usage && view.usage.totalTokens === 15 && view.usage.calls === 1, view.usage)
  host.cleanup()
}

// 2. A direct reply with no process gets no block and no model call.
{
  const host = await boot()
  host.push(replyEvent(1, 'direct', 'direct answer'))
  host.fire(replyEvent(1, 'direct', 'direct answer'))
  await wait(50)
  check('direct reply has no entry', host.view().msgs.direct === undefined, host.view())
  check('direct reply makes no model call', host.llmCalls.length === 0, host.llmCalls.length)
  host.cleanup()
}

// 3. The profile default model is used when the reply has no model source.
{
  const host = await boot()
  host.push(toolCall(1, 'c1', 'glob', { pattern: '**/*.md' }))
  host.push(replyEvent(2, 'm3', 'reply three'))
  const bare = replyEvent(2, 'm3', 'reply three')
  bare.data.message.source = { kind: 'user' }
  host.fire(bare)
  await wait(1500)
  check(
    'default selection is the fallback',
    host.llmCalls.length === 1 &&
      host.llmCalls[0].provider === 'default-p' &&
      host.llmCalls[0].model === 'default-m',
    host.llmCalls[0],
  )
  host.cleanup()
}

// 4. Forced config provider/model wins.
{
  const host = await boot({ config: { modelSummary: { provider: 'forced-p', model: 'forced-m' } } })
  host.push(toolCall(1, 'c1', 'read', { file_path: 'x.js' }))
  host.push(replyEvent(2, 'm4', 'reply four'))
  host.fire(replyEvent(2, 'm4', 'reply four'))
  await wait(1500)
  check(
    'config override wins',
    host.llmCalls.length === 1 && host.llmCalls[0].provider === 'forced-p' && host.llmCalls[0].model === 'forced-m',
    host.llmCalls[0],
  )
  host.cleanup()
}

// 5. A failed attempt retries.
{
  const host = await boot({ failFirst: true })
  host.push(toolCall(1, 'c1', 'read', { file_path: 'y.js' }))
  host.push(replyEvent(2, 'm5', 'reply five'))
  host.fire(replyEvent(2, 'm5', 'reply five'))
  await wait(3500)
  check('the request was retried once', host.llmCalls.length === 2, host.llmCalls.length)
  check('the retry succeeded', host.view().msgs.m5.ai === 'Read and edited files.', host.view().msgs.m5)
  host.cleanup()
}

// 6. Repeated empty output hides the block and records the reason.
{
  const host = await boot({ summaryText: '   ' })
  host.push(toolCall(1, 'c1', 'read', { file_path: 'z.js' }))
  host.push(replyEvent(2, 'm6', 'reply six'))
  host.fire(replyEvent(2, 'm6', 'reply six'))
  await wait(6000)
  const entry = host.view().msgs.m6
  check(
    'empty output becomes an error state',
    entry !== undefined && entry.aiState === 'error' && entry.ai === undefined,
    entry,
  )
  check('all three attempts were made', host.llmCalls.length === 3, host.llmCalls.length)
  host.cleanup()
}

// 7. Backfill generates the earlier replies once, on the first trigger.
{
  const host = await boot()
  host.push(toolCall(1, 'c1', 'read', { file_path: 'one.js' }))
  host.push(replyEvent(2, 'h1', 'history one'))
  host.push(toolCall(3, 'c2', 'read', { file_path: 'two.js' }))
  host.push(replyEvent(4, 'h2', 'history two'))
  host.push(toolCall(5, 'c3', 'read', { file_path: 'three.js' }))
  host.push(replyEvent(6, 'h3', 'history three'))
  host.fire(replyEvent(6, 'h3', 'history three'))
  await wait(6000)
  const view = host.view()
  check('the current reply is summarized', view.msgs.h3.ai === 'Read and edited files.', view.msgs.h3)
  check('two older replies are backfilled', view.msgs.h2.ai !== undefined && view.msgs.h1.ai !== undefined, Object.keys(view.msgs))
  check('backfill made exactly three calls', host.llmCalls.length === 3, host.llmCalls.length)
  host.cleanup()
}

// 8. mode 'rules' never calls the model.
{
  const host = await boot({ config: { modelSummary: { mode: 'rules' } } })
  host.push(toolCall(1, 'c1', 'read', { file_path: 'q.js' }))
  host.push(replyEvent(2, 'm8', 'reply eight'))
  host.fire(replyEvent(2, 'm8', 'reply eight'))
  await wait(80)
  check('rules mode makes no calls', host.llmCalls.length === 0, host.llmCalls.length)
  check('rules mode leaves no ai state', host.view().msgs.m8 !== undefined && host.view().msgs.m8.aiState === undefined)
  host.cleanup()
}

// 9. An unchanged view stays reference-stable between AI results.
{
  const host = await boot()
  host.push(toolCall(1, 'c1', 'read', { file_path: 'stable.js' }))
  host.push(replyEvent(2, 'm9', 'reply nine'))
  host.fire(replyEvent(2, 'm9', 'reply nine'))
  await wait(1500)
  const first = host.view()
  const second = host.view()
  check('view is cached per state and revision', first === second)
  host.cleanup()
}

// 11. A user interjection is summarized at once; the reply covers only the work after it.
{
  const host = await boot()
  host.push(userMessage(1, 'fix the persistence cache'))
  host.push(toolCall(2, 'c1', 'read', { file_path: 'a.js' }))
  host.push(userMessage(3, 'and the client cache too'))
  host.fire(userMessage(3, 'and the client cache too'))
  await wait(1500)
  check('the interjection has its own entry', host.view().msgs.u3 !== undefined, host.view())
  const first = host.llmCalls[0].messages[0].content[0].text
  check('the interjection prompt keeps the earlier task', first.includes('fix the persistence cache'), first)
  check('the interjection prompt carries the earlier work', first.includes('a.js'), first)
  check('the interjection prompt says there is no reply yet', first.includes('插话'), first)

  host.push(toolCall(4, 'c2', 'edit', { file_path: 'b.js' }))
  host.push(replyEvent(5, 'm11', 'done'))
  host.fire(replyEvent(5, 'm11', 'done'))
  await wait(1500)
  check('the reply got its own entry', host.view().msgs.m11 !== undefined, host.view())
  const second = host.llmCalls[1].messages[0].content[0].text
  check('the reply prompt uses the interjection as its task', second.includes('and the client cache too'), second)
  check('the reply prompt only lists the later work', second.includes('b.js') && !second.includes('a.js'), second)
  check(
    'both summaries are ready',
    host.view().msgs.u3.ai !== undefined && host.view().msgs.m11.ai !== undefined,
    host.view(),
  )
  host.cleanup()
}

// 12. A user message with nothing pending — or an injected context message — is not summarized.
{
  const host = await boot()
  host.push(userMessage(1, 'hello'))
  host.fire(userMessage(1, 'hello'))
  await wait(80)
  check('a plain user message makes no call', host.llmCalls.length === 0, host.llmCalls.length)
  check('a plain user message has no entry', host.view().msgs.u1 === undefined, host.view())

  host.push(toolCall(2, 'c1', 'read', { file_path: 'x.js' }))
  host.push(userMessage(3, 'clock', 'time-context', 'clock'))
  host.fire(userMessage(3, 'clock', 'time-context', 'clock'))
  await wait(80)
  check('an injected context message makes no call', host.llmCalls.length === 0, host.llmCalls.length)
  check('an injected context message has no entry', host.view().msgs.clock === undefined, host.view())
  host.cleanup()
}

// 13. Live order: the listener runs before the fold applies the user message.
{
  const host = await boot()
  host.push(userMessage(1, 'task'))
  host.push(toolCall(2, 'c1', 'read', { file_path: 'live.js' }))
  const interjection = userMessage(3, 'one more thing')
  host.fire(interjection)
  host.push(interjection)
  await wait(1500)
  const entry = host.view().msgs.u3
  check('live-order interjection is summarized', entry !== undefined && entry.ai === 'Read and edited files.', entry)
  check('live-order interjection prompt carries the earlier work', host.llmCalls[0].messages[0].content[0].text.includes('live.js'))
  host.cleanup()
}

// 10. A missing projection service never throws.
{
  const warnings = []
  const ctx = {
    logger: { warn: (line) => warnings.push(line) },
    get: () => undefined,
    on: () => () => {},
    effect: () => () => {},
  }
  let threw = false
  try {
    await apply(ctx, {})
  } catch {
    threw = true
  }
  check('missing services degrade quietly', threw === false && warnings.length === 1, warnings)
}

if (failures.length > 0) {
  console.log(`\n${failures.length} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall host checks passed')
}

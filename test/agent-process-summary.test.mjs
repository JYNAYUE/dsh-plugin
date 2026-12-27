// Self-test for agent-process-summary/summary.js.
//
// The real projection fold, view, and prompt builder are exercised with plain
// session-event literals, so segmentation, failure marking, limits, and
// defensive parsing are covered without a running Harness.
import {
  buildSummaryPrompt,
  buildView,
  createFolder,
  createState,
  emptySegment,
  hasVisibleReply,
  isInterjectionEvent,
  isVisibleReplyEvent,
  normalizeSummaryText,
  promptTemplate,
  resultKey,
  STATE_VERSION,
} from '../agent-process-summary/summary.js'

const failures = []
function check(name, condition, detail) {
  if (condition) {
    console.log(`PASS ${name}`)
  } else {
    failures.push(name)
    console.log(`FAIL ${name}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
  }
}

const fold = createFolder({ maxSteps: 60, maxDetailChars: 2000 })

function event(type, data, seq, extra) {
  return { type, seq, time: seq * 1000, data, ...(extra ?? {}) }
}
function reply(seq, id, text, extraBlocks) {
  return event(
    'assistant/message',
    {
      turn: 1,
      step: 1,
      message: {
        id,
        role: 'assistant',
        source: { kind: 'model', provider: 'p', model: 'm' },
        content: [...(extraBlocks ?? []), { type: 'text', text }],
      },
      stream: [],
    },
    seq,
    { surfaceOp: 'append' },
  )
}
function toolCall(seq, callId, name, args) {
  return event('tool/call', { turn: 1, step: 1, callId, name, arguments: JSON.stringify(args) }, seq)
}
function toolResult(seq, callId, { error, text } = {}) {
  return event(
    'tool/result',
    {
      turn: 1,
      step: 1,
      message: {
        id: `r${seq}`,
        role: 'tool',
        source: { kind: 'tool', callId },
        toolCallId: callId,
        content: text === undefined ? [] : [{ type: 'text', text }],
        isError: error !== undefined,
      },
      ...(error === undefined ? {} : { error }),
    },
    seq,
  )
}
function user(seq, id, text, kind = 'user') {
  return event(
    'user/message',
    { id, role: 'user', source: { kind }, content: [{ type: 'text', text }] },
    seq,
    { surfaceOp: 'append' },
  )
}

function applyAll(state, events) {
  let next = state
  for (const item of events) next = fold(next, item)
  return next
}

// 1. Segmentation: work 1 -> reply A; work 2 -> reply B.
{
  let state = createState({ id: 's1', version: 3, createdAt: 0, isSeeded: false })
  state = applyAll(state, [
    toolCall(1, 'c1', 'read', { file_path: 'C:\\work\\alpha.js' }),
    toolResult(2, 'c1'),
    reply(3, 'm1', '第一段回复'),
    toolCall(4, 'c2', 'bash', { command: 'npm test\n--verbose' }),
    toolResult(5, 'c2', { error: { name: 'ExitError', reason: 'exit 1' } }),
    reply(6, 'm2', '第二段回复'),
    toolCall(7, 'c3', 'write', { file_path: 'C:\\work\\beta.md' }),
    toolResult(8, 'c3'),
    reply(9, 'm3', '第三段回复'),
  ])
  check('two replies create records', Object.keys(state.msgs).length === 3, Object.keys(state.msgs))
  check('first record only owns first step', state.msgs.m1.steps.length === 1 && state.msgs.m1.steps[0].kind === 'read')
  check(
    'second record keeps the failed command',
    state.msgs.m2.steps.length === 1 &&
      state.msgs.m2.steps[0].kind === 'exec' &&
      state.msgs.m2.steps[0].status === 'err' &&
      state.msgs.m2.steps[0].error === 'exit 1',
    state.msgs.m2.steps,
  )
  check('basename is kept for files', state.msgs.m1.steps[0].detail === 'alpha.js', state.msgs.m1.steps[0].detail)
  check('command first line is kept', state.msgs.m2.steps[0].detail === 'npm test', state.msgs.m2.steps[0].detail)
  check('pending segment is empty after a reply', state.cur.steps.length === 0)
}

// 2. A direct reply with no process produces no record.
{
  let state = createState({ id: 's2' })
  const before = state
  state = applyAll(state, [reply(1, 'direct', '直接回答')])
  check('direct reply keeps the same state reference', state === before)
  check('direct reply has no record', Object.keys(state.msgs).length === 0)
}

// 3. Retry marking from repeated attempts, plus turn/end settlement.
{
  let state = createState({ id: 's3' })
  state = applyAll(state, [
    event('assistant/attempt', { turn: 2, step: 1, stream: [] }, 1),
    event('assistant/attempt', { turn: 2, step: 1, stream: [] }, 2),
    toolCall(3, 'c9', 'grep', { pattern: 'needle' }),
    event('turn/end', { turn: 2, reason: { kind: 'completed' } }, 4),
    reply(5, 'm4', '带重试的回复'),
  ])
  const kinds = state.msgs.m4.steps.map((step) => step.kind)
  check('retry appears once for the second attempt', kinds.filter((kind) => kind === 'retry').length === 1, kinds)
  check(
    'turn/end marks an unfinished call as failed',
    state.msgs.m4.steps[1].status === 'err' && state.msgs.m4.steps[1].error === '对话在完成前结束',
    state.msgs.m4.steps[1],
  )
  const prompt = buildSummaryPrompt(state.msgs.m4, 2000, '')
  check('prompt mentions failure and retry', prompt.includes('失败') && prompt.includes('重试'), prompt)
  check('prompt mentions the grep query', prompt.includes('needle'), prompt)
}

// 4. Long processes are capped and report omitted steps.
{
  const small = createFolder({ maxSteps: 5, maxDetailChars: 2000 })
  let state = createState({ id: 's4' })
  for (let index = 0; index < 9; index += 1) {
    state = small(state, toolCall(index + 1, `x${index}`, 'read', { file_path: `file-${index}.js` }))
  }
  state = small(state, reply(20, 'long', '长过程回复'))
  const record = state.msgs.long
  check('record keeps only maxSteps', record.steps.length === 5, record.steps.length)
  check('record counts dropped steps', record.dropped === 4, record.dropped)
  const prompt = buildSummaryPrompt(record, 2000, '')
  check('prompt reports omitted steps', prompt.includes('4 个更早的步骤'), prompt)
  check('the newest step survives the cap', record.steps[4].detail === 'file-8.js', record.steps[4].detail)
}

// 5. Bad data never throws and ignored events keep the reference.
{
  let state = createState({ id: 's5' })
  const samples = [
    null,
    {},
    { type: 'tool/call' },
    { type: 'tool/call', seq: 1, data: { name: 'read', arguments: '{bad json' } },
    { type: 'tool/result', seq: 2, data: null },
    { type: 'assistant/message', seq: 3, data: { message: null } },
    { type: 'assistant/message', seq: 4, data: { message: { id: 'x', content: [null, 3, { type: 'text', text: '' }] } } },
    { type: 'unknown/thing', seq: 5, data: 42 },
  ]
  let threw = false
  try {
    for (const sample of samples) {
      const previous = state
      state = fold(state, sample)
      if (sample !== null && sample.type === 'unknown/thing' && state !== previous) {
        check('unknown event keeps reference', false)
      }
    }
  } catch (error) {
    threw = true
    console.log(error)
  }
  check('bad data never throws', threw === false)
  check('state stays plain JSON', JSON.parse(JSON.stringify(state)).sid === 's5')
}

// 6. View omits steps and merges AI results.
{
  let state = createState({ id: 's6' })
  state = applyAll(state, [
    toolCall(1, 'c1', 'glob', { pattern: '**/*.js' }),
    reply(2, 'm1', '回复'),
  ])
  const results = new Map()
  results.set(resultKey('s6', 'm1'), { state: 'ready', text: '查找了 JS 文件。' })
  const view = buildView(state, results, 's6')
  check('view carries the entry', view.v === STATE_VERSION && view.msgs.m1.seq === 2, view)
  check('view carries the AI text', view.msgs.m1.ai === '查找了 JS 文件。' && view.msgs.m1.aiState === 'ready')
  check('view never carries steps', view.msgs.m1.steps === undefined && !('steps' in view.msgs.m1))
  check('view value is JSON', JSON.parse(JSON.stringify(view)).msgs.m1.ai === '查找了 JS 文件。')

  results.set(resultKey('s6', 'm1'), { state: 'pending', text: '' })
  const pending = buildView(state, results, 's6')
  check('pending state is exposed without text', pending.msgs.m1.aiState === 'pending' && pending.msgs.m1.ai === undefined)
}

// 7. Visible content rules.
{
  check('text counts as visible', hasVisibleReply([{ type: 'text', text: 'hi' }]) === true)
  check('blank text is invisible', hasVisibleReply([{ type: 'text', text: '   ' }]) === false)
  check('image counts as visible', hasVisibleReply([{ type: 'image' }]) === true)
  check('file counts as visible', hasVisibleReply([{ type: 'file' }]) === true)
  check('reasoning only is invisible', hasVisibleReply([{ type: 'reasoning', text: 'x' }]) === false)
  check(
    'replace operations are ignored',
    isVisibleReplyEvent({
      type: 'assistant/message',
      surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 },
      data: { message: { id: 'm', content: [{ type: 'text', text: 'x' }] } },
    }) === false,
  )
}

// 8. Summary cleanup.
{
  check('quotes and markdown are stripped', normalizeSummaryText('**“读取了文件。”**', 80) === '读取了文件。', normalizeSummaryText('**“读取了文件。”**', 80))
  check('only the first line is kept', normalizeSummaryText('第一句\n第二句', 80) === '第一句')
  check(
    'long summaries are cut',
    Array.from(normalizeSummaryText('很长的概述', 2)).length === 3,
    normalizeSummaryText('很长的概述', 2),
  )
  check('empty stays empty', normalizeSummaryText('   ', 80) === '')
  check(
    'third-person subjects are dropped',
    normalizeSummaryText('他判断问题根源，先查重启日志。', 100) === '判断问题根源，先查重启日志。',
    normalizeSummaryText('他判断问题根源，先查重启日志。', 100),
  )
  check(
    'multiple sentences are preserved for expansion',
    normalizeSummaryText('判断是缓存问题。随后修改了代码。', 100) === '判断是缓存问题。随后修改了代码。',
    normalizeSummaryText('判断是缓存问题。随后修改了代码。', 100),
  )
}

// 8b. The reader-facing template shows where custom instructions land.
{
  const empty = promptTemplate('')
  check('template shows the custom slot', empty.includes('补充要求：<你的自定义提示词会出现在这里>'))
  check(
    'template keeps the documented order',
    empty.indexOf('补充要求') < empty.indexOf('用户当时的要求：') &&
      empty.indexOf('用户当时的要求：') < empty.indexOf('过程记录（含助手的思考）：'),
  )
  const filled = promptTemplate('用英文输出，不超过20词')
  check('template includes the custom text', filled.includes('补充要求：用英文输出，不超过20词'), filled)
}

// 9. Records are pruned to the newest MAX_RECORDS entries.
{
  let state = createState({ id: 's7' })
  for (let index = 0; index < 30; index += 1) {
    state = applyAll(state, [
      toolCall(index * 2 + 1, `c${index}`, 'read', { file_path: `f${index}.js` }),
      reply(index * 2 + 2, `m${index}`, `回复 ${index}`),
    ])
  }
  check('record count is bounded', state.order.length === 24, state.order.length)
  check('the oldest record is gone', state.msgs.m0 === undefined && state.msgs.m29 !== undefined)
  const view = buildView(state, new Map(), 's7')
  check('view follows the pruned order', Object.keys(view.msgs).length === 24)
}

// 10. Empty segment helper is stable for init.
{
  const segment = emptySegment()
  check('empty segment shape', Array.isArray(segment.steps) && segment.steps.length === 0 && segment.dropped === 0)
}

// 11. The latest ordinary user request becomes the prompt's task context.
{
  let state = createState({ id: 's8' })
  state = applyAll(state, [
    event(
      'user/message',
      { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '请修复持久化缓存' }] },
      1,
      { surfaceOp: 'append' },
    ),
    toolCall(2, 'c1', 'read', { file_path: 'client.js' }),
    reply(3, 'm7', '修好了'),
  ])
  check('task is captured', state.msgs.m7.task === '请修复持久化缓存', state.msgs.m7.task)
  const prompt = buildSummaryPrompt(state.msgs.m7, 2000, '')
  check('prompt includes the task', prompt.includes('请修复持久化缓存') && prompt.includes('用户当时的要求'), prompt)
  state = applyAll(state, [
    event(
      'user/message',
      { id: 'u2', role: 'user', source: { kind: 'user-question-reply' }, content: [{ type: 'text', text: '保持现状' }] },
      4,
      { surfaceOp: 'append' },
    ),
  ])
  check('a question answer does not replace the task', state.task === '请修复持久化缓存', state.task)
}

// 12. Override mode drops the built-in rules and appends only the data block.
{
  let state = createState({ id: 's9' })
  state = applyAll(state, [
    toolCall(1, 'c1', 'read', { file_path: 'y.js' }),
    reply(2, 'm9', 'done'),
  ])
  const prompt = buildSummaryPrompt(state.msgs.m9, 2000, '只写失败原因和修复动作。', 'override')
  check(
    'override replaces the built-in rules',
    prompt.startsWith('只写失败原因和修复动作。') && !prompt.includes('你是助手工作过程的概述器'),
    prompt,
  )
  check(
    'override appends the data block',
    prompt.includes('【以下是插件自动提供的数据】') && prompt.includes('过程记录（含助手的思考）：'),
    prompt,
  )
  const template = promptTemplate('只写原因', 'override')
  check(
    'override template starts with the custom text',
    template.startsWith('只写原因') && template.includes('【以下是插件自动提供的数据】'),
    template,
  )
}

// 13. A real user interjection splits the process into two records.
{
  let state = applyAll(createState({ id: 's10' }), [
    event('turn/start', { turn: 7 }, 0),
    user(1, 'u1', '重构缓存'),
    toolCall(2, 'c1', 'read', { file_path: 'cache.js' }),
    toolResult(3, 'c1'),
    user(4, 'u4', '顺便修一下测试'),
    toolCall(5, 'c2', 'edit', { file_path: 'cache.test.js' }),
    reply(6, 'm10', '完成'),
  ])
  const before = state.msgs.u4
  check('the interjection owns the work before it', before !== undefined && before.kind === 'interjection', Object.keys(state.msgs))
  check(
    'the interjection record carries the earlier step and task',
    before !== undefined &&
      before.steps.length === 1 &&
      before.steps[0].detail === 'cache.js' &&
      before.task === '重构缓存' &&
      before.turn === 7,
    before,
  )
  check('the segment is cleared at the interjection', before !== undefined && before.excerpt === '')
  const after = state.msgs.m10
  check(
    'the reply owns only the work after the interjection',
    after !== undefined &&
      after.kind === 'reply' &&
      after.steps.length === 1 &&
      after.steps[0].detail === 'cache.test.js' &&
      after.task === '顺便修一下测试',
    after,
  )
  const blockPrompt = buildSummaryPrompt(before, 2000, '')
  check('interjection prompt mentions the interruption and the earlier work', blockPrompt.includes('插话') && blockPrompt.includes('cache.js'), blockPrompt)
  check('interjection prompt has no reply excerpt', !blockPrompt.includes('助手最终回复的节选'), blockPrompt)
  check(
    'interjection prompt explains the process was cut short',
    blockPrompt.includes('被打断') && blockPrompt.includes('还没有给出最终回复'),
    blockPrompt,
  )
  const replyPrompt = buildSummaryPrompt(after, 2000, '')
  check('reply prompt keeps the reply excerpt and not the earlier work', replyPrompt.includes('助手最终回复的节选') && !replyPrompt.includes('cache.js'), replyPrompt)
  const results = new Map()
  results.set(resultKey('s10', 'u4'), { state: 'ready', text: '读取缓存代码后被打断。' })
  const view = buildView(state, results, 's10')
  check('the view exposes the interjection entry too', view.msgs.u4.ai === '读取缓存代码后被打断。', view.msgs.u4)
}

// 14. Injected context user messages never start a boundary.
{
  let state = applyAll(createState({ id: 's11' }), [
    toolCall(1, 'c1', 'read', { file_path: 'one.js' }),
    user(2, 'ctx', '当前运行时上下文', 'runtime-context'),
    user(3, 'clock', '准备第 7 步的时间戳', 'time-context'),
    toolCall(4, 'c2', 'edit', { file_path: 'two.js' }),
    reply(5, 'm11', 'done'),
  ])
  check('injected messages create no record', state.msgs.ctx === undefined && state.msgs.clock === undefined, Object.keys(state.msgs))
  check(
    'the reply keeps the whole process',
    state.msgs.m11 !== undefined && state.msgs.m11.steps.length === 2 && state.msgs.m11.steps[1].detail === 'two.js',
    state.msgs.m11 && state.msgs.m11.steps,
  )
}

// 15. A user message that starts a turn is not a boundary.
{
  let state = applyAll(createState({ id: 's12' }), [
    user(1, 'u1', '第一个任务'),
    reply(2, 'm12', '第一个回复'),
    user(3, 'u3', '第二个任务'),
  ])
  check('no record for a turn-starting user message', state.msgs.u3 === undefined, Object.keys(state.msgs))
  check('the new task is remembered', state.task === '第二个任务', state.task)
}

// 16. Only real user messages are interjection events.
{
  check('a plain user append is an interjection', isInterjectionEvent(user(1, 'u1', 'hi')) === true)
  check('a retry append is an interjection', isInterjectionEvent(user(2, 'u2', 'again', 'retry')) === true)
  check('an injected context message is not', isInterjectionEvent(user(3, 'c1', 'ctx', 'runtime-context')) === false)
  check('a question-card reply is not', isInterjectionEvent(user(4, 'q1', '选项一', 'user-question-reply')) === false)
  const replaced = user(5, 'u5', 'edit')
  replaced.surfaceOp = { op: 'replace', startSeq: 1, endSeq: 2 }
  check('a replace operation is not', isInterjectionEvent(replaced) === false)
  check('an assistant message is not', isInterjectionEvent(reply(6, 'm13', 'x')) === false)
}

if (failures.length > 0) {
  console.log(`\n${failures.length} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nall checks passed')
}

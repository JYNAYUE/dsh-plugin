/**
 * Pure rule engine for the agent-process-summary bundle.
 *
 * This module never touches a Harness API: it folds committed session events
 * into a compact per-reply process record, builds the client view, and renders
 * the one-shot prompts used for each AI summary. Keeping it dependency-free
 * lets `node` exercise the segmentation rules without a running Host.
 *
 * Segmentation contract (see docs/DETAIL.md):
 * - Events between two visible assistant replies accumulate in `cur`.
 * - A visible reply (`assistant/message` with `surfaceOp: 'append'` and a
 *   non-empty text, image, or file block) freezes `cur` into one record keyed
 *   by that message id, then starts a new segment.
 * - A real user message appended in the middle of a turn (an interjection /
 *   steering message) is also a boundary: it freezes the process that happened
 *   before it into a record keyed by the user message id. That way the work
 *   before the interjection is summarized right away instead of waiting for —
 *   and being merged into — the reply that eventually follows.
 * - A reply with no accumulated process produces no record, so the client
 *   renders nothing for it.
 */

/** Projection key and state version. `v` must match `stateVersion` in index.js. */
export const SUMMARY_KEY = 'agentProcessSummary'
export const STATE_VERSION = 3

/** Oldest complete records are pruned so the projection checkpoint stays small. */
export const MAX_RECORDS = 24

export const DEFAULT_MAX_STEPS = 60
export const DEFAULT_MAX_DETAIL_CHARS = 2000
export const STEP_DETAIL_LIMIT = 180
export const THINK_DETAIL_LIMIT = 280
export const ERROR_DETAIL_LIMIT = 120
export const REPLY_EXCERPT_LIMIT = 300
export const TASK_LIMIT = 300

const BASH_TOOLS = new Set(['bash', 'pwsh', 'powershell', 'shell', 'cmd', 'terminal_send', 'spawn'])
const READ_TOOLS = new Set(['read', 'read_file', 'read_image', 'view'])
const WRITE_TOOLS = new Set(['write', 'write_file'])
const EDIT_TOOLS = new Set(['edit', 'apply_patch', 'patch'])
const SEARCH_TOOLS = new Set(['glob', 'grep', 'lsp'])
const WEB_TOOLS = new Set(['web_search', 'web_fetch'])
const SUBAGENT_TOOLS = new Set([
  'subagent',
  'subagent_fork',
  'ralph',
  'workflow',
  'send_message',
  'wait_agent',
  'interrupt_agent',
  'list_agents',
  'spawn_teammate',
])
const ASK_TOOLS = new Set(['ask_user_question', 'user_questions'])

const TOOL_LABELS = {
  read: '读取',
  write: '写入',
  edit: '修改',
  exec: '执行命令',
  search: '搜索',
  web: '网络访问',
  subagent: '委派子代理',
  ask: '询问用户',
  tool: '调用工具',
  think: '思考',
  retry: '模型请求失败后重试',
}

/** A fresh, empty pending segment. */
export function emptySegment() {
  return { steps: [], n: 0, dropped: 0 }
}

/** Projection state for one Session; plain JSON only. */
export function createState(header) {
  const id = header && typeof header === 'object' ? header.id : undefined
  return {
    v: STATE_VERSION,
    sid: typeof id === 'string' ? id : String(id ?? ''),
    cur: emptySegment(),
    msgs: {},
    order: [],
    lastAttempt: '',
    task: '',
    taskSeq: 0,
    turn: 0,
  }
}

/** Resolve the run limits once per activation. */
export function normalizeLimits(options) {
  const source = options !== null && typeof options === 'object' ? options : {}
  return {
    maxSteps: positiveInt(source.maxSteps, DEFAULT_MAX_STEPS),
    maxDetailChars: positiveInt(source.maxDetailChars, DEFAULT_MAX_DETAIL_CHARS),
  }
}

/**
 * Build the pure `apply(state, event)` fold. The returned function never
 * throws and returns the same state reference for events it ignores.
 */
export function createFolder(options) {
  const limits = normalizeLimits(options)

  return function fold(state, event) {
    try {
      if (!state || typeof state !== 'object' || state.v !== STATE_VERSION) return state
      if (!event || typeof event !== 'object') return state
      switch (event.type) {
        case 'assistant/message':
          return onAssistantMessage(state, event, limits)
        case 'user/message':
          return onUserMessage(state, event)
        case 'turn/start':
          return onTurnStart(state, event)
        case 'tool/call':
          return onToolCall(state, event, limits)
        case 'tool/result':
          return onToolResult(state, event)
        case 'assistant/attempt':
          return onAttempt(state, event, limits)
        case 'llm/retry':
          return appendStep(
            state,
            { kind: 'retry', detail: firstLine(event.data && event.data.message, STEP_DETAIL_LIMIT), seq: seqOf(event) },
            limits,
          )
        case 'turn/end':
          return settleUnfinished(state)
        default:
          return state
      }
    } catch {
      return state
    }
  }
}

function onTurnStart(state, event) {
  const data = event.data && typeof event.data === 'object' ? event.data : {}
  if (!Number.isFinite(data.turn)) return state
  if (state.turn === data.turn) return state
  return { ...state, turn: data.turn }
}

function onUserMessage(state, event) {
  if (event.surfaceOp !== 'append') return state
  const data = event.data && typeof event.data === 'object' ? event.data : {}
  const message = data.message && typeof data.message === 'object' ? data.message : data
  const source = message.source && typeof message.source === 'object' ? message.source : data.source
  const kind = source && typeof source === 'object' ? source.kind : undefined
  const userAuthored = typeof kind !== 'string' || kind === 'user' || kind === 'retry'

  // An interjection is a real user message in the middle of a turn. Freeze the
  // work that happened before it so it gets summarized now, and let the reply
  // that follows describe only the work done after the interjection.
  const next = userAuthored && hasPendingSteps(state) ? freezeInterjection(state, message, event) : state
  if (!userAuthored) return next
  const content = Array.isArray(message.content) ? message.content : []
  const task = truncateText(collapseSpace(visibleText(content)), TASK_LIMIT)
  if (task === '' || task === next.task) return next
  return { ...next, task, taskSeq: seqOf(event) }
}

function hasPendingSteps(state) {
  const cur = state && state.cur
  return Boolean(cur && Array.isArray(cur.steps) && cur.steps.length > 0)
}

function freezeInterjection(state, message, event) {
  const messageId = typeof message.id === 'string' ? message.id : ''
  if (messageId === '') return state
  const cur = state.cur && typeof state.cur === 'object' ? state.cur : emptySegment()
  const steps = Array.isArray(cur.steps) ? cur.steps : []
  if (steps.length === 0) return state
  const dropped = Number.isFinite(cur.dropped) ? cur.dropped : 0
  return commitRecord(
    state,
    messageId,
    seqOf(event),
    Number.isFinite(state.turn) ? state.turn : 0,
    'interjection',
    steps,
    dropped,
    '',
  )
}

function onAssistantMessage(state, event, limits) {
  const data = event.data && typeof event.data === 'object' ? event.data : {}
  const message = data.message && typeof data.message === 'object' ? data.message : {}
  const messageId = typeof message.id === 'string' ? message.id : ''
  const turn = Number.isFinite(data.turn) ? data.turn : 0
  const content = Array.isArray(message.content) ? message.content : []

  // Thinking recorded in this message belongs to the process before its text.
  let next = state
  for (const block of content) {
    if (!block || typeof block !== 'object' || block.type !== 'reasoning') continue
    const text = typeof block.text === 'string' ? block.text : ''
    if (text.trim() === '') continue
    next = appendStep(
      next,
      { kind: 'think', detail: truncateText(collapseSpace(text), THINK_DETAIL_LIMIT), seq: seqOf(event) },
      limits,
    )
  }

  if (event.surfaceOp !== 'append') return next
  if (!hasVisibleReply(content)) return next
  if (messageId === '') return next
  return freezeSegment(next, messageId, seqOf(event), turn, visibleText(content))
}

function onToolCall(state, event, limits) {
  const data = event.data && typeof event.data === 'object' ? event.data : {}
  const name = typeof data.name === 'string' ? data.name : ''
  const args = parseArguments(data.arguments)
  const described = describeTool(name, args)
  const callId = typeof data.callId === 'string' ? data.callId : ''
  return appendStep(
    state,
    {
      kind: described.kind,
      name: name || described.name,
      detail: described.detail,
      seq: seqOf(event),
      callId,
      status: 'run',
    },
    limits,
  )
}

function onToolResult(state, event) {
  const data = event.data && typeof event.data === 'object' ? event.data : {}
  const message = data.message && typeof data.message === 'object' ? data.message : {}
  const source = message.source && typeof message.source === 'object' ? message.source : {}
  const callId =
    typeof source.callId === 'string'
      ? source.callId
      : typeof message.toolCallId === 'string'
        ? message.toolCallId
        : ''
  if (callId === '') return state

  const failed = Boolean(data.error) || message.isError === true
  let error = ''
  if (failed) {
    const reason = data.error && typeof data.error === 'object' ? data.error.reason : undefined
    const name = data.error && typeof data.error === 'object' ? data.error.name : undefined
    error = truncateText(
      collapseSpace(typeof reason === 'string' && reason !== '' ? reason : typeof name === 'string' ? name : visibleText(message.content)),
      ERROR_DETAIL_LIMIT,
    )
  }
  const cur = patchStep(state.cur, callId, failed ? { status: 'err', error } : { status: 'ok' })
  if (cur === null) return state
  return { ...state, cur }
}

function onAttempt(state, event, limits) {
  const data = event.data && typeof event.data === 'object' ? event.data : {}
  const key = `${Number.isFinite(data.turn) ? data.turn : 0}:${Number.isFinite(data.step) ? data.step : 0}`
  if (state.lastAttempt === key) {
    return appendStep(
      state,
      { kind: 'retry', detail: '同一步模型请求失败后重试', seq: seqOf(event) },
      limits,
    )
  }
  return { ...state, lastAttempt: key }
}

function settleUnfinished(state) {
  const steps = state.cur && Array.isArray(state.cur.steps) ? state.cur.steps : []
  let changed = false
  const next = steps.map((step) => {
    if (step && step.status === 'run') {
      changed = true
      return { ...step, status: 'err', error: '对话在完成前结束' }
    }
    return step
  })
  if (!changed) return state
  return { ...state, cur: { ...state.cur, steps: next } }
}

function freezeSegment(state, messageId, seq, turn, excerpt) {
  const cur = state.cur && typeof state.cur === 'object' ? state.cur : emptySegment()
  const steps = Array.isArray(cur.steps) ? cur.steps : []
  if (steps.length === 0) return state
  return commitRecord(
    state,
    messageId,
    seq,
    turn,
    'reply',
    steps,
    Number.isFinite(cur.dropped) ? cur.dropped : 0,
    truncateText(collapseSpace(excerpt), REPLY_EXCERPT_LIMIT),
  )
}

/** Store one frozen segment and start a new pending one. */
function commitRecord(state, messageId, seq, turn, kind, steps, dropped, excerpt) {
  const record = {
    id: messageId,
    seq,
    turn,
    kind: kind === 'interjection' ? 'interjection' : 'reply',
    steps,
    dropped: Number.isFinite(dropped) ? dropped : 0,
    excerpt,
    task: typeof state.task === 'string' ? state.task : '',
  }
  const msgs = { ...(state.msgs && typeof state.msgs === 'object' ? state.msgs : {}), [messageId]: record }
  let order = Array.isArray(state.order) ? state.order.concat(messageId) : [messageId]
  const pruned = prune(msgs, order)
  order = pruned.order
  return { ...state, cur: emptySegment(), msgs: pruned.msgs, order }
}

function prune(msgs, order) {
  if (order.length <= MAX_RECORDS) return { msgs, order }
  const drop = order.length - MAX_RECORDS
  const nextOrder = order.slice(drop)
  const nextMsgs = { ...msgs }
  for (let index = 0; index < drop; index += 1) delete nextMsgs[order[index]]
  return { msgs: nextMsgs, order: nextOrder }
}

function appendStep(state, step, limits) {
  const cur = state.cur && typeof state.cur === 'object' ? state.cur : emptySegment()
  const steps = Array.isArray(cur.steps) ? cur.steps : []
  let nextSteps = steps.concat(step)
  let dropped = Number.isFinite(cur.dropped) ? cur.dropped : 0
  if (nextSteps.length > limits.maxSteps) {
    const over = nextSteps.length - limits.maxSteps
    nextSteps = nextSteps.slice(over)
    dropped += over
  }
  return {
    ...state,
    cur: {
      steps: nextSteps,
      n: (Number.isFinite(cur.n) ? cur.n : steps.length) + 1,
      dropped,
    },
  }
}

/** Patch the newest step matching `callId`; null when no such step is open. */
function patchStep(cur, callId, patch) {
  if (!cur || !Array.isArray(cur.steps)) return null
  for (let index = cur.steps.length - 1; index >= 0; index -= 1) {
    const step = cur.steps[index]
    if (step && step.callId === callId) {
      const steps = cur.steps.slice()
      steps[index] = { ...step, ...patch }
      return { ...cur, steps }
    }
  }
  return null
}

/* --------------------------------------------------------------- view ---- */

/**
 * Client view: one small entry per visible reply. Steps never leave the Host.
 * `results` maps `${sessionId}\u0000${messageId}` to `{ state, text }`.
 */
export function buildView(state, results, sessionId) {
  const view = { v: STATE_VERSION, msgs: {} }
  if (!state || typeof state !== 'object') return view
  const msgs = state.msgs && typeof state.msgs === 'object' ? state.msgs : {}
  const order = Array.isArray(state.order) ? state.order : Object.keys(msgs)
  for (const id of order) {
    const record = msgs[id]
    if (!record || typeof record !== 'object') continue
    const result = results && typeof results.get === 'function' ? results.get(resultKey(sessionId, id)) : undefined
    const entry = {
      id,
      seq: record.seq,
      turn: record.turn,
    }
    if (result && result.state === 'ready' && typeof result.text === 'string' && result.text !== '') {
      entry.ai = result.text
      entry.aiState = 'ready'
    } else if (result && result.state === 'pending') {
      entry.aiState = 'pending'
    } else if (result && result.state === 'error') {
      entry.aiState = 'error'
    }
    view.msgs[id] = entry
  }
  return view
}

/** Stable key for one reply's generated summary. */
export function resultKey(sessionId, messageId) {
  return `${String(sessionId ?? '')}\u0000${String(messageId ?? '')}`
}

/* -------------------------------------------------------------- prompt --- */

/** Visible reply content: non-empty text, an image, or a file block. */
export function hasVisibleReply(content) {
  if (!Array.isArray(content)) return false
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') return true
    if (block.type === 'image' || block.type === 'file') return true
  }
  return false
}

/** True only for the post-commit append of an assistant message with visible output. */
export function isVisibleReplyEvent(event) {
  if (!event || typeof event !== 'object') return false
  if (event.type !== 'assistant/message') return false
  if (event.surfaceOp !== 'append') return false
  const data = event.data && typeof event.data === 'object' ? event.data : {}
  const message = data.message && typeof data.message === 'object' ? data.message : {}
  return hasVisibleReply(message.content)
}

/**
 * True only for a real user message appended mid-turn (an interjection /
 * steering message). Injected context messages (runtime-context, time-context,
 * skill-catalog, tool-jobs, …) and question-card replies are not boundaries.
 */
export function isInterjectionEvent(event) {
  if (!event || typeof event !== 'object') return false
  if (event.type !== 'user/message') return false
  if (event.surfaceOp !== 'append') return false
  const data = event.data && typeof event.data === 'object' ? event.data : {}
  const message = data.message && typeof data.message === 'object' ? data.message : data
  const source = message.source && typeof message.source === 'object' ? message.source : data.source
  const kind = source && typeof source === 'object' ? source.kind : undefined
  if (typeof kind === 'string' && kind !== 'user' && kind !== 'retry') return false
  return typeof message.id === 'string' && message.id !== ''
}

/** The visible text of a reply, collapsed and bounded, used as a prompt hint. */
export function visibleText(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
      parts.push(block.text)
      if (parts.length >= 3) break
    }
  }
  return collapseSpace(parts.join(' '))
}

const PROMPT_RULES = [
  '你是助手工作过程的概述器。下面是用户当时的要求，以及助手在给出这一条回复之前实际做过的事。',
  '请用一句无主语的紧凑陈述：先判断/想清楚了什么，为了什么目的做了什么，结果如何。',
  '要体现思考，但不要展开过程细节；例如「判断是缓存键过期，读取 client.js 的缓存逻辑并改成按会话写入，问题解决」。',
  '要求：只输出这一句；不超过50个汉字；不要引号、不要Markdown、不要序号、不要评价；不要出现「他」「助手」「我」；失败或重试要写出来。',
]

/** Rules used when the user cut in before the assistant could reply. */
const PROMPT_RULES_INTERJECTION = [
  '你是助手工作过程的概述器。下面是用户当时的要求，以及助手在用户插话之前实际做过的事。',
  '请用一句无主语的紧凑陈述：先判断/想清楚了什么，为了什么目的做了什么，做到哪一步。',
  '这段过程被用户的插话打断，助手还没有给出最终回复：写到停下时进行到哪一步为止，不要编造结果；必要时以「……被打断」收尾。',
  '要求：只输出这一句；不超过50个汉字；不要引号、不要Markdown、不要序号、不要评价；不要出现「他」「助手」「我」；失败或重试要写出来。',
]

/**
 * The prompt as a reader sees it, with placeholders for the per-reply data.
 * The settings page shows this so the configured instructions are auditable.
 * `mode: 'append'` keeps the built-in rules; `mode: 'override'` replaces them
 * and appends only the auto-filled data block.
 */
export function promptTemplate(instructions, mode = 'append') {
  const extra = typeof instructions === 'string' && instructions.trim() !== '' ? instructions.trim() : ''
  const data = [
    '用户当时的要求：<用户最近一次的要求>',
    '过程记录（含助手的思考）：',
    '- <思考 / 工具 / 命令 / 失败等步骤>',
    '',
    '助手最终回复的节选：<回复正文>',
  ]
  if (mode === 'override') {
    return [
      extra === '' ? '<你的完整自定义提示词会出现在这里>' : extra,
      '',
      '【以下是插件自动提供的数据】',
      ...data,
    ].join('\n')
  }
  return [
    ...PROMPT_RULES,
    extra === '' ? '补充要求：<你的自定义提示词会出现在这里>' : `补充要求：${extra}`,
    '',
    ...data,
    '',
    '只输出这一句概述：',
  ]
    .filter((line) => line !== '')
    .join('\n')
}

/**
 * Build the one-shot prompt for one record. `detailBudget` is the configured
 * cap on the whole process listing, so a long process never balloons the call.
 * A non-empty `override` instruction set replaces the built-in rules.
 */
export function buildSummaryPrompt(record, detailBudget, instructions, mode = 'append') {
  const lines = []
  let used = 0
  let truncated = false
  const steps = record && Array.isArray(record.steps) ? record.steps : []
  for (const step of steps) {
    const line = formatStep(step)
    if (line === '') continue
    if (used + line.length + 1 > detailBudget) {
      truncated = true
      break
    }
    lines.push(line)
    used += line.length + 1
  }
  const dropped = record && Number.isFinite(record.dropped) ? record.dropped : 0
  const notes = []
  if (dropped > 0) notes.push(`（另有 ${dropped} 个更早的步骤已省略）`)
  if (truncated) notes.push('（更早的步骤因长度限制已省略）')

  const excerpt = record && typeof record.excerpt === 'string' ? record.excerpt : ''
  const task = record && typeof record.task === 'string' ? record.task : ''
  const extra = typeof instructions === 'string' && instructions.trim() !== '' ? instructions.trim() : ''
  const interjection = Boolean(record && record.kind === 'interjection')

  // An interjection record has no reply of its own: the process ends where the
  // user cut in. Say so instead of showing an empty reply excerpt, so the model
  // reports where the work stopped instead of inventing an outcome.
  const closing = interjection
    ? '（这段过程之后用户插话，助手还没有回复。）'
    : excerpt === ''
      ? ''
      : `助手最终回复的节选：${excerpt}`

  const data = [
    task === '' ? '' : `用户当时的要求：${task}`,
    '过程记录（含助手的思考）：',
    ...lines,
    ...notes,
    '',
    closing,
  ]

  const prompt = [
    ...(mode === 'override'
      ? [extra, '', '【以下是插件自动提供的数据】', ...data]
      : [
          ...(interjection ? PROMPT_RULES_INTERJECTION : PROMPT_RULES),
          extra === '' ? '' : `补充要求：${extra}`,
          '',
          ...data,
          '',
          '只输出这一句概述：',
        ]),
  ]
    .filter((line) => line !== '')
    .join('\n')
  return prompt
}

function formatStep(step) {
  if (!step || typeof step !== 'object') return ''
  const detail = typeof step.detail === 'string' ? step.detail : ''
  const label = TOOL_LABELS[step.kind] || TOOL_LABELS.tool
  let head
  if (step.kind === 'think') {
    head = `${label}：${detail}`
  } else if (step.kind === 'retry') {
    head = detail === '' ? label : `${label}：${detail}`
  } else {
    const name = typeof step.name === 'string' && step.name !== '' ? step.name : ''
    if (name !== '' && detail !== '') head = `${label}（${name}）：${detail}`
    else if (detail !== '') head = `${label}：${detail}`
    else head = `${label}（${name}）`
  }
  const suffix =
    step.status === 'err'
      ? step.error
        ? `（失败：${step.error}）`
        : '（失败）'
      : step.status === 'run'
        ? '（未完成）'
        : ''
  return `- ${head}${suffix}`
}

/** Turn the model reply into one clean line within the configured limit. */
export function normalizeSummaryText(value, maxChars) {
  const limit = positiveInt(maxChars, 80)
  let text = String(value ?? '')
  text = text.replace(/\r/g, '').split('\n').map((line) => line.trim()).filter((line) => line !== '')[0] || ''
  text = collapseSpace(text)
  text = text.replace(/^[\s"'“”‘’「」『』`*#>:\-]+/, '').replace(/[\s"'“”‘’「」『』`*]+$/, '')
  text = text.replace(/[*_`#]/g, '')
  // The model sometimes narrates in the third person ("他判断…"). The row is
  // an observer sentence, so drop that subject and keep the predicate.
  text = text.replace(/^(他|她|助手|该助手|Agent|agent)\s*[,，:：]?\s*/u, '')
  text = collapseSpace(text)
  const characters = Array.from(text)
  if (characters.length <= limit) return text
  return characters.slice(0, limit).join('') + '…'
}

/* ------------------------------------------------------------- helpers --- */

function describeTool(name, args) {
  const raw = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const lower = String(name ?? '').trim().toLowerCase()

  if (READ_TOOLS.has(lower)) {
    return { kind: 'read', detail: fileName(raw.file_path ?? raw.path ?? raw.file ?? raw.filePath) }
  }
  if (WRITE_TOOLS.has(lower)) {
    return { kind: 'write', detail: fileName(raw.file_path ?? raw.path ?? raw.target) }
  }
  if (EDIT_TOOLS.has(lower)) {
    return { kind: 'edit', detail: fileName(raw.file_path ?? raw.path ?? raw.target) }
  }
  if (BASH_TOOLS.has(lower)) {
    const command = raw.command ?? raw.cmd ?? raw.script ?? raw.input ?? raw.text
    return { kind: 'exec', detail: firstLine(command, STEP_DETAIL_LIMIT) }
  }
  if (lower === 'glob') {
    const pattern = stringOf(raw.pattern)
    const directory = fileName(raw.path)
    if (pattern !== '' && directory !== '') return { kind: 'search', detail: `${pattern}（${directory}）` }
    return { kind: 'search', detail: pattern !== '' ? pattern : directory }
  }
  if (lower === 'grep') {
    return { kind: 'search', detail: truncateText(stringOf(raw.pattern), 100) }
  }
  if (lower === 'lsp') {
    return { kind: 'search', detail: firstLine(raw.query, 100) }
  }
  if (lower === 'web_search') {
    return { kind: 'web', detail: searchPhrase(raw.queries ?? raw.query) }
  }
  if (lower === 'web_fetch') {
    return { kind: 'web', detail: truncateText(stringOf(raw.url), 100) }
  }
  if (lower === 'present') {
    const first = Array.isArray(raw.files) ? raw.files[0] : undefined
    const path = first && typeof first === 'object' ? first.path : first
    return { kind: 'tool', detail: fileName(path) }
  }
  if (lower === 'todo_write') {
    const count = Array.isArray(raw.todos) ? raw.todos.length : 0
    return { kind: 'tool', detail: count > 0 ? `更新任务清单（${count} 项）` : '更新任务清单' }
  }
  if (lower === 'skill') {
    return { kind: 'tool', detail: stringOf(raw.name) }
  }
  if (lower === 'ask_user_question') {
    const questions = Array.isArray(raw.questions) ? raw.questions : []
    const first = questions[0]
    const question =
      first && typeof first === 'object'
        ? stringOf(first.question) || stringOf(first.header)
        : stringOf(raw.question)
    return { kind: 'ask', detail: truncateText(question, 80) }
  }
  if (SUBAGENT_TOOLS.has(lower)) {
    const detail =
      stringOf(raw.description) ||
      stringOf(raw.name) ||
      firstLine(raw.prompt, 100) ||
      stringOf(raw.agent)
    return { kind: 'subagent', detail }
  }
  if (lower.startsWith('session_search') || lower.startsWith('session_event_search')) {
    return { kind: 'search', detail: truncateText(stringOf(raw.query), 100) }
  }
  if (lower.startsWith('job_')) {
    return { kind: 'tool', detail: truncateText(stringOf(raw.job_id ?? raw.id), 60) }
  }
  if (lower.startsWith('schedule_')) {
    return { kind: 'tool', detail: truncateText(stringOf(raw.title), 60) }
  }
  if (lower.startsWith('office_')) {
    const path = raw.input_path ?? raw.path ?? raw.output_path
    return { kind: 'tool', detail: fileName(path) }
  }
  if (lower.startsWith('cordis_')) {
    return { kind: 'tool', detail: truncateText(stringOf(raw.name ?? raw.id ?? raw.query), 60) }
  }

  const fallback = firstUsefulArgument(raw)
  return { kind: 'tool', detail: fallback }
}

function firstUsefulArgument(raw) {
  for (const key of ['path', 'file_path', 'query', 'name', 'title', 'url', 'pattern', 'command', 'description']) {
    const value = raw[key]
    const text = stringOf(value)
    if (text === '') continue
    if (key === 'path' || key === 'file_path') return fileName(text)
    return truncateText(text, 80)
  }
  return ''
}

function searchPhrase(value) {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
  const phrases = list.map((item) => truncateText(collapseSpace(stringOf(item)), 60)).filter((item) => item !== '')
  return phrases.join('；')
}

function parseArguments(value) {
  if (value && typeof value === 'object') return value
  if (typeof value !== 'string' || value.trim() === '') return {}
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function fileName(value) {
  const text = stringOf(value).replace(/\\/g, '/').replace(/\/+$/, '')
  if (text === '') return ''
  const parts = text.split('/').filter((part) => part !== '' && part !== '.')
  return parts.length === 0 ? '' : parts[parts.length - 1]
}

function stringOf(value) {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function firstLine(value, limit) {
  const text = stringOf(value)
  if (text === '') return ''
  return truncateText(text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? '', limit)
}

export function collapseSpace(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

export function truncateText(value, limit) {
  const text = String(value ?? '')
  const characters = Array.from(text)
  const max = positiveInt(limit, STEP_DETAIL_LIMIT)
  if (characters.length <= max) return characters.join('')
  return characters.slice(0, max).join('') + '…'
}

function positiveInt(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback
}

function seqOf(event) {
  return Number.isFinite(event && event.seq) ? event.seq : 0
}

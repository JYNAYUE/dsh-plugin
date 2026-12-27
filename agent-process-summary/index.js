/**
 * Host half of the agent-process-summary bundle.
 *
 * It contributes one session projection that folds committed session events
 * into a compact "process before this reply" record, then asks the model that
 * produced the reply for a one-sentence summary of that record. Only the
 * summary text is published to the client (`wire.view`); the step detail never
 * leaves the Host and is used only to build the prompt.
 *
 * Everything here is defensive: a malformed event, a missing service, or a
 * failed model call degrades to "no block" and never breaks the session.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  SUMMARY_KEY,
  STATE_VERSION,
  buildSummaryPrompt,
  buildView,
  createFolder,
  createState,
  isInterjectionEvent,
  isVisibleReplyEvent,
  normalizeSummaryText,
  promptTemplate,
  resultKey,
} from './summary.js'

const LOG_PREFIX = '[agent-process-summary] '
const MAX_SUMMARY_TOKENS = 800
const FIRST_DELAY_MS = 900
const RETRY_DELAY_MS = 1500
const DEFAULT_LIMITS = { maxSteps: 60, maxDetailChars: 2000 }
const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url))
const PROMPT_FILE = join(PACKAGE_DIR, 'prompt-instructions.txt')
const PROMPT_SETTINGS_FILE = join(PACKAGE_DIR, 'prompt-settings.json')
const PROMPT_LIMIT = 4000
const PROMPT_ROUTE = '/agent-process-summary/prompt'

export const inject = ['sessionProjections']

export async function apply(ctx, config) {
  const settings = normalizeSettings(config)
  const warn = createWarner(ctx)

  const projections = ctx.sessionProjections
  if (!projections || typeof projections.register !== 'function') {
    warn('sessionProjections is unavailable; plugin is inactive')
    return
  }

  // A user-edited prompt override lives beside the plugin; the configured
  // modelSummary.instructions remains the fallback when this file is empty.
  let customPrompt = readPromptSettings()

  /** Generated summaries: `${sessionId}\u0000${messageId}` -> { state, text }. */
  const results = new Map()
  /** Per-session cache revision, bumped whenever `results` changes. */
  const revisions = new Map()
  /** `WeakMap<state, { rev, view }>` so an unchanged state keeps its view. */
  const viewCache = new WeakMap()
  /** Replies already queued, so one reply is summarized once per activation. */
  const triggered = new Set()
  /** Sessions whose older replies were already considered for backfill. */
  const backfilled = new Set()
  /** Live model calls and timers owned by this activation. */
  const controllers = new Set()
  const timers = new Set()
  /** Token usage of this plugin's requests, accumulated per Session. */
  const usageBySession = new Map()

  let disposed = false
  let chain = Promise.resolve()

  const limits = {
    maxSteps: settings.maxSteps || DEFAULT_LIMITS.maxSteps,
    maxDetailChars: settings.maxDetailChars || DEFAULT_LIMITS.maxDetailChars,
  }
  const fold = createFolder(limits)

  function emptyUsage() {
    return { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 }
  }

  function usageOf(sessionId) {
    return usageBySession.get(sessionId) || emptyUsage()
  }

  function addUsage(sessionId, usage) {
    if (!usage || typeof usage !== 'object') return
    const current = usageOf(sessionId)
    const input = Number.isFinite(usage.inputTokens) ? usage.inputTokens : 0
    const output = Number.isFinite(usage.outputTokens) ? usage.outputTokens : 0
    const total = Number.isFinite(usage.totalTokens) ? usage.totalTokens : input + output
    usageBySession.set(sessionId, {
      calls: current.calls + 1,
      inputTokens: current.inputTokens + input,
      outputTokens: current.outputTokens + output,
      totalTokens: current.totalTokens + total,
    })
  }

  function bump(sessionId) {
    revisions.set(sessionId, (revisions.get(sessionId) || 0) + 1)
  }

  function viewOf(state) {
    if (!state || typeof state !== 'object') return buildView(null, results, '')
    const sessionId = typeof state.sid === 'string' ? state.sid : ''
    const rev = revisions.get(sessionId) || 0
    const cached = viewCache.get(state)
    if (cached !== undefined && cached.rev === rev) return cached.view
    const view = buildView(state, results, sessionId)
    view.usage = usageOf(sessionId)
    viewCache.set(state, { rev, view })
    return view
  }

  function enqueue(job) {
    chain = chain.then(job).catch((error) => warn('summary job failed', error))
  }

  async function runReply(session, sessionId, messageId, event) {
    if (disposed) return
    const key = resultKey(sessionId, messageId)
    let state = null
    try {
      state = handle.stateOf(session)
    } catch (error) {
      warn('could not read the projection state', error)
    }
    const record = recordOf(state, messageId)
    if (record === null) {
      // A reply with no process before it: never show a block for it.
      results.delete(key)
      bump(sessionId)
      return
    }
    results.set(key, { state: 'pending', text: '' })
    bump(sessionId)
    await generate(sessionId, record, event, key)
    if (!backfilled.has(sessionId)) {
      backfilled.add(sessionId)
      enqueueBackfill(sessionId, messageId, state)
    }
  }

  async function generate(sessionId, record, event, key) {
    if (disposed) return
    const selection = selectionFor(event)
    if (selection === null) {
      warn('no provider/model is available for the summary request')
      fail(sessionId, key)
      return
    }
    const override = customPrompt.mode === 'override' && customPrompt.instructions.trim() !== ''
    const instructions =
      customPrompt.instructions.trim() !== '' ? customPrompt.instructions : settings.modelSummary.instructions
    const prompt = buildSummaryPrompt(
      record,
      limits.maxDetailChars,
      instructions,
      override ? 'override' : 'append',
    )
    const outcome = await requestSummary(selection, prompt)
    if (disposed) return
    if (outcome.usage) {
      addUsage(sessionId, outcome.usage)
      bump(sessionId)
    }
    if (outcome.error !== undefined) {
      fail(sessionId, key)
      return
    }
    results.set(key, { state: 'ready', text: outcome.text })
    bump(sessionId)
  }

  function fail(sessionId, key) {
    results.set(key, { state: 'error', text: '' })
    bump(sessionId)
  }

  /** One summary request with two retries; returns `{ text }` or `{ error }`. */
  async function requestSummary(selection, prompt) {
    let lastError = null
    const usage = { calls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (disposed) return { error: lastError ?? new Error('disposed'), usage }
      if (attempt === 0) await wait(FIRST_DELAY_MS)
      if (disposed) return { error: lastError ?? new Error('disposed'), usage }
      const controller = new AbortController()
      const timer = setTimeout(() => {
        try {
          controller.abort()
        } catch {
          /* already aborted */
        }
      }, settings.modelSummary.timeoutMs)
      timers.add(timer)
      controllers.add(controller)
      try {
        const result = await streamText(selection, prompt, controller.signal)
        const before = usage.calls
        mergeUsage(usage, result.usage)
        if (usage.calls === before) {
          // Some adapters omit usage for short calls; keep the counter useful
          // with a conservative character-based estimate.
          const input = estimateTokens(prompt)
          const output = estimateTokens(result.text)
          mergeUsage(usage, { inputTokens: input, outputTokens: output, totalTokens: input + output })
        }
        const text = normalizeSummaryText(result.text, settings.modelSummary.maxChars)
        if (text !== '') return { text, usage }
        lastError = new Error('the model returned an empty summary')
        warn(lastError.message)
      } catch (error) {
        if (disposed) return { error: lastError ?? error, usage }
        if (error && typeof error === 'object' && error.summaryUsage) mergeUsage(usage, error.summaryUsage)
        lastError = error instanceof Error ? error : new Error(String(error))
        warn(`summary request attempt ${attempt + 1} failed`, lastError)
      } finally {
        clearTimeout(timer)
        timers.delete(timer)
        controllers.delete(controller)
      }
      if (attempt < 2 && !disposed) await wait(RETRY_DELAY_MS)
    }
    return { error: lastError ?? new Error('summary request failed'), usage }
  }

  async function streamText(selection, prompt, signal) {
    const llm = service(ctx, 'llm')
    if (!llm || typeof llm.stream !== 'function') throw new Error('the llm service is unavailable')
    const stream = llm.stream({
      provider: selection.provider,
      model: selection.model,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      maxTokens: MAX_SUMMARY_TOKENS,
      signal,
    })
    let text = ''
    let usage = null
    for await (const chunk of stream) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        text += chunk.text
        continue
      }
      if (chunk.type === 'usage' && chunk.usage && typeof chunk.usage === 'object') {
        usage = chunk.usage
        continue
      }
      if (chunk.type === 'finish') {
        const reason = chunk.reason && typeof chunk.reason === 'object' ? chunk.reason : {}
        if (reason.kind === 'error' || reason.kind === 'aborted') {
          const failure = reason.failure && typeof reason.failure === 'object' ? reason.failure : {}
          const message =
            typeof failure.message === 'string' && failure.message !== ''
              ? failure.message
              : `summary request ${String(reason.kind)}`
          const failureError = new Error(message)
          failureError.summaryUsage = usage
          throw failureError
        }
      }
    }
    return { text, usage }
  }

  /**
   * Prefer the model that produced this reply; fall back to the profile
   * default. Config overrides win when both parts are set.
   */
  function selectionFor(event) {
    const forced = settings.modelSummary
    if (forced.provider !== '' && forced.model !== '') {
      return { provider: forced.provider, model: forced.model }
    }
    const source = event && event.data && event.data.message ? event.data.message.source : undefined
    if (source && source.kind === 'model') {
      const provider = typeof source.provider === 'string' ? source.provider : ''
      const model = typeof source.model === 'string' ? source.model : ''
      if (provider !== '' && model !== '') return { provider, model }
    }
    const defaults = service(ctx, 'agentDefaultModel')
    if (defaults && typeof defaults.currentSelection === 'function') {
      try {
        const selection = defaults.currentSelection()
        if (selection && typeof selection.provider === 'string' && typeof selection.model === 'string') {
          if (selection.provider !== '' && selection.model !== '') {
            return { provider: selection.provider, model: selection.model }
          }
        }
      } catch (error) {
        warn('could not read the default model selection', error)
      }
    }
    return null
  }

  function enqueueBackfill(sessionId, currentId, state) {
    const wanted = settings.modelSummary.backfill
    if (!(wanted > 0)) return
    const order = state && Array.isArray(state.order) ? state.order : []
    const candidates = []
    for (let index = order.length - 1; index >= 0 && candidates.length < wanted; index -= 1) {
      const messageId = order[index]
      if (messageId === currentId) continue
      if (results.has(resultKey(sessionId, messageId))) continue
      const record = recordOf(state, messageId)
      if (record === null) continue
      candidates.push(record)
    }
    for (const record of candidates) {
      enqueue(async () => {
        if (disposed) return
        const key = resultKey(sessionId, record.id)
        if (results.has(key)) return
        results.set(key, { state: 'pending', text: '' })
        bump(sessionId)
        await generate(sessionId, record, null, key)
      })
    }
  }

  function wait(delay) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        resolve()
      }, delay)
      timers.add(timer)
    })
  }

  function onSessionEvent(session, event) {
    try {
      if (disposed) return
      if (settings.modelSummary.mode !== 'model') return
      const interjection = isInterjectionEvent(event)
      if (!interjection && !isVisibleReplyEvent(event)) return
      const message = messageOf(event)
      const messageId = typeof message.id === 'string' ? message.id : ''
      const sessionId = session && typeof session.id === 'string' ? session.id : ''
      if (messageId === '' || sessionId === '') return
      // A user message is only a boundary when it interrupted work already in
      // flight; one that merely starts a turn has no record to summarize.
      if (interjection && !hasPendingBoundary(session, messageId)) return
      const key = resultKey(sessionId, messageId)
      if (triggered.has(key)) return
      triggered.add(key)
      // Publish the pending state synchronously inside this event's dispatch:
      // the projection drive and the client view for this very event then
      // already carry it, instead of waiting for the next session event.
      results.set(key, { state: 'pending', text: '' })
      bump(sessionId)
      queueMicrotask(() => {
        if (disposed) return
        enqueue(() => runReply(session, sessionId, messageId, event))
      })
    } catch (error) {
      warn('session event handling failed', error)
    }
  }

  /**
   * True when this user message will freeze a record: either the fold already
   * applied the event (the record exists), or the pending segment is still
   * non-empty so the fold will freeze it. The listener is prepended, so for a
   * live event the projection has not applied it yet.
   */
  function hasPendingBoundary(session, messageId) {
    let state = null
    try {
      state = handle === null ? null : handle.stateOf(session)
    } catch {
      return false
    }
    if (recordOf(state, messageId) !== null) return true
    const cur = state && state.cur
    return Boolean(cur && Array.isArray(cur.steps) && cur.steps.length > 0)
  }

  let handle = null
  try {
    handle = await projections.register({
      key: SUMMARY_KEY,
      stateSchema: { parse: (value) => value },
      stateVersion: STATE_VERSION,
      init: (header) => createState(header),
      apply: fold,
      wire: {
        viewSchema: { parse: (value) => value },
        view: viewOf,
        summary: false,
      },
    })
  } catch (error) {
    warn('projection registration failed', error)
    return
  }
  if (handle === null || typeof handle !== 'object' || typeof handle.stateOf !== 'function') {
    warn('projection registration returned no usable handle; plugin is inactive')
    return
  }

  try {
    ctx.effect(() => {
      // Prepend so the pending write happens before the projection drive and
      // view publication for the same assistant/message event.
      const off = ctx.on('session/event', onSessionEvent, { prepend: true })
      return () => {
        disposed = true
        try {
          off()
        } catch {
          /* already disposed with the fiber */
        }
        for (const controller of controllers) {
          try {
            controller.abort()
          } catch {
            /* already aborted */
          }
        }
        controllers.clear()
        for (const timer of timers) clearTimeout(timer)
        timers.clear()
        results.clear()
        triggered.clear()
        backfilled.clear()
      }
    }, 'agent-process-summary: session events')
  } catch (error) {
    warn('could not subscribe to session events', error)
  }

  // Local settings bridge for the prompt editor: GET returns the current
  // override and configured fallback, POST stores a new override beside the
  // plugin. The route is same-origin only and bounded. `webServer` may appear
  // after this plugin activates, so it is an optional injected dependency.
  const registerPromptRoute = (webCtx) => {
    const server = webCtx && webCtx.webServer
    if (!server || typeof server.register !== 'function') return
    try {
      webCtx.effect(
        () =>
          server.register({
            kind: 'exact',
            path: PROMPT_ROUTE,
            handler: promptRoute,
          }),
        'agent-process-summary: prompt route',
      )
    } catch (error) {
      warn('could not register the prompt route', error)
    }
  }
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], registerPromptRoute)
    } catch (error) {
      warn('could not inject webServer for the prompt route', error)
    }
  } else {
    registerPromptRoute(ctx)
  }

  function sendJson(res, status, value) {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify(value))
  }

  function promptRoute(req, res) {
    try {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const override = customPrompt.mode === 'override' && customPrompt.instructions.trim() !== ''
        const effective =
          customPrompt.instructions.trim() !== '' ? customPrompt.instructions : settings.modelSummary.instructions
        sendJson(res, 200, {
          instructions: customPrompt.instructions,
          mode: customPrompt.mode,
          fallback: settings.modelSummary.instructions,
          template: promptTemplate(effective, override ? 'override' : 'append'),
        })
        return
      }
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('Allow', 'GET, HEAD, POST')
        res.end()
        return
      }
      const chunks = []
      let size = 0
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > 8192) {
          try {
            req.destroy()
          } catch {
            /* already gone */
          }
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (!body || typeof body.instructions !== 'string') {
            sendJson(res, 400, { error: 'instructions must be a string' })
            return
          }
          const mode = body.mode === 'override' ? 'override' : body.mode === 'append' ? 'append' : customPrompt.mode
          const next = { mode, instructions: body.instructions.slice(0, PROMPT_LIMIT) }
          writeFileSync(PROMPT_SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf8')
          customPrompt = next
          const override = next.mode === 'override' && next.instructions.trim() !== ''
          const effective = next.instructions.trim() !== '' ? next.instructions : settings.modelSummary.instructions
          sendJson(res, 200, {
            instructions: customPrompt.instructions,
            mode: customPrompt.mode,
            template: promptTemplate(effective, override ? 'override' : 'append'),
          })
        } catch (error) {
          sendJson(res, 400, { error: describeError(error) })
        }
      })
      req.on('error', () => {
        /* the client went away */
      })
    } catch (error) {
      try {
        sendJson(res, 500, { error: describeError(error) })
      } catch {
        /* response already closed */
      }
    }
  }
}

function readPromptSettings() {
  try {
    const raw = readFileSync(PROMPT_SETTINGS_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') {
      return {
        mode: parsed.mode === 'override' ? 'override' : 'append',
        instructions: typeof parsed.instructions === 'string' ? parsed.instructions.slice(0, PROMPT_LIMIT) : '',
      }
    }
  } catch {
    /* fall through to the legacy text file */
  }
  return { mode: 'append', instructions: readPromptFile() }
}

function readPromptFile() {
  try {
    return readFileSync(PROMPT_FILE, 'utf8').slice(0, PROMPT_LIMIT)
  } catch {
    return ''
  }
}

function messageOf(event) {
  const data = event && event.data && typeof event.data === 'object' ? event.data : {}
  if (data.message && typeof data.message === 'object') return data.message
  // `user/message` carries the message itself as `data`.
  return data
}

function recordOf(state, messageId) {
  if (!state || typeof state !== 'object') return null
  const msgs = state.msgs && typeof state.msgs === 'object' ? state.msgs : null
  if (msgs === null) return null
  const record = msgs[messageId]
  if (!record || !Array.isArray(record.steps) || record.steps.length === 0) return null
  return record
}

function service(ctx, name) {
  try {
    return ctx.get(name)
  } catch {
    return undefined
  }
}

/** Validate the raw row config without adding a schema dependency. */
function normalizeSettings(config) {
  const source = config !== null && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const raw = source.modelSummary !== null && typeof source.modelSummary === 'object' ? source.modelSummary : {}
  return Object.freeze({
    maxSteps: integerInRange(source.maxSteps, DEFAULT_LIMITS.maxSteps, 5, 200),
    maxDetailChars: integerInRange(source.maxDetailChars, DEFAULT_LIMITS.maxDetailChars, 200, 12000),
    modelSummary: Object.freeze({
      mode: raw.mode === 'rules' ? 'rules' : 'model',
      provider: textOf(raw.provider),
      model: textOf(raw.model),
      maxChars: integerInRange(raw.maxChars, 2000, 100, 4000),
      timeoutMs: integerInRange(raw.timeoutMs, 15000, 1000, 120000),
      backfill: integerInRange(raw.backfill, 2, 0, 10),
      instructions: textOf(raw.instructions).slice(0, 500),
    }),
  })
}

function integerInRange(value, fallback, min, max) {
  if (!Number.isSafeInteger(value)) return fallback
  if (value < min || value > max) return fallback
  return value
}

function textOf(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** Prefer the Harness logger; fall back to the process console. */
function createWarner(ctx) {
  const logger = ctx !== null && typeof ctx === 'object' ? ctx.logger : undefined
  return (message, detail) => {
    const suffix = detail === undefined ? '' : ` ${describeError(detail)}`
    const line = LOG_PREFIX + message + suffix
    try {
      if (logger !== undefined && typeof logger.warn === 'function') {
        logger.warn(line)
        return
      }
    } catch {
      /* logging must never break a listener */
    }
    try {
      console.warn(line)
    } catch {
      /* logging must never break a listener */
    }
  }
}

function describeError(value) {
  if (value instanceof Error) return value.message
  return String(value)
}

/** Accumulate one attempt's token usage into a request total. */
function mergeUsage(total, usage) {
  if (!usage || typeof usage !== 'object') return
  const input = Number.isFinite(usage.inputTokens) ? usage.inputTokens : 0
  const output = Number.isFinite(usage.outputTokens) ? usage.outputTokens : 0
  total.calls += 1
  total.inputTokens += input
  total.outputTokens += output
  total.totalTokens += Number.isFinite(usage.totalTokens) ? usage.totalTokens : input + output
}

/** Rough token estimate for adapters that report no usage. */
function estimateTokens(text) {
  const length = typeof text === 'string' ? text.length : 0
  return length === 0 ? 0 : Math.ceil(length / 2.5)
}

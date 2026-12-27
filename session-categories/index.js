/**
 * Host half of Session categories.
 *
 * Owns the durable classification records and exposes one same-origin,
 * authenticated bridge at POST /session-categories/api. The Client calls
 * that bridge for manual edits and for AI classification through the
 * already-configured default model. Plugin data lives outside the workspace:
 * <DSH_HOME>/session-categories/state.json.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import {
  AiError,
  applyAiClassification,
  buildClassificationPrompt,
  parseClassification,
} from './lib/ai.js'
import {
  CategoryError,
  STATE_VERSION,
  addCategory,
  assignSession,
  assignWorkspace,
  canAiAssign,
  createInitialState,
  deleteCategory,
  moveCategory,
  normalizeState,
  normalizeTokenUsage,
  pinSession,
  recordAiUsage,
  renameCategory,
  setAutoClassify,
  unpinSession,
} from './lib/state.js'
import { applySourceRules, matchSourceRule } from './lib/rules.js'

export const API_PATH = '/session-categories/api'
const MAX_BODY_BYTES = 64 * 1024
const MAX_WORKSPACE_TARGETS = 60
const MAX_SESSION_TARGETS = 100
const MAX_TITLES_PER_WORKSPACE = 12
const AI_TIMEOUT_MS = 120000
const AI_MAX_TOKENS = 4096
const AI_BATCH_SIZE = 8
const AUTO_DELAY_MS = 12000
const AUTO_RETRY_MS = 5000

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function describeError(error) {
  if (!error) return 'Unknown error'
  if (typeof error === 'string') return error
  if (typeof error.message === 'string' && error.message) return error.message
  return String(error)
}

function trimText(value, limit) {
  const text = String(value ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (limit && text.length > limit) return text.slice(0, limit).trim()
  return text
}

const TOKEN_FIELDS = ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']

function emptyCallAccounting() {
  return {
    calls: 0,
    missingUsageCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
  }
}

/** Count an attempted model call, using only usage actually reported by the provider. */
function accountCall(account, rawUsage) {
  account.calls += 1
  if (!isRecord(rawUsage)) {
    account.missingUsageCalls += 1
    return
  }
  // Some compatible providers expose totalTokens only. Keep that evidence
  // even when inputTokens/outputTokens are absent instead of treating it as zero.
  if (!TOKEN_FIELDS.some((field) => Number(rawUsage[field]) > 0)) {
    account.missingUsageCalls += 1
    return
  }
  const usage = normalizeTokenUsage(rawUsage)
  for (const field of TOKEN_FIELDS) account[field] += usage[field]
}

/** Extract plain text from a user message content block array. */
function messageText(message) {
  if (!message) return ''
  if (typeof message.content === 'string') return trimText(message.content, 400)
  if (!Array.isArray(message.content)) return ''
  let out = ''
  for (const block of message.content) {
    if (block && block.type === 'text' && typeof block.text === 'string') out += block.text + ' '
  }
  return trimText(out, 400)
}

/** Return the first and last human-authored prompt excerpts in a session. */
function promptExcerpts(events) {
  const prompts = []
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || event.type !== 'user/message') continue
    const data = event.data
    const message = data && typeof data === 'object' && data.message ? data.message : data
    const text = messageText(message)
    if (text) prompts.push(text)
  }
  if (prompts.length === 0) return { first: '', last: '', count: 0 }
  const first = trimText(prompts[0], 220)
  let last = prompts[prompts.length - 1]
  // A slash-only line is a UI command, not enough topic evidence by itself.
  if (prompts.length > 1 && /^\/\S+\s*$/.test(last)) last = prompts[prompts.length - 2]
  return {
    first,
    last: trimText(last, 140),
    count: prompts.length,
  }
}

function httpStatusFor(error) {
  if (error instanceof CategoryError) {
    if (
      error.code === 'invalid_name' ||
      error.code === 'invalid_target' ||
      error.code === 'invalid_parent' ||
      error.code === 'invalid_request'
    ) {
      return 400
    }
    if (error.code === 'payload_too_large') return 413
    if (error.code === 'duplicate_name' || error.code === 'too_many_categories' || error.code === 'ai_busy') return 409
    if (error.code === 'category_not_found') return 404
    if (error.code === 'ai_unavailable') return 503
    if (error.code === 'storage_error') return 500
  }
  if (error instanceof AiError) {
    if (error.code === 'ai_unavailable') return 503
    if (error.code === 'ai_busy') return 409
    if (
      error.code === 'ai_empty' ||
      error.code === 'ai_nothing_to_do' ||
      error.code === 'ai_manual_protected' ||
      error.code === 'ai_ai_protected' ||
      error.code === 'ai_invalid_response' ||
      error.code === 'ai_empty_response' ||
      error.code === 'ai_no_applicable'
    ) {
      return 422
    }
    return 502
  }
  return 500
}

function publicError(error) {
  if (error instanceof CategoryError || error instanceof AiError) {
    return { code: error.code, message: error.message }
  }
  return { code: 'internal_error', message: 'The session categories service could not complete this request.' }
}

function sendJson(res, status, value, headOnly) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.end(headOnly ? undefined : JSON.stringify(value))
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', (chunk) => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > MAX_BODY_BYTES) {
        fail(new CategoryError('payload_too_large', 'The request body is too large.'))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        if (!text.trim()) throw new CategoryError('invalid_request', 'A JSON request body is required.')
        let body
        try {
          body = JSON.parse(text)
        } catch {
          throw new CategoryError('invalid_request', 'The request body is not valid JSON.')
        }
        if (!isRecord(body)) throw new CategoryError('invalid_request', 'The request body must be a JSON object.')
        resolve(body)
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', fail)
    req.on('aborted', () => fail(new CategoryError('invalid_request', 'The request was aborted.')))
  })
}

export function apply(ctx) {
  const dataDir = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'session-categories')
  const stateFile = join(dataDir, 'state.json')
  let state = createInitialState()
  let loadError = ''
  let aiRunning = null
  let operationChain = Promise.resolve()

  const warn = (message, error) => {
    const detail = error === undefined ? '' : ' ' + describeError(error)
    try {
      if (ctx.logger && typeof ctx.logger.warn === 'function') ctx.logger.warn('[session-categories] ' + message + detail)
      else console.warn('[session-categories] ' + message + detail)
    } catch {
      // Logging must never break the bridge.
    }
  }

  try {
    const raw = readFileSync(stateFile, 'utf8')
    state = normalizeState(JSON.parse(raw))
  } catch (error) {
    if (!error || error.code !== 'ENOENT') {
      loadError = describeError(error)
      warn('could not read ' + stateFile + ':', error)
    }
  }

  function viewState() {
    return {
      version: STATE_VERSION,
      categories: state.categories,
      workspaceAssignments: state.workspaceAssignments,
      sessionAssignments: state.sessionAssignments,
      settings: state.settings || { autoClassify: true },
      pins: state.pins || {},
      meta: state.meta || {},
      aiRunning: aiRunning ? { ...aiRunning } : null,
    }
  }

  async function writeState(next) {
    await mkdir(dataDir, { recursive: true })
    const temp = join(dataDir, '.state-' + process.pid + '-' + randomBytes(6).toString('hex') + '.tmp')
    try {
      await writeFile(temp, JSON.stringify(next, null, 2) + '\n', 'utf8')
      await rename(temp, stateFile)
    } catch (error) {
      try {
        await unlink(temp)
      } catch {
        // The temp file may not exist; nothing else to clean.
      }
      throw error
    }
  }

  function serialized(job) {
    const run = operationChain.then(job, job)
    operationChain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /** Apply one synchronous transition, persist it, and only then publish it. */
  function mutate(transition) {
    return serialized(async () => {
      if (loadError) throw new CategoryError('storage_error', 'The saved category data could not be read.')
      const next = transition(state)
      if (next === state) return viewState()
      try {
        await writeState(next)
      } catch (error) {
        warn('could not save state:', error)
        throw new CategoryError('storage_error', 'The category change could not be saved to disk.')
      }
      state = next
      return viewState()
    })
  }

  function findWorkspaceRegistry() {
    const registry = ctx.get('workspaceRegistry')
    if (!registry || typeof registry.list !== 'function') return null
    return registry
  }

  /**
   * Resolve the directory a Workspace starts its Sessions in. DSH 0.4 removed
   * Workspace.path: the directory now belongs to the Workspace's default
   * environment. Keep reading path only as a fallback for older Hosts.
   */
  function workspaceDirectory(registry, workspace) {
    if (!workspace) return ''
    const environments = registry && registry.environments
    if (
      environments &&
      typeof environments.mainDirectory === 'function' &&
      typeof workspace.defaultEnvironmentId === 'string' &&
      workspace.defaultEnvironmentId
    ) {
      try {
        const directory = environments.mainDirectory(workspace.defaultEnvironmentId)
        if (typeof directory === 'string') return directory
      } catch (error) {
        warn('could not read the default directory of workspace ' + workspace.id + ':', error)
      }
    }
    return typeof workspace.path === 'string' ? workspace.path : ''
  }

  function findSessionQuery() {
    const query = ctx.get('sessionQuery')
    if (!query || typeof query.listSessions !== 'function' || typeof query.readSession !== 'function') return null
    return query
  }

  function readTitles(query, ids) {
    const titles = new Map()
    if (ids.length === 0) return Promise.resolve(titles)
    if (typeof query.readTitleSnapshots === 'function') {
      return Promise.resolve()
        .then(() => query.readTitleSnapshots(ids))
        .then((observations) => {
          for (const observation of Array.isArray(observations) ? observations : []) {
            if (!observation || observation.status !== 'fulfilled') continue
            const title = observation.value && observation.value.title && observation.value.title.title
            if (typeof title === 'string' && title.trim()) titles.set(String(observation.sessionId), trimText(title, 120))
          }
          return titles
        })
        .catch((error) => {
          warn('could not read session titles:', error)
          return titles
        })
    }
    if (typeof query.readTitle !== 'function') return Promise.resolve(titles)
    return Promise.all(
      ids.map(async (id) => {
        try {
          const snapshot = await query.readTitle(id)
          if (snapshot && typeof snapshot.title === 'string' && snapshot.title.trim()) {
            titles.set(id, trimText(snapshot.title, 120))
          }
        } catch {
          // A missing title must not prevent using the rest of the session log.
        }
      }),
    ).then(() => titles)
  }

  /**
   * Build keyed, minimal AI inputs from live workspace membership and committed
   * session logs. Keys exposed to the model are opaque w0/s0 values.
   */
  async function collectTargets(mode, requestedIds, reassignAi) {
    const registry = findWorkspaceRegistry()
    const query = findSessionQuery()
    if (!registry || !query) throw new AiError('ai_unavailable', 'Workspace and session services are unavailable.')
    let workspaces
    let records
    try {
      workspaces = registry.list() || []
      records = await query.listSessions()
    } catch (error) {
      throw new AiError('ai_failed', 'Could not read workspaces and sessions: ' + describeError(error))
    }
    const recordById = new Map()
    for (const record of Array.isArray(records) ? records : []) {
      const id = record && record.header && record.header.id
      if (id) recordById.set(String(id), record)
    }
    const requestedList = Array.isArray(requestedIds)
      ? requestedIds.filter((id) => typeof id === 'string' && id).slice(0, 2000)
      : null
    const requested = requestedList ? new Set(requestedList) : null
    const targets = []
    const targetsById = {}
    const workspaceByTarget = {}
    const stats = {
      totalRequested: 0,
      eligible: 0,
      manualProtected: 0,
      aiProtected: 0,
      unavailable: 0,
      capacityDeferred: 0,
    }
    const allWorkspaces = (Array.isArray(workspaces) ? workspaces : []).filter(
      (workspace) => workspace && typeof workspace.id === 'string',
    )

    if (mode === 'workspace') {
      const knownIds = new Set(allWorkspaces.map((workspace) => workspace.id))
      stats.totalRequested = requested ? requested.size : allWorkspaces.length
      if (requested) {
        for (const id of requested) if (!knownIds.has(id)) stats.unavailable += 1
      }
      const allowed = []
      for (const workspace of allWorkspaces) {
        if (requested && !requested.has(workspace.id)) continue
        if (!canAiAssign(state, 'workspace', workspace.id, reassignAi)) {
          const existing = state.workspaceAssignments[workspace.id]
          if (existing && existing.source === 'ai') stats.aiProtected += 1
          else stats.manualProtected += 1
          continue
        }
        allowed.push(workspace)
      }
      stats.capacityDeferred = Math.max(0, allowed.length - MAX_WORKSPACE_TARGETS)
      const chosen = allowed.slice(0, MAX_WORKSPACE_TARGETS)
      stats.eligible = chosen.length
      const neededSessionIds = []
      for (const workspace of chosen) {
        for (const id of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
          const record = recordById.get(String(id))
          if (record && record.header && record.header.origin === 'subagent') continue
          neededSessionIds.push(String(id))
        }
      }
      const titles = await readTitles(query, [...new Set(neededSessionIds)])
      let index = 0
      for (const workspace of chosen) {
        const key = 'w' + index
        index += 1
        targetsById[key] = workspace.id
        const sessionTitles = []
        let totalSessions = 0
        for (const rawId of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
          const id = String(rawId)
          const record = recordById.get(id)
          if (record && record.header && record.header.origin === 'subagent') continue
          totalSessions += 1
          const title = titles.get(id)
          if (title && sessionTitles.length < MAX_TITLES_PER_WORKSPACE) sessionTitles.push(trimText(title, 100))
        }
        const directory = workspaceDirectory(registry, workspace)
        const item = {
          key,
          title: trimText(workspace.title || basename(directory) || workspace.id, 100),
          folder: trimText(basename(directory), 80),
        }
        if (sessionTitles.length > 0) item.sessions = sessionTitles
        if (totalSessions > sessionTitles.length) item.moreSessions = totalSessions - sessionTitles.length
        targets.push(item)
      }
      return { targets, targetsById, workspaceByTarget, stats }
    }

    const workspaceBySession = new Map()
    const orderedIds = []
    for (const workspace of allWorkspaces) {
      for (const rawId of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
        const id = String(rawId)
        if (!workspaceBySession.has(id)) {
          workspaceBySession.set(id, workspace)
          orderedIds.push(id)
        }
      }
    }
    const allIds = orderedIds.slice()
    const knownIds = new Set(allIds)
    // Explicitly requested ids and the complete corpus also cover loose
    // conversations that no workspace accounts for yet (for example a new
    // conversation started by an external caller). Without this, those
    // conversations would silently never be classified.
    for (const record of Array.isArray(records) ? records : []) {
      const id = record && record.header && record.header.id ? String(record.header.id) : ''
      if (!id || knownIds.has(id)) continue
      knownIds.add(id)
      allIds.push(id)
    }
    stats.totalRequested = requested ? requested.size : allIds.length
    const candidates = []
    const inspect = (id) => {
      const workspace = workspaceBySession.get(id)
      const record = recordById.get(id)
      if (!record || !record.header) {
        stats.unavailable += 1
        return
      }
      if (record && record.header && record.header.origin === 'subagent') {
        stats.unavailable += 1
        return
      }
      if (!canAiAssign(state, 'session', id, reassignAi, workspace ? workspace.id : undefined)) {
        const own = state.sessionAssignments[id]
        if (own && own.source === 'ai') stats.aiProtected += 1
        else stats.manualProtected += 1
        return
      }
      candidates.push(id)
    }
    if (requested) {
      const seen = new Set()
      for (const id of requestedList) {
        if (seen.has(id)) continue
        seen.add(id)
        inspect(id)
      }
    } else {
      for (const id of allIds) inspect(id)
    }
    stats.capacityDeferred = Math.max(0, candidates.length - MAX_SESSION_TARGETS)
    const chosen = candidates.slice(0, MAX_SESSION_TARGETS)
    const titles = await readTitles(query, chosen)
    let index = 0
    for (const id of chosen) {
      let events
      try {
        const snapshot = await query.readSession(id)
        events = snapshot && snapshot.events
      } catch (error) {
        warn('could not read conversation ' + id + ':', error)
        stats.unavailable += 1
        continue
      }
      const excerpts = promptExcerpts(events)
      const durableTitle = titles.get(id) || ''
      if (!durableTitle && excerpts.count === 0) {
        stats.unavailable += 1
        continue
      }
      const workspace = workspaceBySession.get(id)
      const record = recordById.get(id)
      const key = 's' + index
      index += 1
      targetsById[key] = id
      if (workspace) workspaceByTarget[key] = workspace.id
      const workspaceDirectoryPath = workspace ? workspaceDirectory(registry, workspace) : ''
      const workspaceLabel = workspace
        ? workspace.title || basename(workspaceDirectoryPath) || workspace.id
        : basename((record && record.header && record.header.cwd) || '') || '未归属工作区'
      const item = {
        key,
        title: durableTitle || trimText(excerpts.first, 80),
        workspace: trimText(workspaceLabel, 80),
      }
      const promptList = []
      if (excerpts.first) promptList.push(excerpts.first)
      if (excerpts.last && excerpts.last !== excerpts.first) promptList.push(excerpts.last)
      if (promptList.length > 0) item.excerpts = promptList
      targets.push(item)
    }
    stats.eligible = targets.length
    return { targets, targetsById, workspaceByTarget, stats }
  }

  function resolveSelection() {
    const service = ctx.get('agentDefaultModel')
    if (!service || typeof service.currentSelection !== 'function') {
      throw new AiError('ai_unavailable', 'No default model service is available.')
    }
    let selection
    try {
      selection = service.currentSelection()
    } catch (error) {
      throw new AiError('ai_unavailable', 'Could not resolve the default model: ' + describeError(error))
    }
    if (!selection || typeof selection.provider !== 'string' || !selection.provider || typeof selection.model !== 'string' || !selection.model) {
      throw new AiError('ai_unavailable', 'Choose a default model before asking AI to classify sessions.')
    }
    return selection
  }

  async function streamCompletion(llm, selection, prompt, signal) {
    let text = ''
    let finish = null
    let usage = null
    const failure = (code, message) => {
      const error = new AiError(code, message)
      // Even a truncated/invalid response can consume tokens. Keep the last
      // provider-reported usage so the caller can record the failed attempt.
      error.usage = usage
      return error
    }
    try {
      const stream = llm.stream({
        provider: selection.provider,
        model: selection.model,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        maxTokens: AI_MAX_TOKENS,
        signal,
      })
      for await (const chunk of stream) {
        if (!chunk || typeof chunk !== 'object') continue
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
        else if (chunk.type === 'usage' && isRecord(chunk.usage)) usage = chunk.usage
        else if (chunk.type === 'finish') finish = chunk.reason || null
      }
    } catch (error) {
      if (signal && signal.aborted) throw failure('ai_failed', 'The request timed out.')
      throw failure('ai_failed', describeError(error))
    }
    if (signal && signal.aborted) throw failure('ai_failed', 'The request timed out.')
    if (finish && finish.kind === 'error') {
      throw failure('ai_failed', describeError(finish.failure || 'Provider error'))
    }
    if (finish && finish.kind === 'aborted') throw failure('ai_failed', 'The AI request was aborted by the provider.')
    if (!text.trim()) {
      if (finish && finish.kind === 'max-tokens') throw failure('ai_failed', 'The response was cut off before any text was returned.')
      throw failure('ai_empty_response', 'The AI response contained no text.')
    }
    return { text, usage }
  }

  async function runClassification(body, options = {}) {
    if (aiRunning) throw new AiError('ai_busy', 'An AI classification is already running.')
    if (loadError) throw new CategoryError('storage_error', 'The saved category data could not be read.')
    const mode = body.mode === 'workspace' || body.mode === 'session' ? body.mode : null
    if (!mode) throw new CategoryError('invalid_request', 'mode must be workspace or session.')
    if (body.targetIds !== undefined && !Array.isArray(body.targetIds)) {
      throw new CategoryError('invalid_request', 'targetIds must be an array when present.')
    }
    const llm = ctx.get('llm')
    if (!llm || typeof llm.stream !== 'function') throw new AiError('ai_unavailable', 'The model service is unavailable.')
    const selection = resolveSelection()
    const reassignAi = body.reassignAi === true
    const runStartedAt = Date.now()
    const kind = options.kind === 'auto' ? 'auto' : 'manual'
    aiRunning = { mode, startedAt: runStartedAt, kind }
    const usage = emptyCallAccounting()
    const totals = { assigned: 0, createdCategories: 0, protected: 0, missing: 0 }
    let runStats = null
    let usageRecorded = false
    const persistUsage = async (status, error) => {
      if (usageRecorded || usage.calls === 0) return
      usageRecorded = true
      const errorCode = status === 'failed' && error && typeof error.code === 'string' ? error.code : ''
      const run = {
        at: runStartedAt,
        kind,
        status,
        provider: selection.provider,
        model: selection.model,
        durationMs: Date.now() - runStartedAt,
        calls: usage.calls,
        missingUsageCalls: usage.missingUsageCalls,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        reasoningTokens: usage.reasoningTokens,
        assigned: totals.assigned,
        createdCategories: totals.createdCategories,
        skipped: runStats ? Math.max(0, runStats.totalRequested - totals.assigned) : 0,
      }
      if (errorCode) run.errorCode = errorCode
      try {
        await serialized(async () => {
          if (loadError) return
          const next = recordAiUsage(state, run)
          if (next === state) return
          await writeState(next)
          state = next
        })
      } catch (error) {
        warn('could not save AI token usage:', error)
      }
    }
    let timer = null
    try {
      const { targets, targetsById, workspaceByTarget, stats } = await collectTargets(mode, body.targetIds, reassignAi)
      runStats = stats
      if (targets.length === 0) {
        if (stats.manualProtected > 0 && stats.aiProtected === 0) {
          throw new AiError('ai_manual_protected', 'Every eligible target is already categorized manually, so nothing was changed.')
        }
        if (stats.aiProtected > 0 && stats.manualProtected === 0) {
          throw new AiError(
            'ai_ai_protected',
            'Every eligible target already has an AI category. Enable reassigning AI results to update them.',
          )
        }
        if (stats.manualProtected + stats.aiProtected > 0) {
          throw new AiError('ai_nothing_to_do', 'Every eligible target is protected by a manual or existing AI category.')
        }
        throw new AiError('ai_empty', 'There are no workspaces or conversations to classify.')
      }

      // Keep each model request small. One large batch can exhaust the output
      // budget and return truncated JSON; several small batches also let later
      // prompts reuse categories created by earlier ones. Results are persisted
      // after every batch, so an interrupted run leaves valid partial results.
      for (let start = 0; start < targets.length; start += AI_BATCH_SIZE) {
        const batch = targets.slice(start, start + AI_BATCH_SIZE)
        const batchTargetsById = {}
        const batchWorkspaceByTarget = {}
        for (const target of batch) {
          const key = target.key
          if (Object.prototype.hasOwnProperty.call(targetsById, key)) batchTargetsById[key] = targetsById[key]
          if (Object.prototype.hasOwnProperty.call(workspaceByTarget, key)) {
            batchWorkspaceByTarget[key] = workspaceByTarget[key]
          }
        }
        const prompt = buildClassificationPrompt({ mode, categories: state.categories, targets: batch })
        const controller = new AbortController()
        timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS)
        if (typeof timer.unref === 'function') timer.unref()
        let completion
        try {
          completion = await streamCompletion(llm, selection, prompt, controller.signal)
        } catch (error) {
          accountCall(usage, error && error.usage)
          throw error
        } finally {
          clearTimeout(timer)
          timer = null
        }
        accountCall(usage, completion.usage)
        const rawText = completion.text
        const proposal = parseClassification(rawText, { existingNames: state.categories.map((category) => category.name) })
        const applied = await serialized(async () => {
          if (loadError) throw new CategoryError('storage_error', 'The saved category data could not be read.')
          let result
          try {
            result = applyAiClassification(state, proposal, {
              mode,
              targets: batchTargetsById,
              workspaceByTarget: batchWorkspaceByTarget,
              reassignAi,
              runInfo: { provider: selection.provider, model: selection.model },
            })
          } catch (error) {
            if (error instanceof AiError && error.code === 'ai_no_applicable') return null
            throw error
          }
          try {
            await writeState(result.state)
          } catch (error) {
            warn('could not save AI classifications:', error)
            throw new CategoryError('storage_error', 'The AI classification could not be saved to disk.')
          }
          state = result.state
          return result
        })
        if (!applied) continue
        totals.assigned += applied.summary.assigned
        totals.createdCategories += applied.summary.createdCategories
        totals.protected += applied.summary.protected
        totals.missing += applied.summary.missing
      }

      if (totals.assigned === 0) {
        throw new AiError('ai_no_applicable', 'The model proposals did not match any eligible item.')
      }
      state = await serialized(async () => {
        const lastAiRun = state.meta && state.meta.lastAiRun
        if (!lastAiRun) return state
        const next = {
          ...state,
          meta: {
            ...state.meta,
            lastAiRun: {
              ...lastAiRun,
              assigned: totals.assigned,
              createdCategories: totals.createdCategories,
              skipped: Math.max(0, stats.totalRequested - totals.assigned),
            },
          },
        }
        try {
          await writeState(next)
        } catch (error) {
          warn('could not save AI run summary:', error)
          return state
        }
        return next
      })
      await persistUsage('ok', null)
      aiRunning = null
      return {
        state: viewState(),
        summary: {
          mode,
          assigned: totals.assigned,
          createdCategories: totals.createdCategories,
          skipped: Math.max(0, stats.totalRequested - totals.assigned),
          manualProtected: stats.manualProtected,
          aiProtected: stats.aiProtected,
          protected: stats.manualProtected + stats.aiProtected,
          eligible: stats.eligible,
          totalRequested: stats.totalRequested,
        },
      }
    } catch (error) {
      await persistUsage('failed', error)
      throw error
    } finally {
      if (timer) clearTimeout(timer)
      aiRunning = null
    }
  }

  async function dispatch(body) {
    const action = body.action
    if (action === 'createCategory') {
      let created = null
      const stateAfter = await mutate((current) => {
        created = addCategory(current, body.name, { parentId: body.parentId })
        return created.state
      })
      return {
        state: stateAfter,
        category: created ? created.category : null,
      }
    }
    if (action === 'renameCategory') {
      return { state: await mutate((current) => renameCategory(current, body.id, body.name)) }
    }
    if (action === 'deleteCategory') {
      return { state: await mutate((current) => deleteCategory(current, body.id)) }
    }
    if (action === 'moveCategory') {
      return { state: await mutate((current) => moveCategory(current, body.id, body.parentId === undefined ? null : body.parentId)) }
    }
    // Kept as a deprecated storage-only compatibility action for older clients.
    // The current UI no longer exposes workspace defaults; classification and
    // manual moves are performed per conversation.
    if (action === 'assignWorkspace') {
      return {
        state: await mutate((current) =>
          assignWorkspace(current, body.workspaceId, body.categoryId === undefined ? null : body.categoryId, {
            source: 'manual',
          }),
        ),
      }
    }
    if (action === 'assignSession') {
      if (body.sessionId !== undefined) ruleQueued.delete(String(body.sessionId))
      return {
        state: await mutate((current) =>
          assignSession(current, body.sessionId, body.categoryId === undefined ? null : body.categoryId, {
            source: 'manual',
          }),
        ),
      }
    }
    if (action === 'setAuto') {
      return { state: await mutate((current) => setAutoClassify(current, body.enabled === true)) }
    }
    if (action === 'pinSession') {
      return { state: await mutate((current) => pinSession(current, body.sessionId, { now: Date.now() })) }
    }
    if (action === 'unpinSession') {
      return { state: await mutate((current) => unpinSession(current, body.sessionId)) }
    }
    if (action === 'classify') return runClassification(body)
    throw new CategoryError('invalid_request', 'Unknown action.')
  }

  // ------------------------------------------------------- automatic classify
  //
  // A conversation becomes eligible after a completed turn. A short delay lets
  // the title settle, and every new turn resets the timer. The run is still a
  // normal session-scoped classification: manual categories are protected and
  // the result uses the same persisted state and API as the manual action.

  const autoTimers = new Map()
  let autoDisposed = false
  let autoChain = Promise.resolve()
  const ruleQueued = new Set()
  let sourceRulesPromise = null

  function workspaceBySessionMap() {
    const map = {}
    const registry = findWorkspaceRegistry()
    if (!registry) return map
    try {
      for (const item of registry.list() || []) {
        if (!item || !Array.isArray(item.sessionIds)) continue
        for (const rawId of item.sessionIds) {
          const id = String(rawId)
          if (!(id in map)) map[id] = item.id
        }
      }
    } catch (error) {
      warn('could not map workspaces for source rules:', error)
    }
    return map
  }

  async function applyRuleHeaders(headers) {
    const workspaceBySession = workspaceBySessionMap()
    return serialized(async () => {
      if (loadError) throw new CategoryError('storage_error', 'The saved category data could not be read.')
      const result = applySourceRules(state, headers, { now: Date.now(), workspaceBySession })
      if (!result.changed) return result
      try {
        await writeState(result.state)
      } catch (error) {
        warn('could not save source rule classification:', error)
        throw new CategoryError('storage_error', 'The source rule classification could not be saved to disk.')
      }
      state = result.state
      return result
    })
  }

  async function syncSourceRules() {
    const query = findSessionQuery()
    if (!query) return false
    let records
    try {
      records = await query.listSessions()
    } catch (error) {
      warn('could not list sessions for source rules:', error)
      return false
    }
    const headers = []
    for (const record of Array.isArray(records) ? records : []) {
      if (record && record.header) headers.push(record.header)
    }
    await applyRuleHeaders(headers)
    return true
  }

  /**
   * Backfill source rules once per Host process after the services become
   * available. A failed sweep resets the promise so a later GET can retry.
   */
  function ensureSourceRules() {
    if (!sourceRulesPromise) {
      sourceRulesPromise = syncSourceRules()
        .then((ok) => {
          if (!ok) sourceRulesPromise = null
          return ok
        })
        .catch((error) => {
          warn('source rule sweep failed:', error)
          sourceRulesPromise = null
          return false
        })
    }
    return sourceRulesPromise
  }

  function queueSourceRule(sessionId, header) {
    const id = String(sessionId || '')
    if (!id || ruleQueued.has(id)) return
    ruleQueued.add(id)
    autoChain = autoChain
      .then(async () => {
        try {
          await applyRuleHeaders([{ ...header, id }])
        } catch (error) {
          ruleQueued.delete(id)
          warn('could not apply source rule to ' + id + ':', error)
        }
      })
      .catch((error) => warn('source rule queue failed:', error))
  }

  function autoEligible(sessionId) {
    if (autoDisposed || loadError) return false
    if (!state.settings || state.settings.autoClassify === false) return false
    if (state.sessionAssignments[sessionId]) return false
    const registry = findWorkspaceRegistry()
    let workspace
    if (registry) {
      try {
        workspace = (registry.list() || []).find(
          (item) => item && Array.isArray(item.sessionIds) && item.sessionIds.some((id) => String(id) === sessionId),
        )
      } catch (error) {
        warn('could not check the workspace for auto classification:', error)
        return false
      }
    }
    if (workspace && !canAiAssign(state, 'session', sessionId, false, workspace.id)) return false
    return true
  }

  async function autoClassify(sessionId) {
    // Do not drop the request when a manual AI run owns the single model
    // slot; wait for it and then apply the normal protection checks again.
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (autoDisposed) return
      if (!aiRunning) break
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }
    if (autoDisposed || !autoEligible(sessionId)) return
    try {
      await runClassification(
        { mode: 'session', targetIds: [sessionId], reassignAi: false },
        { kind: 'auto' },
      )
    } catch (error) {
      if (error && error.code === 'ai_busy') {
        scheduleAuto(sessionId, AUTO_RETRY_MS)
        return
      }
      if (
        error &&
        (error.code === 'ai_manual_protected' ||
          error.code === 'ai_ai_protected' ||
          error.code === 'ai_nothing_to_do' ||
          error.code === 'ai_empty' ||
          error.code === 'ai_no_applicable')
      ) {
        return
      }
      warn('automatic classification of ' + sessionId + ' failed:', error)
    }
  }

  function scheduleAuto(sessionId, delay = AUTO_DELAY_MS) {
    if (autoDisposed) return
    const previous = autoTimers.get(sessionId)
    if (previous) clearTimeout(previous)
    const timer = setTimeout(() => {
      autoTimers.delete(sessionId)
      autoChain = autoChain
        .then(() => autoClassify(sessionId))
        .catch((error) => warn('automatic classification queue failed:', error))
    }, delay)
    if (typeof timer.unref === 'function') timer.unref()
    autoTimers.set(sessionId, timer)
  }

  function onSessionEvent(session, event) {
    try {
      const header = session && session.header
      const sessionId = session && session.id ? String(session.id) : header && header.id ? String(header.id) : ''
      if (header && matchSourceRule(header)) {
        if (sessionId) queueSourceRule(sessionId, header)
        return
      }
      if (!event || event.type !== 'turn/end') return
      const reason = event.data && event.data.reason
      if (!reason || reason.kind !== 'completed') return
      if (header && header.origin === 'subagent') return
      if (!sessionId || !autoEligible(sessionId)) return
      scheduleAuto(sessionId, AUTO_DELAY_MS)
    } catch (error) {
      warn('could not schedule automatic classification:', error)
    }
  }

  if (typeof ctx.on === 'function' && typeof ctx.effect === 'function') {
    try {
      ctx.effect(() => {
        const off = ctx.on('session/event', onSessionEvent)
        return () => {
          autoDisposed = true
          if (typeof off === 'function') off()
          for (const timer of autoTimers.values()) clearTimeout(timer)
          autoTimers.clear()
        }
      })
    } catch (error) {
      warn('could not subscribe to session events:', error)
    }
  }

  async function handleApi(req, res) {
    const method = String(req.method || 'GET').toUpperCase()
    try {
      if (loadError) throw new CategoryError('storage_error', 'The saved category data could not be read.')
      if (method === 'GET' || method === 'HEAD') {
        await ensureSourceRules()
        sendJson(res, 200, { ok: true, state: viewState() }, method === 'HEAD')
        return
      }
      if (method !== 'POST') {
        res.statusCode = 405
        res.setHeader('Allow', 'GET, HEAD, POST')
        res.end()
        return
      }
      const body = await readJsonBody(req)
      const result = await dispatch(body)
      sendJson(res, 200, { ok: true, ...result })
    } catch (error) {
      const status = httpStatusFor(error)
      if (status >= 500 && !(error instanceof CategoryError) && !(error instanceof AiError)) {
        warn('request failed:', error)
      }
      if (!res.headersSent) {
        try {
          sendJson(res, status, { ok: false, error: publicError(error) })
        } catch {
          // The client may already have disconnected.
        }
      }
    }
  }

  const registerRoute = (webCtx) => {
    const server = webCtx && (webCtx.webServer || (typeof webCtx.get === 'function' && webCtx.get('webServer')))
    if (!server || typeof server.register !== 'function') return
    try {
      webCtx.effect(
        () =>
          server.register({
            kind: 'exact',
            path: API_PATH,
            handler: handleApi,
            // Default is already 'required'; spell it out so the category
            // data is never reachable without a live authenticated Peer.
            auth: 'required',
          }),
        'session-categories: api route',
      )
    } catch (error) {
      warn('could not register the API route:', error)
    }
  }
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], registerRoute)
    } catch (error) {
      warn('could not inject webServer:', error)
    }
  } else {
    registerRoute(ctx)
  }
}

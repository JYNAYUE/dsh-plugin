/**
 * Pure state transitions for session categories.
 *
 * Everything here is synchronous and side-effect free: the Host owns the
 * single persisted copy and swaps it only after a write succeeds. Assignment
 * records store where they came from so manual choices are never confused
 * with model output.
 */
import { randomUUID } from 'node:crypto'

export const STATE_VERSION = 1
export const MAX_CATEGORIES = 60
export const MAX_CATEGORY_NAME = 24
export const MAX_AI_RUN_HISTORY = 40

const TOKEN_FIELDS = [
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
  'reasoningTokens',
]
const USAGE_COUNTER_FIELDS = ['calls', 'missingUsageCalls', 'assigned', 'createdCategories', 'skipped']

export class CategoryError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'CategoryError'
    this.code = code
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cleanTimestamp(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

function cleanCount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(value))
}

function cleanToken(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(value))
}

/** Keep the provider-reported token fields and fill a missing total when possible. */
export function normalizeTokenUsage(raw) {
  const source = isRecord(raw) ? raw : {}
  const out = {
    inputTokens: cleanToken(source.inputTokens),
    outputTokens: cleanToken(source.outputTokens),
    totalTokens: cleanToken(source.totalTokens),
    cacheReadTokens: cleanToken(source.cacheReadTokens),
    cacheWriteTokens: cleanToken(source.cacheWriteTokens),
    reasoningTokens: cleanToken(source.reasoningTokens),
  }
  if (!out.totalTokens && (out.inputTokens || out.outputTokens)) out.totalTokens = out.inputTokens + out.outputTokens
  return out
}

function sumUsage(target, source) {
  for (const field of TOKEN_FIELDS) target[field] += source[field]
  for (const field of USAGE_COUNTER_FIELDS) target[field] += cleanCount(source[field])
  return target
}

export function emptyAiUsageTotals() {
  return {
    calls: 0,
    missingUsageCalls: 0,
    assigned: 0,
    createdCategories: 0,
    skipped: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
  }
}

function normalizeRun(value) {
  if (!isRecord(value)) return null
  const at = cleanTimestamp(value.at)
  if (!at) return null
  const out = {
    at,
    kind: value.kind === 'auto' ? 'auto' : 'manual',
    status: value.status === 'failed' ? 'failed' : 'ok',
    ...normalizeTokenUsage(value),
  }
  for (const field of USAGE_COUNTER_FIELDS) out[field] = cleanCount(value[field])
  out.missingUsageCalls = Math.min(out.calls, out.missingUsageCalls)
  out.durationMs = Math.min(24 * 60 * 60 * 1000, cleanCount(value.durationMs))
  if (typeof value.provider === 'string' && value.provider.trim()) out.provider = value.provider.trim().slice(0, 120)
  if (typeof value.model === 'string' && value.model.trim()) out.model = value.model.trim().slice(0, 180)
  if (typeof value.errorCode === 'string' && value.errorCode.trim()) out.errorCode = value.errorCode.trim().slice(0, 80)
  return out
}

/** Sanitize the durable token ledger. Returns null when no ledger exists yet. */
export function normalizeAiUsage(raw) {
  if (!isRecord(raw)) return null
  const runs = []
  for (const item of Array.isArray(raw.runs) ? raw.runs : []) {
    if (runs.length >= MAX_AI_RUN_HISTORY) break
    const run = normalizeRun(item)
    if (run) runs.push(run)
  }
  const totals = emptyAiUsageTotals()
  if (isRecord(raw.totals)) {
    sumUsage(totals, normalizeTokenUsage(raw.totals))
    for (const field of USAGE_COUNTER_FIELDS) totals[field] = cleanCount(raw.totals[field])
    totals.missingUsageCalls = Math.min(totals.calls, totals.missingUsageCalls)
  } else {
    for (const run of runs) sumUsage(totals, run)
  }
  return { totals, runs }
}

/**
 * Append one classification run (successful or failed) to the token ledger.
 * Totals are all-time; runs are newest-first and bounded independently.
 */
export function recordAiUsage(state, input) {
  const source = isRecord(input) ? input : {}
  const run = normalizeRun({ ...source, at: cleanTimestamp(source.at) || Date.now() })
  if (!run) return state
  const previous = normalizeAiUsage(state.meta && state.meta.aiUsage) || {
    totals: emptyAiUsageTotals(),
    runs: [],
  }
  const totals = sumUsage({ ...emptyAiUsageTotals(), ...previous.totals }, run)
  return {
    ...state,
    meta: {
      ...(state.meta || {}),
      aiUsage: { totals, runs: [run, ...previous.runs].slice(0, MAX_AI_RUN_HISTORY) },
    },
  }
}

/** Normalize a user-entered category name or throw a typed error. */
export function normalizeName(raw) {
  if (typeof raw !== 'string') {
    throw new CategoryError('invalid_name', 'The category name must be text.')
  }
  const name = raw
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!name) throw new CategoryError('invalid_name', 'The category name cannot be empty.')
  if (Array.from(name).length > MAX_CATEGORY_NAME) {
    throw new CategoryError(
      'invalid_name',
      'A category name can contain at most ' + MAX_CATEGORY_NAME + ' characters.',
    )
  }
  return name
}

/**
 * Make a model-suggested category name safe to persist. Returns '' when the
 * suggestion is empty or is a catch-all/null marker that should be ignored.
 */
export function suggestedName(raw) {
  if (typeof raw !== 'string') return ''
  let name = raw
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  name = name.replace(/^[-*•]+\s*/, '')
  name = name.replace(/^[\s"'`“”‘’「」]+|[\s"'`“”‘’「」]+$/g, '').trim()
  name = name.replace(/[：:;；,，.。]+$/g, '').trim()
  const chars = Array.from(name)
  if (chars.length > MAX_CATEGORY_NAME) name = chars.slice(0, MAX_CATEGORY_NAME).join('').trim()
  if (!name) return ''
  if (/^(未分类|未归类|uncategorized|uncategorised|none|null|n\/a|unknown|其他未分类)$/i.test(name)) return ''
  return name
}

export function nameKey(name) {
  return String(name || '').normalize('NFC').toLowerCase()
}

export function createInitialState() {
  return {
    version: STATE_VERSION,
    categories: [],
    workspaceAssignments: {},
    sessionAssignments: {},
    settings: { autoClassify: true },
    pins: {},
    meta: {},
  }
}

function normalizeAssignment(value, knownCategoryIds) {
  if (!isRecord(value) || typeof value.categoryId !== 'string' || !knownCategoryIds.has(value.categoryId)) {
    return null
  }
  const source = value.source === 'ai' ? 'ai' : value.source === 'rule' ? 'rule' : 'manual'
  const out = {
    categoryId: value.categoryId,
    source,
    updatedAt: cleanTimestamp(value.updatedAt),
  }
  if (source === 'ai') {
    if (typeof value.confidence === 'number' && Number.isFinite(value.confidence)) {
      out.confidence = Math.max(0, Math.min(1, value.confidence))
    }
    if (typeof value.reason === 'string' && value.reason.trim()) {
      out.reason = value.reason.replace(/\s+/g, ' ').trim().slice(0, 160)
    }
  }
  return out
}

function normalizeAssignmentTable(table, knownCategoryIds) {
  const out = {}
  if (!isRecord(table)) return out
  let count = 0
  for (const [key, value] of Object.entries(table)) {
    if (count >= 20000) break
    if (typeof key !== 'string' || !key || key.length > 240) continue
    const record = normalizeAssignment(value, knownCategoryIds)
    if (!record) continue
    out[key] = record
    count += 1
  }
  return out
}

function normalizeLastRun(value) {
  if (!isRecord(value)) return null
  if (value.mode !== 'workspace' && value.mode !== 'session') return null
  const out = {
    mode: value.mode,
    at: cleanTimestamp(value.at),
    assigned: Math.max(0, Math.min(10000, Number.isFinite(value.assigned) ? Math.floor(value.assigned) : 0)),
    createdCategories: Math.max(
      0,
      Math.min(MAX_CATEGORIES, Number.isFinite(value.createdCategories) ? Math.floor(value.createdCategories) : 0),
    ),
  }
  if (typeof value.provider === 'string' && value.provider.trim()) out.provider = value.provider.trim().slice(0, 120)
  if (typeof value.model === 'string' && value.model.trim()) out.model = value.model.trim().slice(0, 180)
  if (typeof value.skipped === 'number' && Number.isFinite(value.skipped)) {
    out.skipped = Math.max(0, Math.min(10000, Math.floor(value.skipped)))
  }
  return out
}

/** Validate and sanitize data read from disk. Unknown or broken rows are dropped. */
export function normalizeState(raw) {
  const initial = createInitialState()
  if (!isRecord(raw)) return initial
  const now = Date.now()
  const categories = []
  const ids = new Set()
  const names = new Set()
  const sourceCategories = Array.isArray(raw.categories) ? raw.categories : []
  for (const item of sourceCategories) {
    if (categories.length >= MAX_CATEGORIES) break
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id || item.id.length > 120) continue
    if (ids.has(item.id) || typeof item.name !== 'string') continue
    const name = suggestedName(item.name)
    if (!name || names.has(nameKey(name))) continue
    ids.add(item.id)
    names.add(nameKey(name))
    categories.push({ id: item.id, name, createdAt: cleanTimestamp(item.createdAt) || now })
  }
  // Categories may nest arbitrarily deep (bounded by MAX_CATEGORIES). Resolve
  // parent references after all categories are known; missing parents are
  // ignored and a cycle is broken deterministically at the node that closes it.
  const categoryById = new Map(categories.map((category) => [category.id, category]))
  const parentHints = new Map()
  for (const item of sourceCategories) {
    if (!item || typeof item.id !== 'string' || !ids.has(item.id)) continue
    if (typeof item.parentId === 'string' && item.parentId && item.parentId !== item.id) {
      parentHints.set(item.id, item.parentId)
    }
  }
  const effectiveParent = new Map(
    categories.map((category) => {
      const hint = parentHints.get(category.id)
      return [category.id, hint && categoryById.has(hint) ? hint : null]
    }),
  )
  for (const category of categories) {
    let cursor = category.id
    const path = new Set()
    while (effectiveParent.get(cursor)) {
      if (path.has(cursor)) {
        effectiveParent.set(cursor, null)
        break
      }
      path.add(cursor)
      cursor = effectiveParent.get(cursor)
    }
  }
  for (const category of categories) {
    const parentId = effectiveParent.get(category.id)
    if (parentId) category.parentId = parentId
  }
  const knownCategoryIds = new Set(categories.map((category) => category.id))
  const pins = {}
  if (isRecord(raw.pins)) {
    let count = 0
    for (const [sessionId, value] of Object.entries(raw.pins)) {
      if (count >= 2000) break
      if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 240) continue
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue
      pins[sessionId] = Math.floor(value)
      count += 1
    }
  }
  const meta = {}
  // A last-run summary is only meaningful while a taxonomy exists. Clearing
  // all categories also clears it on the next write (and ignores stale meta
  // read from an older file), so a fresh start does not show old AI history.
  if (isRecord(raw.meta)) {
    if (categories.length > 0) {
      const lastRun = normalizeLastRun(raw.meta.lastAiRun)
      if (lastRun) meta.lastAiRun = lastRun
    }
    // Usage is a cost ledger, not taxonomy history: it stays available even
    // after every category is deleted so the user can always audit AI spend.
    const aiUsage = normalizeAiUsage(raw.meta.aiUsage)
    if (aiUsage) meta.aiUsage = aiUsage
  }
  return {
    version: STATE_VERSION,
    categories,
    workspaceAssignments: normalizeAssignmentTable(raw.workspaceAssignments, knownCategoryIds),
    sessionAssignments: normalizeAssignmentTable(raw.sessionAssignments, knownCategoryIds),
    settings: {
      autoClassify: !isRecord(raw.settings) || raw.settings.autoClassify !== false,
    },
    pins,
    meta,
  }
}

function assertUniqueName(categories, name, exceptId) {
  const key = nameKey(name)
  for (const category of categories) {
    if (category.id !== exceptId && nameKey(category.name) === key) {
      throw new CategoryError('duplicate_name', 'A category with this name already exists.')
    }
  }
}

export function addCategory(state, rawName, options = {}) {
  const name = normalizeName(rawName)
  if (state.categories.length >= MAX_CATEGORIES) {
    throw new CategoryError('too_many_categories', 'The maximum number of categories has been reached.')
  }
  assertUniqueName(state.categories, name, '')
  let id = typeof options.id === 'string' && options.id ? options.id : ''
  if (!id) {
    do id = 'cat_' + randomUUID()
    while (state.categories.some((category) => category.id === id))
  }
  const category = { id, name, createdAt: cleanTimestamp(options.now) || Date.now() }
  const parentId = typeof options.parentId === 'string' && options.parentId ? options.parentId : null
  if (parentId) {
    if (parentId === id) {
      throw new CategoryError('invalid_parent', 'A category cannot be its own parent.')
    }
    const parent = state.categories.find((item) => item.id === parentId)
    if (!parent) throw new CategoryError('category_not_found', 'The parent category no longer exists.')
    category.parentId = parentId
  }
  return { state: { ...state, categories: [...state.categories, category] }, category }
}

export function renameCategory(state, id, rawName, options = {}) {
  const existing = state.categories.find((category) => category.id === id)
  if (!existing) throw new CategoryError('category_not_found', 'The category no longer exists.')
  const name = normalizeName(rawName)
  if (existing.name === name) return state
  assertUniqueName(state.categories, name, id)
  return {
    ...state,
    categories: state.categories.map((category) =>
      category.id === id ? { ...category, name, updatedAt: cleanTimestamp(options.now) || Date.now() } : category,
    ),
  }
}

function withoutCategory(table, categoryId) {
  let changed = false
  const next = {}
  for (const [key, value] of Object.entries(table)) {
    if (value && value.categoryId === categoryId) {
      changed = true
      continue
    }
    next[key] = value
  }
  return changed ? next : table
}

export function deleteCategory(state, id) {
  const removed = state.categories.find((category) => category.id === id)
  if (!removed) {
    throw new CategoryError('category_not_found', 'The category no longer exists.')
  }
  const categories = state.categories
    .filter((category) => category.id !== id)
    .map((category) => {
      if (category.parentId !== id) return category
      const { parentId: _parentId, ...withoutParent } = category
      return removed.parentId ? { ...withoutParent, parentId: removed.parentId } : withoutParent
    })
  const retainedUsage = state.meta && state.meta.aiUsage
  return {
    ...state,
    categories,
    workspaceAssignments: withoutCategory(state.workspaceAssignments, id),
    sessionAssignments: withoutCategory(state.sessionAssignments, id),
    meta: categories.length === 0 ? (retainedUsage ? { aiUsage: retainedUsage } : {}) : state.meta,
  }
}

/**
 * Re-parent an existing category. A null/empty parent promotes it to the top
 * level. The target is validated against itself and all of its descendants so
 * an arbitrary-depth tree can never be turned into a cycle.
 */
export function moveCategory(state, id, parentId) {
  const existing = state.categories.find((category) => category.id === id)
  if (!existing) throw new CategoryError('category_not_found', 'The category no longer exists.')
  const nextParent = parentId === null || parentId === undefined || parentId === '' ? null : parentId
  if (nextParent !== null && typeof nextParent !== 'string') {
    throw new CategoryError('invalid_parent', 'The parent category is invalid.')
  }
  if (nextParent === id) {
    throw new CategoryError('invalid_parent', 'A category cannot be its own parent.')
  }
  if (nextParent !== null) {
    const parent = state.categories.find((category) => category.id === nextParent)
    if (!parent) throw new CategoryError('category_not_found', 'The parent category no longer exists.')
    const byId = new Map(state.categories.map((category) => [category.id, category]))
    let cursor = nextParent
    while (cursor) {
      if (cursor === id) {
        throw new CategoryError('invalid_parent', 'A category cannot be moved under one of its own subcategories.')
      }
      cursor = byId.get(cursor)?.parentId || null
    }
  }
  if ((existing.parentId || null) === nextParent) return state
  return {
    ...state,
    categories: state.categories.map((category) => {
      if (category.id !== id) return category
      if (nextParent === null) {
        const { parentId: _removed, ...topLevel } = category
        return topLevel
      }
      return { ...category, parentId: nextParent }
    }),
  }
}

/** Turn automatic classification of newly finished conversations on or off. */
export function setAutoClassify(state, enabled) {
  const next = enabled === true
  if ((state.settings && state.settings.autoClassify !== false) === next) return state
  return { ...state, settings: { ...(state.settings || {}), autoClassify: next } }
}

/** Pin (or unpin) a conversation without changing its category. */
export function pinSession(state, sessionId, options = {}) {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 240) {
    throw new CategoryError('invalid_target', 'The assignment target is invalid.')
  }
  const pins = state.pins || {}
  if (pins[sessionId]) return state
  return {
    ...state,
    pins: { ...pins, [sessionId]: cleanTimestamp(options.now) || Date.now() },
  }
}

export function unpinSession(state, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 240) {
    throw new CategoryError('invalid_target', 'The assignment target is invalid.')
  }
  const pins = state.pins || {}
  if (!(sessionId in pins)) return state
  const next = { ...pins }
  delete next[sessionId]
  return { ...state, pins: next }
}

function makeAssignment(state, categoryId, options, source) {
  const effectiveSource = source === 'ai' ? 'ai' : source === 'rule' ? 'rule' : 'manual'
  const record = {
    categoryId,
    source: effectiveSource,
    updatedAt: cleanTimestamp(options.now) || Date.now(),
  }
  if (effectiveSource === 'ai') {
    if (typeof options.confidence === 'number' && Number.isFinite(options.confidence)) {
      record.confidence = Math.max(0, Math.min(1, options.confidence))
    }
    if (typeof options.reason === 'string' && options.reason.trim()) {
      record.reason = options.reason.replace(/\s+/g, ' ').trim().slice(0, 160)
    }
  }
  return record
}

function setAssignment(state, tableName, targetId, categoryId, options = {}) {
  if (typeof targetId !== 'string' || !targetId || targetId.length > 240) {
    throw new CategoryError('invalid_target', 'The assignment target is invalid.')
  }
  const table = state[tableName] || {}
  if (categoryId === null || categoryId === undefined || categoryId === '') {
    if (!(targetId in table)) return state
    const next = { ...table }
    delete next[targetId]
    return { ...state, [tableName]: next }
  }
  if (typeof categoryId !== 'string' || !state.categories.some((category) => category.id === categoryId)) {
    throw new CategoryError('category_not_found', 'The category no longer exists.')
  }
  const source = options.source === 'ai' ? 'ai' : options.source === 'rule' ? 'rule' : 'manual'
  return {
    ...state,
    [tableName]: { ...table, [targetId]: makeAssignment(state, categoryId, options, source) },
  }
}

/** Assign (or clear, with null) the default category for a workspace. */
export function assignWorkspace(state, workspaceId, categoryId, options = {}) {
  return setAssignment(state, 'workspaceAssignments', workspaceId, categoryId, options)
}

/** Assign (or clear, with null) an explicit category for a single session. */
export function assignSession(state, sessionId, categoryId, options = {}) {
  return setAssignment(state, 'sessionAssignments', sessionId, categoryId, options)
}

/**
 * Effective category of a session: an explicit session assignment wins over
 * the workspace default. Returns null when neither exists.
 */
export function effectiveAssignment(state, sessionId, workspaceId) {
  const own = state.sessionAssignments[sessionId]
  if (own) return { ...own, scope: 'session', inherited: false }
  const workspace = workspaceId ? state.workspaceAssignments[workspaceId] : null
  if (workspace) return { ...workspace, scope: 'workspace', inherited: true }
  return null
}

/**
 * Whether an AI run may write this target under its overwrite policy.
 *
 * Session-level protection is evaluated on the *effective* owner: an explicit
 * session record wins, and when a session has none, a manual workspace
 * default is protected from AI refinement just like a manual session row.
 * `workspaceId` is therefore required to enforce that inherited protection.
 */
export function canAiAssign(state, mode, targetId, reassignAi, workspaceId) {
  const table = mode === 'workspace' ? state.workspaceAssignments : state.sessionAssignments
  const existing = table[targetId]
  if (existing) {
    if (existing.source === 'manual' || existing.source === 'rule') return false
    return reassignAi === true
  }
  if (mode === 'session' && workspaceId) {
    const inherited = state.workspaceAssignments[workspaceId]
    if (inherited && (inherited.source === 'manual' || inherited.source === 'rule')) return false
  }
  return true
}

/**
 * Model prompt, tolerant JSON parser and the pure "apply AI suggestions"
 * transition. No network or file access happens here.
 */
import {
  CategoryError,
  MAX_CATEGORIES,
  addCategory,
  assignSession,
  assignWorkspace,
  canAiAssign,
  nameKey,
  suggestedName,
} from './state.js'

export class AiError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'AiError'
    this.code = code
  }
}

const MAX_SUGGESTED_CATEGORIES = 8

/**
 * Build the single user message for the classification call. Only the
 * supplied titles and short human-prompt excerpts are serialized.
 */
export function buildClassificationPrompt({ mode, categories, targets }) {
  const existing = Array.isArray(categories) ? categories.map((category) => category.name) : []
  const single = Array.isArray(targets) && targets.length === 1
  const scope =
    mode === 'workspace'
      ? 'Each item is a workspace; its "sessions" are the titles of conversations in that workspace. Pick the category that best describes the main subject of that workspace.'
      : 'Each item is one individual conversation with its workspace name, title and up to two short excerpts from human-authored prompts. Pick the category that best describes what this conversation is about.'
  return [
    'You organize conversations into a compact, reusable set of categories.',
    'Return ONLY one JSON object. Do not use Markdown fences or add commentary.',
    '',
    scope,
    '',
    'Existing categories: ' + JSON.stringify(existing),
    'Items to classify:',
    JSON.stringify(targets),
    '',
    'Rules:',
    '1. Return every supplied item key exactly once in "assignments". Never invent or omit a key.',
    '2. "category" must be either an exact existing category name or a short new category name of 1-' + 24 + ' characters.',
    '3. Prefer an existing category whenever it reasonably fits. Create a new one only when necessary, and keep the whole taxonomy small and reusable: usually 3-8 categories in total for this batch. Never create one category per item unless the items are genuinely unrelated.',
    '4. Do not use catch-all or null names such as Uncategorized, None, N/A, Unknown or 未分类.',
    '5. Write new category names in the dominant language of the supplied titles. Prefer concise noun phrases. No numbering, quotes, emoji or explanations in names.',
    '6. "confidence" is a number from 0 to 1. "reason" is an optional short phrase (at most 30 characters) grounded only in the supplied text.',
    '7. Use only evidence in the supplied text. Titles can be ambiguous; choose a sensible broad category when unsure and lower the confidence.',
    '8. Classify by the user\'s goal and subject matter, not by the working directory or the tools used. Independent conversations about the same ongoing piece of work or topic must land in the same category, even when they happen in different workspaces.',
    single
      ? '9. This batch has a single conversation. Strongly prefer an existing category whenever one reasonably fits. Create a new category only when it names a genuinely new, reusable topic.'
      : '9. Keep the same recurring work or topic together; do not split one topic into several near-duplicate categories.',
    '',
    'Required output shape:',
    '{"assignments":[{"key":"w0","category":"Example category","confidence":0.9,"reason":"short reason"}]}',
  ].join('\n')
}

/**
 * Pull the first complete JSON object/array out of model prose. The scanner
 * is string-aware so braces inside category names or reasons do not confuse
 * the brace depth.
 */
export function extractJson(text) {
  if (typeof text !== 'string') return null
  const input = text.replace(/^\uFEFF/, '').trim()
  if (!input) return null
  const candidates = []
  candidates.push(input)
  const fenced = /^```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)\n?```$/i.exec(input)
  if (fenced) candidates.push(fenced[1].trim())
  for (let start = 0; start < input.length; start += 1) {
    if (input[start] === '{' || input[start] === '[') {
      candidates.push(input.slice(start))
      if (candidates.length > 8) break
    }
  }
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      // Try a balanced prefix of this candidate.
    }
    const first = candidate[0]
    if (first !== '{' && first !== '[') continue
    const stack = []
    let inString = false
    let escaped = false
    for (let index = 0; index < candidate.length; index += 1) {
      const ch = candidate[index]
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') {
        inString = true
        continue
      }
      if (ch === '{' || ch === '[') stack.push(ch)
      else if (ch === '}' || ch === ']') {
        const opened = stack.pop()
        if ((ch === '}' && opened !== '{') || (ch === ']' && opened !== '[')) break
        if (stack.length === 0) {
          try {
            return JSON.parse(candidate.slice(0, index + 1))
          } catch {
            break
          }
        }
      }
    }
  }
  return null
}

function cleanReason(value) {
  if (typeof value !== 'string') return ''
  return value
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}

function cleanConfidence(value) {
  let number = NaN
  if (typeof value === 'number') number = value
  else if (typeof value === 'string' && value.trim()) number = Number(value.replace(/%$/, ''))
  if (!Number.isFinite(number)) return undefined
  if (typeof value === 'string' && value.trim().endsWith('%')) number /= 100
  return Math.max(0, Math.min(1, number))
}

/**
 * Parse model output into a normalized proposal.
 * Throws AiError('ai_invalid_response') when no usable assignment exists.
 */
export function parseClassification(rawText, options = {}) {
  const parsed = extractJson(rawText)
  if (parsed === null) throw new AiError('ai_invalid_response', 'The model did not return valid JSON.')
  let root = parsed
  if (Array.isArray(root)) root = { assignments: root }
  if (root && typeof root === 'object' && !Array.isArray(root)) {
    if (!('assignments' in root) && root.result && typeof root.result === 'object') root = root.result
    if (Array.isArray(root) || !root || typeof root !== 'object') {
      throw new AiError('ai_invalid_response', 'The model output has an unexpected shape.')
    }
  } else {
    throw new AiError('ai_invalid_response', 'The model output has an unexpected shape.')
  }

  let entries = []
  if (Array.isArray(root.assignments)) {
    entries = root.assignments.map((item) => ({ item, mapKey: null }))
  } else if (root.assignments && typeof root.assignments === 'object') {
    entries = Object.entries(root.assignments).map(([mapKey, item]) => ({ item, mapKey }))
  } else {
    throw new AiError('ai_invalid_response', 'The model output has no assignments.')
  }

  const existing = new Map()
  for (const name of Array.isArray(options.existingNames) ? options.existingNames : []) {
    if (typeof name !== 'string' || !name.trim()) continue
    existing.set(nameKey(suggestedName(name) || name), name)
  }

  const canonical = new Map()
  for (const [key, name] of existing) canonical.set(key, name)
  const newNames = []
  const byKey = new Map()
  for (const { item, mapKey } of entries) {
    if (byKey.size >= 400) break
    let key = mapKey
    let categoryRaw
    let confidenceRaw
    let reasonRaw
    if (typeof item === 'string') {
      categoryRaw = item
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      if (key === null) {
        const rawKey = item.key ?? item.id ?? item.target
        if (typeof rawKey !== 'string' && typeof rawKey !== 'number') continue
        key = String(rawKey).trim()
      }
      categoryRaw =
        typeof item.category === 'string'
          ? item.category
          : typeof item.categoryName === 'string'
            ? item.categoryName
            : item.category && typeof item.category === 'object' && typeof item.category.name === 'string'
              ? item.category.name
              : typeof item.name === 'string'
                ? item.name
                : typeof item.group === 'string'
                  ? item.group
                  : ''
      confidenceRaw = item.confidence
      reasonRaw = item.reason
    } else {
      continue
    }
    if (typeof key !== 'string') continue
    key = key.trim()
    if (!key || key.length > 80) continue
    const name = suggestedName(categoryRaw)
    if (!name) continue
    const lookup = nameKey(name)
    let category = canonical.get(lookup)
    if (!category) {
      if (newNames.length >= MAX_SUGGESTED_CATEGORIES) continue
      category = name
      canonical.set(lookup, category)
      newNames.push(category)
    }
    const assignment = { key, category }
    const confidence = cleanConfidence(confidenceRaw)
    if (confidence !== undefined) assignment.confidence = confidence
    const reason = cleanReason(reasonRaw)
    if (reason) assignment.reason = reason
    // A later duplicate replaces the earlier proposal for the same key.
    byKey.set(key, assignment)
  }
  if (byKey.size === 0) {
    throw new AiError('ai_invalid_response', 'The model did not return any usable category assignments.')
  }
  return { assignments: [...byKey.values()], suggestedCategories: newNames }
}

/**
 * Apply a parsed proposal to a copy of the current state. Manual choices are
 * skipped, including a manual workspace default inherited by a session with
 * no explicit row. Existing AI assignments are only replaced when reassignAi
 * is true. Only categories actually used by an applied assignment are created.
 */
export function applyAiClassification(state, proposal, options = {}) {
  const mode = options.mode === 'session' ? 'session' : 'workspace'
  const targets = options.targets && typeof options.targets === 'object' ? options.targets : {}
  const reassignAi = options.reassignAi === true
  const workspaceByTarget =
    options.workspaceByTarget && typeof options.workspaceByTarget === 'object' ? options.workspaceByTarget : {}
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const runInfo = options.runInfo && typeof options.runInfo === 'object' ? options.runInfo : {}
  let next = state
  let assigned = 0
  let createdCategories = 0
  let protectedCount = 0
  let missing = 0
  const nameToId = new Map(next.categories.map((category) => [nameKey(category.name), category.id]))

  for (const item of proposal.assignments) {
    if (!item || typeof item.key !== 'string') continue
    const targetId = targets[item.key]
    if (typeof targetId !== 'string' || !targetId) {
      missing += 1
      continue
    }
    if (!canAiAssign(next, mode, targetId, reassignAi, workspaceByTarget[item.key])) {
      protectedCount += 1
      continue
    }
    const lookup = nameKey(item.category)
    let categoryId = nameToId.get(lookup)
    if (!categoryId) {
      if (next.categories.length >= MAX_CATEGORIES) {
        protectedCount += 1
        continue
      }
      try {
        const added = addCategory(next, item.category, { now })
        next = added.state
        categoryId = added.category.id
        createdCategories += 1
        nameToId.set(lookup, categoryId)
      } catch (error) {
        if (error instanceof CategoryError) {
          protectedCount += 1
          continue
        }
        throw error
      }
    }
    const assignmentOptions = {
      source: 'ai',
      now,
      confidence: item.confidence,
      reason: item.reason,
    }
    next =
      mode === 'workspace'
        ? assignWorkspace(next, targetId, categoryId, assignmentOptions)
        : assignSession(next, targetId, categoryId, assignmentOptions)
    assigned += 1
  }

  if (assigned === 0) {
    throw new AiError('ai_no_applicable', 'The model proposals did not match any eligible item.')
  }

  const lastAiRun = {
    mode,
    at: now,
    assigned,
    createdCategories,
    skipped: protectedCount + missing,
  }
  const provider = typeof runInfo.provider === 'string' ? runInfo.provider.trim().slice(0, 120) : ''
  const model = typeof runInfo.model === 'string' ? runInfo.model.trim().slice(0, 180) : ''
  if (provider) lastAiRun.provider = provider
  if (model) lastAiRun.model = model
  next = { ...next, meta: { ...(next.meta || {}), lastAiRun } }
  return {
    state: next,
    summary: {
      assigned,
      createdCategories,
      skipped: protectedCount + missing,
      protected: protectedCount,
      missing,
    },
  }
}

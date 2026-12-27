/**
 * Deterministic source rules. They answer "who started this conversation?"
 * without asking the model, and therefore run before and independently of the
 * thematic AI classifier. Manual assignments always win.
 */
import { addCategory, assignSession, nameKey } from './state.js'

export const RULE_CATEGORY_NAMES = Object.freeze({
  codex: 'Codex 调用',
  agent: 'Agent 调用',
})

function normalizedCwd(header) {
  return typeof header.cwd === 'string' ? header.cwd.replace(/\//g, '\\').toLowerCase() : ''
}

/**
 * Return the rule that matches one SessionHeader, or null.
 *
 * Codex launching DSH from its own scratch areas is visible in the session cwd
 * (`...\.codex\visualizations\...` on this machine; older layouts used
 * `.codex-visualizations`). DSH-native subagents carry `origin: 'subagent'`
 * plus a parentSession; other agents invoking DSH through the same convention
 * can be added here without touching the AI prompt.
 */
export function matchSourceRule(header) {
  if (!header || typeof header !== 'object') return null
  const cwd = normalizedCwd(header)
  if (cwd && (/(?:^|\\)\.codex\\visualizations(?:\\|$)/.test(cwd) || /(?:^|\\)\.codex-visualizations(?:\\|$)/.test(cwd))) {
    return { key: 'codex', categoryName: RULE_CATEGORY_NAMES.codex }
  }
  if (header.origin === 'subagent' && typeof header.parentSession === 'string' && header.parentSession) {
    return { key: 'agent', categoryName: RULE_CATEGORY_NAMES.agent }
  }
  return null
}

/**
 * Apply source rules to a list of SessionHeaders. Pure and synchronous; the
 * caller persists the returned state. A matching conversation:
 *   - is skipped when it (or its inherited workspace default) is manual;
 *   - replaces an AI or previous rule assignment;
 *   - is assigned own source `rule` otherwise.
 * Rule categories are created as roots only when a matching session exists.
 */
export function applySourceRules(state, headers, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now()
  const workspaceBySession =
    options.workspaceBySession && typeof options.workspaceBySession === 'object' ? options.workspaceBySession : {}
  const list = Array.isArray(headers) ? headers : []
  let next = state
  let assigned = 0
  let createdCategories = 0
  let skippedManual = 0
  let matched = 0
  const nameToId = new Map(next.categories.map((category) => [nameKey(category.name), category.id]))

  for (const header of list) {
    if (!header || typeof header !== 'object') continue
    const id = header.id === undefined || header.id === null ? '' : String(header.id)
    if (!id) continue
    const match = matchSourceRule(header)
    if (!match) continue
    matched += 1

    const own = next.sessionAssignments[id]
    if (own && own.source === 'manual') {
      skippedManual += 1
      continue
    }
    const workspaceId = workspaceBySession[id]
    const inherited = workspaceId ? next.workspaceAssignments[workspaceId] : null
    if (!own && inherited && inherited.source === 'manual') {
      skippedManual += 1
      continue
    }

    const lookup = nameKey(match.categoryName)
    let categoryId = nameToId.get(lookup)
    if (!categoryId) {
      try {
        const added = addCategory(next, match.categoryName, { now })
        next = added.state
        categoryId = added.category.id
        nameToId.set(lookup, categoryId)
        createdCategories += 1
      } catch {
        continue
      }
    }
    if (own && own.source === 'rule' && own.categoryId === categoryId) continue
    next = assignSession(next, id, categoryId, { source: 'rule', now })
    assigned += 1
  }

  return {
    state: next,
    changed: next !== state,
    assigned,
    createdCategories,
    skippedManual,
    matched,
  }
}

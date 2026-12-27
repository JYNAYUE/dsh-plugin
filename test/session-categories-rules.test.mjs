import test from 'node:test'
import assert from 'node:assert/strict'
import { applySourceRules, matchSourceRule, RULE_CATEGORY_NAMES } from '../session-categories/lib/rules.js'
import {
  addCategory,
  assignSession,
  assignWorkspace,
  canAiAssign,
  createInitialState,
  normalizeState,
} from '../session-categories/lib/state.js'

test('source rules recognize Codex scratch cwd and parented DSH subagents', () => {
  assert.equal(matchSourceRule({ cwd: 'C:\\Users\\chenbin\\.codex-visualizations\\2026-12-23\\job' }).key, 'codex')
  assert.equal(matchSourceRule({ cwd: 'C:\\Users\\chenbin\\.codex\\visualizations\\2026\\12\\23\\job' }).key, 'codex')
  assert.equal(matchSourceRule({ cwd: 'C:/Users/chenbin/.codex-visualizations' }).categoryName, RULE_CATEGORY_NAMES.codex)
  assert.equal(matchSourceRule({ cwd: 'C:\\Agent\\project\\.codex-visualizations-other' }), null)
  assert.equal(matchSourceRule({ origin: 'subagent' }), null, 'a subagent without a parent is not attributed')
  assert.equal(matchSourceRule({ origin: 'subagent', parentSession: 'parent-1' }).key, 'agent')
  assert.equal(matchSourceRule({ origin: 'side', parentSession: 'parent-1' }), null)
  assert.equal(matchSourceRule(null), null)
})

test('source rules create their categories once, replace AI, and never override manual assignments', () => {
  let state = createInitialState()
  state = addCategory(state, '手工分类', { id: 'cat_manual', now: 1 }).state
  state = assignSession(state, 'manual-row', 'cat_manual', { source: 'manual', now: 1 })
  state = assignWorkspace(state, 'ws-manual', 'cat_manual', { source: 'manual', now: 1 })
  state = assignSession(state, 'was-ai', 'cat_manual', { source: 'ai', now: 1 })

  const headers = [
    { id: 'codex-1', cwd: 'C:\\Users\\x\\.codex-visualizations\\job-one' },
    { id: 'codex-2', cwd: 'C:\\Users\\x\\.codex-visualizations\\job-two' },
    { id: 'agent-1', origin: 'subagent', parentSession: 'codex-1' },
    { id: 'hybrid', origin: 'subagent', parentSession: 'p', cwd: 'C:\\x\\.codex-visualizations\\job' },
    { id: 'was-ai', origin: 'subagent', parentSession: 'p' },
    { id: 'manual-row', origin: 'subagent', parentSession: 'p' },
    { id: 'inherited-manual', origin: 'subagent', parentSession: 'p' },
    { id: 'unrelated', origin: 'side', parentSession: 'p' },
  ]
  const result = applySourceRules(state, headers, {
    now: 100,
    workspaceBySession: { 'inherited-manual': 'ws-manual' },
  })
  assert.equal(result.changed, true)
  assert.equal(result.matched, 7)
  assert.equal(result.assigned, 5)
  assert.equal(result.createdCategories, 2)
  assert.equal(result.skippedManual, 2)
  const byName = new Map(result.state.categories.map((category) => [category.name, category]))
  assert.ok(byName.has('Codex 调用'))
  assert.ok(byName.has('Agent 调用'))
  const codexId = byName.get('Codex 调用').id
  const agentId = byName.get('Agent 调用').id
  const assigned = result.state.sessionAssignments
  assert.equal(assigned['codex-1'].categoryId, codexId)
  assert.equal(assigned['codex-1'].source, 'rule')
  assert.equal(assigned['codex-2'].categoryId, codexId)
  assert.equal(assigned['agent-1'].categoryId, agentId)
  assert.equal(assigned.hybrid.categoryId, codexId, 'Codex path wins over generic subagent')
  assert.equal(assigned['was-ai'].categoryId, agentId, 'an AI assignment is replaced by the rule')
  assert.equal(assigned['was-ai'].source, 'rule')
  assert.equal(assigned['manual-row'].categoryId, 'cat_manual')
  assert.equal(assigned['manual-row'].source, 'manual')
  assert.equal(assigned['inherited-manual'], undefined)
  assert.equal(assigned.unrelated, undefined)
  assert.equal(canAiAssign(result.state, 'session', 'codex-1', true), false, 'AI cannot overwrite a rule result')
  assert.equal(canAiAssign(result.state, 'session', 'unrelated', true), true)

  const again = applySourceRules(result.state, headers, {
    now: 200,
    workspaceBySession: { 'inherited-manual': 'ws-manual' },
  })
  assert.equal(again.changed, false)
  assert.equal(again.assigned, 0)
  assert.equal(again.createdCategories, 0)
  assert.equal(again.skippedManual, 2)

  const loaded = normalizeState(JSON.parse(JSON.stringify(result.state)))
  assert.equal(loaded.sessionAssignments['codex-1'].source, 'rule')
  assert.equal(loaded.categories.length, result.state.categories.length)
})

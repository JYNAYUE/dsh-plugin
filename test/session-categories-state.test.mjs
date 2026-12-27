import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CategoryError,
  MAX_CATEGORIES,
  MAX_AI_RUN_HISTORY,
  addCategory,
  assignSession,
  assignWorkspace,
  canAiAssign,
  createInitialState,
  deleteCategory,
  effectiveAssignment,
  moveCategory,
  normalizeAiUsage,
  normalizeTokenUsage,
  normalizeName,
  normalizeState,
  pinSession,
  recordAiUsage,
  renameCategory,
  setAutoClassify,
  suggestedName,
  unpinSession,
} from '../session-categories/lib/state.js'

test('category lifecycle: create, normalize, rename, uniqueness and delete cleanup', () => {
  let state = createInitialState()
  const first = addCategory(state, '  插件   开发  ', { now: 100, id: 'cat_a' })
  state = first.state
  assert.deepEqual(first.category, { id: 'cat_a', name: '插件 开发', createdAt: 100 })
  assert.deepEqual(state.categories.map((c) => c.name), ['插件 开发'])

  assert.throws(() => addCategory(state, '插件 开发'), (error) => error instanceof CategoryError && error.code === 'duplicate_name')
  assert.throws(() => addCategory(state, '   '), (error) => error.code === 'invalid_name')
  assert.throws(() => addCategory(state, 'x'.repeat(25)), (error) => error.code === 'invalid_name')
  assert.throws(() => addCategory(state, 42), (error) => error.code === 'invalid_name')
  assert.equal(normalizeName('a\nb\u0000c'), 'a b c')
  assert.equal(Array.from(normalizeName('分类'.repeat(12))).length, 24)

  const second = addCategory(state, 'Design', { now: 200, id: 'cat_b' })
  state = second.state
  assert.throws(() => addCategory(state, 'design'), (error) => error.code === 'duplicate_name')
  state = renameCategory(state, 'cat_b', '产品设计', { now: 300 })
  assert.equal(state.categories[1].name, '产品设计')
  assert.equal(state.categories[1].updatedAt, 300)
  assert.throws(() => renameCategory(state, 'cat_b', '插件 开发'), (error) => error.code === 'duplicate_name')
  assert.throws(() => renameCategory(state, 'missing', 'x'), (error) => error.code === 'category_not_found')
  // Renaming a category to its own name (or only changing case) is valid for itself.
  assert.equal(renameCategory(state, 'cat_a', '插件 开发'), state)
  state = renameCategory(state, 'cat_b', 'Product Design')
  assert.equal(state.categories[1].name, 'Product Design')

  state = assignWorkspace(state, 'ws-1', 'cat_a')
  state = assignSession(state, 's-1', 'cat_b')
  state = assignSession(state, 's-2', 'cat_a')
  state = deleteCategory(state, 'cat_b')
  assert.deepEqual(state.categories.map((c) => c.id), ['cat_a'])
  assert.equal(state.sessionAssignments['s-1'], undefined)
  assert.equal(state.sessionAssignments['s-2'].categoryId, 'cat_a')
  assert.equal(state.workspaceAssignments['ws-1'].categoryId, 'cat_a')
  assert.throws(() => deleteCategory(state, 'cat_b'), (error) => error.code === 'category_not_found')
  state = { ...state, meta: { lastAiRun: { mode: 'workspace', at: 1, assigned: 1, createdCategories: 1 } } }
  state = deleteCategory(state, 'cat_a')
  assert.deepEqual(state.categories, [])
  assert.deepEqual(state.meta, {}, 'deleting the last category clears stale AI history')
})

test('manual assignment, inheritance, override and clearing semantics', () => {
  let state = addCategory(createInitialState(), '开发', { now: 10, id: 'cat_dev' }).state
  state = addCategory(state, '设计', { now: 11, id: 'cat_design' }).state
  assert.equal(effectiveAssignment(state, 's1', 'ws1'), null)

  state = assignWorkspace(state, 'ws1', 'cat_dev', { now: 20 })
  assert.deepEqual(effectiveAssignment(state, 's1', 'ws1'), {
    categoryId: 'cat_dev',
    source: 'manual',
    updatedAt: 20,
    scope: 'workspace',
    inherited: true,
  })

  state = assignSession(state, 's1', 'cat_design', { now: 21 })
  assert.equal(effectiveAssignment(state, 's1', 'ws1').scope, 'session')
  assert.equal(effectiveAssignment(state, 's1', 'ws1').categoryId, 'cat_design')
  assert.equal(effectiveAssignment(state, 's2', 'ws1').categoryId, 'cat_dev')

  // Clearing the explicit session assignment falls back to the workspace default.
  state = assignSession(state, 's1', null)
  assert.equal(state.sessionAssignments.s1, undefined)
  assert.equal(effectiveAssignment(state, 's1', 'ws1').scope, 'workspace')
  assert.equal(state.sessionAssignments.s2, undefined)

  // Clearing a missing/unknown id is a harmless identity operation.
  assert.equal(assignWorkspace(state, 'nope', null), state)
  state = assignWorkspace(state, 'ws1', null)
  assert.equal(state.workspaceAssignments.ws1, undefined)
  assert.equal(effectiveAssignment(state, 's1', 'ws1'), null)

  assert.throws(() => assignSession(state, 's1', 'missing'), (error) => error.code === 'category_not_found')
  assert.throws(() => assignWorkspace(state, '', 'cat_dev'), (error) => error.code === 'invalid_target')
  assert.throws(() => assignWorkspace(state, 'ws', 123), (error) => error.code === 'category_not_found')
})

test('AI overwrite policy protects manual choices, inherited manual defaults, and respects reassignAi', () => {
  let state = addCategory(createInitialState(), '开发', { id: 'cat_dev' }).state
  state = addCategory(state, '测试', { id: 'cat_qa' }).state
  state = assignWorkspace(state, 'manual', 'cat_dev')
  state = assignWorkspace(state, 'ai-old', 'cat_qa', { source: 'ai', reason: 'covered by tests' })
  state = assignSession(state, 'manual-session', 'cat_dev')
  state = assignSession(state, 'ai-session', 'cat_qa', { source: 'ai' })
  assert.equal(canAiAssign(state, 'workspace', 'manual', true), false)
  assert.equal(canAiAssign(state, 'workspace', 'ai-old', false), false)
  assert.equal(canAiAssign(state, 'workspace', 'ai-old', true), true)
  assert.equal(canAiAssign(state, 'workspace', 'fresh', false), true)
  // Session mode protects explicit manual rows and sessions inheriting a manual workspace default.
  assert.equal(canAiAssign(state, 'session', 'manual-session', true, 'ai-old'), false)
  assert.equal(canAiAssign(state, 'session', 'ai-session', false, 'manual'), false)
  assert.equal(canAiAssign(state, 'session', 'ai-session', true, 'manual'), true)
  assert.equal(canAiAssign(state, 'session', 'inherits-manual-default', false, 'manual'), false)
  assert.equal(canAiAssign(state, 'session', 'inherits-manual-default', true, 'manual'), false)
  // AI may refine a session that only inherits an AI workspace default.
  assert.equal(canAiAssign(state, 'session', 'inherits-ai-default', false, 'ai-old'), true)
  // Without an explicit row or inherited manual default, a fresh session is eligible.
  assert.equal(canAiAssign(state, 'session', 'fresh-session', false, 'no-default'), true)
})

test('normalizeState drops broken rows and dangling assignments without throwing', () => {
  const normalized = normalizeState({
    version: 99,
    categories: [
      { id: 'c1', name: '  Development  ', createdAt: 5 },
      { id: 'c1', name: 'duplicate id' },
      { id: 'c2', name: 'development' },
      { id: '', name: 'no id' },
      null,
      { id: 'c3', name: 'Design', createdAt: -4 },
    ],
    workspaceAssignments: {
      ok: { categoryId: 'c1', source: 'manual', updatedAt: 10 },
      ai: { categoryId: 'c3', source: 'ai', confidence: 2, reason: '  visual   work  ', updatedAt: 11 },
      dangling: { categoryId: 'gone', source: 'manual' },
      bad: 'nope',
    },
    sessionAssignments: {
      s1: { categoryId: 'c3', source: 'weird', confidence: 0.2, reason: 'not AI' },
    },
    meta: { lastAiRun: { mode: 'session', at: 100, assigned: 2, createdCategories: 1, provider: 'p', model: 'm' } },
  })
  assert.equal(normalized.version, 1)
  assert.deepEqual(normalized.categories.map((c) => c.name), ['Development', 'Design'])
  assert.deepEqual(Object.keys(normalized.workspaceAssignments).sort(), ['ai', 'ok'])
  assert.equal(normalized.workspaceAssignments.ai.confidence, 1)
  assert.equal(normalized.workspaceAssignments.ai.reason, 'visual work')
  assert.equal(normalized.sessionAssignments.s1.source, 'manual')
  assert.equal(normalized.sessionAssignments.s1.confidence, undefined)
  assert.deepEqual(normalized.meta.lastAiRun, {
    mode: 'session',
    at: 100,
    assigned: 2,
    createdCategories: 1,
    provider: 'p',
    model: 'm',
  })
  assert.deepEqual(normalizeState(null), createInitialState())
  assert.deepEqual(normalizeState('garbage'), createInitialState())
  assert.deepEqual(
    normalizeState({ categories: [], meta: { lastAiRun: { mode: 'session', assigned: 3 } } }),
    createInitialState(),
  )
})

test('category cap and suggested-name hygiene are enforced', () => {
  let state = createInitialState()
  for (let i = 0; i < MAX_CATEGORIES; i += 1) {
    state = addCategory(state, '分类 ' + i, { id: 'cat_' + i }).state
  }
  assert.throws(() => addCategory(state, '超出上限'), (error) => error.code === 'too_many_categories')
  assert.equal(suggestedName('  - “前端开发”  '), '前端开发')
  assert.equal(suggestedName('Uncategorized'), '')
  assert.equal(suggestedName('未分类'), '')
  assert.equal(suggestedName('N/A'), '')
  assert.equal(suggestedName('A'.repeat(40)).length, 24)
  assert.equal(suggestedName(''), '')
  assert.equal(suggestedName(123), '')
})

test('automatic classification is on by default, can be switched off and survives normalization', () => {
  let state = createInitialState()
  assert.deepEqual(state.settings, { autoClassify: true })
  state = setAutoClassify(state, false)
  assert.deepEqual(state.settings, { autoClassify: false })
  assert.equal(setAutoClassify(state, false), state, 'no-op switch keeps the same reference')
  const loaded = normalizeState({ categories: [], ...JSON.parse(JSON.stringify(state)) })
  assert.deepEqual(loaded.settings, { autoClassify: false })
  assert.deepEqual(normalizeState({ categories: [], settings: { autoClassify: 'no' } }).settings, { autoClassify: true })
  assert.equal(setAutoClassify(state, true).settings.autoClassify, true)
})

test('categories support arbitrary deep nesting, break cycles on load, and promote children one level on delete', () => {
  let state = createInitialState()
  state = addCategory(state, 'Codex 调用', { id: 'root', now: 1 }).state
  const childAdded = addCategory(state, '验证测试', { id: 'child', now: 2, parentId: 'root' })
  state = childAdded.state
  assert.equal(childAdded.category.parentId, 'root')
  state = addCategory(state, '第三级', { id: 'grand', now: 3, parentId: 'child' }).state
  state = addCategory(state, '第四级', { id: 'great', now: 4, parentId: 'grand' }).state
  assert.equal(state.categories.find((category) => category.id === 'grand').parentId, 'child')
  assert.equal(state.categories.find((category) => category.id === 'great').parentId, 'grand')
  assert.throws(
    () => addCategory(state, '自环', { id: 'self', now: 5, parentId: 'self' }),
    (error) => error.code === 'invalid_parent',
  )
  assert.throws(
    () => addCategory(state, '找不到父类', { parentId: 'missing' }),
    (error) => error.code === 'category_not_found',
  )

  const normalized = normalizeState({
    categories: [
      { id: 'a', name: '三级 A', parentId: 'b' },
      { id: 'b', name: '二级 B', parentId: 'c' },
      { id: 'c', name: '一级 C' },
      { id: 'x', name: '循环 X', parentId: 'y' },
      { id: 'y', name: '循环 Y', parentId: 'x' },
      { id: 'z', name: '缺失父类 Z', parentId: 'nope' },
    ],
  })
  const byId = new Map(normalized.categories.map((category) => [category.id, category]))
  assert.equal(byId.get('a').parentId, 'b', 'three-level chain is preserved')
  assert.equal(byId.get('b').parentId, 'c')
  assert.equal(byId.get('x').parentId, undefined)
  assert.equal(byId.get('y').parentId, 'x')
  assert.equal(byId.get('z').parentId, undefined)

  const deleted = deleteCategory(state, 'root')
  assert.equal(deleted.categories.some((category) => category.id === 'root'), false)
  assert.equal(deleted.categories.find((category) => category.id === 'child').parentId, undefined)
  assert.equal(deleted.categories.find((category) => category.id === 'grand').parentId, 'child')
  const promoted = deleteCategory(state, 'child')
  assert.equal(promoted.categories.find((category) => category.id === 'grand').parentId, 'root')
  assert.equal(promoted.categories.find((category) => category.id === 'great').parentId, 'grand')
})

test('pinned sessions persist independently from category assignments', () => {
  let state = createInitialState()
  state = addCategory(state, '手工分类', { id: 'cat_manual', now: 1 }).state
  state = assignSession(state, 's1', 'cat_manual', { source: 'manual', now: 2 })
  const pinned = pinSession(state, 's1', { now: 500 })
  assert.equal(pinned.pins.s1, 500)
  assert.equal(pinned.sessionAssignments.s1.categoryId, 'cat_manual')
  assert.equal(pinned.sessionAssignments.s1.source, 'manual')
  assert.equal(pinSession(pinned, 's1', { now: 900 }), pinned, 'pinning twice keeps the original timestamp')
  const loaded = normalizeState(JSON.parse(JSON.stringify(pinned)))
  assert.equal(loaded.pins.s1, 500)
  const unpinned = unpinSession(loaded, 's1')
  assert.equal(unpinned.pins.s1, undefined)
  assert.equal(unpinned.sessionAssignments.s1.categoryId, 'cat_manual')
  assert.deepEqual(normalizeState({ pins: { a: 0, b: -1, c: 12, d: 'bad', e: 5.9 } }).pins, { c: 12, e: 5 })
  assert.throws(() => pinSession(state, ''), (error) => error.code === 'invalid_target')
})

test('existing categories can be re-parented, promoted, and invalid cycles are rejected', () => {
  let state = createInitialState()
  state = addCategory(state, '根 A', { id: 'a', now: 1 }).state
  state = addCategory(state, '子 B', { id: 'b', now: 2, parentId: 'a' }).state
  state = addCategory(state, '孙 C', { id: 'c', now: 3, parentId: 'b' }).state
  state = addCategory(state, '根 D', { id: 'd', now: 4 }).state
  state = assignSession(state, 'session-1', 'b', { source: 'manual', now: 5 })

  const moved = moveCategory(state, 'b', 'd')
  assert.equal(moved.categories.find((category) => category.id === 'b').parentId, 'd')
  assert.equal(moved.categories.find((category) => category.id === 'c').parentId, 'b', 'descendants follow without rewriting their own links')
  assert.equal(moved.categories.find((category) => category.id === 'a').parentId, undefined)
  assert.equal(moved.sessionAssignments['session-1'].categoryId, 'b', 'session assignments are untouched')
  assert.equal(moveCategory(moved, 'b', 'd'), moved, 'moving to the same parent is a no-op')

  const promoted = moveCategory(moved, 'b', null)
  assert.equal(promoted.categories.find((category) => category.id === 'b').parentId, undefined)
  for (const parentId of ['b', 'c']) {
    assert.throws(() => moveCategory(state, 'b', parentId), (error) => error instanceof CategoryError && error.code === 'invalid_parent')
  }
  assert.throws(() => moveCategory(state, 'a', 'c'), (error) => error.code === 'invalid_parent', 'cannot place an ancestor below its own descendant')
  assert.throws(() => moveCategory(state, 'missing', 'd'), (error) => error.code === 'category_not_found')
  assert.throws(() => moveCategory(state, 'b', 'missing'), (error) => error.code === 'category_not_found')
  assert.throws(() => moveCategory(state, 'b', 42), (error) => error.code === 'invalid_parent')
})

test('AI token ledger accumulates totals, keeps failed and partial calls, and survives normalization', () => {
  let state = addCategory(createInitialState(), '待整理', { id: 'cat', now: 1 }).state
  state = recordAiUsage(state, {
    at: 1000,
    kind: 'manual',
    status: 'ok',
    provider: 'mock-provider',
    model: 'mock-model',
    durationMs: 1250,
    calls: 2,
    missingUsageCalls: 0,
    inputTokens: 100,
    outputTokens: 25,
    cacheReadTokens: 40,
    cacheWriteTokens: 10,
    reasoningTokens: 5,
    assigned: 3,
    createdCategories: 1,
    skipped: 1,
  })
  state = recordAiUsage(state, {
    at: 2000,
    kind: 'auto',
    status: 'failed',
    provider: 'mock-provider',
    model: 'mock-model',
    calls: 1,
    missingUsageCalls: 1,
    errorCode: 'ai_failed',
  })
  state = recordAiUsage(state, {
    at: 3000,
    kind: 'auto',
    status: 'ok',
    calls: 1,
    inputTokens: 50,
    outputTokens: 7,
    assigned: 1,
  })

  const usage = normalizeAiUsage(state.meta.aiUsage)
  assert.equal(usage.totals.totalTokens, 182, 'missing totalTokens falls back to input + output, and failed calls with no usage add zero')
  assert.equal(usage.totals.inputTokens, 150)
  assert.equal(usage.totals.outputTokens, 32)
  assert.equal(usage.totals.cacheReadTokens, 40)
  assert.equal(usage.totals.cacheWriteTokens, 10)
  assert.equal(usage.totals.reasoningTokens, 5)
  assert.equal(usage.totals.calls, 4)
  assert.equal(usage.totals.missingUsageCalls, 1)
  assert.equal(usage.totals.assigned, 4)
  assert.equal(usage.totals.createdCategories, 1)
  assert.equal(usage.totals.skipped, 1)
  assert.deepEqual(usage.runs.map((run) => run.at), [3000, 2000, 1000], 'history is newest-first')
  assert.equal(usage.runs[1].status, 'failed')
  assert.equal(usage.runs[1].errorCode, 'ai_failed')
  assert.equal(usage.runs[1].totalTokens, 0)
  assert.equal(usage.runs[0].totalTokens, 57)

  const loaded = normalizeState(JSON.parse(JSON.stringify(state)))
  assert.deepEqual(loaded.meta.aiUsage, usage, 'the ledger survives a durable reload')
  const empty = deleteCategory(loaded, 'cat')
  assert.deepEqual(empty.categories, [])
  assert.deepEqual(empty.meta.aiUsage, usage, 'deleting the last category does not erase token spend history')
  assert.equal(normalizeState({ categories: [], meta: { aiUsage: usage } }).meta.aiUsage.totals.totalTokens, 182)
  assert.equal(normalizeTokenUsage({ totalTokens: 9, inputTokens: -5, outputTokens: Number.NaN }).totalTokens, 9)
})

test('AI token history is bounded without losing all-time totals', () => {
  let state = createInitialState()
  for (let index = 0; index < MAX_AI_RUN_HISTORY + 5; index += 1) {
    state = recordAiUsage(state, { at: index + 1, calls: 1, inputTokens: 10, outputTokens: 2 })
  }
  assert.equal(state.meta.aiUsage.runs.length, MAX_AI_RUN_HISTORY)
  assert.equal(state.meta.aiUsage.runs[0].at, MAX_AI_RUN_HISTORY + 5)
  assert.equal(state.meta.aiUsage.totals.calls, MAX_AI_RUN_HISTORY + 5)
  assert.equal(state.meta.aiUsage.totals.totalTokens, (MAX_AI_RUN_HISTORY + 5) * 12)
  const reloaded = normalizeState(JSON.parse(JSON.stringify(state)))
  assert.equal(reloaded.meta.aiUsage.totals.totalTokens, (MAX_AI_RUN_HISTORY + 5) * 12)
  assert.equal(normalizeAiUsage({ runs: [{ at: 'bad', calls: 1 }] }).runs.length, 0, 'corrupt timestamps are dropped on load')
})

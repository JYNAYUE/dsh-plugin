import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AiError,
  applyAiClassification,
  buildClassificationPrompt,
  extractJson,
  parseClassification,
} from '../session-categories/lib/ai.js'
import {
  addCategory,
  assignSession,
  assignWorkspace,
  createInitialState,
  effectiveAssignment,
} from '../session-categories/lib/state.js'

test('extractJson tolerates fences, prose and braces inside strings', () => {
  assert.deepEqual(extractJson('```json\n{"assignments":[]}\n```'), { assignments: [] })
  assert.deepEqual(extractJson('Here is the result:\n{"assignments":[{"key":"w0","category":"C {sharp}"}]}\nDone.'), {
    assignments: [{ key: 'w0', category: 'C {sharp}' }],
  })
  assert.deepEqual(extractJson('[1,2,3]'), [1, 2, 3])
  assert.equal(extractJson('no json here'), null)
  assert.equal(extractJson('{"broken":'), null)
  assert.equal(extractJson(null), null)
})

test('parseClassification normalizes assignments, confidence, reasons and deduplicates keys', () => {
  const proposal = parseClassification(
    'Sure!\n```json\n' +
      JSON.stringify({
        newCategories: ['ignored advice'],
        assignments: [
          { key: 'w0', category: '开发', confidence: null, reason: ' 主要  是代码 ' },
          { key: 'w1', category: 'design', confidence: '82%', reason: 'visual work' },
          { key: 'w0', category: 'Design', confidence: 0.7 },
          { key: 'w2', category: 'Uncategorized', confidence: 0.5 },
          { key: 'w3', category: '开发', confidence: 5 },
        ],
      }) +
      '\n```',
    { existingNames: ['Design'] },
  )
  assert.deepEqual(proposal.suggestedCategories, ['开发'])
  assert.deepEqual(proposal.assignments, [
    { key: 'w0', category: 'Design', confidence: 0.7 },
    { key: 'w1', category: 'Design', confidence: 0.82, reason: 'visual work' },
    { key: 'w3', category: '开发', confidence: 1 },
  ])
})

test('parseClassification accepts a key-to-category map and ignores unusable proposals', () => {
  const proposal = parseClassification(JSON.stringify({ assignments: { s0: '测试', s1: '测试', s2: '' } }), {
    existingNames: [],
  })
  assert.deepEqual(proposal.assignments, [
    { key: 's0', category: '测试' },
    { key: 's1', category: '测试' },
  ])
  assert.deepEqual(proposal.suggestedCategories, ['测试'])
})

test('parseClassification limits invented categories and rejects invalid output', () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ key: 'k' + i, category: '新分类' + i }))
  const proposal = parseClassification(JSON.stringify({ assignments: many }), { existingNames: [] })
  assert.equal(proposal.assignments.length, 8)
  assert.equal(proposal.suggestedCategories.length, 8)
  assert.throws(
    () => parseClassification('{"assignments":[]}', { existingNames: [] }),
    (error) => error instanceof AiError && error.code === 'ai_invalid_response',
  )
  assert.throws(
    () => parseClassification('not json', { existingNames: [] }),
    (error) => error.code === 'ai_invalid_response',
  )
})

test('buildClassificationPrompt keeps existing names and mode-specific item context', () => {
  const workspacePrompt = buildClassificationPrompt({
    mode: 'workspace',
    categories: [{ name: '开发' }, { name: 'Design' }],
    targets: [{ key: 'w0', title: '插件', folder: 'plugin', sessions: ['修复下拉框'] }],
  })
  assert.match(workspacePrompt, /Each item is a workspace/)
  assert.match(workspacePrompt, /\["开发","Design"\]/)
  assert.match(workspacePrompt, /"sessions":\["修复下拉框"\]/)
  assert.match(workspacePrompt, /Return ONLY one JSON object/)
  const sessionPrompt = buildClassificationPrompt({
    mode: 'session',
    categories: [],
    targets: [{ key: 's0', title: 'React 动画', workspace: 'Demo', excerpts: ['做一个过渡'] }],
  })
  assert.match(sessionPrompt, /Each item is one individual conversation/)
  assert.match(sessionPrompt, /"excerpts":\["做一个过渡"\]/)
})

function seededState() {
  let state = createInitialState()
  state = addCategory(state, '开发', { id: 'cat_dev' }).state
  state = addCategory(state, '测试', { id: 'cat_qa' }).state
  state = assignWorkspace(state, 'ws-manual', 'cat_dev')
  state = assignWorkspace(state, 'ws-ai-old', 'cat_dev', { source: 'ai', reason: 'old guess' })
  state = assignSession(state, 's-manual', 'cat_qa')
  state = assignSession(state, 's-ai-old', 'cat_qa', { source: 'ai' })
  return state
}

test('applyAiClassification creates used categories, assigns AI sources, and never touches manual rows', () => {
  const state = seededState()
  const proposal = {
    assignments: [
      { key: 'w0', category: '设计', confidence: 0.92, reason: '界面与配色' },
      { key: 'w1', category: '开发', confidence: 0.8 },
      { key: 'unused', category: 'NeverCreated' },
    ],
  }
  const result = applyAiClassification(state, proposal, {
    mode: 'workspace',
    targets: { w0: 'ws-new', w1: 'ws-ai-old', w2: 'ws-manual' },
    reassignAi: false,
    now: 500,
    runInfo: { provider: 'mock', model: 'mock-1' },
  })
  assert.deepEqual(result.summary, { assigned: 1, createdCategories: 1, skipped: 2, protected: 1, missing: 1 })
  assert.deepEqual(result.state.categories.map((c) => c.name), ['开发', '测试', '设计'])
  assert.equal(result.state.categories[0], state.categories[0])
  const created = result.state.categories[2]
  assert.match(created.id, /^cat_/)
  assert.deepEqual(result.state.workspaceAssignments['ws-new'], {
    categoryId: created.id,
    source: 'ai',
    updatedAt: 500,
    confidence: 0.92,
    reason: '界面与配色',
  })
  // Existing AI assignment is kept when reassignAi is false; manual is kept too.
  assert.equal(result.state.workspaceAssignments['ws-ai-old'], state.workspaceAssignments['ws-ai-old'])
  assert.equal(result.state.workspaceAssignments['ws-manual'], state.workspaceAssignments['ws-manual'])
  // Source state is not mutated.
  assert.equal(state.categories.length, 2)
  assert.equal(result.state.meta.lastAiRun.assigned, 1)
  assert.equal(result.state.meta.lastAiRun.createdCategories, 1)
  assert.equal(result.state.meta.lastAiRun.provider, 'mock')
})

test('reassignAi replaces existing AI rows but still protects manual rows', () => {
  const state = seededState()
  const result = applyAiClassification(
    state,
    {
      assignments: [
        { key: 'a', category: '测试' },
        { key: 'b', category: '测试' },
        { key: 'c', category: '测试' },
      ],
    },
    {
      mode: 'workspace',
      targets: { a: 'ws-ai-old', b: 'ws-manual', c: 'ws-new' },
      reassignAi: true,
      now: 600,
    },
  )
  assert.equal(result.summary.assigned, 2)
  assert.equal(result.summary.protected, 1)
  assert.equal(result.state.workspaceAssignments['ws-ai-old'].categoryId, 'cat_qa')
  assert.equal(result.state.workspaceAssignments['ws-ai-old'].source, 'ai')
  assert.equal(result.state.workspaceAssignments['ws-manual'].categoryId, 'cat_dev')
  assert.equal(result.state.workspaceAssignments['ws-manual'].source, 'manual')
  assert.equal(result.state.workspaceAssignments['ws-new'].categoryId, 'cat_qa')
})

test('session-mode AI refines an inherited AI workspace default but keeps protected rows', () => {
  const state = seededState()
  const result = applyAiClassification(
    state,
    {
      assignments: [
        { key: 's0', category: '开发', reason: 'reuse existing 开发' },
        { key: 's1', category: '测试' },
      ],
    },
    {
      mode: 'session',
      targets: { s0: 's-new-in-ai-workspace', s1: 's-manual' },
      workspaceByTarget: { s0: 'ws-ai-old', s1: 'ws-ai-old' },
      reassignAi: false,
    },
  )
  assert.equal(result.summary.assigned, 1)
  assert.equal(result.summary.protected, 1)
  assert.equal(result.state.sessionAssignments['s-new-in-ai-workspace'].categoryId, 'cat_dev')
  assert.equal(result.state.sessionAssignments['s-new-in-ai-workspace'].source, 'ai')
  assert.equal(effectiveAssignment(result.state, 's-new-in-ai-workspace', 'ws-ai-old').scope, 'session')
  assert.equal(result.state.sessionAssignments['s-manual'], state.sessionAssignments['s-manual'])
  assert.equal(result.state.sessionAssignments['s-ai-old'], state.sessionAssignments['s-ai-old'])
  assert.equal(result.state.categories.length, 2, 'existing category is reused and no unused category is created')
  // The workspace default record itself is untouched.
  assert.equal(result.state.workspaceAssignments['ws-ai-old'], state.workspaceAssignments['ws-ai-old'])
})

test('session-mode AI never overrides a manual workspace default, even with reassignAi enabled', () => {
  const state = seededState()
  const result = applyAiClassification(
    state,
    {
      assignments: [
        { key: 'a', category: '测试' },
        { key: 'b', category: '测试' },
      ],
    },
    {
      mode: 'session',
      targets: { a: 's-under-manual', b: 's-under-ai' },
      workspaceByTarget: { a: 'ws-manual', b: 'ws-ai-old' },
      reassignAi: true,
    },
  )
  assert.equal(result.summary.assigned, 1)
  assert.equal(result.summary.protected, 1)
  assert.equal(result.state.sessionAssignments['s-under-manual'], undefined)
  assert.equal(result.state.workspaceAssignments['ws-manual'].source, 'manual')
  assert.equal(result.state.workspaceAssignments['ws-manual'].categoryId, 'cat_dev')
  assert.equal(result.state.sessionAssignments['s-under-ai'].source, 'ai')
  assert.equal(result.state.sessionAssignments['s-under-ai'].categoryId, 'cat_qa')
})

test('session-mode AI refuses only manual inheritance without creating categories or touching state', () => {
  const state = seededState()
  assert.throws(
    () =>
      applyAiClassification(state, { assignments: [{ key: 'x', category: '品牌新分类' }] }, {
        mode: 'session',
        targets: { x: 's-inherits-manual' },
        workspaceByTarget: { x: 'ws-manual' },
        reassignAi: true,
      }),
    (error) => error instanceof AiError && error.code === 'ai_no_applicable',
  )
  assert.equal(state.categories.length, 2)
})

test('applyAiClassification refuses to report success when nothing was applicable', () => {
  const state = seededState()
  assert.throws(
    () =>
      applyAiClassification(state, { assignments: [{ key: 'x', category: '开发' }] }, {
        mode: 'workspace',
        targets: { x: 'ws-manual' },
        reassignAi: true,
      }),
    (error) => error instanceof AiError && error.code === 'ai_no_applicable',
  )
  assert.throws(
    () =>
      applyAiClassification(state, { assignments: [{ key: 'x', category: '新' }] }, {
        mode: 'workspace',
        targets: {},
      }),
    (error) => error.code === 'ai_no_applicable',
  )
})

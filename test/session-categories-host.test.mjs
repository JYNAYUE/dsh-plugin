import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { API_PATH, apply } from '../session-categories/index.js'

const WORKSPACES = [
  { id: 'ws-a', defaultEnvironmentId: 'env-a', title: 'Alpha 插件', sessionIds: ['s1', 's2', 'sub'] },
  { id: 'ws-b', defaultEnvironmentId: 'env-b', title: 'Beta 品牌', sessionIds: ['s3', 's4'] },
]
const WORKSPACE_DIRECTORIES = {
  'env-a': 'D:\\Agent\\alpha',
  'env-b': 'D:\\Agent\\beta',
}
const TITLES = {
  s1: '修复分类页面下拉框',
  s2: '给会话 API 加测试',
  sub: '子代理内部',
  s3: '设计品牌配色',
  s4: '制作图标',
}
const SESSION_EVENTS = {
  s1: [
    { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '请修复分类页面的下拉框 FIRST_S1' }] } },
    { type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: 'ASSISTANT_PRIVATE' }] } } },
    { type: 'tool/call', data: { name: 'read', arguments: '{"path":"TOOL_RESULT_SECRET.txt"}' } },
    { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '还要支持深色模式 LAST_S1' }] } },
  ],
  s2: [{ type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '编写自动化测试' }] } }],
  s3: [{ type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '看看哪些蓝色和金色搭配得体' }] } }],
  s4: [{ type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '画一个新的标签图标' }] } }],
  sub: [{ type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: 'SUBAGENT_HIDDEN' }] } }],
}

async function makeHome(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-session-categories-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

function makeHarness(options = {}) {
  const home = options.home || process.env.DSH_HOME
  const routes = new Map()
  const warnings = []
  const llmCalls = []
  let reply = options.reply || JSON.stringify({ assignments: [] })
  let llmMode = options.llmMode || 'ok'
  let llmUsage = options.usage || null
  let gate = null
  const services = {}
  const workspaces = options.workspaces || WORKSPACES
  const workspaceDirectories = options.workspaceDirectories || WORKSPACE_DIRECTORIES
  const titleMap = options.titles || TITLES
  const sessionEvents = options.events || SESSION_EVENTS
  const sessionIds = options.sessionIds || ['s1', 's2', 'sub', 's3', 's4']
  const headerOverrides = options.headers || {}
  const query = {
    async listSessions() {
      return sessionIds.map((id) => ({
        header: { id, ...(id === 'sub' ? { origin: 'subagent' } : {}), ...(headerOverrides[id] || {}) },
        live: true,
        persisted: true,
      }))
    },
    async readTitleSnapshots(ids) {
      return ids.map((sessionId) => ({
        sessionId,
        status: 'fulfilled',
        value: { session: { id: sessionId }, ...(titleMap[sessionId] ? { title: { title: titleMap[sessionId] } } : {}) },
      }))
    },
    async readSession(id) {
      return { session: { id }, inheritedEventCount: 0, events: sessionEvents[id] || [] }
    },
  }
  services.workspaceRegistry = {
    list: () => workspaces,
    environments: {
      mainDirectory(id) {
        if (!Object.prototype.hasOwnProperty.call(workspaceDirectories, id)) {
          throw new Error('unknown workspace environment: ' + id)
        }
        return workspaceDirectories[id]
      },
    },
  }
  services.sessionQuery = query
  services.agentDefaultModel = { currentSelection: () => ({ provider: 'mock-provider', model: 'mock-model' }) }
  services.llm = {
    stream(request) {
      llmCalls.push(request)
      return (async function* () {
        if (gate) await gate
        if (llmMode === 'throw') throw new Error('network down')
        const text = typeof reply === 'function' ? reply(request) : reply
        for (let i = 0; i < text.length; i += 17) yield { type: 'text-delta', index: 0, text: text.slice(i, i + 17) }
        const usage = typeof llmUsage === 'function' ? llmUsage(request, llmCalls.length - 1) : llmUsage
        if (usage) yield { type: 'usage', usage }
        if (llmMode === 'finish-error') yield { type: 'finish', reason: { kind: 'error', failure: { message: 'bad key' } } }
        else yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  services.webServer = {
    register(route) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  }
  const disposers = []
  const listeners = new Map()
  const ctx = {
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
    get(name) {
      return services[name]
    },
    inject(names, callback) {
      assert.deepEqual(names, ['webServer'])
      callback({
        webServer: services.webServer,
        get: (name) => services[name],
        effect(factory) {
          const dispose = factory()
          if (typeof dispose === 'function') disposers.push(dispose)
          return dispose
        },
      })
    },
    on(name, listener) {
      listeners.set(name, listener)
      return () => {
        if (listeners.get(name) === listener) listeners.delete(name)
      }
    },
    effect(factory) {
      const dispose = factory()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
  }
  // Plugin captures DSH_HOME when apply starts; allow each harness to target one home.
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    apply(ctx)
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
  const route = routes.get(API_PATH)
  assert.ok(route, 'route registered')
  assert.equal(route.auth, 'required')
  return {
    warnings,
    llmCalls,
    routes,
    setReply(value) {
      reply = value
    },
    setLlmMode(value) {
      llmMode = value
    },
    setUsage(value) {
      llmUsage = value
    },
    setGate(promise) {
      gate = promise
    },
    emitSessionEvent(sessionId, event) {
      const listener = listeners.get('session/event')
      assert.equal(typeof listener, 'function', 'plugin listens to session/event')
      listener(
        {
          id: sessionId,
          header: { id: sessionId, ...(headerOverrides[sessionId] || {}) },
        },
        event,
      )
    },
    dispose() {
      for (const dispose of disposers.splice(0)) dispose()
    },
    async request(method, body) {
      const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
      req.method = method
      const headers = {}
      const res = {
        statusCode: 200,
        headersSent: false,
        body: '',
        setHeader(key, value) {
          headers[key.toLowerCase()] = value
        },
        end(chunk) {
          this.headersSent = true
          if (chunk !== undefined) this.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
        },
      }
      await route.handler(req, res)
      return {
        status: res.statusCode,
        headers,
        body: res.body ? JSON.parse(res.body) : null,
      }
    },
  }
}

test('Host bridge: manual edits are validated, durable, reloadable and cleanup on delete', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({ home })
  t.after(() => harness.dispose())

  let response = await harness.request('GET')
  assert.equal(response.status, 200)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.deepEqual(response.body.state.categories, [])
  assert.equal(response.body.state.aiRunning, null)

  response = await harness.request('POST', { action: 'createCategory', name: '  插件   开发 ' })
  assert.equal(response.status, 200)
  const dev = response.body.state.categories[0]
  assert.equal(dev.name, '插件 开发')
  assert.match(dev.id, /^cat_/)

  response = await harness.request('POST', { action: 'createCategory', name: '插件 开发' })
  assert.equal(response.status, 409)
  assert.equal(response.body.error.code, 'duplicate_name')
  response = await harness.request('POST', { action: 'createCategory', name: '' })
  assert.equal(response.status, 400)
  assert.equal(response.body.error.code, 'invalid_name')
  response = await harness.request('POST', { action: 'createCategory', name: '设计' })
  const design = response.body.state.categories[1]

  response = await harness.request('POST', { action: 'assignWorkspace', workspaceId: 'ws-b', categoryId: design.id })
  assert.equal(response.status, 200)
  assert.deepEqual(response.body.state.workspaceAssignments['ws-b'], {
    categoryId: design.id,
    source: 'manual',
    updatedAt: response.body.state.workspaceAssignments['ws-b'].updatedAt,
  })
  response = await harness.request('POST', { action: 'assignSession', sessionId: 's1', categoryId: dev.id })
  assert.equal(response.body.state.sessionAssignments.s1.categoryId, dev.id)
  assert.equal(response.body.state.sessionAssignments.s1.source, 'manual')
  response = await harness.request('POST', { action: 'assignSession', sessionId: 's2', categoryId: 'cat_missing' })
  assert.equal(response.status, 404)
  assert.equal(response.body.error.code, 'category_not_found')
  response = await harness.request('POST', { action: 'renameCategory', id: design.id, name: '视觉设计' })
  assert.equal(response.body.state.categories[1].name, '视觉设计')
  response = await harness.request('POST', { action: 'noSuchAction' })
  assert.equal(response.status, 400)
  assert.equal(response.body.error.code, 'invalid_request')
  response = await harness.request('DELETE')
  assert.equal(response.status, 405)

  const file = join(home, 'session-categories', 'state.json')
  assert.ok(existsSync(file))
  const saved = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(saved.categories.length, 2)
  assert.equal(saved.workspaceAssignments['ws-b'].categoryId, design.id)

  // A fresh Host instance (HMR / restart) reads the same durable state.
  const second = makeHarness({ home })
  t.after(() => second.dispose())
  const reloaded = await second.request('GET')
  assert.equal(reloaded.body.state.categories[1].name, '视觉设计')
  assert.equal(reloaded.body.state.sessionAssignments.s1.categoryId, dev.id)

  // Clearing an explicit session row falls back; deleting a category removes references.
  response = await harness.request('POST', { action: 'assignSession', sessionId: 's1', categoryId: null })
  assert.equal(response.body.state.sessionAssignments.s1, undefined)
  response = await harness.request('POST', { action: 'deleteCategory', id: design.id })
  assert.equal(response.body.state.categories.length, 1)
  assert.equal(response.body.state.workspaceAssignments['ws-b'], undefined)
})

test('Host bridge: malformed JSON and corrupt saved state return typed errors', async (t) => {
  const home = await makeHome(t)
  await mkdir(join(home, 'session-categories'), { recursive: true })
  await writeFile(join(home, 'session-categories', 'state.json'), '{ broken', 'utf8')
  const harness = makeHarness({ home })
  t.after(() => harness.dispose())
  let response = await harness.request('GET')
  assert.equal(response.status, 500)
  assert.equal(response.body.error.code, 'storage_error')
  response = await harness.request('POST', { action: 'createCategory', name: 'X' })
  assert.equal(response.status, 500)
  assert.equal(response.body.error.code, 'storage_error')
  assert.match(await readFile(join(home, 'session-categories', 'state.json'), 'utf8'), /^\{ broken$/)
})

test('Host bridge: workspace AI uses existing default model, reads only titles, persists AI sources', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({ home })
  t.after(() => harness.dispose())
  let response = await harness.request('POST', { action: 'createCategory', name: '开发' })
  const dev = response.body.state.categories[0]
  harness.setReply(
    JSON.stringify({
      assignments: [
        { key: 'w0', category: '开发', confidence: 0.95, reason: '插件开发会话' },
        { key: 'w1', category: '设计', confidence: 0.88, reason: '品牌与配色' },
      ],
    }),
  )
  response = await harness.request('POST', {
    action: 'classify',
    mode: 'workspace',
    targetIds: ['ws-a', 'ws-b'],
    reassignAi: false,
  })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  assert.deepEqual(response.body.summary, {
    mode: 'workspace',
    assigned: 2,
    createdCategories: 1,
    skipped: 0,
    manualProtected: 0,
    aiProtected: 0,
    protected: 0,
    eligible: 2,
    totalRequested: 2,
  })
  assert.equal(response.body.state.aiRunning, null)
  assert.deepEqual(response.body.state.categories.map((c) => c.name), ['开发', '设计'])
  const design = response.body.state.categories[1]
  assert.equal(response.body.state.workspaceAssignments['ws-a'].categoryId, dev.id)
  assert.equal(response.body.state.workspaceAssignments['ws-a'].source, 'ai')
  assert.equal(response.body.state.workspaceAssignments['ws-a'].confidence, 0.95)
  assert.equal(response.body.state.workspaceAssignments['ws-b'].categoryId, design.id)
  assert.equal(response.body.state.meta.lastAiRun.mode, 'workspace')
  assert.equal(response.body.state.meta.lastAiRun.provider, 'mock-provider')
  assert.equal(response.body.state.meta.lastAiRun.model, 'mock-model')

  assert.equal(harness.llmCalls.length, 1)
  const call = harness.llmCalls[0]
  assert.equal(call.provider, 'mock-provider')
  assert.equal(call.model, 'mock-model')
  assert.equal(call.maxTokens, 4096)
  assert.equal(call.messages[0].role, 'user')
  const prompt = call.messages[0].content[0].text
  assert.match(prompt, /Alpha 插件/)
  assert.match(prompt, /修复分类页面下拉框/)
  assert.match(prompt, /Beta 品牌/)
  // DSH 0.4 removed Workspace.path. The folder must come from the default
  // environment's main directory, still exposed to the model without its root.
  assert.match(prompt, /"folder":"alpha"/)
  assert.match(prompt, /"folder":"beta"/)
  assert.doesNotMatch(prompt, /FIRST_S1|LAST_S1|ASSISTANT_PRIVATE|TOOL_RESULT_SECRET|SUBAGENT_HIDDEN|D:\\\\Agent\\\\alpha/)
  assert.doesNotMatch(prompt, /"sessions":\[[^\]]*设计品牌配色[^\]]*修复分类页面下拉框/)
  assert.match(prompt, /"key":"w0"/)
  assert.doesNotMatch(prompt, /"key":"w2"/)

  const saved = JSON.parse(await readFile(join(home, 'session-categories', 'state.json'), 'utf8'))
  assert.equal(saved.workspaceAssignments['ws-a'].categoryId, dev.id)
  assert.equal(saved.meta.lastAiRun.assigned, 2)
})

test('Host bridge: AI never overwrites manual old rows; reassignAi updates only AI rows', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({ home })
  t.after(() => harness.dispose())
  let response = await harness.request('POST', { action: 'createCategory', name: '开发' })
  const dev = response.body.state.categories[0]
  response = await harness.request('POST', { action: 'createCategory', name: '设计' })
  const design = response.body.state.categories[1]
  await harness.request('POST', { action: 'assignWorkspace', workspaceId: 'ws-a', categoryId: dev.id })
  harness.setReply(JSON.stringify({ assignments: [{ key: 'w0', category: '设计' }] }))
  response = await harness.request('POST', {
    action: 'classify',
    mode: 'workspace',
    targetIds: ['ws-a', 'ws-b'],
    reassignAi: false,
  })
  assert.equal(response.status, 200)
  assert.equal(response.body.summary.assigned, 1)
  assert.equal(response.body.summary.skipped, 1)
  assert.equal(response.body.summary.manualProtected, 1)
  assert.equal(response.body.summary.aiProtected, 0)
  // Only ws-b was sent to the model; the manual ws-a target was never exposed.
  const prompt = harness.llmCalls[0].messages[0].content[0].text
  assert.match(prompt, /Beta 品牌/)
  assert.doesNotMatch(prompt, /Alpha 插件/)
  assert.equal(response.body.state.workspaceAssignments['ws-a'].categoryId, dev.id)
  assert.equal(response.body.state.workspaceAssignments['ws-a'].source, 'manual')
  assert.equal(response.body.state.workspaceAssignments['ws-b'].categoryId, design.id)
  assert.equal(response.body.state.workspaceAssignments['ws-b'].source, 'ai')

  // Manual row stays protected even with reassignAi=true.
  harness.setReply(JSON.stringify({ assignments: [{ key: 'w0', category: '开发' }] }))
  response = await harness.request('POST', {
    action: 'classify',
    mode: 'workspace',
    targetIds: ['ws-a', 'ws-b'],
    reassignAi: true,
  })
  assert.equal(response.status, 200)
  assert.equal(response.body.summary.assigned, 1)
  assert.equal(response.body.summary.skipped, 1)
  assert.equal(response.body.summary.manualProtected, 1)
  assert.equal(response.body.state.workspaceAssignments['ws-a'].categoryId, dev.id)
  assert.equal(response.body.state.workspaceAssignments['ws-a'].source, 'manual')
  assert.equal(response.body.state.workspaceAssignments['ws-b'].categoryId, dev.id)
  const secondPrompt = harness.llmCalls[1].messages[0].content[0].text
  assert.doesNotMatch(secondPrompt, /Alpha 插件/)
  assert.match(secondPrompt, /Beta 品牌/)

  // If everything is protected, no model call is made at all.
  await harness.request('POST', { action: 'assignWorkspace', workspaceId: 'ws-b', categoryId: design.id })
  const calls = harness.llmCalls.length
  response = await harness.request('POST', {
    action: 'classify',
    mode: 'workspace',
    targetIds: ['ws-a', 'ws-b'],
    reassignAi: false,
  })
  assert.equal(response.status, 422)
  assert.equal(response.body.error.code, 'ai_manual_protected')
  assert.equal(harness.llmCalls.length, calls)
  // AI-running flag is cleared after both success and errors.
  response = await harness.request('GET')
  assert.equal(response.body.state.aiRunning, null)
})

test('Host bridge: session AI sends only eligible prompts, skips manual, and refines inherited AI defaults', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({ home })
  t.after(() => harness.dispose())
  let response = await harness.request('POST', { action: 'createCategory', name: '开发' })
  const dev = response.body.state.categories[0]
  response = await harness.request('POST', { action: 'createCategory', name: '设计' })
  const design = response.body.state.categories[1]
  // Seed ws-a with an AI workspace default through the public classify flow.
  harness.setReply(JSON.stringify({ assignments: [{ key: 'w0', category: '开发' }] }))
  response = await harness.request('POST', {
    action: 'classify',
    mode: 'workspace',
    targetIds: ['ws-a'],
    reassignAi: false,
  })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  assert.equal(response.body.state.workspaceAssignments['ws-a'].source, 'ai')
  await harness.request('POST', { action: 'assignSession', sessionId: 's3', categoryId: design.id })
  harness.setReply(
    JSON.stringify({
      assignments: [
        { key: 's0', category: '设计', confidence: 0.8, reason: '界面相关' },
        { key: 's1', category: '设计', confidence: 0.7, reason: '图标设计' },
      ],
    }),
  )
  response = await harness.request('POST', {
    action: 'classify',
    mode: 'session',
    targetIds: ['s1', 's3', 's4', 'sub'],
    reassignAi: false,
  })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  assert.equal(response.body.summary.assigned, 2)
  assert.equal(response.body.summary.createdCategories, 0)
  // s3 is manual, sub is filtered from eligible AI targets.
  assert.equal(response.body.summary.skipped, 2)
  assert.equal(response.body.summary.manualProtected, 1)
  assert.equal(response.body.summary.aiProtected, 0)
  assert.equal(response.body.summary.eligible, 2)
  assert.equal(response.body.summary.totalRequested, 4)
  assert.equal(response.body.state.sessionAssignments.s1.categoryId, design.id)
  assert.equal(response.body.state.sessionAssignments.s1.source, 'ai')
  assert.equal(response.body.state.sessionAssignments.s4.categoryId, design.id)
  assert.equal(response.body.state.workspaceAssignments['ws-a'].categoryId, dev.id)
  assert.equal(response.body.state.sessionAssignments.s3.source, 'manual')
  const prompt = harness.llmCalls[harness.llmCalls.length - 1].messages[0].content[0].text
  assert.match(prompt, /FIRST_S1/)
  assert.match(prompt, /LAST_S1/)
  assert.match(prompt, /制作图标/)
  assert.doesNotMatch(prompt, /ASSISTANT_PRIVATE|TOOL_RESULT_SECRET|SUBAGENT_HIDDEN/)
  // s3 was manual, so neither its title nor prompt was sent.
  assert.doesNotMatch(prompt, /设计品牌配色|哪些蓝色和金色/)
  const keys = [...prompt.matchAll(/"key":"(s\d+)"/g)].map((match) => match[1])
  assert.deepEqual(keys, ['s0', 's1'])
})

test('Host bridge: session AI protects manual workspace inheritance without exposing those sessions', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({ home })
  t.after(() => harness.dispose())
  let response = await harness.request('POST', { action: 'createCategory', name: '开发' })
  const dev = response.body.state.categories[0]
  await harness.request('POST', { action: 'assignWorkspace', workspaceId: 'ws-a', categoryId: dev.id })
  // ws-a sessions s1/s2 inherit a manual default. s4 belongs to unassigned ws-b.
  harness.setReply(JSON.stringify({ assignments: [{ key: 's0', category: '开发' }] }))
  response = await harness.request('POST', {
    action: 'classify',
    mode: 'session',
    targetIds: ['s1', 's2', 's4'],
    reassignAi: false,
  })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  assert.equal(response.body.summary.assigned, 1)
  assert.equal(response.body.summary.createdCategories, 0)
  assert.equal(response.body.summary.manualProtected, 2)
  assert.equal(response.body.summary.aiProtected, 0)
  assert.equal(response.body.summary.skipped, 2)
  assert.equal(response.body.state.sessionAssignments.s1, undefined)
  assert.equal(response.body.state.sessionAssignments.s2, undefined)
  assert.equal(response.body.state.sessionAssignments.s4.categoryId, dev.id)
  assert.equal(response.body.state.sessionAssignments.s4.source, 'ai')
  assert.equal(response.body.state.workspaceAssignments['ws-a'].source, 'manual')
  assert.equal(response.body.state.workspaceAssignments['ws-a'].categoryId, dev.id)
  const prompt = harness.llmCalls[0].messages[0].content[0].text
  assert.match(prompt, /制作图标/)
  assert.doesNotMatch(prompt, /FIRST_S1|LAST_S1|编写自动化测试|设计品牌配色/)
  const keys = [...prompt.matchAll(/"key":"(s\d+)"/g)].map((match) => match[1])
  assert.deepEqual(keys, ['s0'])
  assert.equal(harness.llmCalls.length, 1)
})

test('Host bridge: nothing-to-do errors distinguish protected AI rows from manual rows', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({ home })
  t.after(() => harness.dispose())
  let response = await harness.request('POST', { action: 'createCategory', name: '开发' })
  const dev = response.body.state.categories[0]
  await harness.request('POST', { action: 'assignWorkspace', workspaceId: 'ws-b', categoryId: dev.id })
  // Only ws-b has a manual default. ws-a sessions are still eligible.
  harness.setReply(JSON.stringify({ assignments: [{ key: 'w0', category: '开发' }] }))
  response = await harness.request('POST', { action: 'classify', mode: 'workspace', targetIds: ['ws-b'] })
  assert.equal(response.status, 422)
  assert.equal(response.body.error.code, 'ai_manual_protected')
  assert.equal(harness.llmCalls.length, 0)

  // Seed an AI workspace row, then session-level classify only that row's result with reassign off.
  harness.setReply(JSON.stringify({ assignments: [{ key: 'w0', category: '开发' }] }))
  response = await harness.request('POST', { action: 'classify', mode: 'workspace', targetIds: ['ws-a'] })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  // ws-a now has an AI row and ws-b a manual row: together they are a protected mix.
  const workspaceCalls = harness.llmCalls.length
  harness.setReply(JSON.stringify({ assignments: [{ key: 'w0', category: '开发' }] }))
  response = await harness.request('POST', {
    action: 'classify',
    mode: 'workspace',
    targetIds: ['ws-a', 'ws-b'],
    reassignAi: false,
  })
  assert.equal(response.status, 422)
  assert.equal(response.body.error.code, 'ai_nothing_to_do')
  assert.equal(harness.llmCalls.length, workspaceCalls)

  harness.setReply(JSON.stringify({ assignments: [{ key: 's0', category: '开发' }] }))
  response = await harness.request('POST', { action: 'classify', mode: 'session', targetIds: ['s1'] })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  const calls = harness.llmCalls.length
  harness.setReply(JSON.stringify({ assignments: [{ key: 's0', category: '开发' }] }))
  response = await harness.request('POST', { action: 'classify', mode: 'session', targetIds: ['s1'] })
  assert.equal(response.status, 422)
  assert.equal(response.body.error.code, 'ai_ai_protected')
  assert.equal(harness.llmCalls.length, calls)
})

test('Host bridge: provider failures and invalid replies leave state unchanged', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({ home })
  t.after(() => harness.dispose())
  await harness.request('POST', { action: 'createCategory', name: '开发' })
  harness.setLlmMode('throw')
  let response = await harness.request('POST', { action: 'classify', mode: 'session', targetIds: ['s1'] })
  assert.equal(response.status, 502)
  assert.equal(response.body.error.code, 'ai_failed')
  assert.match(response.body.error.message, /network down/)
  assert.equal((await harness.request('GET')).body.state.aiRunning, null)

  harness.setLlmMode('finish-error')
  response = await harness.request('POST', { action: 'classify', mode: 'session', targetIds: ['s1'] })
  assert.equal(response.status, 502)
  assert.equal(response.body.error.code, 'ai_failed')
  assert.match(response.body.error.message, /bad key/)

  harness.setLlmMode('ok')
  harness.setReply('I think they are all development!')
  response = await harness.request('POST', { action: 'classify', mode: 'session', targetIds: ['s1'] })
  assert.equal(response.status, 422)
  assert.equal(response.body.error.code, 'ai_invalid_response')
  const state = (await harness.request('GET')).body.state
  assert.equal(state.categories.length, 1)
  assert.deepEqual(state.sessionAssignments, {})
  assert.equal(state.meta.lastAiRun, undefined)
  assert.equal(state.aiRunning, null)
})

test('Host bridge: a concurrent AI request is rejected while one run is active', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({ home })
  t.after(() => harness.dispose())
  await harness.request('POST', { action: 'createCategory', name: '开发' })
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  harness.setGate(gate)
  harness.setReply(JSON.stringify({ assignments: [{ key: 's0', category: '开发' }] }))
  const first = harness.request('POST', { action: 'classify', mode: 'session', targetIds: ['s1'] })
  // Let the first request reach its mocked model gate.
  await new Promise((resolve) => setTimeout(resolve, 10))
  const running = await harness.request('GET')
  assert.equal(running.body.state.aiRunning.mode, 'session')
  assert.equal(typeof running.body.state.aiRunning.startedAt, 'number')
  harness.setReply(JSON.stringify({ assignments: [{ key: 's0', category: '开发' }] }))
  const second = await harness.request('POST', { action: 'classify', mode: 'session', targetIds: ['s2'] })
  assert.equal(second.status, 409)
  assert.equal(second.body.error.code, 'ai_busy')
  release()
  const done = await first
  assert.equal(done.status, 200, JSON.stringify(done.body))
  assert.equal(done.body.state.sessionAssignments.s1.categoryId, done.body.state.categories[0].id)
  assert.equal(harness.llmCalls.length, 1)
})

test('Host bridge: more than eight session targets are classified in small batches', async (t) => {
  const home = await makeHome(t)
  const ids = Array.from({ length: 10 }, (_, index) => 'bulk-' + (index + 1))
  const events = {}
  const titles = {}
  for (const [index, id] of ids.entries()) {
    titles[id] = '批量会话 ' + (index + 1)
    events[id] = [{ type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '批量测试问题 ' + (index + 1) }] } }]
  }
  const assignments = ids.map((_, index) => ({ key: 's' + index, category: '批量测试' }))
  const harness = makeHarness({
    home,
    sessionIds: ids,
    workspaces: [{ id: 'ws-bulk', defaultEnvironmentId: 'env-bulk', title: '批量', sessionIds: ids }],
    workspaceDirectories: { 'env-bulk': 'D:\\Agent\\bulk' },
    events,
    titles,
    reply: JSON.stringify({ assignments }),
    usage: (request, index) => index === 0
      ? { inputTokens: 1000, outputTokens: 100, totalTokens: 1100, cacheReadTokens: 400, cacheWriteTokens: 20, reasoningTokens: 30 }
      : { inputTokens: 300, outputTokens: 40, totalTokens: 340, cacheReadTokens: 100, cacheWriteTokens: 0, reasoningTokens: 5 },
  })
  t.after(() => harness.dispose())
  const response = await harness.request('POST', { action: 'classify', mode: 'session', reassignAi: false })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  assert.equal(harness.llmCalls.length, 2, 'ten targets split into batches of eight and two')
  assert.equal(response.body.summary.assigned, 10)
  assert.equal(response.body.state.categories.length, 1)
  assert.equal(response.body.state.categories[0].name, '批量测试')
  assert.equal(Object.keys(response.body.state.sessionAssignments).length, 10)
  assert.equal(response.body.state.meta.lastAiRun.assigned, 10)
  assert.equal(response.body.state.meta.lastAiRun.skipped, 0)
  const usage = response.body.state.meta.aiUsage
  assert.equal(usage.totals.calls, 2, 'usage is summed across both batches')
  assert.equal(usage.totals.inputTokens, 1300)
  assert.equal(usage.totals.outputTokens, 140)
  assert.equal(usage.totals.totalTokens, 1440)
  assert.equal(usage.totals.cacheReadTokens, 500)
  assert.equal(usage.totals.cacheWriteTokens, 20)
  assert.equal(usage.totals.reasoningTokens, 35)
  assert.equal(usage.totals.missingUsageCalls, 0)
  assert.equal(usage.totals.assigned, 10)
  assert.equal(usage.totals.createdCategories, 1)
  assert.equal(usage.runs.length, 1)
  assert.equal(usage.runs[0].status, 'ok')
  assert.equal(usage.runs[0].calls, 2)
  assert.equal(usage.runs[0].inputTokens, 1300)
  assert.equal(usage.runs[0].provider, 'mock-provider')
  assert.equal(usage.runs[0].model, 'mock-model')
  assert.equal(usage.runs[0].assigned, 10)
})

test('Host bridge: failed classification still records reported tokens, and missing usage is explicit', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({
    home,
    reply: 'not valid JSON at all',
    usage: { inputTokens: 800, outputTokens: 20, totalTokens: 820, cacheReadTokens: 300 },
  })
  t.after(() => harness.dispose())

  let response = await harness.request('POST', { action: 'classify', mode: 'session' })
  assert.equal(response.status, 422)
  assert.equal(response.body.error.code, 'ai_invalid_response')
  let state = (await harness.request('GET')).body.state
  assert.deepEqual(state.categories, [], 'invalid output must not create categories')
  assert.equal(state.meta.aiUsage.totals.totalTokens, 820, 'tokens are charged even when parsing fails')
  assert.equal(state.meta.aiUsage.totals.calls, 1)
  assert.equal(state.meta.aiUsage.runs.length, 1)
  assert.equal(state.meta.aiUsage.runs[0].status, 'failed')
  assert.equal(state.meta.aiUsage.runs[0].errorCode, 'ai_invalid_response')
  assert.equal(state.meta.aiUsage.runs[0].inputTokens, 800)
  assert.equal(state.meta.aiUsage.runs[0].cacheReadTokens, 300)

  // A later successful call with no usage chunk adds no invented tokens, but
  // is still counted as an unmeasured model call so the UI can say so.
  harness.setReply(JSON.stringify({ assignments: [{ key: 's0', category: '用量测试' }] }))
  harness.setUsage(null)
  response = await harness.request('POST', { action: 'classify', mode: 'session', targetIds: ['s1'] })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  state = response.body.state
  const usage = state.meta.aiUsage
  assert.equal(usage.totals.calls, 2)
  assert.equal(usage.totals.missingUsageCalls, 1)
  assert.equal(usage.totals.totalTokens, 820)
  assert.equal(usage.totals.inputTokens, 800)
  assert.equal(usage.runs[0].status, 'ok')
  assert.equal(usage.runs[0].totalTokens, 0)
  assert.equal(usage.runs[0].missingUsageCalls, 1)
  assert.equal(usage.runs[1].status, 'failed')
  assert.equal(state.sessionAssignments.s1.source, 'ai')

  // The ledger is durable, independent of the taxonomy summary, and remains
  // readable after a fresh Host instance loads the same state file.
  const second = makeHarness({ home })
  t.after(() => second.dispose())
  const reloaded = (await second.request('GET')).body.state
  assert.equal(reloaded.meta.aiUsage.totals.totalTokens, 820)
  assert.equal(reloaded.meta.aiUsage.totals.calls, 2)
  assert.equal(reloaded.meta.aiUsage.runs.length, 2)
})

test('Host bridge: moves existing categories under a parent and rejects cycles', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({ home })
  t.after(() => harness.dispose())
  const make = async (name, parentId) => (await harness.request('POST', { action: 'createCategory', name, parentId })).body
  const root = await make('产品', null)
  const child = await make('会话分类', root.category.id)
  const grandchild = await make('Token 用量', child.category.id)
  const other = await make('开发', null)

  let response = await harness.request('POST', { action: 'moveCategory', id: child.category.id, parentId: other.category.id })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  assert.equal(response.body.state.categories.find((category) => category.id === child.category.id).parentId, other.category.id)
  assert.equal(response.body.state.categories.find((category) => category.id === grandchild.category.id).parentId, child.category.id)

  response = await harness.request('POST', { action: 'moveCategory', id: other.category.id, parentId: grandchild.category.id })
  assert.equal(response.status, 400)
  assert.equal(response.body.error.code, 'invalid_parent')
  response = await harness.request('POST', { action: 'moveCategory', id: other.category.id, parentId: other.category.id })
  assert.equal(response.status, 400)
  assert.equal(response.body.error.code, 'invalid_parent')
  response = await harness.request('POST', { action: 'moveCategory', id: 'cat_missing', parentId: root.category.id })
  assert.equal(response.status, 404)
  assert.equal(response.body.error.code, 'category_not_found')

  response = await harness.request('POST', { action: 'moveCategory', id: other.category.id, parentId: null })
  assert.equal(response.status, 200)
  assert.equal(response.body.state.categories.find((category) => category.id === other.category.id).parentId, undefined)
  const saved = JSON.parse(await readFile(join(home, 'session-categories', 'state.json'), 'utf8'))
  assert.equal(saved.categories.find((category) => category.id === other.category.id).parentId, undefined)
})

async function flushTasks() {
  for (let index = 0; index < 60; index += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

async function waitUntil(predicate, timeout = 3000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.fail('condition was not met in time')
}

test('Host auto: a completed turn schedules one delayed session-only AI classification', async (t) => {
  const home = await makeHome(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const harness = makeHarness({
    home,
    reply: JSON.stringify({ assignments: [{ key: 's0', category: 'Codex 接入', confidence: 0.93 }] }),
  })
  t.after(() => harness.dispose())

  let state = (await harness.request('GET')).body.state
  assert.deepEqual(state.settings, { autoClassify: true })

  let response = await harness.request('POST', { action: 'setAuto', enabled: false })
  assert.equal(response.status, 200)
  assert.equal(response.body.state.settings.autoClassify, false)
  const saved = JSON.parse(await readFile(join(home, 'session-categories', 'state.json'), 'utf8'))
  assert.equal(saved.settings.autoClassify, false)
  harness.emitSessionEvent('s1', { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  t.mock.timers.tick(20000)
  await flushTasks()
  assert.equal(harness.llmCalls.length, 0, 'the switch prevents the call')

  await harness.request('POST', { action: 'setAuto', enabled: true })
  harness.emitSessionEvent('s1', { type: 'turn/end', data: { reason: { kind: 'aborted' } } })
  harness.emitSessionEvent('s1', { type: 'turn/end', data: { reason: { kind: 'error' } } })
  t.mock.timers.tick(20000)
  await flushTasks()
  assert.equal(harness.llmCalls.length, 0, 'unfinished turns are not classified')

  harness.emitSessionEvent('s1', { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  t.mock.timers.tick(11999)
  await flushTasks()
  assert.equal(harness.llmCalls.length, 0, 'waits for the settle delay')
  t.mock.timers.tick(1)
  await waitUntil(async () => {
    const current = (await harness.request('GET')).body.state
    return harness.llmCalls.length === 1 && current.aiRunning === null
  })
  assert.equal(harness.llmCalls.length, 1)
  const prompt = harness.llmCalls[0].messages[0].content[0].text
  assert.match(prompt, /FIRST_S1|请修复分类页面的下拉框/)
  assert.doesNotMatch(prompt, /ASSISTANT_PRIVATE|TOOL_RESULT_SECRET|SUBAGENT_HIDDEN/)
  assert.match(prompt, /single conversation/i)

  state = (await harness.request('GET')).body.state
  assert.equal(state.aiRunning, null)
  assert.equal(state.categories.length, 1)
  assert.equal(state.categories[0].name, 'Codex 接入')
  assert.equal(state.sessionAssignments.s1.source, 'ai')
  assert.equal(state.sessionAssignments.s1.categoryId, state.categories[0].id)
  assert.equal(state.meta.lastAiRun.mode, 'session')
  assert.equal(state.workspaceAssignments['ws-a'], undefined)

  harness.emitSessionEvent('s1', { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  t.mock.timers.tick(20000)
  await flushTasks()
  assert.equal(harness.llmCalls.length, 1, 'an already AI-grouped conversation is not sent again')
})

test('Host auto: manual session or inherited manual workspace category blocks the call', async (t) => {
  const home = await makeHome(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const harness = makeHarness({
    home,
    reply: JSON.stringify({ assignments: [{ key: 's0', category: '不应写入' }] }),
  })
  t.after(() => harness.dispose())
  const created = await harness.request('POST', { action: 'createCategory', name: 'Codex 接入' })
  const categoryId = created.body.state.categories[0].id
  await harness.request('POST', { action: 'assignSession', sessionId: 's1', categoryId })
  harness.emitSessionEvent('s1', { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  t.mock.timers.tick(20000)
  await flushTasks()
  assert.equal(harness.llmCalls.length, 0, 'manual session assignment is protected')
  await harness.request('POST', { action: 'assignWorkspace', workspaceId: 'ws-a', categoryId })
  harness.emitSessionEvent('s2', { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  t.mock.timers.tick(20000)
  await flushTasks()
  assert.equal(harness.llmCalls.length, 0, 'manual workspace default inherited by s2 is protected')
  const state = (await harness.request('GET')).body.state
  assert.equal(state.sessionAssignments.s1.source, 'manual')
  assert.equal(state.sessionAssignments.s2, undefined)
})

test('Host auto: a loose conversation outside every workspace is still classified', async (t) => {
  const home = await makeHome(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = {
    ...SESSION_EVENTS,
    s5: [{ type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '让 Codex 调用 DeepSeek Harness 的新会话 FIRST_S5' }] } }],
  }
  const harness = makeHarness({
    home,
    sessionIds: ['s1', 's2', 'sub', 's3', 's4', 's5'],
    events,
    titles: { ...TITLES, s5: 'Codex 调用 DeepSeek Harness' },
    reply: JSON.stringify({ assignments: [{ key: 's0', category: 'Codex 接入' }] }),
  })
  t.after(() => harness.dispose())
  harness.emitSessionEvent('s5', { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  t.mock.timers.tick(12000)
  await waitUntil(async () => {
    const current = (await harness.request('GET')).body.state
    return current.sessionAssignments.s5 && current.aiRunning === null
  })
  assert.equal(harness.llmCalls.length, 1)
  const state = (await harness.request('GET')).body.state
  assert.equal(state.sessionAssignments.s5.source, 'ai')
  assert.equal(state.categories[0].name, 'Codex 接入')
})

test('Host source rules: the first GET backfills Codex and subagent groups without calling the model', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({
    home,
    headers: {
      s1: { cwd: 'C:\\Users\\x\\.codex-visualizations\\2026-12-24\\job' },
      sub: { origin: 'subagent', parentSession: 's1' },
    },
  })
  t.after(() => harness.dispose())
  const first = await harness.request('GET')
  assert.equal(first.status, 200)
  const state = first.body.state
  const codex = state.categories.find((category) => category.name === 'Codex 调用')
  const agent = state.categories.find((category) => category.name === 'Agent 调用')
  assert.ok(codex, 'Codex category created')
  assert.ok(agent, 'Agent category created')
  assert.equal(state.sessionAssignments.s1.categoryId, codex.id)
  assert.equal(state.sessionAssignments.s1.source, 'rule')
  assert.equal(state.sessionAssignments.sub.categoryId, agent.id)
  assert.equal(state.sessionAssignments.sub.source, 'rule')
  assert.equal(state.sessionAssignments.s2, undefined)
  assert.equal(harness.llmCalls.length, 0, 'source rules do not spend model tokens')

  const created = await harness.request('POST', { action: 'createCategory', name: '手工归档' })
  const manualId = created.body.state.categories.find((category) => category.name === '手工归档').id
  await harness.request('POST', { action: 'assignSession', sessionId: 's1', categoryId: manualId })
  const next = await harness.request('GET')
  assert.equal(next.body.state.sessionAssignments.s1.categoryId, manualId)
  assert.equal(next.body.state.sessionAssignments.s1.source, 'manual')
  assert.equal(next.body.state.categories.filter((category) => category.name === 'Codex 调用').length, 1)
})

test('Host source rules: live session events route Codex cwd and subagent sessions immediately', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({
    home,
    headers: {
      s1: { cwd: 'C:\\Users\\x\\.codex-visualizations\\run' },
      sub: { origin: 'subagent', parentSession: 's1' },
    },
  })
  t.after(() => harness.dispose())
  harness.emitSessionEvent('s1', { type: 'user/message', data: {} })
  harness.emitSessionEvent('sub', { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await new Promise((resolve) => setTimeout(resolve, 100))
  await waitUntil(async () => {
    try {
      const saved = JSON.parse(await readFile(join(home, 'session-categories', 'state.json'), 'utf8'))
      const codex = saved.categories.find((category) => category.name === 'Codex 调用')
      const agent = saved.categories.find((category) => category.name === 'Agent 调用')
      return Boolean(
        codex &&
          agent &&
          saved.sessionAssignments.s1 &&
          saved.sessionAssignments.s1.categoryId === codex.id &&
          saved.sessionAssignments.s1.source === 'rule' &&
          saved.sessionAssignments.sub &&
          saved.sessionAssignments.sub.categoryId === agent.id &&
          saved.sessionAssignments.sub.source === 'rule',
      )
    } catch {
      return false
    }
  })
  assert.equal(harness.llmCalls.length, 0, 'rule-matched sessions never enter the AI queue')
})

test('Host bridge: pins persist and can be removed without touching the category', async (t) => {
  const home = await makeHome(t)
  const harness = makeHarness({ home })
  t.after(() => harness.dispose())
  const created = await harness.request('POST', { action: 'createCategory', name: '手工分类' })
  const categoryId = created.body.state.categories[0].id
  await harness.request('POST', { action: 'assignSession', sessionId: 's1', categoryId })

  let response = await harness.request('POST', { action: 'pinSession', sessionId: 's1' })
  assert.equal(response.status, 200)
  assert.equal(typeof response.body.state.pins.s1, 'number')
  assert.equal(response.body.state.sessionAssignments.s1.categoryId, categoryId)
  const pinnedAt = response.body.state.pins.s1
  response = await harness.request('POST', { action: 'pinSession', sessionId: 's1' })
  assert.equal(response.body.state.pins.s1, pinnedAt, 'pinning twice is a no-op')

  const saved = JSON.parse(await readFile(join(home, 'session-categories', 'state.json'), 'utf8'))
  assert.equal(saved.pins.s1, pinnedAt)
  response = await harness.request('POST', { action: 'unpinSession', sessionId: 's1' })
  assert.equal(response.status, 200)
  assert.equal(response.body.state.pins.s1, undefined)
  assert.equal(response.body.state.sessionAssignments.s1.categoryId, categoryId)
  assert.equal(response.body.state.sessionAssignments.s1.source, 'manual')

  response = await harness.request('POST', { action: 'pinSession', sessionId: '' })
  assert.equal(response.status, 400)
  assert.equal(response.body.error.code, 'invalid_target')
})

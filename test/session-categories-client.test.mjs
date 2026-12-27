import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../session-categories/client.js', import.meta.url), 'utf8')
const icon = readFileSync(new URL('../session-categories/icon.svg', import.meta.url), 'utf8')
const manifest = JSON.parse(readFileSync(new URL('../session-categories/package.json', import.meta.url), 'utf8'))

function loadPlugin() {
  let definition = null
  const fakeWindow = {
    __ModuleLoader__: {
      load(input) {
        definition = input
      },
    },
  }
  new Function('window', source)(fakeWindow)
  assert.ok(definition, 'client registered with module loader')
  assert.equal(definition.id, '@local/dsh-session-categories')
  let dictionaries = null
  const slots = []
  const disposers = []
  const plugin = definition.factory((name) => {
    assert.equal(name, 'react')
    class Component {}
    return { createElement() {}, Component }
  })
  const ctx = {
    get(name) {
      if (name === 'uiWorkspace') return { openSession() {} }
      if (name === 'layout') return { selectPanel() {} }
      if (name === 'workspaces') return { create: async () => ({}) }
      return undefined
    },
    effect(factory) {
      const dispose = factory()
      disposers.push(dispose)
      return dispose
    },
    locale: {
      register(namespace, dicts) {
        assert.equal(namespace, 'sessionCategories')
        dictionaries = dicts
        return () => {}
      },
      bind(namespace) {
        assert.equal(namespace, 'sessionCategories')
        return (key) => dictionaries.zh[key] || key
      },
    },
    slots: {
      inject(owner, callback) {
        assert.ok(owner === 'main' || owner === 'sidebar.panellist' || owner === 'sidebar.workspaces')
        return callback()
      },
      register(metadata, render) {
        slots.push({ metadata, render })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)
  return { plugin, dictionaries, slots, disposers }
}

test('client factory registers localized main page, sidebar entry and category sidebar through slots only', () => {
  const { plugin, dictionaries, slots, disposers } = loadPlugin()
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'uiWorkspace', 'layout', 'sessions'], 'the official sessions service supplies list refresh')
  assert.ok(dictionaries.zh && dictionaries.en)
  assert.equal(dictionaries.zh['title'], '会话分类')
  assert.equal(dictionaries.en['title'], 'Session categories')
  assert.equal(dictionaries.zh['panel.label'], '会话分类')
  assert.equal(dictionaries.en['panel.label'], 'Categories')
  assert.equal(typeof disposers[0], 'function')
  assert.equal(disposers.length, 1)
  assert.equal(slots.length, 3)
  const main = slots.find((entry) => entry.metadata.name === 'main')
  assert.equal(main.metadata.key, 'session-categories')
  assert.equal(main.metadata.locale, 'sessionCategories')
  assert.equal(typeof main.render, 'function')
  const sidebar = slots.find((entry) => entry.metadata.name === 'sidebar.panellist')
  assert.equal(sidebar.metadata.id, 'session-categories')
  assert.equal(sidebar.metadata.order, 15)
  assert.equal(sidebar.metadata.label(), '会话分类')
  assert.equal(typeof sidebar.render, 'function')
  const workspaces = slots.find((entry) => entry.metadata.name === 'sidebar.workspaces')
  assert.ok(workspaces, 'registers the category sidebar')
  assert.equal(workspaces.metadata.priority, -1)
  assert.equal(workspaces.metadata.locale, 'sessionCategories')
  assert.equal(typeof workspaces.render, 'function')
})

test('bundle manifest accepts the running DSH 0.4 release line', () => {
  assert.equal(manifest.version, '2.6.0')
  assert.equal(manifest.engines.dsh, '^0.4.0-rc.1')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.exports['.'], './index.js')
  assert.equal(manifest.exports['./client'], './client.js')
})

test('zh and en dictionaries have identical keys and placeholder sets', () => {
  const { dictionaries } = loadPlugin()
  const zhKeys = Object.keys(dictionaries.zh).sort()
  const enKeys = Object.keys(dictionaries.en).sort()
  assert.deepEqual(zhKeys, enKeys)
  for (const key of zhKeys) {
    const zhValue = dictionaries.zh[key]
    const enValue = dictionaries.en[key]
    assert.equal(typeof zhValue, 'string', key + ' zh')
    assert.equal(typeof enValue, 'string', key + ' en')
    assert.ok(zhValue.trim().length > 0, key + ' zh nonempty')
    assert.ok(enValue.trim().length > 0, key + ' en nonempty')
    const placeholders = (value) => [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
    assert.deepEqual(placeholders(zhValue), placeholders(enValue), key + ' placeholders')
  }
})

test('every statically referenced client translation key exists in both locales', () => {
  const { dictionaries } = loadPlugin()
  const used = new Set()
  for (const match of source.matchAll(/\b(?:tr|t|translate)\('([^']+)'/g)) used.add(match[1])
  for (const key of ['categoryAdded', 'categoryRenamed', 'categoryDeleted']) used.add(key)
  assert.ok(used.has('title'))
  assert.ok(used.has('ui.tokens'))
  assert.equal(used.has('aiModeWorkspace'), false, 'the removed workspace-classification mode is not referenced by the UI')
  for (const key of used) {
    if (key.endsWith('.')) continue // dynamic 'errors.' + code lookup
    assert.ok(Object.prototype.hasOwnProperty.call(dictionaries.zh, key), 'missing zh key: ' + key)
    assert.ok(Object.prototype.hasOwnProperty.call(dictionaries.en, key), 'missing en key: ' + key)
  }
})

test('error codes emitted by the Host have localized client messages', () => {
  const { dictionaries } = loadPlugin()
  const codes = [
    'invalid_name',
    'duplicate_name',
    'too_many_categories',
    'category_not_found',
    'invalid_target',
    'invalid_request',
    'payload_too_large',
    'storage_error',
    'ai_unavailable',
    'ai_busy',
    'ai_empty',
    'ai_nothing_to_do',
    'ai_manual_protected',
    'ai_ai_protected',
    'ai_failed',
    'ai_empty_response',
    'ai_invalid_response',
    'ai_no_applicable',
    'network',
    'http',
    'unknown',
  ]
  for (const code of codes) {
    assert.equal(typeof dictionaries.zh['errors.' + code], 'string', 'zh error ' + code)
    assert.equal(typeof dictionaries.en['errors.' + code], 'string', 'en error ' + code)
  }
})

test('client chrome uses theme tokens and does not require Harness client packages', () => {
  assert.doesNotMatch(source, /require\(['"]@deepseek-ai\//)
  assert.doesNotMatch(source, /document\.body|document\.head|appendChild\(|insertAdjacentHTML/)
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  for (const token of [
    '--dsw-alias-bg-base',
    '--dsw-alias-bg-layer-1',
    '--dsw-alias-bg-layer-2',
    '--dsw-alias-border-l1',
    '--dsw-alias-border-l2',
    '--dsw-alias-label-primary',
    '--dsw-alias-label-secondary',
    '--dsw-alias-brand-primary',
    '--dsw-alias-state-success-primary',
    '--dsw-alias-state-warn-primary',
    '--dsw-alias-state-error-primary',
  ]) {
    assert.ok(source.includes(token), 'uses ' + token)
  }
  assert.match(source, /prefers-reduced-motion/)
})

test('bundle icon is original 36px self-contained SVG with no scripts, text or background tile', () => {
  assert.match(icon, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="36" height="36" viewBox="0 0 36 36"/)
  assert.doesNotMatch(icon, /<script|<style|<text|<image|<foreignObject|onload=|onclick=/i)
  assert.match(icon, /aria-label="Session categories"/)
  assert.ok(Buffer.byteLength(icon) < 256 * 1024)
  assert.ok(!/<rect[^>]*fill="/.test(icon.replace(/<rect[^>]*fill="url\(#scTag[A-Za-z]+\)"[^>]*\/>/g, '')), 'no extra background rectangles')
  const ids = [...icon.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1])
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.ok(icon.includes('url(#' + id + ')'), 'gradient reference ' + id)
})

test('category sidebar model groups conversations by topic, not by their workspace folder', () => {
  const { plugin } = loadPlugin()
  const model = plugin.__test.buildSidebarModel({
    workspaceItems: [
      { workspaceId: 'ws-a', title: 'Agent', path: 'D:\\Agent', sessionIds: ['s1', 's2', 'sub', 'blank', 'arch'] },
      { workspaceId: 'ws-b', title: 'elsewhere', path: 'D:\\elsewhere', sessionIds: ['s3'] },
    ],
    archivedIds: ['arch'],
    summaries: {
      s1: { displayTitle: '还没归类的会话', updatedAt: 50 },
      s2: { displayTitle: 'Codex 调用 DeepSeek Harness', updatedAt: 100, running: true },
      s3: { displayTitle: '继承工作区默认', updatedAt: 80 },
      sub: { displayTitle: '内部子代理', updatedAt: 200, origin: 'subagent' },
      blank: { displayTitle: '', updatedAt: 300, blank: true },
      arch: { displayTitle: '已归档', updatedAt: 400 },
      orphan: { displayTitle: '不属于任何工作区', updatedAt: 70 },
    },
    sessionIds: ['s1', 's2', 's3', 'sub', 'blank', 'arch', 'orphan'],
    state: {
      categories: [
        { id: 'c1', name: 'Codex 接入', createdAt: 1 },
        { id: 'c2', name: '插件开发', createdAt: 2 },
      ],
      sessionAssignments: {
        s2: { categoryId: 'c1', source: 'ai', updatedAt: 100, reason: 'Codex 调用 DSH' },
      },
      workspaceAssignments: {
        'ws-b': { categoryId: 'c2', source: 'manual', updatedAt: 80 },
      },
    },
  })

  assert.deepEqual(model.rows.map((row) => row.id).sort(), ['orphan', 's1', 's2', 's3', 'sub'])
  assert.equal(model.rows.find((row) => row.id === 's2').workspaceId, 'ws-a')
  assert.deepEqual(model.groups[0].rows.map((row) => row.id), ['s2'])
  assert.equal(model.groups[0].name, 'Codex 接入')
  assert.equal(model.groups[0].colorClass, 'scs-color-0')
  assert.deepEqual(model.groups.find((group) => group.id === 'c2').rows, [], 'legacy workspace defaults are no longer inherited')
  assert.equal(model.rows.find((row) => row.id === 's3').assignment, null)
  assert.equal(model.rows.find((row) => row.id === 's3').inherited, null)
  assert.deepEqual(model.unclassifiedRows.map((row) => row.id), ['sub', 's3', 'orphan', 's1'])
  assert.equal(model.groups[0].latest, 100)
  assert.equal(model.total, 5)
})

test('category sidebar builds a multi-level tree and keeps rule-grouped subagent sessions visible', () => {
  const { plugin } = loadPlugin()
  const model = plugin.__test.buildSidebarModel({
    workspaceItems: [{ workspaceId: 'ws-a', title: 'Agent', sessionIds: ['root-row', 'child-row', 'deep-row', 'sub-row'] }],
    archivedIds: [],
    summaries: {
      'root-row': { displayTitle: 'Codex 根层会话', updatedAt: 10 },
      'child-row': { displayTitle: 'Codex 验证会话', updatedAt: 100 },
      'deep-row': { displayTitle: 'Codex 三级会话', updatedAt: 120 },
      'sub-row': { displayTitle: '某个子代理会话', updatedAt: 80, origin: 'subagent' },
    },
    sessionIds: [],
    state: {
      categories: [
        { id: 'cat_codex', name: 'Codex 调用', createdAt: 1 },
        { id: 'cat_test', name: '验证测试', createdAt: 2, parentId: 'cat_codex' },
        { id: 'cat_deep', name: '截图验证', createdAt: 3, parentId: 'cat_test' },
        { id: 'cat_agent', name: 'Agent 调用', createdAt: 3 },
      ],
      sessionAssignments: {
        'root-row': { categoryId: 'cat_codex', source: 'rule', updatedAt: 10 },
        'child-row': { categoryId: 'cat_test', source: 'rule', updatedAt: 100 },
        'deep-row': { categoryId: 'cat_deep', source: 'rule', updatedAt: 120 },
        'sub-row': { categoryId: 'cat_agent', source: 'rule', updatedAt: 80 },
      },
      workspaceAssignments: {},
    },
  })
  assert.deepEqual(model.roots.map((group) => group.name), ['Codex 调用', 'Agent 调用'])
  const codex = model.roots[0]
  assert.equal(codex.depth, 0)
  assert.equal(codex.rows[0].id, 'root-row')
  assert.equal(codex.children.length, 1)
  assert.equal(codex.children[0].name, '验证测试')
  assert.equal(codex.children[0].depth, 1)
  assert.equal(codex.children[0].rows[0].id, 'child-row')
  assert.equal(codex.children[0].children.length, 1)
  assert.equal(codex.children[0].children[0].name, '截图验证')
  assert.equal(codex.children[0].children[0].depth, 2)
  assert.equal(codex.children[0].children[0].rows[0].id, 'deep-row')
  assert.equal(codex.children[0].totalCount, 2)
  assert.equal(codex.totalCount, 3)
  assert.equal(codex.latest, 120)
  assert.equal(model.roots[1].rows[0].id, 'sub-row')
  assert.equal(model.roots[1].totalCount, 1)
  assert.deepEqual(model.groups.map((group) => group.name), ['Codex 调用', '验证测试', '截图验证', 'Agent 调用'])
  assert.equal(model.unclassifiedRows.length, 0)
})

test('category sidebar keeps unclassified rows as a separate last group and shows relative time', () => {
  const { plugin } = loadPlugin()
  const model = plugin.__test.buildSidebarModel({
    workspaceItems: [],
    archivedIds: [],
    summaries: { x: { displayTitle: '待整理', updatedAt: 10 } },
    sessionIds: ['x'],
    state: { categories: [], sessionAssignments: {}, workspaceAssignments: {} },
  })
  assert.equal(model.groups.length, 0)
  assert.deepEqual(model.unclassifiedRows.map((row) => row.id), ['x'])
  const now = 1000000000
  const tr = (key, params) => key + ':' + String(params && params.n !== undefined ? params.n : '')
  assert.match(plugin.__test.relativeTime(now - 1000, tr, now), /^sidebar\.justNow:/)
  assert.match(plugin.__test.relativeTime(now - 5 * 60000, tr, now), /sidebar\.minutesAgo:5$/)
  assert.match(plugin.__test.relativeTime(now - 3 * 3600000, tr, now), /sidebar\.hoursAgo:3$/)
  assert.match(plugin.__test.relativeTime(now - 2 * 86400000, tr, now), /sidebar\.daysAgo:2$/)
  assert.equal(plugin.__test.relativeTime(0, tr, now), '')
})

test('pinned rows come first, recent rows show the newest unpinned five, and both keep category membership', () => {
  const { plugin } = loadPlugin()
  const summaries = {}
  for (let index = 1; index <= 7; index += 1) {
    summaries['s' + index] = { displayTitle: '会话 ' + index, updatedAt: index * 100 }
  }
  const model = plugin.__test.buildSidebarModel({
    workspaceItems: [{ workspaceId: 'ws', title: 'Agent', sessionIds: Object.keys(summaries) }],
    archivedIds: [],
    summaries,
    sessionIds: [],
    state: {
      categories: [
        { id: 'c1', name: '主题分类', createdAt: 1 },
      ],
      sessionAssignments: {
        s1: { categoryId: 'c1', source: 'ai', updatedAt: 100 },
        s5: { categoryId: 'c1', source: 'rule', updatedAt: 500 },
      },
      workspaceAssignments: {},
      pins: { s2: 900, s5: 1200 },
    },
  })
  assert.deepEqual(model.pinnedRows.map((row) => row.id), ['s2'], 'a rule-grouped pinned session stays out of the quick block')
  assert.deepEqual(model.recentRows.map((row) => row.id), ['s7', 's6', 's4', 's3', 's1'])
  assert.deepEqual(model.groups.find((group) => group.id === 'c1').rows.map((row) => row.id).sort(), ['s1', 's5'])
  assert.equal(model.groups.find((group) => group.id === 'c1').totalCount, 2)
  assert.equal(model.pins.s5, 1200)
  assert.equal(model.total, 7)
})

test('no category group is collapsed automatically, including large Agent-call groups', () => {
  const { plugin } = loadPlugin()
  const shouldCollapse = plugin.__test.shouldDefaultCollapse
  assert.equal(shouldCollapse({ id: 'agent', name: 'Agent 调用', parentId: null, totalCount: 16 }), false)
  assert.equal(shouldCollapse({ id: 'agent-small', name: 'Agent 调用', parentId: null, totalCount: 2 }), false)
  assert.equal(shouldCollapse({ id: 'codex', name: 'Codex 调用', parentId: null, totalCount: 4 }), false)
  assert.equal(shouldCollapse({ id: 'topic', name: '图片与媒体应用开发', parentId: null, totalCount: 12 }), false)
  assert.equal(shouldCollapse({ id: 'child', name: 'Agent 调用', parentId: 'root', totalCount: 16 }), false)
  assert.equal(shouldCollapse({ id: '__none__', name: '未分类', parentId: null, totalCount: 0 }), false, 'uncategorized work stays visible for manual filing')
})

test('rule-grouped agent-called sessions (Codex and subagent) are excluded from the quick-access rows', () => {
  const { plugin } = loadPlugin()
  const model = plugin.__test.buildSidebarModel({
    workspaceItems: [{ workspaceId: 'ws', title: 'Agent', sessionIds: ['normal', 'sub', 'side', 'codex'] }],
    archivedIds: [],
    summaries: {
      normal: { displayTitle: '普通会话', updatedAt: 100 },
      sub: { displayTitle: '子代理会话', updatedAt: 500, origin: 'subagent' },
      side: { displayTitle: '旁支会话', updatedAt: 300, origin: 'side' },
      codex: { displayTitle: '验证共享技能发现', updatedAt: 600 },
    },
    sessionIds: [],
    state: {
      categories: [
        { id: 'agent', name: 'Agent 调用', createdAt: 1 },
        { id: 'codex', name: 'Codex 调用', createdAt: 2 },
      ],
      sessionAssignments: {
        sub: { categoryId: 'agent', source: 'rule', updatedAt: 500 },
        codex: { categoryId: 'codex', source: 'rule', updatedAt: 600 },
      },
      workspaceAssignments: {},
      pins: { sub: 999, codex: 998 },
    },
  })
  assert.deepEqual(model.pinnedRows, [], 'agent-called sessions are not shown even if a stale pin exists')
  assert.deepEqual(model.recentRows.map((row) => row.id), ['side', 'normal'])
  assert.equal(model.groups.find((group) => group.id === 'agent').rows[0].id, 'sub')
  assert.equal(model.groups.find((group) => group.id === 'codex').rows[0].id, 'codex')
  assert.equal(model.total, 4)
})

test('hidden agent sessions do not consume recent quick-access slots and stay in their categories', () => {
  const { plugin } = loadPlugin()
  const summaries = {}
  const ids = []
  for (let index = 1; index <= 6; index += 1) {
    const id = 'normal' + index
    ids.push(id)
    summaries[id] = { displayTitle: '普通会话 ' + index, updatedAt: index * 100 }
  }
  ids.push('codex', 'sub')
  summaries.codex = { displayTitle: 'Codex 调用', updatedAt: 1000 }
  summaries.sub = { displayTitle: '已手动归类的子代理', updatedAt: 900, origin: 'subagent' }
  const model = plugin.__test.buildSidebarModel({
    workspaceItems: [{ workspaceId: 'ws', title: 'Agent', sessionIds: ids }],
    archivedIds: [],
    summaries,
    sessionIds: [],
    state: {
      categories: [
        { id: 'agent', name: 'Agent 调用', createdAt: 1 },
        { id: 'topic', name: '主题分类', createdAt: 2 },
      ],
      sessionAssignments: {
        codex: { categoryId: 'agent', source: 'rule', updatedAt: 1000 },
        sub: { categoryId: 'topic', source: 'manual', updatedAt: 900 },
      },
      workspaceAssignments: {},
      pins: { codex: 500 },
    },
  })
  assert.deepEqual(model.recentRows.map((row) => row.id), ['normal6', 'normal5', 'normal4', 'normal3', 'normal2'], 'hidden sessions do not take up recent slots')
  assert.deepEqual(model.pinnedRows, [], 'a stale pin on an agent-called session does not leak into quick access')
  assert.deepEqual(model.groups.find((group) => group.id === 'agent').rows.map((row) => row.id), ['codex'])
  assert.deepEqual(model.groups.find((group) => group.id === 'topic').rows.map((row) => row.id), ['sub'], 'manually filed subagents stay reachable in their category')
  assert.equal(model.groups.find((group) => group.id === 'topic').totalCount, 1)
  assert.equal(model.total, 8)
})

test('headless agent calls with no recorded preset leave quick access but remain in their categories', () => {
  const { plugin } = loadPlugin()
  const summaries = {}
  const ids = []
  for (let index = 1; index <= 4; index += 1) {
    const id = 'normal' + index
    ids.push(id)
    summaries[id] = {
      displayTitle: '桌面会话 ' + index,
      updatedAt: index * 100,
      projectionValues: { agentPreset: 'ptc', agentPresetSelectable: false },
    }
  }
  ids.push('headless', 'legacy')
  summaries.headless = {
    displayTitle: '手势复核',
    updatedAt: 1000,
    // dsh headless started by Codex: ordinary origin, no source rule,
    // and DSH projects the missing creation preset as an explicit null.
    projectionValues: { agentPreset: null, agentPresetSelectable: true },
  }
  summaries.legacy = { displayTitle: '没有投影的旧摘要', updatedAt: 50 }
  const model = plugin.__test.buildSidebarModel({
    workspaceItems: [{ workspaceId: 'ws', title: 'Agent', sessionIds: ids }],
    archivedIds: [],
    summaries,
    sessionIds: [],
    state: {
      categories: [{ id: 'video', name: '视频制作', createdAt: 1 }],
      sessionAssignments: { headless: { categoryId: 'video', source: 'manual', updatedAt: 1000 } },
      workspaceAssignments: {},
      pins: { headless: 900 },
    },
  })
  assert.deepEqual(model.pinnedRows, [], 'a pinned headless call is not shown in quick access')
  assert.deepEqual(
    model.recentRows.map((row) => row.id),
    ['normal4', 'normal3', 'normal2', 'normal1', 'legacy'],
    'headless calls take no recent slot, and a summary without projection data is not guessed away',
  )
  assert.deepEqual(model.groups.find((group) => group.id === 'video').rows.map((row) => row.id), ['headless'], 'manual filing does not hide the agent call from its category')
  assert.equal(model.unclassifiedRows.some((row) => row.id === 'legacy'), true)
  assert.equal(model.total, 6)
})

test('sessions known only through the summary map are not dropped for lacking workspace membership', () => {
  const { plugin } = loadPlugin()
  const model = plugin.__test.buildSidebarModel({
    workspaceItems: [],
    archivedIds: [],
    summaries: {
      normal: { displayTitle: '普通会话', updatedAt: 100 },
      catalogChild: { displayTitle: '目录中的子代理', updatedAt: 300, origin: 'subagent' },
    },
    sessionIds: [],
    state: { categories: [], sessionAssignments: {}, workspaceAssignments: {} },
  })
  assert.deepEqual(model.rows.map((row) => row.id), ['catalogChild', 'normal'])
  assert.deepEqual(model.recentRows.map((row) => row.id), ['normal'])
  assert.deepEqual(model.unclassifiedRows.map((row) => row.id), ['catalogChild', 'normal'], 'subagent rows stay reachable in the unclassified section')
  assert.equal(model.total, 2)
})

test('sidebar requests the Host-authoritative Session list refresh for out-of-process agents', () => {
  assert.match(source, /inject: \[[^\]]*'sessions'[^\]]*\]/)
  assert.match(source, /const sessions = ctx\.get\('sessions'\)/)
  assert.match(source, /scSessions: sessions/)
  assert.match(source, /const service = props\.scSessions/)
  assert.match(source, /Promise\.resolve\(service\.refresh\(\)\)/)
  assert.match(source, /SESSION_REFRESH_MS = 5000/)
  assert.match(source, /typeof service\.refreshProjections !== 'function'/) 
  assert.match(source, /Promise\.resolve\(service\.refreshProjections\(id\)\)/, 'unopened headless sessions get their projection hints hydrated')
  assert.match(source, /}, \[summaries, props\.scSessions\]\)/, 'hydration runs again when a refreshed summary changes')
  assert.doesNotMatch(source, /visibilityState/, 'hidden/occluded Electron windows must still refresh and load')
  const refreshEffect = source.slice(source.indexOf('const service = props.scSessions'), source.indexOf('if (!pickerRowId) return undefined'))
  assert.match(refreshEffect, /setTimeout\(refreshSessions, 0\)/, 'category loading gets the first turn')
  assert.match(refreshEffect, /clearTimeout\(initial\)/)
  assert.match(refreshEffect, /\.catch\(\(\) => \{\}\)/, 'a rejected refresh does not block the next poll')
  const apiEffect = source.slice(source.indexOf('const tick = () => {'), source.indexOf('const timer = setInterval(tick, 2500)'))
  assert.doesNotMatch(apiEffect, /refresh\(/, 'category loading is independent from Session-list refresh')
})

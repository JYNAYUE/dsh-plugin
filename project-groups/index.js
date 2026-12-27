/**
 * Host half of the project-groups bundle.
 *
 * Classifies every conversation by the project it works on. The default
 * workspace root is treated as the project container: each immediate
 * subdirectory is a project. For every persisted session this half reads the
 * committed log and votes on project names from absolute paths that appear in
 * user messages and tool calls (`D:\Agent\blog\...`), so a session started in
 * the root still lands under the project it actually touched.
 *
 * Results are published to `<root>/.dsh-project-groups/index.json`, which the
 * Client half reads. `/project` corrects a classification by hand.
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve as resolvePath } from 'node:path'

const DATA_DIR = '.dsh-project-groups'
const INDEX_FILE = 'index.json'
const OVERRIDES_FILE = 'overrides.json'
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', '.git', '.dsh-plugins', DATA_DIR])
const EVENT_WEIGHTS = { 'user/message': 3, 'tool/call': 2, 'assistant/message': 1 }
const MIN_SCORE = 2
const MAX_SESSIONS = 1000

function norm(value) {
  return String(value || '')
    .replace(/\//g, '\\')
    .replace(/\\+$/, '')
    .toLowerCase()
}

function trimPath(value) {
  return String(value || '').replace(/[\\/]+$/, '')
}

function isUnder(parent, child) {
  const a = norm(parent)
  const b = norm(child)
  if (!a || !b || a === b) return false
  return b.indexOf(a + '\\') === 0
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function collectStrings(value, out, depth) {
  if (out.length >= 4000 || depth > 6) return
  if (typeof value === 'string') {
    if (value.length > 0) out.push(value.length > 20000 ? value.slice(0, 20000) : value)
    return
  }
  if (value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out, depth + 1)
    return
  }
  for (const key of Object.keys(value)) collectStrings(value[key], out, depth + 1)
}

export function apply(ctx) {
  let root = ''
  let dataDir = ''
  let indexPath = ''
  let overridesPath = ''
  let pathPattern = null

  /**
   * The project container is the workspace that contains the other workspaces —
   * not the process default directory, which is the profile directory.
   */
  function resolveRoot() {
    const registry = ctx.get('workspaceRegistry')
    let paths = []
    try {
      if (registry && typeof registry.list === 'function') {
        paths = (registry.list() || [])
          .map((workspace) => workspace && (workspace.path || (workspace.directory && workspace.directory.path)))
          .filter(Boolean)
          .map(trimPath)
      }
    } catch (error) {
      warn('workspace registry unavailable:', error)
      paths = []
    }
    if (paths.length > 0) {
      const ancestors = paths.filter((candidate) => paths.some((other) => isUnder(candidate, other)))
      const pool = ancestors.length > 0 ? ancestors : paths
      return resolvePath(pool.slice().sort((a, b) => a.length - b.length)[0])
    }
    const workingDirectory = ctx.get('workingDirectory')
    return resolvePath((workingDirectory && workingDirectory.defaultDirectory) || process.cwd())
  }

  function refreshRoot() {
    const next = resolveRoot()
    if (next === root && pathPattern !== null) return
    root = next
    dataDir = join(root, DATA_DIR)
    indexPath = join(dataDir, INDEX_FILE)
    overridesPath = join(dataDir, OVERRIDES_FILE)
    pathPattern = new RegExp(escapeRegExp(root) + '[\\\\/]+([^\\\\/"\\s<>|]+)', 'gi')
  }

  let projects = []
  let projectsByLower = new Map()
  let byDepthDesc = []
  let deepPatterns = []
  let overrides = {}
  let state = new Map()
  let writeTimer = null
  let publishing = false

  const warn = (message, error) => {
    const detail = error && error.message ? ' ' + error.message : error === undefined ? '' : ' ' + String(error)
    try {
      if (ctx.logger && typeof ctx.logger.warn === 'function') ctx.logger.warn('[project-groups] ' + message + detail)
      else console.warn('[project-groups] ' + message + detail)
    } catch {}
  }

  refreshRoot()

  // ---------------------------------------------------------------- projects

  function canonical(name) {
    if (!name) return null
    return projectsByLower.get(String(name).toLowerCase()) || String(name)
  }

  function projectFromPath(path) {
    return projectForPath(path)
  }

  async function scanProjects() {
    const registry = ctx.get('workspaceRegistry')
    let workspaces = []
    try {
      if (registry && typeof registry.list === 'function') workspaces = registry.list() || []
    } catch (error) {
      warn('workspace registry unavailable:', error)
      workspaces = []
    }
    const byPath = new Map()
    for (const workspace of workspaces) {
      const path = workspace && (workspace.path || (workspace.directory && workspace.directory.path))
      if (path) byPath.set(norm(path), workspace)
    }
    let entries = []
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch (error) {
      warn('cannot scan ' + root + ':', error)
      return []
    }
    const list = []
    const seen = new Set()
    const push = (item) => {
      const key = norm(item.path)
      if (!key || seen.has(key)) return
      seen.add(key)
      list.push(item)
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const name = entry.name
      if (!name || name.charAt(0) === '.' || SKIP_DIRS.has(name)) continue
      const path = join(root, name)
      const workspace = byPath.get(norm(path))
      push({
        name,
        path,
        registered: Boolean(workspace),
        workspaceId: (workspace && (workspace.id || workspace.workspaceId)) || null,
        title: (workspace && workspace.title) || name,
        depth: 1,
      })
    }
    // A registered workspace nested deeper than one level is a project of its own.
    for (const workspace of workspaces) {
      const path = trimPath(workspace && (workspace.path || (workspace.directory && workspace.directory.path)))
      if (!path || !isUnder(root, path)) continue
      const relative = path.slice(trimPath(root).length + 1)
      const segments = relative.split(/[\\/]+/).filter(Boolean)
      if (segments.length < 2) continue
      const name = String((workspace.title || segments[segments.length - 1] || path)).trim()
      push({
        name,
        path,
        registered: true,
        workspaceId: workspace.id || workspace.workspaceId || null,
        title: workspace.title || name,
        depth: segments.length,
      })
    }
    list.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
    projectsByLower = new Map()
    for (const project of list) {
      const key = project.name.toLowerCase()
      if (!projectsByLower.has(key)) projectsByLower.set(key, project.name)
    }
    byDepthDesc = list.slice().sort((a, b) => norm(b.path).length - norm(a.path).length)
    deepPatterns = byDepthDesc
      .filter((project) => project.depth > 1)
      .map((project) => ({ name: project.name, re: new RegExp(escapeRegExp(project.path) + '[\\\\/]', 'gi') }))
    return list
  }

  // ----------------------------------------------------------- classification

  function projectForPath(pathValue) {
    if (!pathValue) return null
    const candidate = norm(pathValue)
    const base = norm(root)
    if (!candidate || candidate === base) return null
    if (candidate.indexOf(base + '\\') !== 0) return null
    for (const project of byDepthDesc) {
      const projectPath = norm(project.path)
      if (candidate === projectPath || candidate.indexOf(projectPath + '\\') === 0) return project.name
    }
    const segment = candidate.slice(base.length + 1).split('\\')[0]
    return projectsByLower.get(segment) || null
  }

  function foldEvent(votes, event) {
    if (!event || !event.data) return
    const weight = EVENT_WEIGHTS[event.type]
    if (!weight) return
    const strings = []
    collectStrings(event.data, strings, 0)
    for (const text of strings) {
      for (const deep of deepPatterns) {
        deep.re.lastIndex = 0
        while (deep.re.exec(text) !== null) {
          const key = deep.name.toLowerCase()
          votes.set(key, (votes.get(key) || 0) + weight * 3)
        }
      }
      pathPattern.lastIndex = 0
      let match
      while ((match = pathPattern.exec(text)) !== null) {
        const segment = match[1].toLowerCase()
        if (!projectsByLower.has(segment)) continue
        votes.set(segment, (votes.get(segment) || 0) + weight)
      }
    }
  }

  function finalize(entry) {
    const votes = entry._votes || new Map()
    const sorted = Array.from(votes.entries()).sort((a, b) => b[1] - a[1])
    const score = sorted.length > 0 ? sorted[0][1] : 0
    const automatic = score >= MIN_SCORE ? canonical(sorted[0][0]) : null
    const override = overrides[entry.id]
    const top = {}
    for (const [name, value] of sorted.slice(0, 3)) {
      const name2 = canonical(name)
      if (name2) top[name2] = value
    }
    const fromCwd = projectForPath(entry.cwd)
    return {
      project: override ? canonical(override) || override : fromCwd || automatic || null,
      score: override ? score : fromCwd ? Math.max(score, 1000) : score,
      source: override ? 'override' : fromCwd ? 'cwd' : 'auto',
      cwd: entry.cwd || null,
      updatedAt: entry.updatedAt || 0,
      votes: top,
      _votes: votes,
    }
  }

  function entryFor(id, events, header) {
    const votes = new Map()
    let updatedAt = (header && header.createdAt) || 0
    for (const event of events) {
      foldEvent(votes, event)
      if (event && typeof event.time === 'number' && event.time > updatedAt) updatedAt = event.time
    }
    return finalize({ id, cwd: header && header.cwd, updatedAt, _votes: votes })
  }

  async function scanSessions() {
    const query = ctx.get('sessionQuery')
    if (!query) {
      warn('session query service is unavailable; no session will be classified')
      return
    }
    let records = []
    try {
      records = await query.listSessions()
    } catch (error) {
      warn('cannot list sessions:', error)
      return
    }
    let count = 0
    for (const record of records) {
      const header = (record && record.header) || {}
      const id = header.id
      if (!id || header.origin === 'subagent') continue
      if (count >= MAX_SESSIONS) break
      count += 1
      try {
        const snapshot = await query.readSession(id)
        const events = (snapshot && snapshot.events) || []
        const sessionHeader = (snapshot && snapshot.session) || header
        state.set(id, entryFor(id, events, sessionHeader))
      } catch (error) {
        warn('cannot read session ' + id + ':', error)
      }
    }
  }

  // -------------------------------------------------------------- publishing

  async function publish(options) {
    if (publishing) return
    publishing = true
    try {
      refreshRoot()
      if (!options || options.rescanProjects) projects = await scanProjects()
      const sessions = {}
      for (const [id, entry] of state) {
        sessions[id] = {
          project: entry.project || null,
          score: entry.score || 0,
          source: entry.source || 'auto',
          cwd: entry.cwd || null,
          updatedAt: entry.updatedAt || 0,
          votes: entry.votes || {},
        }
      }
      const classified = Object.values(sessions).filter((row) => row.project).length
      const payload = {
        version: 1,
        generatedAt: new Date().toISOString(),
        root,
        projects,
        sessions,
        overrides,
        counts: { sessions: Object.keys(sessions).length, classified },
      }
      await mkdir(dataDir, { recursive: true })
      await writeFile(indexPath, JSON.stringify(payload, null, 2), 'utf8')
      await writeFile(overridesPath, JSON.stringify(overrides, null, 2), 'utf8')
    } catch (error) {
      warn('cannot publish the project index:', error)
    } finally {
      publishing = false
    }
  }

  function schedulePublish(delay) {
    if (writeTimer !== null) return
    writeTimer = setTimeout(() => {
      writeTimer = null
      void publish()
    }, typeof delay === 'number' ? delay : 3000)
    if (writeTimer && typeof writeTimer.unref === 'function') writeTimer.unref()
  }

  async function loadOverrides() {
    try {
      const raw = await readFile(overridesPath, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        overrides = {}
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === 'string' && value.trim()) overrides[key] = value.trim()
        }
      }
    } catch {
      overrides = {}
    }
  }

  // --------------------------------------------------------------- lifecycle

  ctx.effect(() => {
    void (async () => {
      try {
        refreshRoot()
        await loadOverrides()
        projects = await scanProjects()
        await scanSessions()
        for (const [id, entry] of Array.from(state)) {
          if (overrides[id]) state.set(id, finalize(entry))
        }
        await publish()
      } catch (error) {
        warn('initial scan failed:', error)
      }
    })()
    return () => {
      if (writeTimer !== null) {
        clearTimeout(writeTimer)
        writeTimer = null
      }
    }
  })

  ctx.effect(() =>
    ctx.on('session/event', (session, event) => {
      try {
        if (!session || !session.id || !event) return
        const header = session.header || {}
        if (header.origin === 'subagent') return
        const existing = state.get(session.id)
        const entry = existing || {
          id: session.id,
          project: null,
          score: 0,
          source: 'auto',
          cwd: header.cwd || null,
          updatedAt: 0,
          votes: {},
          _votes: new Map(),
        }
        if (!entry._votes) entry._votes = new Map()
        foldEvent(entry._votes, event)
        if (typeof event.time === 'number' && event.time > (entry.updatedAt || 0)) entry.updatedAt = event.time
        state.set(session.id, finalize(entry))
        schedulePublish()
      } catch (error) {
        warn('live classification failed:', error)
      }
    })
  )

  // ----------------------------------------------------------------- command

  const commands = ctx.get('commands')
  if (commands && typeof commands.register === 'function') {
    ctx.effect(() =>
      commands.register({
        name: 'project',
        description: 'Show or set the project this conversation belongs to.',
        input: { hint: 'project name, or off' },
        handler: async (invocation) => {
          const agent = invocation && invocation.agent
          const sessionId = agent && agent.session && agent.session.id
          const input = String((invocation && invocation.rawInput) || '').trim()
          if (!projects.length) projects = await scanProjects()
          if (!sessionId) return { kind: 'error', text: 'This command needs a conversation.' }
          if (!input) {
            const entry = state.get(sessionId)
            const current = entry && entry.project
            const names = projects.map((project) => project.name)
            return {
              kind: 'success',
              text:
                (current ? 'This conversation is classified as project "' + current + '".' : 'This conversation has no project yet.') +
                '\nAvailable projects: ' +
                (names.length ? names.join(', ') : '(none)') +
                '\nUse /project <name> to set it, or /project off to clear it.',
            }
          }
          if (input === 'off' || input === '-') {
            delete overrides[sessionId]
            const entry = state.get(sessionId)
            if (entry) state.set(sessionId, finalize(entry))
            await publish({ rescanProjects: true })
            return { kind: 'success', text: 'Cleared the project classification of this conversation.' }
          }
          const target = canonical(input)
          if (!target || !projectsByLower.has(String(input).toLowerCase())) {
            return {
              kind: 'error',
              text: 'Unknown project "' + input + '". Available: ' + (projects.map((project) => project.name).join(', ') || '(none)'),
            }
          }
          overrides[sessionId] = target
          const entry = state.get(sessionId) || { id: sessionId, cwd: null, updatedAt: Date.now(), _votes: new Map() }
          state.set(sessionId, finalize(entry))
          await publish({ rescanProjects: true })
          return { kind: 'success', text: 'This conversation now belongs to project "' + target + '".' }
        },
      })
    )
  }
}

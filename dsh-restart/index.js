/**
 * Host half of the `@local/dsh-restart` bundle.
 *
 * Exposes one same-origin route that the Client button POSTs to. The Host never
 * stops itself: it resolves the running Desktop executable, then starts a
 * detached Windows PowerShell helper (`restart.ps1`) and answers the request
 * before anything is torn down. The helper waits briefly, stops every process
 * that belongs to this installation (the Electron shell and the Node-mode Host
 * child), waits until they are gone, and starts the executable again.
 *
 * Facts this relies on (confirmed against the installed Desktop shell):
 * - The Desktop Host runs as an Electron Node-mode child (`ELECTRON_RUN_AS_NODE`)
 *   of the shell, so `process.execPath` is the Desktop executable itself.
 * - The Desktop window is frameless with `titleBarOverlay` on Windows; the
 *   native minimize/maximize/close buttons live in a 40px band the Client half
 *   positions against.
 * - A child spawned here with `child_process.spawn(..., { windowsHide: true,
 *   stdio: 'ignore' })` is not owned by the shell or by any sandboxing job, so it
 *   survives the process tree it is about to stop. Do not add `detached: true`:
 *   on this Electron build it makes Windows PowerShell exit before running the
 *   script.
 *
 * Everything degrades to an explicit error payload instead of throwing.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url))
const HELPER_SCRIPT = join(PACKAGE_DIR, 'restart.ps1')
const LOG_PATH = join(PACKAGE_DIR, 'restart.log')
const ROUTE = '/dsh-restart/restart'
const LOG_PREFIX = '[dsh-restart] '
const DEFAULT_DELAY_MS = 1400
const MAX_DELAY_MS = 60000
const RETRY_GUARD_MS = 15000
const SYSTEM_ROOT = process.env.SystemRoot ?? process.env.WINDIR ?? 'C:\\Windows'
const WINDOWS_POWERSHELL = join(
  SYSTEM_ROOT,
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
)

export function apply(ctx, config) {
  const settings = normalizeSettings(config)
  const warn = createWarner(ctx)

  if (process.platform !== 'win32') {
    warn('automatic restart is implemented for Windows only; plugin is inactive')
    return
  }
  if (!existsSync(HELPER_SCRIPT)) {
    warn('restart.ps1 is missing next to index.js; plugin is inactive')
    return
  }

  const powershell = existsSync(WINDOWS_POWERSHELL) ? WINDOWS_POWERSHELL : 'powershell.exe'
  const children = new Set()
  let lastRequestAt = 0

  try {
    log(
      `activated pid=${String(process.pid)} ppid=${String(process.ppid)} exec=${process.execPath}` +
        ` app=${describeTarget(resolveTarget())}`,
    )
  } catch {
    /* diagnostics must never block activation */
  }

  const register = (webCtx) => {
    const server = webCtx && webCtx.webServer
    if (!server || typeof server.register !== 'function') {
      warn('webServer is unavailable; the restart route was not registered')
      return
    }
    try {
      webCtx.effect(
        () =>
          server.register({
            kind: 'exact',
            path: ROUTE,
            handler: restartRoute,
          }),
        'dsh-restart: restart route',
      )
    } catch (error) {
      warn('could not register the restart route', error)
    }
  }

  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], register)
    } catch (error) {
      warn('could not inject webServer for the restart route', error)
    }
  } else {
    register(ctx)
  }

  /** Answer every request with JSON and never let a rejection escape. */
  function sendJson(res, status, value) {
    if (res.writableEnded) return
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify(value))
  }

  function restartRoute(req, res) {
    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }
      // Same-origin callers only; the header keeps a stray link or image from
      // triggering a restart by accident.
      if (req.headers['x-dsh-restart'] !== '1') {
        sendJson(res, 400, { ok: false, error: 'missing-request-header' })
        return
      }
      // A short debounce absorbs a double click. A broader window would turn a
      // failed attempt into a dead button for the rest of the Host's life.
      if (Date.now() - lastRequestAt < RETRY_GUARD_MS) {
        sendJson(res, 200, { ok: true, already: true })
        return
      }

      const target = resolveTarget()
      if (target === undefined) {
        log('restart refused: could not resolve the Desktop executable')
        sendJson(res, 503, {
          ok: false,
          error: 'could-not-resolve-app',
          message: 'Could not locate the DeepSeek Harness executable; restart it by hand.',
        })
        return
      }

      lastRequestAt = Date.now()
      log(`restart requested: app=${target.exe} install=${target.installDir}`)
      // The helper sleeps for `delayMs` before touching any process, so the
      // response below still reaches the page. Starting it first means a spawn
      // failure is reported instead of leaving the page on "restarting…".
      if (!startHelper(target)) {
        lastRequestAt = 0
        sendJson(res, 500, { ok: false, error: 'helper-spawn-failed' })
        return
      }
      sendJson(res, 200, { ok: true, app: basename(target.exe) })
    } catch (error) {
      warn('restart request failed', error)
      sendJson(res, 500, { ok: false, error: 'internal-error' })
    }
  }

  function startHelper(target) {
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-File',
      HELPER_SCRIPT,
      '-AppPath',
      target.exe,
      '-InstallDir',
      target.installDir,
      '-LogPath',
      LOG_PATH,
      '-DelayMs',
      String(settings.delayMs),
      '-HostPid',
      String(process.pid),
    ]
    try {
      // `detached: true` was probed against this Windows build and makes
      // Windows PowerShell exit without running the script (DETACHED_PROCESS
      // leaves it without a usable console). A plain hidden child survives the
      // Host by itself: Windows does not terminate children when their parent
      // exits, and the helper owns no console or job handle here.
      const child = spawn(powershell, args, {
        cwd: PACKAGE_DIR,
        windowsHide: true,
        stdio: 'ignore',
      })
      children.add(child)
      child.once('error', (error) => {
        children.delete(child)
        warn('could not start the restart helper', error)
      })
      child.once('close', () => children.delete(child))
      child.unref()
      log(`helper started: pid=${String(child.pid ?? 0)}`)
      return true
    } catch (error) {
      warn('could not start the restart helper', error)
      return false
    }
  }

  ctx.effect(() => {
    return () => {
      for (const child of children) {
        try {
          child.kill()
        } catch {
          /* already gone */
        }
      }
      children.clear()
    }
  }, 'dsh-restart: lifecycle')
}

/** Validate the row config without adding a schema dependency. */
function normalizeSettings(config) {
  const source =
    config !== null && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const requested = source.delayMs
  const delayMs =
    Number.isSafeInteger(requested) && requested >= 0 && requested <= MAX_DELAY_MS
      ? requested
      : DEFAULT_DELAY_MS
  return Object.freeze({ delayMs })
}

/**
 * Resolve the Desktop executable and its installation directory.
 *
 * The Host runs in Electron's Node mode, so `process.execPath` is already the
 * Desktop executable. `DSH_NODE_EXECUTABLE` and `DSH_INSTALL_DIR` are checked as
 * fallbacks so the resolution also works from a plain Node or a test harness.
 */
function resolveTarget() {
  const candidates = []
  const addCandidate = (value) => {
    if (typeof value === 'string' && value.trim() !== '' && !candidates.includes(value)) {
      candidates.push(value)
    }
  }
  addCandidate(process.env.DSH_NODE_EXECUTABLE)
  addCandidate(process.execPath)

  const seen = new Set()
  for (const candidate of candidates) {
    if (!/\.exe$/iu.test(candidate)) continue
    if (!existsSync(candidate)) continue
    const installDir = installRootOf(candidate)
    if (installDir === undefined || seen.has(installDir)) continue
    seen.add(installDir)
    const exe = pickExecutable(installDir, candidate)
    if (exe !== undefined) return { exe, installDir }
  }

  const installDirHint = typeof process.env.DSH_INSTALL_DIR === 'string'
    ? installRootOf(process.env.DSH_INSTALL_DIR)
    : undefined
  if (installDirHint !== undefined) {
    const exe = pickExecutable(installDirHint)
    if (exe !== undefined) return { exe, installDir: installDirHint }
  }
  return undefined
}

/** Walk up from a file or directory until a directory contains resources/app.asar. */
function installRootOf(startPath) {
  if (typeof startPath !== 'string' || startPath.trim() === '') return undefined
  let dir
  try {
    dir = isAbsolute(startPath) ? startPath : resolve(startPath)
  } catch {
    return undefined
  }
  // A file path starts from its own directory; a directory is used as-is.
  if (!isDirectory(dir)) dir = dirname(dir)
  for (let depth = 0; depth < 8; depth += 1) {
    try {
      if (existsSync(join(dir, 'resources', 'app.asar'))) return dir
    } catch {
      /* unreadable candidate */
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

function isDirectory(path) {
  try {
    return readdirSync(path) !== undefined
  } catch {
    return false
  }
}

/** Prefer the given executable, then the single non-uninstaller .exe in the root. */
function pickExecutable(installDir, preferred) {
  if (preferred !== undefined && dirname(preferred) === installDir && existsSync(preferred)) {
    return preferred
  }
  let entries
  try {
    entries = readdirSync(installDir)
  } catch {
    return undefined
  }
  const executables = entries.filter(
    (name) => /\.exe$/iu.test(name) && !/^uninstall/iu.test(name),
  )
  const deepseek = executables.find((name) => /deepseek/iu.test(name))
  const chosen = deepseek ?? (executables.length === 1 ? executables[0] : undefined)
  return chosen === undefined ? undefined : join(installDir, chosen)
}

function describeTarget(target) {
  return target === undefined ? 'unresolved' : target.exe
}

function log(line) {
  try {
    appendFileSync(LOG_PATH, `[${new Date().toISOString()}] ${line}\n`, 'utf8')
  } catch {
    /* a read-only plugin directory must not break the feature */
  }
}

/** Prefer the Harness logger; fall back to the process console outside it. */
function createWarner(ctx) {
  const logger = ctx !== null && typeof ctx === 'object' ? ctx.logger : undefined
  return (message, detail) => {
    const suffix = detail === undefined ? '' : ` ${describeError(detail)}`
    const line = LOG_PREFIX + message + suffix
    try {
      if (logger !== undefined && typeof logger.warn === 'function') {
        logger.warn(line)
        return
      }
    } catch {
      /* logging must never break the plugin */
    }
    try {
      console.warn(line)
    } catch {
      /* logging must never break the plugin */
    }
  }
}

function describeError(value) {
  if (value instanceof Error) return value.stack ?? value.message
  return String(value)
}

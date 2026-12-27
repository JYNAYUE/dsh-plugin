/**
 * Let "auto" (the experimental Auto review preset) be chosen as the default
 * permission for subsequently created sessions.
 *
 * The shipped permission service resolves the new-session default without
 * consulting its Auto registration. This bundle wraps that one resolution
 * point when it is present, remembers Auto as a preference beside the plugin,
 * and exposes a small same-origin bridge used by its settings row.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

export const inject = ['permissionPresets']

const ROUTE = '/auto-default-permission'
const AUTO = 'auto'
const ORIGINAL_DEFAULT_SETTINGS = Symbol.for('dsh.auto-default-permission.original-default-settings')
const ACTIVE_WRAPPER = Symbol.for('dsh.auto-default-permission.active-wrapper')

function defaultStateFile() {
  const home = process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
  return join(home, 'plugin-data', 'auto-default-permission.json')
}

function readPreferredAuto(file) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))
    return value && value.defaultPreset === AUTO
  } catch {
    return false
  }
}

function persistPreferredAuto(file, enabled) {
  if (enabled) {
    mkdirSync(dirname(file), { recursive: true })
    const temporary = file + '.tmp'
    writeFileSync(temporary, JSON.stringify({ defaultPreset: AUTO }, null, 2) + '\n', 'utf8')
    renameSync(temporary, file)
    return
  }
  try {
    unlinkSync(file)
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error
  }
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error)
}

function sendJson(res, status, value) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(value))
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > 4096) {
        reject(new Error('request body is too large'))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => {
      if (size > 4096) return
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('request body must be valid JSON'))
      }
    })
    req.on('error', reject)
  })
}

export function apply(ctx, config = {}) {
  const service = ctx.permissionPresets ?? (typeof ctx.get === 'function' ? ctx.get('permissionPresets') : undefined)
  if (!service || typeof service.catalog !== 'function' || typeof service.defaultSettings !== 'function') {
    throw new Error('auto-default-permission: permissionPresets service is missing its default resolver')
  }

  const stateFile = config && typeof config.stateFile === 'string' && config.stateFile
    ? config.stateFile
    : defaultStateFile()
  let preferredAuto = readPreferredAuto(stateFile)

  // Keep the constructor's arrow function as the one source of truth so a
  // reloaded bundle never nests wrappers around wrappers.
  // Prefer the raw own value: a Cordis service proxy may return a freshly
  // bound function from property access, while its property descriptor still
  // exposes the constructor's original arrow function.
  const resolver = Object.getOwnPropertyDescriptor(service, 'defaultSettings')
  const originalDefaultSettings = (resolver && typeof resolver.value === 'function')
    ? resolver.value
    : (service[ORIGINAL_DEFAULT_SETTINGS] ?? service.defaultSettings)
  if (service[ORIGINAL_DEFAULT_SETTINGS] === undefined) {
    service[ORIGINAL_DEFAULT_SETTINGS] = originalDefaultSettings
  }

  const defaultSettings = function autoDefaultSettings() {
    if (preferredAuto && service.names.includes(AUTO)) return { defaultPreset: AUTO }
    return originalDefaultSettings.call(service)
  }
  const instanceId = String(Date.now()) + ':' + Math.random().toString(36).slice(2)
  service.defaultSettings = defaultSettings
  service[ACTIVE_WRAPPER] = instanceId

  // Reading a Cordis-managed service may hand back a method-bound proxy on every
  // property access, so reference identity is not a reliable installation
  // check. A successful strict-mode assignment above is the installation fact.
  const isPatched = () => service[ACTIVE_WRAPPER] === instanceId
  const autoAvailable = () => service.names.includes(AUTO)

  function snapshot() {
    const catalog = service.catalog()
    const value = {
      currentValue: catalog.defaultPreset,
      options: catalog.options,
      autoAvailable: autoAvailable(),
      preferredAuto,
      ready: isPatched(),
    }
    return value
  }

  async function selectPreset(preset) {
    if (preset === AUTO) {
      if (!autoAvailable()) throw new Error('自动审查当前不可用（Auto review integration is not active）')
      if (!isPatched()) throw new Error('默认权限扩展尚未生效，请重启 DeepSeek Harness')
      if (!preferredAuto) {
        const alreadyAuto = (() => {
          try { return originalDefaultSettings.call(service).defaultPreset === AUTO } catch { return false }
        })()
        if (!alreadyAuto) persistPreferredAuto(stateFile, true)
      }
      preferredAuto = true
      return snapshot()
    }
    if (!service.names.includes(preset)) throw new Error('未知的权限预设：' + preset)

    const previous = preferredAuto
    let mutated = false
    // Drop the in-memory Auto override before validating/writing the ordinary
    // preset, so the settings mirror sees the real configured default again.
    preferredAuto = false
    try {
      const settings = typeof ctx.get === 'function' ? ctx.get('settings') : ctx.settings
      if (!settings || typeof settings.mutate !== 'function') {
        throw new Error('设置服务当前不可用（settings service is not active）')
      }
      await settings.mutate('permission', [{ op: 'set', path: ['defaultPreset'], value: preset }])
      mutated = true
      persistPreferredAuto(stateFile, false)
      return snapshot()
    } catch (error) {
      if (!mutated) preferredAuto = previous
      throw error
    }
  }

  async function handleRoute(req, res) {
    try {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const body = snapshot()
        if (req.method === 'HEAD') {
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end()
        } else {
          sendJson(res, 200, body)
        }
        return
      }
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('Allow', 'GET, HEAD, POST')
        res.end()
        return
      }
      let body
      try { body = await readJsonBody(req) } catch (error) {
        sendJson(res, 400, { error: errorText(error) })
        return
      }
      if (!body || typeof body.preset !== 'string' || body.preset.length === 0 || body.preset.length > 100) {
        sendJson(res, 400, { error: 'preset must be a non-empty string' })
        return
      }
      sendJson(res, 200, await selectPreset(body.preset))
    } catch (error) {
      sendJson(res, 400, { error: errorText(error) })
    }
  }

  function installRoute(webCtx) {
    try {
      const server = webCtx && webCtx.webServer
      if (!server || typeof server.register !== 'function') return
      const effect = typeof webCtx.effect === 'function' ? webCtx.effect.bind(webCtx) : null
      const register = () => server.register({ kind: 'exact', path: ROUTE, handler: (req, res) => handleRoute(req, res) })
      const dispose = effect ? effect(register, 'auto-default-permission: local settings bridge') : register()
      void dispose
    } catch (error) {
      console.error('[auto-default-permission] could not register settings bridge:', errorText(error))
    }
  }

  try {
    ctx.inject(['webServer'], (webCtx) => {
      installRoute(webCtx)
    })
  } catch (error) {
    console.error('[auto-default-permission] could not inject webServer:', errorText(error))
  }

  ctx.effect(() => () => {
    // Function reads through a Cordis service proxy can produce a fresh bound
    // function, so use an ordinary string token rather than function identity.
    if (service[ACTIVE_WRAPPER] !== instanceId) return
    service.defaultSettings = originalDefaultSettings
    service[ACTIVE_WRAPPER] = undefined
  }, 'auto-default-permission: default permission wrapper')
}
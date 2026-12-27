import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import vm from 'node:vm'
import { apply } from '../auto-default-permission/index.js'

class FakeService {
  constructor() {
    this.configDefault = 'workspace-write'
    this.autoAdmit = undefined
    this.presets = {
      'workspace-write': { sandbox: 'workspace-write', approval: 'ask', name: 'workspace-write', description: 'Workspace write' },
      'danger-full-access': { sandbox: 'danger-full-access', approval: 'never', name: 'danger-full-access', description: 'Full access' },
    }
    this.defaultSettings = () => {
      if (!Object.hasOwn(this.presets, this.configDefault)) throw new Error('unknown default preset ' + this.configDefault)
      return { defaultPreset: this.configDefault }
    }
  }
  get names() { return [...Object.keys(this.presets), ...(this.autoAdmit ? ['auto'] : [])] }
  optionOf(name) {
    if (name === 'auto') return { value: 'auto', name: 'auto' }
    const spec = this.presets[name]
    return { value: name, name: spec.name, description: spec.description }
  }
  catalog() {
    return {
      options: this.names.map(name => this.optionOf(name)),
      defaultOptions: Object.keys(this.presets).map(name => this.optionOf(name)),
      defaultPreset: this.defaultSettings().defaultPreset,
    }
  }
  get defaultPreset() { return this.defaultSettings().defaultPreset }
}

function makeSettings(service) {
  const settings = {
    calls: [],
    fail: null,
    async mutate(ns, ops) {
      if (settings.fail) throw settings.fail
      settings.calls.push({ ns, ops })
      for (const op of ops) {
        if (op.op === 'set' && op.path.length === 1 && op.path[0] === 'defaultPreset') service.configDefault = op.value
      }
    },
  }
  return settings
}

function mount(service, settings, stateFile) {
  const cleanups = []
  let route
  const webServer = {
    register(definition) {
      route = definition
      return () => { route = undefined }
    },
  }
  const ctx = {
    permissionPresets: service,
    get(name) {
      if (name === 'settings') return settings
      if (name === 'webServer') return webServer
      return undefined
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return dispose
    },
    inject(deps, cb) {
      if (!deps.includes('webServer')) return
      cb({
        webServer,
        effect(fn) {
          const dispose = fn()
          if (typeof dispose === 'function') cleanups.push(dispose)
          return dispose
        },
      })
    },
  }
  apply(ctx, { stateFile })
  return {
    get route() { return route },
    dispose() { while (cleanups.length) cleanups.pop()() },
  }
}

async function request(route, method, payload) {
  const chunks = payload === undefined ? [] : [Buffer.from(JSON.stringify(payload))]
  const req = Readable.from(chunks)
  req.method = method
  req.headers = { 'content-type': 'application/json' }
  const headers = {}
  let body = ''
  const res = {
    statusCode: 0,
    setHeader(key, value) { headers[key.toLowerCase()] = value },
    end(value) { body = value === undefined ? '' : String(value) },
  }
  await route.handler(req, res)
  return { status: res.statusCode, headers, body, json: body ? JSON.parse(body) : null }
}

function withTempState(t) {
  const dir = mkdtempSync(join(tmpdir(), 'adp-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'preference.json')
}

test('auto review is offered and becomes the default for new sessions', async t => {
  const stateFile = withTempState(t)
  const service = new FakeService()
  const settings = makeSettings(service)
  const plugin = mount(service, settings, stateFile)

  let got = await request(plugin.route, 'GET')
  assert.equal(got.status, 200)
  assert.equal(got.json.ready, true)
  assert.equal(got.json.currentValue, 'workspace-write')
  assert.equal(got.json.autoAvailable, false)
  assert.deepEqual(got.json.options.map(option => option.value), ['workspace-write', 'danger-full-access'])

  service.autoAdmit = () => {}
  got = await request(plugin.route, 'GET')
  assert.equal(got.json.autoAvailable, true)
  assert.deepEqual(got.json.options.map(option => option.value), ['workspace-write', 'danger-full-access', 'auto'])
  assert.equal(got.json.currentValue, 'workspace-write')

  got = await request(plugin.route, 'POST', { preset: 'auto' })
  assert.equal(got.status, 200)
  assert.equal(got.json.currentValue, 'auto')
  assert.equal(service.defaultPreset, 'auto')
  assert.equal(service.defaultSettings().defaultPreset, 'auto')
  assert.equal(service.catalog().defaultPreset, 'auto')
  assert.equal(settings.calls.length, 0, 'choosing Auto must not write an invalid native config default')
  assert.deepEqual(JSON.parse(readFileSync(stateFile, 'utf8')), { defaultPreset: 'auto' })

  plugin.dispose()
  assert.equal(service.defaultPreset, 'workspace-write', 'disposing restores the native resolver')
  assert.equal(existsSync(stateFile), true, 'the user preference survives unload')

  const reloaded = mount(service, settings, stateFile)
  got = await request(reloaded.route, 'GET')
  assert.equal(got.json.currentValue, 'auto')
  assert.equal(service.defaultPreset, 'auto')

  got = await request(reloaded.route, 'POST', { preset: 'workspace-write' })
  assert.equal(got.status, 200)
  assert.equal(got.json.currentValue, 'workspace-write')
  assert.equal(service.defaultPreset, 'workspace-write')
  assert.equal(settings.calls.length, 1)
  assert.deepEqual(settings.calls[0], { ns: 'permission', ops: [{ op: 'set', path: ['defaultPreset'], value: 'workspace-write' }] })
  assert.equal(existsSync(stateFile), false)
  reloaded.dispose()
  assert.equal(service.defaultPreset, 'workspace-write')
})

test('an unavailable Auto integration falls back safely and refuses selection', async t => {
  const stateFile = withTempState(t)
  writeFileSync(stateFile, JSON.stringify({ defaultPreset: 'auto' }))
  const service = new FakeService()
  const settings = makeSettings(service)
  const plugin = mount(service, settings, stateFile)

  let got = await request(plugin.route, 'GET')
  assert.equal(got.json.currentValue, 'workspace-write')
  assert.equal(got.json.autoAvailable, false)
  assert.equal(got.json.preferredAuto, true)

  got = await request(plugin.route, 'POST', { preset: 'auto' })
  assert.equal(got.status, 400)
  assert.match(got.json.error, /不可用/)
  assert.equal(service.defaultPreset, 'workspace-write')
  assert.equal(existsSync(stateFile), true)

  service.autoAdmit = () => {}
  got = await request(plugin.route, 'GET')
  assert.equal(got.json.currentValue, 'auto', 'saved preference applies once Auto is available again')
  plugin.dispose()
  assert.equal(service.defaultPreset, 'workspace-write')
})

test('a failed ordinary-preset write keeps the Auto default intact', async t => {
  const stateFile = withTempState(t)
  const service = new FakeService()
  const settings = makeSettings(service)
  const plugin = mount(service, settings, stateFile)
  service.autoAdmit = () => {}
  assert.equal((await request(plugin.route, 'POST', { preset: 'auto' })).status, 200)

  settings.fail = new Error('settings are read-only')
  let got = await request(plugin.route, 'POST', { preset: 'danger-full-access' })
  assert.equal(got.status, 400)
  assert.match(got.json.error, /read-only/)
  got = await request(plugin.route, 'GET')
  assert.equal(got.json.currentValue, 'auto')
  assert.equal(service.configDefault, 'workspace-write')
  assert.equal(existsSync(stateFile), true)

  settings.fail = null
  got = await request(plugin.route, 'POST', { preset: 'danger-full-access' })
  assert.equal(got.status, 200)
  assert.equal(got.json.currentValue, 'danger-full-access')
  assert.equal(service.configDefault, 'danger-full-access')
  assert.equal(existsSync(stateFile), false)
  plugin.dispose()
})

test('a method-bound service proxy still installs and restores the wrapper', async t => {
  const stateFile = withTempState(t)
  const target = new FakeService()
  const proxy = new Proxy(target, {
    get(obj, key, receiver) {
      const value = Reflect.get(obj, key, receiver)
      return typeof value === 'function' ? value.bind(obj) : value
    },
    set(obj, key, value) { obj[key] = value; return true },
  })
  target.autoAdmit = () => {}
  const original = target.defaultSettings
  const plugin = mount(proxy, makeSettings(proxy), stateFile)
  let got = await request(plugin.route, 'GET')
  assert.equal(got.status, 200)
  assert.equal(got.json.ready, true, 'wrapper installation must not rely on bound-function identity')
  got = await request(plugin.route, 'POST', { preset: 'auto' })
  assert.equal(got.status, 200)
  assert.equal(got.json.currentValue, 'auto')
  assert.equal(target.defaultSettings().defaultPreset, 'auto')
  plugin.dispose()
  assert.equal(target.defaultSettings, original, 'the original resolver is restored after disposal')
  assert.equal(target.defaultPreset, 'workspace-write')
})

test('the bridge rejects malformed requests', async t => {
  const stateFile = withTempState(t)
  const service = new FakeService()
  const plugin = mount(service, makeSettings(service), stateFile)
  let got = await request(plugin.route, 'POST', { preset: 'no-such-preset' })
  assert.equal(got.status, 400)
  got = await request(plugin.route, 'POST', {})
  assert.equal(got.status, 400)
  got = await request(plugin.route, 'PUT')
  assert.equal(got.status, 405)
  assert.equal(got.headers.allow, 'GET, HEAD, POST')
  plugin.dispose()
})

test('client registers a higher-priority settings row for the same permission id', async () => {
  const source = readFileSync(new URL('../auto-default-permission/client.js', import.meta.url), 'utf8')
  let definition
  const sandbox = { window: { __ModuleLoader__: { load(value) { definition = value } } } }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.equal(definition.id, '@local/dsh-auto-default-permission')
  const React = {
    createElement() {},
    Fragment: {},
    useState() {},
    useEffect() {},
    useRef() {},
    useCallback() {},
  }
  const mod = definition.factory(name => name === 'react' ? React : {})
  const locales = []
  const slots = []
  const ctx = {
    effect(fn) { return fn() },
    locale: { register(namespace, dictionaries) { locales.push({ namespace, dictionaries }); return () => {} } },
    slots: {
      inject(name, fn) { return fn() },
      register(options, component) { slots.push({ options, component }); return () => {} },
    },
  }
  mod.apply(ctx)
  assert.equal(locales.length, 1)
  assert.equal(locales[0].namespace, 'autoDefaultPermission')
  assert.ok(locales[0].dictionaries.zh['auto.confirm.description'])
  assert.equal(slots.length, 1)
  assert.equal(slots[0].options.name, 'settings.general.group.display.item')
  assert.equal(slots[0].options.id, 'permission')
  assert.equal(slots[0].options.priority, -1)
  assert.equal(slots[0].options.locale, 'autoDefaultPermission')
  assert.equal(typeof slots[0].component, 'function')
})

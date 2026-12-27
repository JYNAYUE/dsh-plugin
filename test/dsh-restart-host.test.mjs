// Host-half self test for the dsh-restart bundle (no DSH runtime required).
// Run: node test/dsh-restart-host.test.mjs
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

const moduleUrl = new URL('../dsh-restart/index.js', import.meta.url).href
const { apply } = await import(moduleUrl)

const routes = []
const registeredEffects = []

function makeContext() {
  const webServer = {
    register(route) {
      routes.push(route)
      return () => {
        routes.splice(routes.indexOf(route), 1)
      }
    },
  }
  const ctx = {
    logger: { warn() {} },
    effect(factory, label) {
      registeredEffects.push(label)
      return factory()
    },
    inject(_deps, callback) {
      callback({
        webServer,
        effect(factory, label) {
          registeredEffects.push(label)
          return factory()
        },
      })
    },
  }
  return ctx
}

const ctx = makeContext()
delete process.env.DSH_INSTALL_DIR
delete process.env.DSH_NODE_EXECUTABLE
apply(ctx, {})

assert.equal(routes.length, 1, 'exactly one route registers')
const route = routes[0]
assert.equal(route.kind, 'exact')
assert.equal(route.path, '/dsh-restart/restart')
console.log('route registered:', route.path)

function makeRequest(method, headers = {}) {
  return { method, headers }
}

/** Minimal ServerResponse double that records status, headers and body. */
function makeResponse() {
  const res = new EventEmitter()
  res.statusCode = 0
  res.headers = {}
  res.writableEnded = false
  res.body = ''
  res.setHeader = (name, value) => {
    res.headers[String(name).toLowerCase()] = value
  }
  res.end = (chunk) => {
    if (chunk !== undefined) res.body += String(chunk)
    res.writableEnded = true
    res.emit('finish')
  }
  return res
}

async function call(method, headers) {
  const res = makeResponse()
  route.handler(makeRequest(method, headers), res)
  return res
}

// 1. Non-POST is rejected.
let res = await call('GET')
assert.equal(res.statusCode, 405)
assert.equal(res.headers.allow, 'POST')
assert.deepEqual(JSON.parse(res.body), { ok: false, error: 'method-not-allowed' })
console.log('GET -> 405')

// 2. A POST without the guard header is rejected.
res = await call('POST')
assert.equal(res.statusCode, 400)
assert.deepEqual(JSON.parse(res.body), { ok: false, error: 'missing-request-header' })
console.log('POST without header -> 400')

// 3. A guarded POST from a non-Desktop process reports a resolvable error
//    instead of spawning anything (process.execPath here is a plain Node).
res = await call('POST', { 'x-dsh-restart': '1' })
assert.equal(res.statusCode, 503)
const payload = JSON.parse(res.body)
assert.equal(payload.ok, false)
assert.equal(payload.error, 'could-not-resolve-app')
console.log('POST (non-Desktop) -> 503', payload.error)

// 4. The lifecycle effect is registered so the plugin can be disposed.
assert.ok(registeredEffects.includes('dsh-restart: lifecycle'))
console.log('lifecycle effect registered:', registeredEffects.join(' | '))

console.log('host test passed')

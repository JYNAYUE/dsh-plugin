/**
 * Pure-logic self-test for the run-continue Client module.
 *
 * The module is a browser factory script, not an ES module, so this test loads
 * its source with `new Function` and a fake `window.__ModuleLoader__`. Only the
 * exported `__test` helpers run here; rendering and the Session face are
 * verified in the installed Harness.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'client.js'), 'utf8')

let capture = null
const fakeWindow = {
  __ModuleLoader__: {
    load(definition) {
      capture = definition
    },
  },
}
const fakeReact = { createElement: () => null, Component: class {} }

globalThis.__DSH_RUN_CONTINUE_TEST__ = true
// eslint-disable-next-line no-new-func
new Function('window', 'globalThis', source)(fakeWindow, globalThis)
assert.ok(capture !== null, 'the module factory was registered')
assert.equal(capture.id, '@local/dsh-run-continue')

const plugin = capture.factory((id) => {
  if (id === 'react') return fakeReact
  throw new Error(`unexpected require(${id})`)
})
const test = plugin.__test
assert.ok(test !== undefined, 'test helpers are exposed')
assert.ok(plugin.inject.includes('sessions'), 'sessions is injected')
assert.ok(plugin.inject.includes('uiConversation'), 'uiConversation is injected')
assert.equal(typeof plugin.apply, 'function')

let passed = 0
function check(name, fn) {
  fn()
  passed += 1
  console.log(`ok ${passed} - ${name}`)
}

check('failureOf reads a structured error', () => {
  assert.deepEqual(test.failureOf({ kind: 'error', error: { code: 'TRANSPORT', message: 'fetch failed' } }), {
    code: 'TRANSPORT',
    message: 'fetch failed',
  })
})

check('failureOf maps a crash orphan to INTERRUPTED', () => {
  assert.deepEqual(test.failureOf({ kind: 'interrupted' }), { code: 'INTERRUPTED', message: '' })
})

check('failureOf ignores user aborts', () => {
  assert.equal(test.failureOf({ kind: 'aborted', reason: { kind: 'user' } }), undefined)
})

check('failureOf names an unclassified error UNKNOWN', () => {
  assert.deepEqual(test.failureOf({ kind: 'error', error: { message: 'boom' } }), { code: 'UNKNOWN', message: 'boom' })
})

check('failureOf ignores completed turns', () => {
  assert.equal(test.failureOf({ kind: 'completed' }), undefined)
})

check('native codes use the empty-prompt mechanism', () => {
  for (const code of ['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'EMPTY_RESPONSE', 'STREAM_CLOSED']) {
    assert.deepEqual(test.classify(code), { show: true, mode: 'native' }, code)
  }
})

check('balance and crash codes use the visible message mechanism', () => {
  for (const code of ['QUOTA', 'ACCOUNT_QUOTA', 'INTERRUPTED']) {
    assert.deepEqual(test.classify(code), { show: true, mode: 'message' }, code)
  }
})

check('unclassified 5xx uses the visible message mechanism', () => {
  assert.deepEqual(test.classify('HTTP_503'), { show: true, mode: 'message' })
  assert.deepEqual(test.classify('HTTP_500'), { show: true, mode: 'message' })
})

check('non-recoverable failures stay hidden', () => {
  for (const code of ['AUTH', 'ACCOUNT_SIGN_IN_REQUIRED', 'CONTEXT_WINDOW_EXCEEDED', 'INVALID_REQUEST', 'UNKNOWN', 'HTTP_400', 'TOOL_ACTIVATION_FAILED']) {
    assert.deepEqual(test.classify(code), { show: false, mode: 'none' }, code)
  }
})

check('native continuation is used only while the projection names the failure', () => {
  assert.deepEqual(test.continueAction('TRANSPORT', 42, 42), { mode: 'native' })
})

check('a native failure without eligibility shows no action', () => {
  assert.equal(test.continueAction('TRANSPORT', 42, 41), null)
  assert.equal(test.continueAction('TRANSPORT', null, 41), null)
  assert.equal(test.continueAction('TRANSPORT', undefined, 42), null)
})

check('message codes stay available without the projection', () => {
  assert.deepEqual(test.continueAction('QUOTA', undefined, 42), { mode: 'message' })
})

check('quota always falls back to the message mechanism', () => {
  assert.deepEqual(test.continueAction('QUOTA', 42, 42), { mode: 'message' })
})

check('unknown failures offer no action', () => {
  assert.equal(test.continueAction('UNKNOWN', 42, 42), null)
})

check('rowVisible accepts an idle latest failure', () => {
  assert.equal(test.rowVisible({}), true)
  assert.equal(test.rowVisible({
    allowed: true,
    isLatestTurn: true,
    running: false,
    removed: false,
    open: true,
    subagent: false,
    pendingSubmissions: false,
    inputPlain: true,
    queueEmpty: true,
    draftEmpty: true,
    composerBlocked: false,
    pendingHuman: false,
  }), true)
})

check('rowVisible hides while running', () => {
  assert.equal(test.rowVisible({ running: true }), false)
})

check('rowVisible hides for an older Turn', () => {
  assert.equal(test.rowVisible({ isLatestTurn: false }), false)
})

check('rowVisible hides while a submission is pending', () => {
  assert.equal(test.rowVisible({ pendingSubmissions: true }), false)
})

check('rowVisible hides for a queued human interjection', () => {
  assert.equal(test.rowVisible({ pendingHuman: true }), false)
})

check('rowVisible hides while the composer holds a draft', () => {
  assert.equal(test.rowVisible({ draftEmpty: false }), false)
})

check('rowVisible hides while another feature blocks the composer', () => {
  assert.equal(test.rowVisible({ composerBlocked: true }), false)
})

check('rowVisible hides without prompt access', () => {
  assert.equal(test.rowVisible({ allowed: false }), false)
})

check('rowVisible hides for a subagent or a removed Session', () => {
  assert.equal(test.rowVisible({ subagent: true }), false)
  assert.equal(test.rowVisible({ removed: true }), false)
})

check('labels cover every supported failure', () => {
  assert.equal(test.labelKey('TRANSPORT'), 'row.transport')
  assert.equal(test.labelKey('TIMEOUT'), 'row.timeout')
  assert.equal(test.labelKey('RATE_LIMIT'), 'row.rateLimit')
  assert.equal(test.labelKey('SERVER'), 'row.server')
  assert.equal(test.labelKey('HTTP_502'), 'row.server')
  assert.equal(test.labelKey('EMPTY_RESPONSE'), 'row.empty')
  assert.equal(test.labelKey('STREAM_CLOSED'), 'row.streamClosed')
  assert.equal(test.labelKey('QUOTA'), 'row.quota')
  assert.equal(test.labelKey('ACCOUNT_QUOTA'), 'row.quota')
  assert.equal(test.labelKey('INTERRUPTED'), 'row.interrupted')
})

check('hintKey names the balance and crash hints', () => {
  assert.equal(test.hintKey('QUOTA'), 'hint.quota')
  assert.equal(test.hintKey('ACCOUNT_QUOTA'), 'hint.quota')
  assert.equal(test.hintKey('INTERRUPTED'), 'hint.interrupted')
  assert.equal(test.hintKey('TRANSPORT'), null)
})

console.log(`\n${passed} checks passed`)

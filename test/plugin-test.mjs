// Self-test for desktop-notify/index.js.
//
// Loads the real plugin source with only `node:child_process.spawn` stubbed,
// so the event-listener contract (order, dedupe, titles, truncation, failure
// containment) is exercised without showing real toasts or needing the Host.
import { readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const packageDir = 'D:\\Agent\\dsh-plugin\\desktop-notify'
const sourcePath = join(packageDir, 'index.js')
const patchedPath = join(packageDir, '.selftest-index.mjs')

const spawnCalls = []
let spawnThrows = false
globalThis.__spawnStub = (command, args) => {
  spawnCalls.push({ command, args })
  if (spawnThrows) throw new Error('spawn boom')
  return {
    stderr: { setEncoding() {}, on() {} },
    once() {},
    kill() {},
    unref() {},
  }
}

const source = await readFile(sourcePath, 'utf8')
const importLine = "import { spawn } from 'node:child_process'"
if (!source.includes(importLine)) throw new Error('spawn import line changed; update this test')
const patched = source.replace(importLine, 'const spawn = globalThis.__spawnStub')
await writeFile(patchedPath, patched)

const failures = []
function check(name, condition, detail) {
  if (condition) {
    console.log(`PASS ${name}`)
  } else {
    failures.push(name)
    console.log(`FAIL ${name}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`)
  }
}

try {
  const { apply } = await import(pathToFileURL(patchedPath).href + `?t=${Date.now()}`)

  const listeners = new Map()
  const registrations = []
  const warns = []
  let effectCleanup
  const ctx = {
    logger: { warn: (line) => warns.push(line) },
    effect: (factory) => {
      effectCleanup = factory()
      return effectCleanup
    },
    on: (name, listener, options) => {
      listeners.set(name, listener)
      registrations.push({ name, options })
      return () => listeners.delete(name)
    },
  }

  apply(ctx, { maxBodyLength: 12 })
  check('both listeners registered', listeners.has('approval/request') && listeners.has('user-questions/request'))
  check(
    'observers prepend before the claiming answerers',
    registrations.length === 2 && registrations.every((registration) => registration.options?.prepend === true),
    registrations,
  )

  const titleOf = (call) => call.args[call.args.indexOf('-Title') + 1]
  const bodyOf = (call) => call.args[call.args.indexOf('-Body') + 1]

  // 1. approval request: next() first, then one toast.
  const order = []
  const approval = { agent: { id: 's' }, toolName: 'pwsh', reason: '需要提升权限' }
  const decision = listeners.get('approval/request')(approval, () => {
    order.push('next')
    return Promise.resolve('allowed-once')
  })
  order.push('after-listener')
  check('approval listener returns next() promise', decision instanceof Promise)
  check('approval next() called exactly once', order[0] === 'next')
  check('approval toast spawned once', spawnCalls.length === 1, spawnCalls.length)
  check('approval title', titleOf(spawnCalls[0]) === '需要权限确认', titleOf(spawnCalls[0]))
  check('approval body', bodyOf(spawnCalls[0]) === '需要提升权限', bodyOf(spawnCalls[0]))
  check(
    'approval spawn uses powershell.exe',
    /powershell\.exe$/i.test(spawnCalls[0].command),
    spawnCalls[0].command,
  )

  // 2. same request payload dispatched again: no duplicate toast.
  listeners.get('approval/request')(approval, () => Promise.resolve('allowed-once'))
  check('duplicate payload not re-notified', spawnCalls.length === 1, spawnCalls.length)

  // 3. distinct request: new toast.
  listeners.get('approval/request')({ ...approval, reason: '另一个请求' }, () => Promise.resolve('rejected'))
  check('distinct request notified', spawnCalls.length === 2, spawnCalls.length)

  // 4. localized displayReason wins.
  listeners.get('approval/request')(
    { agent: { id: 's' }, toolName: 'pwsh', reason: 'raw', displayReason: { en: 'English', 'zh-CN': '中文说明' } },
    () => Promise.resolve('allowed-once'),
  )
  check('displayReason zh-CN used', bodyOf(spawnCalls[2]) === '中文说明', bodyOf(spawnCalls[2]))

  // 5. question title, body and truncation.
  const question = {
    agent: { id: 's' },
    questions: [{ id: 'q1', question: '这是一个非常长的问题，用来验证正文会被截断到配置的字符数。' }],
  }
  listeners.get('user-questions/request')(question, () => Promise.resolve({ answers: [] }))
  check('question title', titleOf(spawnCalls[3]) === 'agent 在提问', titleOf(spawnCalls[3]))
  check(
    'question body truncated with ellipsis',
    bodyOf(spawnCalls[3]) === '这是一个非常长的问题，用…',
    bodyOf(spawnCalls[3]),
  )

  // 6. multiple questions append the count (within the limit).
  listeners.get('user-questions/request')(
    { questions: [{ id: 'a', question: '问题一' }, { id: 'b', question: '问题二' }] },
    () => Promise.resolve({ answers: [] }),
  )
  check('multi-question body', bodyOf(spawnCalls[4]) === '问题一（共 2 个问题）', bodyOf(spawnCalls[4]))

  // 7. approval intent question gets the permission title.
  listeners.get('user-questions/request')(
    {
      questions: [
        {
          id: 'q',
          question: '允许吗',
          intent: {
            kind: 'approval',
            approve: '允许',
            reject: '拒绝',
            display: { question: { en: 'Allow?', 'zh-CN': '允许访问？' } },
          },
        },
      ],
    },
    () => Promise.resolve({ answers: [] }),
  )
  check('intent approval title', titleOf(spawnCalls[5]) === '需要权限确认', titleOf(spawnCalls[5]))
  check('intent approval body', bodyOf(spawnCalls[5]) === '允许访问？', bodyOf(spawnCalls[5]))

  // 8. aborted request: no toast.
  const beforeAbort = spawnCalls.length
  listeners.get('approval/request')({ agent: { id: 's' }, toolName: 'pwsh', signal: { aborted: true } }, () =>
    Promise.resolve('cancelled'),
  )
  check('aborted request not notified', spawnCalls.length === beforeAbort)

  // 9. spawn failure never escapes the listener.
  spawnThrows = true
  let threw = false
  try {
    listeners.get('approval/request')({ agent: { id: 's' }, toolName: 'pwsh', reason: 'spawn fails' }, () =>
      Promise.resolve('unavailable'),
    )
  } catch {
    threw = true
  }
  spawnThrows = false
  check('spawn failure contained', threw === false)
  check('spawn failure logged', warns.some((line) => line.includes('could not start Windows PowerShell')), warns)

  // 10. cleanup removes listeners.
  if (typeof effectCleanup === 'function') effectCleanup()
  check('cleanup removes listeners', !listeners.has('approval/request') && !listeners.has('user-questions/request'))
} finally {
  await rm(patchedPath, { force: true })
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed: ${failures.join(', ')}`)
  process.exit(1)
}
console.log('\nall desktop-notify self-tests passed')

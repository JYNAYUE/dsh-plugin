/**
 * Desktop notifications for background agent interaction.
 *
 * The Desktop Harness runs its Host as a plain Node child process of the
 * Electron shell (`resources/runtime/.../node.exe`), so Electron's
 * `Notification` API is not reachable from a Host plugin. Notifications are
 * instead shown as native Windows toasts by a short Windows PowerShell script
 * (`toast.ps1`) that sends under the already-installed DeepSeek Harness
 * AppUserModelID, so no shortcut is created and no package is installed.
 *
 * Extension points (confirmed against the installed Harness):
 * - `approval/request` (waterfall, `Scoped<Agent>`): fired by
 *   `@deepseek-ai/dsh-user-approval` before a sensitive tool action asks for a
 *   one-shot permission decision.
 * - `user-questions/request` (waterfall, `Scoped<Agent>`): fired by
 *   `@deepseek-ai/dsh-user-questions` when an agent asks the user a structured
 *   question. A single question whose `intent.kind` is `'approval'` is
 *   presented by the harness as an approval prompt, so it gets the permission
 *   title.
 *
 * The plugin is a pure observer: every listener calls `next()` first and
 * returns its promise, so it never claims, delays, or changes the decision or
 * the answer. A notification runs in a detached PowerShell child; child
 * failures are logged and never thrown into the waterfall.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url))
const TOAST_SCRIPT = join(PACKAGE_DIR, 'toast.ps1')
const SYSTEM_ROOT = process.env.SystemRoot ?? process.env.WINDIR ?? 'C:\\Windows'
const WINDOWS_POWERSHELL = join(SYSTEM_ROOT, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const DEFAULT_APP_ID = 'electron.app.DeepSeek Harness'
const APPROVAL_TITLE = '需要权限确认'
const QUESTION_TITLE = 'agent 在提问'
const DEFAULT_MAX_BODY_LENGTH = 100
const SPAWN_TIMEOUT_MS = 20000
const STDERR_LIMIT = 4096
const LOG_PREFIX = '[desktop-notify] '

export function apply(ctx, config) {
  const settings = normalizeSettings(config)
  const warn = createWarner(ctx)

  if (process.platform !== 'win32') {
    warn('desktop notifications require Windows; plugin is inactive')
    return
  }
  if (!existsSync(TOAST_SCRIPT)) {
    warn('toast.ps1 is missing next to index.js; plugin is inactive')
    return
  }

  const powershell = existsSync(WINDOWS_POWERSHELL) ? WINDOWS_POWERSHELL : 'powershell.exe'
  const notified = new WeakSet()
  const children = new Set()

  /** Send one toast without awaiting it; any failure is logged, never thrown. */
  function notify(title, body) {
    const text = truncateText(body, settings.maxBodyLength)
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-File',
      TOAST_SCRIPT,
      '-Title',
      title,
      '-Body',
      text,
      '-AppId',
      settings.appId,
    ]
    if (settings.silent) args.push('-Silent')

    let child
    try {
      child = spawn(powershell, args, {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      })
    } catch (error) {
      warn('could not start Windows PowerShell; notification skipped', error)
      return
    }

    children.add(child)
    let stderr = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk) => {
      if (stderr.length < STDERR_LIMIT) stderr = (stderr + String(chunk)).slice(0, STDERR_LIMIT)
    })

    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
    }, SPAWN_TIMEOUT_MS)
    if (typeof timer.unref === 'function') timer.unref()

    child.once('error', (error) => {
      clearTimeout(timer)
      children.delete(child)
      warn('Windows toast process failed', error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      children.delete(child)
      if (code !== 0) {
        const detail = stderr.trim()
        warn(`Windows toast failed (exit ${String(code)})${detail === '' ? '' : `: ${detail}`}`)
      }
    })
    if (typeof child.unref === 'function') child.unref()
  }

  /** First sighting of one request payload; guards against a duplicate dispatch. */
  function isFirstSighting(payload) {
    if (payload === null || typeof payload !== 'object') return true
    if (notified.has(payload)) return false
    notified.add(payload)
    return true
  }

  function onApprovalRequest(req, next) {
    // Start the real decision flow first: the toast must never delay it.
    const result = next()
    try {
      if (!req?.signal?.aborted && isFirstSighting(req)) {
        notify(APPROVAL_TITLE, approvalBody(req))
      }
    } catch (error) {
      warn('approval notification failed', error)
    }
    return result
  }

  function onQuestionRequest(request, next) {
    const result = next()
    try {
      if (!request?.signal?.aborted && isFirstSighting(request)) {
        const approvalIntent = approvalIntentOf(request)
        if (approvalIntent !== undefined) {
          notify(APPROVAL_TITLE, approvalIntentBody(approvalIntent, request.questions[0]))
        } else {
          notify(QUESTION_TITLE, questionBody(request))
        }
      }
    } catch (error) {
      warn('question notification failed', error)
    }
    return result
  }

  ctx.effect(() => {
    const disposers = []
    // The shipped Web answerers claim each request without calling `next()`,
    // so an observer registered after them would never run. Prepending keeps
    // this listener ahead of the claimers; it always delegates with next().
    const observer = { prepend: true }
    if (settings.approval) disposers.push(ctx.on('approval/request', onApprovalRequest, observer))
    if (settings.questions) disposers.push(ctx.on('user-questions/request', onQuestionRequest, observer))
    return () => {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          /* already disposed with the fiber */
        }
      }
      for (const child of children) {
        try {
          child.kill()
        } catch {
          /* already gone */
        }
      }
      children.clear()
    }
  })
}

/** Validate the raw row config without adding a schema dependency. */
function normalizeSettings(config) {
  const source = config !== null && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const requestedMax = source.maxBodyLength
  const maxBodyLength =
    Number.isSafeInteger(requestedMax) && requestedMax > 0 ? requestedMax : DEFAULT_MAX_BODY_LENGTH
  return Object.freeze({
    approval: source.approval !== false,
    questions: source.questions !== false,
    maxBodyLength,
    appId:
      typeof source.appId === 'string' && source.appId.trim() !== ''
        ? source.appId.trim()
        : DEFAULT_APP_ID,
    silent: source.silent === true,
  })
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
      /* logging must never break a listener */
    }
    try {
      console.warn(line)
    } catch {
      /* logging must never break a listener */
    }
  }
}

function describeError(value) {
  if (value instanceof Error) return value.stack ?? value.message
  return String(value)
}

/** Body for a permission decision requested through the approval seam. */
function approvalBody(req) {
  const display = localizedText(req?.displayReason)
  if (display !== '') return display
  const reason = typeof req?.reason === 'string' ? req.reason.trim() : ''
  if (reason !== '') return reason
  const toolName = typeof req?.toolName === 'string' && req.toolName.trim() !== '' ? req.toolName.trim() : ''
  return toolName === '' ? '有一个权限请求需要你确认' : `工具 ${toolName} 请求你的确认`
}

/** The blocking `approval` intent of a single-question user-questions request. */
function approvalIntentOf(request) {
  const questions = Array.isArray(request?.questions) ? request.questions : []
  if (questions.length !== 1) return undefined
  const intent = questions[0]?.intent
  return intent?.kind === 'approval' ? intent : undefined
}

function approvalIntentBody(intent, question) {
  const display = localizedText(intent?.display?.question)
  if (display !== '') return display
  const text = typeof question?.question === 'string' ? question.question.trim() : ''
  return text !== '' ? text : '有一个权限请求需要你确认'
}

/** Body for an agent question: its first question plus the remaining count. */
function questionBody(request) {
  const questions = Array.isArray(request?.questions) ? request.questions : []
  const first = questions[0]
  if (first === undefined || first === null) return '有一个问题需要你回答'
  const question = typeof first.question === 'string' ? first.question.trim() : ''
  const header = typeof first.header === 'string' ? first.header.trim() : ''
  const text = question !== '' ? question : header !== '' ? header : '有一个问题需要你回答'
  return questions.length > 1 ? `${text}（共 ${questions.length} 个问题）` : text
}

/** Resolve a localized presentation string, preferring Chinese then English. */
function localizedText(value) {
  if (value === null || typeof value !== 'object') return ''
  for (const key of ['zh-CN', 'zh-Hans', 'zh', 'en']) {
    const text = value[key]
    if (typeof text === 'string' && text.trim() !== '') return text.trim()
  }
  for (const text of Object.values(value)) {
    if (typeof text === 'string' && text.trim() !== '') return text.trim()
  }
  return ''
}

/** Collapse whitespace, then keep at most `limit` code points and one ellipsis. */
function truncateText(value, limit) {
  const max = Number.isSafeInteger(limit) && limit > 0 ? limit : DEFAULT_MAX_BODY_LENGTH
  const text = String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
  const characters = Array.from(text)
  if (characters.length <= max) return characters.join('')
  return characters.slice(0, max).join('') + '…'
}

/**
 * Client half of the `@local/dsh-restart` bundle.
 *
 * Adds one window-chrome control at the top-right of the Desktop window, in the
 * title band and immediately left of the native minimize/maximize/close buttons.
 * The seat is `shell.overlay` (a frame-wide, additive layer above every column),
 * and the horizontal offset is computed from the Window Controls Overlay
 * environment variables, so the control never lands under the caption buttons.
 *
 * The control itself does not restart anything: it asks the Host half through
 * one same-origin route, which starts the detached Windows helper. The browser
 * therefore never needs Electron APIs.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-restart',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'dshRestart'
    const ROUTE = '/dsh-restart/restart'
    const POPOVER_ID = 'dsh-restart-dialog'
    const REQUEST_TIMEOUT_MS = 15000
    const SLOW_AFTER_MS = 9000
    const TITLEBAR_HEIGHT = 'var(--dsh-windows-titlebar-height, 40px)'

    const zh = {
      'button.label': '重启 DeepSeek Harness',
      'popover.title': '重启 DeepSeek Harness？',
      'popover.body': '安装或更新 Host 插件后，重启一次即可让新代码生效；窗口会在几秒后自动重新打开。',
      'popover.warning': '应用会被直接关闭：正在运行的回答、工具调用和终端都会被中断。',
      'popover.cancel': '取消',
      'popover.confirm': '立即重启',
      'popover.busy': '正在重启…',
      'popover.busyHint': '窗口会自动重新打开；如果没有，请手动启动 DeepSeek Harness。',
      'popover.failed': '重启失败',
      'popover.retry': '重试',
      'popover.close': '关闭',
      'popover.errorAppMissing': '找不到 DeepSeek Harness 程序，请手动重启应用。',
      'popover.errorTimeout': '请求超时，请重试；如果仍不行，请手动重启应用。',
    }

    const en = {
      'button.label': 'Restart DeepSeek Harness',
      'popover.title': 'Restart DeepSeek Harness?',
      'popover.body': 'After installing or updating a Host plugin, restart once so the new code takes effect; the window reopens in a few seconds.',
      'popover.warning': 'The app is closed directly: running answers, tool calls, and terminals are interrupted.',
      'popover.cancel': 'Cancel',
      'popover.confirm': 'Restart now',
      'popover.busy': 'Restarting…',
      'popover.busyHint': 'The window reopens automatically; if it does not, start DeepSeek Harness by hand.',
      'popover.failed': 'Could not restart',
      'popover.retry': 'Try again',
      'popover.close': 'Close',
      'popover.errorAppMissing': 'Could not locate the DeepSeek Harness executable; restart the app by hand.',
      'popover.errorTimeout': 'The request timed out. Try again, or restart the app by hand.',
    }

    const ERROR_KEYS = {
      'could-not-resolve-app': 'popover.errorAppMissing',
    }

    const CSS = `
.dsr-dock {
  position: fixed;
  top: 0;
  right: 148px;
  right: calc(100vw - env(titlebar-area-width) + 6px);
  z-index: 40;
  display: flex;
  align-items: center;
  height: ${TITLEBAR_HEIGHT};
  pointer-events: auto;
  -webkit-app-region: no-drag;
  font: inherit;
}
/* Fullscreen hides the caption buttons, so the controls-overlay width may
   collapse; keep the control inside the frame's top-right corner instead. */
html[data-fullscreen] .dsr-dock {
  right: 12px;
}
.dsr-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  -webkit-app-region: no-drag;
  transition: background-color 120ms ease, color 120ms ease;
}
.dsr-trigger:hover:not(:disabled),
.dsr-trigger[aria-expanded='true'] {
  background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent));
  color: var(--dsw-alias-label-primary);
}
.dsr-trigger:active:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 16%, transparent);
}
.dsr-trigger:disabled {
  cursor: default;
}
.dsr-trigger:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
.dsr-trigger[data-busy='true'] {
  color: var(--dsw-alias-brand-primary);
}
.dsr-popover {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  box-sizing: border-box;
  width: 300px;
  max-width: calc(100vw - 24px);
  padding: 14px 16px 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: var(--dsw-elevation-prominent, 0 12px 32px rgba(0, 0, 0, 0.18));
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
  text-align: left;
  cursor: default;
  -webkit-app-region: no-drag;
}
.dsr-popover:focus {
  outline: none;
}
.dsr-title {
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
}
.dsr-body {
  margin: 0 0 8px;
}
.dsr-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0 0 12px;
  color: var(--dsw-alias-label-primary);
}
.dsr-warning-icon {
  flex: none;
  margin-top: 3px;
  color: var(--dsw-alias-state-warn-primary);
}
.dsr-hint {
  margin: 0 0 12px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}
.dsr-error {
  margin: 0 0 12px;
  color: var(--dsw-alias-state-error-primary);
  overflow-wrap: anywhere;
}
.dsr-status {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 12px;
  color: var(--dsw-alias-label-primary);
}
.dsr-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.dsr-action {
  height: 28px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  font: inherit;
  font-size: 12px;
  line-height: 20px;
  cursor: pointer;
  -webkit-app-region: no-drag;
}
.dsr-action:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
.dsr-secondary {
  border-color: var(--dsw-alias-border-l1);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
}
.dsr-secondary:hover {
  background: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent));
  color: var(--dsw-alias-label-primary);
}
.dsr-primary {
  background: var(--dsw-alias-button-info-fill);
  color: var(--dsw-alias-label-on-color);
}
.dsr-primary:hover {
  background: var(--dsw-alias-button-info-hover, var(--dsw-alias-button-info-fill));
}
.dsr-spin {
  animation: dsr-spin 900ms linear infinite;
}
@keyframes dsr-spin {
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .dsr-spin { animation: none; }
}
`

    function RestartIcon(props) {
      return h(
        'svg',
        {
          width: 16,
          height: 16,
          viewBox: '0 0 24 24',
          fill: 'none',
          'aria-hidden': 'true',
          className: props.spin === true ? 'dsr-spin' : undefined,
        },
        h('path', {
          d: 'M21 12a9 9 0 1 1-2.64-6.36',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M21 3.2v5.4h-5.4',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function WarningIcon() {
      return h(
        'svg',
        {
          width: 14,
          height: 14,
          viewBox: '0 0 24 24',
          fill: 'none',
          'aria-hidden': 'true',
          className: 'dsr-warning-icon',
        },
        h('path', {
          d: 'M12 3.6 21.6 20.4H2.4L12 3.6Z',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M12 9.4v4.8',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
        }),
        h('circle', { cx: 12, cy: 17.4, r: 1.1, fill: 'currentColor' }),
      )
    }

    /** Error boundary: a render failure must not blank the overlay entry. */
    class SafeBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { failed: false }
      }

      static getDerivedStateFromError() {
        return { failed: true }
      }

      componentDidCatch(error) {
        try {
          console.error('[dsh-restart] overlay entry failed', error)
        } catch {
          /* console is best effort */
        }
      }

      render() {
        return this.state.failed ? null : this.props.children
      }
    }

    function RestartControl(props) {
      const translate = typeof props.dsrTranslate === 'function' ? props.dsrTranslate : (key) => key
      const [open, setOpen] = React.useState(false)
      const [phase, setPhase] = React.useState('idle')
      const [error, setError] = React.useState('')
      const [slow, setSlow] = React.useState(false)
      const dockRef = React.useRef(null)
      const triggerRef = React.useRef(null)
      const popoverRef = React.useRef(null)
      const busy = phase === 'sending' || phase === 'restarting'

      const close = React.useCallback(() => {
        setOpen(false)
        if (phase === 'error') {
          setPhase('idle')
          setError('')
        }
      }, [phase])

      // Close on Escape or on a press outside the dock. The dock owns both the
      // trigger and the popover, so presses inside the dialog never count as
      // outside presses — Chromium dispatches pointerdown before click.
      React.useEffect(() => {
        if (!open) return undefined
        const onKeyDown = (event) => {
          if (event.key !== 'Escape' || busy) return
          event.preventDefault()
          event.stopPropagation()
          close()
        }
        const onPointerDown = (event) => {
          if (busy) return
          const dock = dockRef.current
          if (dock !== null && event.target instanceof Node && dock.contains(event.target)) return
          close()
        }
        document.addEventListener('keydown', onKeyDown)
        document.addEventListener('pointerdown', onPointerDown, true)
        return () => {
          document.removeEventListener('keydown', onKeyDown)
          document.removeEventListener('pointerdown', onPointerDown, true)
        }
      }, [open, busy, close])

      // Move focus into the dialog while it is open, and back to the trigger
      // when it closes (a disabled trigger keeps the focus where it is).
      React.useEffect(() => {
        if (!open) return undefined
        const popover = popoverRef.current
        if (popover !== null && typeof popover.focus === 'function') {
          try {
            popover.focus({ preventScroll: true })
          } catch {
            popover.focus()
          }
        }
        return () => {
          const trigger = triggerRef.current
          if (trigger === null || trigger.disabled) return
          if (typeof trigger.focus === 'function') {
            try {
              trigger.focus({ preventScroll: true })
            } catch {
              /* focus is best effort */
            }
          }
        }
      }, [open])

      React.useEffect(() => {
        if (phase !== 'restarting') {
          setSlow(false)
          return undefined
        }
        const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS)
        return () => clearTimeout(timer)
      }, [phase])

      const requestRestart = () => {
        if (busy) return
        setPhase('sending')
        setError('')
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
        fetch(ROUTE, {
          method: 'POST',
          credentials: 'same-origin',
          signal: controller.signal,
          headers: { Accept: 'application/json', 'x-dsh-restart': '1' },
        })
          .then(async (response) => {
            const data = await response.json().catch(() => null)
            if (!response.ok || data === null || data.ok !== true) {
              const errorKey = data !== null && typeof data.error === 'string' ? ERROR_KEYS[data.error] : undefined
              const message =
                errorKey !== undefined
                  ? translate(errorKey)
                  : data !== null && typeof data.message === 'string' && data.message !== ''
                    ? data.message
                    : `HTTP ${response.status}`
              throw new Error(message)
            }
            setPhase('restarting')
          })
          .catch((failure) => {
            if (failure !== null && typeof failure === 'object' && failure.name === 'AbortError') {
              setError(translate('popover.errorTimeout'))
            } else {
              setError(String((failure && failure.message) || failure))
            }
            setPhase('error')
          })
          .finally(() => clearTimeout(timer))
      }

      const trigger = h(
        'button',
        {
          type: 'button',
          className: 'dsr-trigger',
          ref: triggerRef,
          title: translate('button.label'),
          'aria-label': translate('button.label'),
          'aria-haspopup': 'dialog',
          'aria-controls': open ? POPOVER_ID : undefined,
          'aria-expanded': open,
          'aria-busy': busy ? 'true' : undefined,
          'data-busy': busy ? 'true' : 'false',
          disabled: busy,
          onClick: () => {
            setOpen((value) => !value)
            if (phase === 'error') {
              setPhase('idle')
              setError('')
            }
          },
        },
        h(RestartIcon, { spin: busy }),
      )

      let popover = null
      if (open) {
        let content
        if (busy) {
          const closeAfterSlow = () => {
            setOpen(false)
            setPhase('idle')
            setError('')
          }
          content = [
            h(
              'p',
              { className: 'dsr-status', key: 'status', role: 'status', 'aria-live': 'polite' },
              h(RestartIcon, { spin: true }),
              translate('popover.busy'),
            ),
            slow
              ? h('p', { className: 'dsr-hint', key: 'hint' }, translate('popover.busyHint'))
              : null,
            slow
              ? h(
                  'div',
                  { className: 'dsr-actions', key: 'actions' },
                  h(
                    'button',
                    { type: 'button', className: 'dsr-action dsr-secondary', onClick: closeAfterSlow },
                    translate('popover.close'),
                  ),
                )
              : null,
          ]
        } else {
          content = [
            h('p', { className: 'dsr-title', key: 'title' }, translate('popover.title')),
            h('p', { className: 'dsr-body', key: 'body' }, translate('popover.body')),
            h(
              'div',
              { className: 'dsr-warning', key: 'warning' },
              h(WarningIcon),
              h('span', null, translate('popover.warning')),
            ),
            phase === 'error'
              ? h(
                  'p',
                  { className: 'dsr-error', key: 'error', role: 'alert' },
                  `${translate('popover.failed')}: ${error}`,
                )
              : null,
            h(
              'div',
              { className: 'dsr-actions', key: 'actions' },
              h(
                'button',
                { type: 'button', className: 'dsr-action dsr-secondary', onClick: close },
                translate('popover.cancel'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsr-action dsr-primary',
                  onClick: requestRestart,
                },
                translate(phase === 'error' ? 'popover.retry' : 'popover.confirm'),
              ),
            ),
          ]
        }
        popover = h(
          'div',
          {
            id: POPOVER_ID,
            className: 'dsr-popover',
            ref: popoverRef,
            tabIndex: -1,
            role: 'dialog',
            'aria-modal': 'false',
            'aria-label': translate('popover.title'),
          },
          content,
        )
      }

      return h(
        'div',
        { className: 'dsr-dock', ref: dockRef },
        h('style', null, CSS),
        trigger,
        popover,
      )
    }

    /**
     * Only the Windows Desktop window has the title band this control sits in.
     * The Desktop preload publishes `data-platform`; requiring `win32` keeps the
     * control out of browser tabs and out of the macOS Desktop, where the Host
     * half is inactive and the control would be a dead end.
     */
    function desktopTitleBandAvailable() {
      try {
        if (typeof document === 'undefined') return false
        const root = document.documentElement
        if (root === null) return false
        const platform = root.dataset ? root.dataset.platform : undefined
        if (platform !== undefined && platform !== 'win32') return false
        if (root.hasAttribute('data-windows-titlebar')) return true
        return window.location.protocol === 'dsh-app:'
      } catch {
        return false
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        if (!desktopTitleBandAvailable()) {
          try {
            console.info('[dsh-restart] no Windows Desktop title band; the restart control stays hidden')
          } catch {
            /* console is best effort */
          }
          return
        }
        let translate = (key) => key
        try {
          ctx.locale.register(NS, { zh, en })
        } catch (error) {
          console.error('[dsh-restart] could not register dictionaries', error)
        }
        try {
          translate = ctx.locale.bind(NS)
        } catch (error) {
          console.error('[dsh-restart] locale is unavailable', error)
        }
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register(
            {
              name: 'shell.overlay',
              id: 'dsh-restart',
              order: 50,
              locale: NS,
            },
            (props) =>
              h(SafeBoundary, null, h(RestartControl, { ...props, dsrTranslate: translate })),
          ),
        )
      },
    }
  },
})

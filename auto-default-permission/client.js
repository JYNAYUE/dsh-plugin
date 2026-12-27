window.__ModuleLoader__.load({
  id: '@local/dsh-auto-default-permission',
  factory(require) {
    const React = require('react')
    const { IconChevronDownOutlineRegular, Menu, RiskConfirmation } = require('@deepseek-ai/dsh-client-ui-primitives/client')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React
    const NS = 'autoDefaultPermission'
    const ROUTE = '/auto-default-permission'
    const AUTO = 'auto'
    const FULL = 'danger-full-access'

    const zh = {
      title: '会话默认权限',
      description: '选择新会话的默认权限模式',
      loading: '加载中',
      retry: '重试',
      unavailable: '不可用',
      loadError: '无法读取默认权限：{message}',
      saveError: '保存失败：{message}',
      'preset.readOnly': '仅可查看',
      'preset.workspaceWrite': '工作区内修改',
      'preset.fullAccess': '完全权限',
      'auto.label': '自动审查',
      'close': '关闭',
      'confirm.title': '确认启用完全权限？',
      'confirm.description': '启用完全权限后，新会话将减少确认步骤，并且可以直接执行更多操作，包括敏感操作、文件修改或外部命令。仅建议在你信任后续任务时使用。',
      'confirm.acknowledge': '我已了解风险，并愿意继续',
      'confirm.cancel': '取消',
      'confirm.enable': '启用完全权限',
      'auto.confirm.title': '确认启用自动审查（实验）？',
      'auto.confirm.description': '自动审查不使用沙箱。每次原生工具调用和 PTC 内层调用前，都会由与当前 agent 相同的模型进行审查；审查拒绝的调用由你批准或拒绝。此功能仍属实验性，可能误放行或误拒绝，并会消耗额外 token。',
      'auto.confirm.acknowledge': '我已了解这些风险，并愿意继续',
      'auto.confirm.enable': '启用自动审查',
    }
    const en = {
      title: 'Default session permission',
      description: 'Choose the default permission mode for new sessions',
      loading: 'Loading',
      retry: 'Retry',
      unavailable: 'Unavailable',
      loadError: 'Could not read the default permission: {message}',
      saveError: 'Could not save: {message}',
      'preset.readOnly': 'Read Only',
      'preset.workspaceWrite': 'Workspace Write',
      'preset.fullAccess': 'Full access',
      'auto.label': 'Auto review',
      'close': 'Close',
      'confirm.title': 'Enable Full access?',
      'confirm.description': 'Full access lets new sessions reduce confirmation steps and perform more actions directly, including sensitive operations, file changes, or external commands. Only use it when you trust subsequent tasks.',
      'confirm.acknowledge': 'I understand the risks and want to continue',
      'confirm.cancel': 'Cancel',
      'confirm.enable': 'Enable Full access',
      'auto.confirm.title': 'Enable Auto review (experimental)?',
      'auto.confirm.description': 'Auto review runs without a sandbox. Before every native tool call and PTC inner call, the same model as the current agent reviews whether to allow it; you approve or reject each call it denies. This feature is experimental, can falsely allow or deny actions, and uses additional tokens.',
      'auto.confirm.acknowledge': 'I understand these risks and want to continue',
      'auto.confirm.enable': 'Enable Auto review',
    }
    const CSS = [
      ".adp-row{display:flex;align-items:center;gap:8px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2);}",
      ".adp-rowText{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;padding-right:48px;}",
      "@media(max-width:767px){.adp-rowText{padding-right:16px;}}",
      ".adp-title{font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary);}",
      ".adp-desc{font-size:12px;font-weight:400;line-height:18px;color:var(--dsw-alias-label-tertiary);}",
      ".adp-descError{color:var(--dsw-alias-label-danger,#d33);}",
      ".adp-selector{display:inline-flex;align-items:center;gap:12px;height:36px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);cursor:pointer;white-space:nowrap;}",
      "@media(hover:hover){.adp-selector:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}}",
      ".adp-selector:focus-visible,.adp-retry:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}",
      ".adp-selector:disabled{cursor:default;}",
      ".adp-chevron{flex:none;}",
      ".adp-retry{height:36px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;cursor:pointer;}",
    ].join('\n')


    function fallbackT(key) { return zh[key] || key }
    function fmt(t, key, message) { return String(t(key)).replace('{message}', String(message)) }
    function errorText(error) { return error instanceof Error ? error.message : String(error) }

    function optionLabel(option, t) {
      const value = option && option.value ? option.value : ''
      if (value === 'read-only') return t('preset.readOnly')
      if (value === 'workspace-write') return t('preset.workspaceWrite')
      if (value === FULL) return t('preset.fullAccess')
      if (value === AUTO) return t('auto.label')
      return option && option.name ? option.name : value
    }

    function PermissionDefaultRow(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const [state, setState] = useState({ status: 'loading', currentValue: '', options: [], autoAvailable: false, error: null })
      const [open, setOpen] = useState(false)
      const [saving, setSaving] = useState(false)
      const [saveError, setSaveError] = useState(null)
      const [confirming, setConfirming] = useState(null)
      const [acknowledged, setAcknowledged] = useState(false)
      const seq = useRef(0)
      const mounted = useRef(true)

      useEffect(() => {
        mounted.current = true
        return () => { mounted.current = false; seq.current += 1 }
      }, [])

      const load = useCallback(async () => {
        const mine = ++seq.current
        setSaveError(null)
        setState(previous => ({ ...previous, status: 'loading', error: null }))
        try {
          const response = await fetch(ROUTE, {
            method: 'GET', cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' },
          })
          const data = await response.json().catch(() => null)
          if (!response.ok || !data || !Array.isArray(data.options)) {
            throw new Error(data && data.error ? data.error : 'HTTP ' + response.status)
          }
          if (data.ready === false) throw new Error('Host default permission bridge is not active')
          if (mine !== seq.current || !mounted.current) return
          setState({ status: 'ready', currentValue: data.currentValue, options: data.options, autoAvailable: !!data.autoAvailable, error: null })
        } catch (error) {
          if (mine !== seq.current || !mounted.current) return
          setState(previous => ({ ...previous, status: 'error', error: errorText(error) }))
        }
      }, [])

      useEffect(() => { void load() }, [load])

      const save = useCallback(async preset => {
        if (!mounted.current || saving) return
        const mine = ++seq.current
        setSaving(true)
        setSaveError(null)
        try {
          const response = await fetch(ROUTE, {
            method: 'POST', cache: 'no-store', credentials: 'same-origin',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ preset }),
          })
          const data = await response.json().catch(() => null)
          if (!response.ok || !data || !Array.isArray(data.options)) {
            throw new Error(data && data.error ? data.error : 'HTTP ' + response.status)
          }
          if (mine !== seq.current || !mounted.current) return
          setState({ status: 'ready', currentValue: data.currentValue, options: data.options, autoAvailable: !!data.autoAvailable, error: null })
        } catch (error) {
          if (mine === seq.current && mounted.current) setSaveError(errorText(error))
        } finally {
          if (mine === seq.current && mounted.current) setSaving(false)
        }
      }, [saving])

      const closeMenu = useCallback(() => { setOpen(false) }, [])
      const selectPreset = useCallback(id => {
        setOpen(false)
        if (id === state.currentValue) return
        if (id === AUTO || id === FULL) {
          setAcknowledged(false)
          setConfirming(id)
          return
        }
        void save(id)
      }, [save, state.currentValue])
      const cancelRisk = useCallback(() => {
        setAcknowledged(false)
        setConfirming(null)
      }, [])
      const confirmRisk = useCallback(() => {
        const chosen = confirming
        setAcknowledged(false)
        setConfirming(null)
        if (chosen) void save(chosen)
      }, [confirming, save])

      const hasError = state.status === 'error'
      const busy = state.status === 'loading' || saving || confirming !== null
      const selected = state.options.find(option => option.value === state.currentValue)
      const label = selected !== undefined ? optionLabel(selected, t) : (busy || hasError ? t('loading') : t('unavailable'))
      let description = t('description')
      let descriptionClass = 'adp-desc'
      if (hasError) {
        description = fmt(t, 'loadError', state.error)
        descriptionClass += ' adp-descError'
      } else if (saveError !== null) {
        description = fmt(t, 'saveError', saveError)
        descriptionClass += ' adp-descError'
      }

      const isAutoRisk = confirming === AUTO
      const selector = h(Menu, {
        open,
        onClose: closeMenu,
        items: state.options.map(option => ({ id: option.value, label: optionLabel(option, t) })),
        selectedId: state.currentValue,
        onSelect: selectPreset,
        align: 'end',
        portal: true,
        anchor: h('button', {
          type: 'button',
          className: 'adp-selector',
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          disabled: busy || hasError || state.options.length === 0,
          onClick: () => { setOpen(value => !value) },
        }, label, h(IconChevronDownOutlineRegular, { className: 'adp-chevron' }))
      })

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', { className: 'adp-row' },
          h('div', { className: 'adp-rowText' },
            h('div', { className: 'adp-title' }, t('title')),
            h('div', { className: descriptionClass, role: descriptionClass.includes('Error') ? 'alert' : undefined }, description)
          ),
          hasError
            ? h('button', { type: 'button', className: 'adp-retry', onClick: () => { void load() } }, t('retry'))
            : selector
        ),
        h(RiskConfirmation, {
          open: confirming !== null,
          title: t(isAutoRisk ? 'auto.confirm.title' : 'confirm.title'),
          description: t(isAutoRisk ? 'auto.confirm.description' : 'confirm.description'),
          acknowledgeLabel: t(isAutoRisk ? 'auto.confirm.acknowledge' : 'confirm.acknowledge'),
          cancelLabel: t('confirm.cancel'),
          closeLabel: t('close'),
          confirmLabel: t(isAutoRisk ? 'auto.confirm.enable' : 'confirm.enable'),
          acknowledged,
          disabled: saving,
          onAcknowledgedChange: setAcknowledged,
          onCancel: cancelRisk,
          onConfirm: confirmRisk,
        })
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'auto-default-permission: dictionaries')
        ctx.slots.inject('settings.general.group.display.item', () => ctx.slots.register({
          name: 'settings.general.group.display.item',
          id: 'permission',
          order: 0,
          priority: -1,
          locale: NS,
        }, PermissionDefaultRow))
      },
    }
  },
})
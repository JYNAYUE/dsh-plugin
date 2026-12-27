// Client-half self test for the dsh-restart bundle (no browser required).
// Run: node test/dsh-restart-client.test.mjs
import assert from 'node:assert/strict'

let loadedDefinition = null

globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      loadedDefinition = definition
    },
  },
  location: { protocol: 'dsh-app:' },
}

globalThis.document = {
  documentElement: {
    hasAttribute: (name) => name === 'data-windows-titlebar',
  },
  addEventListener() {},
  removeEventListener() {},
}

const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  Component: class {
    constructor(props) {
      this.props = props
      this.state = {}
    }
  },
  useRef: (initial) => ({ current: initial }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
}

const registered = []
const registeredDictionaries = []

const ctx = {
  locale: {
    register(namespace, dictionaries) {
      registeredDictionaries.push({ namespace, dictionaries })
    },
    bind() {
      return (key) => `t:${key}`
    },
  },
  slots: {
    inject(name, callback) {
      assert.equal(name, 'shell.overlay')
      callback()
    },
    register(options, renderer) {
      registered.push({ options, renderer })
      return () => {}
    },
  },
}

// The bundle file calls window.__ModuleLoader__.load at evaluation time.
await import(new URL('../dsh-restart/client.js', import.meta.url).href)

assert.ok(loadedDefinition !== null, 'the bundle registers a module definition')
assert.equal(loadedDefinition.id, '@local/dsh-restart')
console.log('module id:', loadedDefinition.id)

const factory = loadedDefinition.factory
const plugin = await factory((specifier) => {
  assert.equal(specifier, 'react')
  return React
})

assert.ok(plugin && typeof plugin.apply === 'function')
assert.ok(Array.isArray(plugin.inject) && plugin.inject.includes('slots') && plugin.inject.includes('locale'))
plugin.apply(ctx)

assert.equal(registered.length, 1, 'one overlay entry registers')
const entry = registered[0]
assert.equal(entry.options.name, 'shell.overlay')
assert.equal(entry.options.id, 'dsh-restart')
assert.equal(typeof entry.renderer, 'function')
console.log('overlay entry:', entry.options.id, 'order', entry.options.order)

assert.equal(registeredDictionaries.length, 1)
assert.equal(registeredDictionaries[0].namespace, 'dshRestart')
assert.ok(registeredDictionaries[0].dictionaries.zh['button.label'])
assert.ok(registeredDictionaries[0].dictionaries.en['button.label'])
console.log('dictionaries:', Object.keys(registeredDictionaries[0].dictionaries).join(', '))

// Render the control with stub standard props: it must produce the chrome dock
// with the trigger and no popover while closed.
const tree = entry.renderer({ dsrTranslate: (key) => key })
assert.ok(tree && typeof tree === 'object', 'renderer returns an element')
assert.equal(typeof tree.type, 'function', 'an error boundary wraps the control')
assert.ok(Array.isArray(tree.children) && tree.children.length === 1)
const controlElement = tree.children[0]
assert.equal(typeof controlElement.type, 'function', 'the control is a component')
const dock = controlElement.type(controlElement.props)
assert.equal(dock.type, 'div')
assert.equal(dock.props.className, 'dsr-dock')
assert.ok(dock.props.ref, 'the dock owns the outside-click root')
const trigger = dock.children.find((child) => child !== null && child.type === 'button')
assert.ok(trigger, 'the dock renders the trigger button')
assert.ok(trigger.props.ref, 'the trigger keeps a focus ref')
assert.notEqual(trigger.props.ref, dock.props.ref, 'the trigger ref is not the outside-click root')
assert.equal(trigger.props['aria-label'], 't:button.label')
assert.equal(trigger.props.disabled, false)
assert.ok(trigger.children[0], 'the trigger renders the restart glyph')
const popover = dock.children.find((child) => child !== null && child.props && child.props.className === 'dsr-popover')
assert.equal(popover, undefined, 'the popover stays closed initially')
console.log('control renders: dock + trigger, popover closed')

// Non-Desktop environments register nothing.
const hidden = []
const desktopDocument = globalThis.document
globalThis.document = {
  documentElement: { hasAttribute: () => false },
  addEventListener() {},
  removeEventListener() {},
}
window.location.protocol = 'http:'
plugin.apply({
  locale: { register() {}, bind: () => (key) => key },
  slots: {
    inject: () => assert.fail('no slot injection outside the Desktop title band'),
    register: () => assert.fail('no slot registration outside the Desktop title band'),
  },
})
globalThis.document = desktopDocument
console.log('hidden outside the Desktop title band: ok')

console.log('client test passed')

/**
 * Checks for the deck's keyboard rules (src/lib/deckKeys.ts): which key does
 * what, and when a key is left alone (browser shortcuts, auto-repeat, typing,
 * focused controls, a covered deck).
 * Run: npm run check:keys
 */
import assert from 'node:assert/strict'
import { createFocusTracker, deckKeyAction, deckKeyRepeat, holdRelease } from '../src/lib/deckKeys.ts'
import type { KeyInfo, KeyTarget } from '../src/lib/deckKeys.ts'

let count = 0
function check(name: string, fn: () => void): void {
  try {
    fn()
    count++
  } catch (err) {
    console.error(`FAIL check: ${name}`)
    console.error(err)
    process.exit(1)
  }
}

const k = (key: string, o: Partial<KeyInfo> = {}): KeyInfo => ({ key, repeat: false, metaKey: false, ctrlKey: false, altKey: false, ...o })
const el = (tag: string, o: Partial<NonNullable<KeyTarget>> = {}): KeyTarget => ({ tag, type: null, role: null, editable: false, focusVisible: false, ...o })

check('the keys', () => {
  const m = { ' ': 'space', Enter: 'enter', e: 'eject', E: 'eject', s: 'stop', f: 'ff', R: 'rewind', ArrowLeft: 'left', ArrowRight: 'right' }
  for (const [key, a] of Object.entries(m)) assert.equal(deckKeyAction(k(key), null, false), a, key)
  assert.equal(deckKeyAction(k('x'), null, false), null)
})

check("browser shortcuts stay the browser's", () => {
  assert.equal(deckKeyAction(k('f', { metaKey: true }), null, false), null)
  assert.equal(deckKeyAction(k('r', { ctrlKey: true }), null, false), null)
  assert.equal(deckKeyAction(k('e', { altKey: true }), null, false), null)
})

check('covered deck: nothing', () => {
  assert.equal(deckKeyAction(k(' '), null, true), null)
  assert.equal(deckKeyAction(k('ArrowRight'), null, true), null)
})

check('auto-repeat: only the arrows', () => {
  assert.equal(deckKeyAction(k(' ', { repeat: true }), null, false), null)
  assert.equal(deckKeyAction(k('f', { repeat: true }), null, false), null)
  assert.equal(deckKeyAction(k('ArrowRight', { repeat: true }), null, false), 'right')
})

check('text fields take every key', () => {
  for (const t of [el('input', { type: 'text' }), el('input', { type: 'search' }), el('textarea'), el('select'), el('div', { editable: true })]) {
    assert.equal(deckKeyAction(k('e'), t, false), null)
    assert.equal(deckKeyAction(k(' '), t, false), null)
  }
})

check('a focused slider keeps its arrows only', () => {
  const r = el('input', { type: 'range' })
  assert.equal(deckKeyAction(k('ArrowLeft'), r, false), null)
  assert.equal(deckKeyAction(k(' '), r, false), 'space')
  assert.equal(deckKeyAction(k('e'), r, false), 'eject')
})

check('a Tab-focused control keeps Space and Enter', () => {
  for (const t of [el('button', { focusVisible: true }), el('a', { focusVisible: true }), el('input', { type: 'checkbox', focusVisible: true }), el('div', { role: 'option', focusVisible: true })]) {
    assert.equal(deckKeyAction(k(' '), t, false), null)
    assert.equal(deckKeyAction(k('Enter'), t, false), null)
    assert.equal(deckKeyAction(k('e'), t, false), 'eject')
    assert.equal(deckKeyAction(k('ArrowRight'), t, false), 'right')
  }
})

check('a mouse-focused button does not', () => {
  const b = el('button')
  assert.equal(deckKeyAction(k(' '), b, false), 'space')
  assert.equal(deckKeyAction(k('Enter'), b, false), 'enter')
})

check('hold release', () => {
  assert.equal(holdRelease('f'), 'ff')
  assert.equal(holdRelease('R'), 'rewind')
  assert.equal(holdRelease(' '), null)
})

check('a held deck key is swallowed, not run again', () => {
  assert.equal(deckKeyRepeat(k(' ', { repeat: true }), el('button'), false), 'space')
  assert.equal(deckKeyRepeat(k('Enter', { repeat: true }), null, false), 'enter')
  assert.equal(deckKeyRepeat(k(' ', { repeat: true }), el('button', { focusVisible: true }), false), null) // the control's own key
  assert.equal(deckKeyRepeat(k(' '), null, false), null) // not a repeat
  assert.equal(deckKeyRepeat(k('ArrowRight', { repeat: true }), null, false), null) // arrows repeat as actions
  assert.equal(deckKeyRepeat(k(' ', { repeat: true, metaKey: true }), null, false), null)
})

check('a real KeyboardEvent (fields on its prototype) is read correctly', () => {
  class FakeKeyboardEvent {
    #key: string
    #repeat: boolean
    constructor(key: string, repeat: boolean) { this.#key = key; this.#repeat = repeat }
    get key() { return this.#key }
    get repeat() { return this.#repeat }
    get metaKey() { return false }
    get ctrlKey() { return false }
    get altKey() { return false }
  }
  assert.equal(deckKeyAction(new FakeKeyboardEvent(' ', false), null, false), 'space')
  assert.equal(deckKeyRepeat(new FakeKeyboardEvent(' ', true), el('button'), false), 'space')
})

check('focus tracker: a clicked control is mouse-focused, a Tabbed one is not', () => {
  const t = createFocusTracker<string>()
  t.pointerDown(null); t.focusIn('play')
  assert.equal(t.pointerFocused('play'), true)
  t.keyDown('Tab'); t.focusIn('reset')
  assert.equal(t.pointerFocused('reset'), false)
})

check('focus tracker: coming back to the window keeps a click a click', () => {
  const t = createFocusTracker<string>()
  t.pointerDown(null); t.focusIn('play')
  t.windowBlur('play'); t.focusIn('play') // the browser re-fires focusin on return
  assert.equal(t.pointerFocused('play'), true)
  t.keyDown('Tab'); t.focusIn('pause')
  t.windowBlur('pause'); t.focusIn('pause')
  assert.equal(t.pointerFocused('pause'), false)
})

check('focus tracker: clicking the control that already has focus', () => {
  const t = createFocusTracker<string>()
  t.keyDown('Tab'); t.focusIn('play')
  assert.equal(t.pointerFocused('play'), false)
  t.pointerDown('play') // no focusin: it already had focus
  assert.equal(t.pointerFocused('play'), true)
})

console.log(`ok ${count} checks`)

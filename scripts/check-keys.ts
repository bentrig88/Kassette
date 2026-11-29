/**
 * Checks for the deck's keyboard rules (src/lib/deckKeys.ts): which key does
 * what, and when a key is left alone (browser shortcuts, auto-repeat, typing,
 * focused controls, a covered deck).
 * Run: npm run check:keys
 */
import assert from 'node:assert/strict'
import { deckKeyAction, holdRelease } from '../src/lib/deckKeys.ts'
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

console.log(`ok ${count} checks`)

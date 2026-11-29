/**
 * The deck's keyboard rules: which key does what, and when a key is left
 * alone. Pure — no imports — so `npm run check:keys` runs it under Node
 * (scripts/check-keys.ts). `useDeckKeys` feeds it the event, a description of
 * the focused element and whether the deck is covered.
 */

export type DeckAction = 'left' | 'right' | 'space' | 'enter' | 'eject' | 'stop' | 'ff' | 'rewind'

/** The focused element, described (null: nothing focused, or the page body). */
export type KeyTarget = {
  tag: string
  type: string | null
  role: string | null
  editable: boolean
  /** Reached with the keyboard (Tab), not merely left focused by a mouse / touch press. */
  focusVisible: boolean
} | null

export type KeyInfo = { key: string; repeat: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }

const KEYS: Record<string, DeckAction> = {
  ' ': 'space', enter: 'enter', e: 'eject', s: 'stop', f: 'ff', r: 'rewind', arrowleft: 'left', arrowright: 'right',
}

/** `<input>` types you don't type into; any other input type is a text field. */
const NON_TEXT_INPUTS = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image'])

/** Roles whose Space / Enter belong to the control. */
const CONTROL_ROLES = new Set(['button', 'checkbox', 'switch', 'option', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab'])

function isTextField(t: NonNullable<KeyTarget>): boolean {
  if (t.editable || t.tag === 'textarea' || t.tag === 'select') return true
  return t.tag === 'input' && !NON_TEXT_INPUTS.has(t.type ?? 'text')
}

function isControl(t: NonNullable<KeyTarget>): boolean {
  if (t.tag === 'button' || t.tag === 'a') return true
  if (t.tag === 'input' && (t.type === 'checkbox' || t.type === 'radio' || t.type === 'button' || t.type === 'submit' || t.type === 'reset')) return true
  return t.role !== null && CONTROL_ROLES.has(t.role)
}

/** The deck action for a key-down, or null when the key isn't the deck's to take. */
export function deckKeyAction(e: KeyInfo, target: KeyTarget, covered: boolean): DeckAction | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null // Cmd+F, Cmd+R… stay the browser's
  if (covered) return null // the sign-up card or the loading screen is over the deck
  if (target && isTextField(target)) return null
  const action = KEYS[e.key.toLowerCase()] ?? null
  if (!action) return null
  const arrow = action === 'left' || action === 'right'
  if (arrow && target?.tag === 'input' && target.type === 'range') return null // the slider's own arrows
  if ((action === 'space' || action === 'enter') && target?.focusVisible && isControl(target)) return null
  if (e.repeat && !arrow) return null // holding Space must not toggle over and over
  return action
}

/** The hold a key-up ends (F / R), or null. */
export function holdRelease(key: string): 'ff' | 'rewind' | null {
  const k = key.toLowerCase()
  return k === 'f' ? 'ff' : k === 'r' ? 'rewind' : null
}

/**
 * A key held past the OS repeat delay: the deck action its first press took,
 * or null. Its repeats must be swallowed (`preventDefault`) without running
 * the action again — otherwise a long Space press re-arms the mouse-focused
 * button it was taken from, and the browser presses it on key-up. Arrows
 * repeat as actions (`deckKeyAction`), so they're never swallowed here.
 */
export function deckKeyRepeat(e: KeyInfo, target: KeyTarget, covered: boolean): DeckAction | null {
  if (!e.repeat) return null
  // Field by field: a real KeyboardEvent keeps them on its prototype, so a spread copies nothing.
  const first: KeyInfo = { key: e.key, repeat: false, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey }
  const action = deckKeyAction(first, target, covered)
  return action === 'left' || action === 'right' ? null : action
}

/**
 * Whether the focused control got its focus from a pointer or the keyboard.
 * `:focus-visible` can't tell: Chrome marks the focused element focus-visible
 * on the key-down itself, before any listener runs. The input mode flips to
 * pointer on a pointer press and to keyboard on Tab; focus that arrives in
 * pointer mode is pointer focus. Two cases the timing of focus events gets
 * wrong: coming back to the window re-fires focusin on the element that
 * already had focus (keep what it was), and clicking the control that already
 * has focus fires no focusin at all (`pointerDown(active)`).
 */
export function createFocusTracker<T>() {
  let mode: 'pointer' | 'keyboard' = 'keyboard'
  let byPointer: T | null = null
  let blurredWith: T | null = null
  return {
    /** A pointer press; `alreadyFocused`: the focused element, when the press landed inside it. */
    pointerDown(alreadyFocused: T | null) {
      mode = 'pointer'
      if (alreadyFocused !== null) byPointer = alreadyFocused
    },
    keyDown(key: string) { if (key === 'Tab') mode = 'keyboard' },
    /** The window lost focus while `active` was focused. */
    windowBlur(active: T | null) { blurredWith = active },
    focusIn(el: T) {
      const returning = el === blurredWith
      blurredWith = null
      if (returning) return
      byPointer = mode === 'pointer' ? el : null
    },
    pointerFocused(el: T): boolean { return el === byPointer },
  }
}

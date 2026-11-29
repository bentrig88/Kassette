import { useEffect, useRef } from 'react'
import { createFocusTracker, deckKeyAction, deckKeyRepeat, holdRelease } from '../lib/deckKeys'
import type { DeckAction, KeyTarget } from '../lib/deckKeys'

/** What a key does; a key with no handler here is left to the page. */
export type DeckKeyHandlers = Partial<Record<'left' | 'right' | 'space' | 'enter' | 'eject' | 'stop', () => void>> & {
  ffStart?: () => void
  ffEnd?: () => void
  rewindStart?: () => void
  rewindEnd?: () => void
}

// How the focused element got its focus (lib/deckKeys createFocusTracker):
// Chrome leaves a clicked button focused, and `:focus-visible` can't tell a
// click from Tab at key-down time.
const focus = createFocusTracker<Element>()
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => {
    const active = document.activeElement
    focus.pointerDown(active && e.target instanceof Node && active.contains(e.target) ? active : null)
  }, true)
  window.addEventListener('keydown', (e) => focus.keyDown(e.key), true)
  window.addEventListener('blur', (e) => { if (e.target === window) focus.windowBlur(document.activeElement) }, true)
  document.addEventListener('focusin', (e) => { if (e.target instanceof Element) focus.focusIn(e.target) }, true)
}

/** The focused element, as lib/deckKeys sees it (null: nothing, or the page body). */
export function describeFocus(el: Element | null): KeyTarget {
  if (!el || el === document.body || el === document.documentElement) return null
  return {
    tag: el.tagName.toLowerCase(),
    type: el.getAttribute('type'),
    role: el.getAttribute('role'),
    editable: el instanceof HTMLElement && el.isContentEditable,
    focusVisible: !focus.pointerFocused(el), // reached with the keyboard, not left focused by a click
  }
}

/** The sign-up card (any modal dialog) or the loading screen is over the deck. */
function deckCovered(): boolean {
  return document.querySelector('[aria-modal="true"], .ls-root') !== null
}

/**
 * The deck's keyboard: ← → Space Enter E S and hold F / R (rules in
 * lib/deckKeys.ts). The carousel and CassettePlayer each pass the handlers
 * they own and are enabled in turn (no tape / tape in). A held F / R is also
 * released when the window loses focus or the tab is hidden — its key-up
 * would never arrive, leaving the tape at 8× or muted.
 */
export function useDeckKeys(handlers: DeckKeyHandlers, enabled: boolean): void {
  const latest = useRef(handlers)
  useEffect(() => { latest.current = handlers })

  useEffect(() => {
    if (!enabled) return
    const held = new Set<'ff' | 'rewind'>()
    const end = (hold: 'ff' | 'rewind') => {
      if (!held.delete(hold)) return
      ;(hold === 'ff' ? latest.current.ffEnd : latest.current.rewindEnd)?.()
    }
    const endAll = () => { end('ff'); end('rewind') }

    const handlerFor = (action: DeckAction) => {
      const h = latest.current
      return action === 'ff' ? h.ffStart : action === 'rewind' ? h.rewindStart : h[action]
    }
    function onKeyDown(e: KeyboardEvent) {
      const target = describeFocus(document.activeElement)
      const covered = deckCovered()
      const action = deckKeyAction(e, target, covered)
      if (!action) {
        // A deck key held down: swallow its repeats too, or the browser re-arms
        // the mouse-focused button and presses it on key-up.
        const repeated = deckKeyRepeat(e, target, covered)
        if (repeated && handlerFor(repeated)) e.preventDefault()
        return
      }
      const fn = handlerFor(action)
      if (!fn) return
      e.preventDefault() // Space would scroll; a mouse-focused button would be pressed again
      if (action === 'ff' || action === 'rewind') held.add(action)
      fn()
    }
    function onKeyUp(e: KeyboardEvent) {
      const hold = holdRelease(e.key)
      if (hold) end(hold)
    }
    function onHidden() { if (document.hidden) endAll() }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', endAll)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      endAll()
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', endAll)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [enabled])
}

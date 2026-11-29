# Keyboard Control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Space / Enter / E / S / hold F / hold R (plus the existing arrows) drive the deck and the carousel like pressing their buttons, and stay out of the way of focused controls, browser shortcuts, the sign-up card, the loading screen and the flip.

**Architecture:** A pure module (`src/lib/deckKeys.ts`, Node-checked) turns a key event + a description of the focused element + "is the deck covered" into a deck action or nothing. One hook (`src/hooks/useDeckKeys.ts`, replacing `useKeyboardNav`) listens on `window`, applies it and calls the owner's handlers; the carousel owns Enter and the arrows before insert, CassettePlayer owns everything after.

**Tech Stack:** React 19 + TypeScript (`verbatimModuleSyntax`), Zustand v5, Node `--experimental-strip-types` for checks.

**Spec:** `docs/superpowers/specs/2026-11-29-keyboard-control-design.md`

## Global Constraints
- Keys: Space = play / pause / resume (from stopped or a side's end it is PLAY: start, or flip); Enter = Insert Tape; E = eject; S = stop; hold F / R = fast-forward / rewind; ← → unchanged.
- Match `e.key` case-insensitively for letters (`'E'` with Shift or Caps Lock counts); Space is `e.key === ' '`.
- Ignore: Cmd / Ctrl / Alt held; auto-repeat (except the arrows, which repeat as today); text fields (text-type input, textarea, select, contenteditable: every key); a focused range input (arrows only); a button / link / checkbox / radio / `role` button|checkbox|switch|option|menuitem|menuitemcheckbox|menuitemradio|tab with **`:focus-visible`** (Space and Enter only); the deck covered (`[aria-modal="true"]` or `.ls-root` in the document); the flip (`flipping`) — silently.
- A handled key calls `preventDefault()`; with mouse focus on a button (not `:focus-visible`) that also stops the browser re-pressing it.
- A key shows its button's press (`pressedBtn`) and click: `playReg()`, E `playEject()`. Single-press keys flash the press for 150 ms; F / R hold it until released.
- F / R release on key-up, and also on window `blur` and on `visibilitychange` to hidden.
- Tooltips (`title`) and `aria-keyshortcuts`: REWIND `REWIND · hold R` / `R`; STOP `STOP · S` / `S`; PAUSE `PAUSE · Space` / `Space`; PLAY `PLAY · Space` / `Space`; F.F `F.F · hold F` / `F`; EJECT `EJECT · E` / `E`; Insert Tape `Insert tape · Enter` / `Enter`.
- Gates per task: `npm run check:keys` (once it exists), `npm run check:side`, `npm run check:token`, `npm run lint`, `npm run build`. One commit per task, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Browser checks run signed out on this worktree's dev server, port **5174** (`npm run dev -- --port 5174 --strictPort`, Terminal panel tab), `http://localhost:5174/?try&side-ms=90000`. Real key presses go through the browser tool's `key` action (synthetic `KeyboardEvent`s don't move focus or trigger `:focus-visible`).

## Review Focus
1. **A held F / R whose key-up never arrives** (Cmd+Tab, switching tabs, clicking another window): the tape must come back to normal speed and sound. Task 2 (blur / visibilitychange release; browser check).
2. **Space right after a mouse click on PLAY, PAUSE, RESET or AUTO-REV:** Space must play / pause, not press the clicked button again (PLAY while playing = stop; AUTO-REV would toggle back). Task 1 (focusVisible check) + Task 2 (browser check).
3. **Enter while the Insert Tape button isn't showing** (during the lift / flight, under the loading screen, with the inserted tape focused): no second insert, nothing hidden inserted. Task 2 (carousel guard; browser check).
4. **Space while the deck is loading a song:** nothing (PLAY's handler would re-issue the queue). Task 2 (Space handler; browser check).
5. **Keys while the sign-up card is open, including Tab-focused card buttons:** the deck ignores them; Space / Enter press the focused card button as usual. Task 1 (`covered`) + Task 2 (browser check).

---

### Task 1: Key rules (pure) + checks

**Files:**
- Create: `src/lib/deckKeys.ts`, `scripts/check-keys.ts`
- Modify: `package.json` (script `"check:keys": "node --experimental-strip-types scripts/check-keys.ts"`)

**Interfaces:**
- Produces (`src/lib/deckKeys.ts`, no imports):
  - `type DeckAction = 'left' | 'right' | 'space' | 'enter' | 'eject' | 'stop' | 'ff' | 'rewind'`
  - `type KeyTarget = { tag: string; type: string | null; role: string | null; editable: boolean; focusVisible: boolean } | null` (`tag` lower-case; `null` = nothing focused / body)
  - `type KeyInfo = { key: string; repeat: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }`
  - `deckKeyAction(e: KeyInfo, target: KeyTarget, covered: boolean): DeckAction | null`
  - `holdRelease(key: string): 'ff' | 'rewind' | null` — `f`/`F` → `'ff'`, `r`/`R` → `'rewind'`, else null (key-up; no other conditions)

- [ ] **Step 1: Write `scripts/check-keys.ts`** (the `check(name, fn)` harness of `scripts/check-side.ts`; helpers `const k = (key: string, o: Partial<KeyInfo> = {}) => ({ key, repeat: false, metaKey: false, ctrlKey: false, altKey: false, ...o })`, `const el = (tag: string, o: Partial<NonNullable<KeyTarget>> = {}) => ({ tag, type: null, role: null, editable: false, focusVisible: false, ...o })`)
```ts
check('the keys', () => { const m = { ' ': 'space', Enter: 'enter', e: 'eject', E: 'eject', s: 'stop', f: 'ff', R: 'rewind', ArrowLeft: 'left', ArrowRight: 'right' }; for (const [key, a] of Object.entries(m)) assert.equal(deckKeyAction(k(key), null, false), a, key); assert.equal(deckKeyAction(k('x'), null, false), null) })
check('browser shortcuts stay the browser\'s', () => { assert.equal(deckKeyAction(k('f', { metaKey: true }), null, false), null); assert.equal(deckKeyAction(k('r', { ctrlKey: true }), null, false), null); assert.equal(deckKeyAction(k('e', { altKey: true }), null, false), null) })
check('covered deck: nothing', () => { assert.equal(deckKeyAction(k(' '), null, true), null); assert.equal(deckKeyAction(k('ArrowRight'), null, true), null) })
check('auto-repeat: only the arrows', () => { assert.equal(deckKeyAction(k(' ', { repeat: true }), null, false), null); assert.equal(deckKeyAction(k('f', { repeat: true }), null, false), null); assert.equal(deckKeyAction(k('ArrowRight', { repeat: true }), null, false), 'right') })
check('text fields take every key', () => { for (const t of [el('input', { type: 'text' }), el('input', { type: 'search' }), el('textarea'), el('select'), el('div', { editable: true })]) { assert.equal(deckKeyAction(k('e'), t, false), null); assert.equal(deckKeyAction(k(' '), t, false), null) } })
check('a focused slider keeps its arrows only', () => { const r = el('input', { type: 'range' }); assert.equal(deckKeyAction(k('ArrowLeft'), r, false), null); assert.equal(deckKeyAction(k(' '), r, false), 'space'); assert.equal(deckKeyAction(k('e'), r, false), 'eject') })
check('a Tab-focused control keeps Space and Enter', () => { for (const t of [el('button', { focusVisible: true }), el('a', { focusVisible: true }), el('input', { type: 'checkbox', focusVisible: true }), el('div', { role: 'option', focusVisible: true })]) { assert.equal(deckKeyAction(k(' '), t, false), null); assert.equal(deckKeyAction(k('Enter'), t, false), null); assert.equal(deckKeyAction(k('e'), t, false), 'eject'); assert.equal(deckKeyAction(k('ArrowRight'), t, false), 'right') } })
check('a mouse-focused button does not', () => { const b = el('button'); assert.equal(deckKeyAction(k(' '), b, false), 'space'); assert.equal(deckKeyAction(k('Enter'), b, false), 'enter') })
check('hold release', () => { assert.equal(holdRelease('f'), 'ff'); assert.equal(holdRelease('R'), 'rewind'); assert.equal(holdRelease(' '), null) })
```

- [ ] **Step 2: RED** — `npm run check:keys` → fails to import `src/lib/deckKeys.ts`.

- [ ] **Step 3: Implement `deckKeyAction` and `holdRelease`** in `src/lib/deckKeys.ts` with the rules of Global Constraints, in that order (modifiers → covered → text field → key mapping → slider arrows → focus-visible control for Space / Enter → repeat). Non-text input types: `range`, `checkbox`, `radio`, `button`, `submit`, `reset`, `color`, `file`, `image`; any other `input` type is a text field.

- [ ] **Step 4: GREEN + gates** — `npm run check:keys && npm run check:side && npm run lint && npm run build` → all pass.

- [ ] **Step 5: Commit** — `feat(keys): key rules for the deck (checked)`

---

### Task 2: `useDeckKeys` in the carousel and the deck

**Files:**
- Create: `src/hooks/useDeckKeys.ts`
- Delete: `src/hooks/useKeyboardNav.ts`
- Modify: `src/components/CassetteCarousel.tsx`, `src/components/CassettePlayer.tsx`, `CLAUDE.md` (Project Structure hooks line; a short "Keyboard control" section; Dev Commands `check:keys`)

**Interfaces:**
- Consumes: Task 1's `deckKeyAction`, `holdRelease`, `DeckAction`, `KeyTarget`.
- Produces: `useDeckKeys(handlers: DeckKeyHandlers, enabled: boolean): void` with `type DeckKeyHandlers = Partial<Record<'left' | 'right' | 'space' | 'enter' | 'eject' | 'stop', () => void>> & { ffStart?: () => void; ffEnd?: () => void; rewindStart?: () => void; rewindEnd?: () => void }`; `describeFocus(el: Element | null): KeyTarget` (exported for the browser checks).

- [ ] **Step 1: The hook.** `window` `keydown`: `deckKeyAction(e, describeFocus(document.activeElement), !!document.querySelector('[aria-modal="true"], .ls-root'))`; map `ff` / `rewind` to `ffStart` / `rewindStart`; when the mapped handler exists, `preventDefault()` and call it. `keyup`: `holdRelease(e.key)` → the matching `*End` if that hold was started by this hook. `blur` and `visibilitychange` (hidden): end any started hold. Handlers are read through a ref (stable listener, latest closures). `describeFocus`: `null` for null / `document.body`; else lower-case `tagName`, `type` attribute (inputs), `role` attribute, `isContentEditable`, `matches(':focus-visible')`.

- [ ] **Step 2: Carousel.** Replace `useKeyboardNav(goLeft, goRight, !isInserted)` with `useDeckKeys({ left: goLeft, right: goRight, enter }, !isInserted)`; `enter` inserts `selectedCassette` only under the same condition that shows the Insert Tape button (`selectedCassette && !selectedIsInserted && !isInserting`). Insert Tape button: `title` / `aria-keyshortcuts` from Global Constraints.

- [ ] **Step 3: Deck.** Replace the `useKeyboardNav` call with `useDeckKeys({...}, isInserted)`, every handler returning at once while `flipping`:
  - `left` / `right`: as today (`playReg` + prev / next).
  - `space`: from the store's state — `sideEnded`, or `stopped` → flash `play`, `playReg`, `handlePlay()`; `playing` or `paused` → flash `pause`, `playReg`, `handlePause()`; `loading` → nothing.
  - `eject`: flash `eject`, `playEject`, `handleEject()`.
  - `stop`: unless `stopped` → flash `stop`, `playReg`, `handleStop()`.
  - `ffStart` / `rewindStart`: only while `playing` → `setPressedBtn('ff' | 'rewind')`, `playReg`, `startFF()` / `startFB()`; `ffEnd` / `rewindEnd` → `setPressedBtn(null)`, `stopFF()` / `stopFB()`.
  - `flashPress(name)`: `setPressedBtn(name)`, cleared after 150 ms (one timer in a ref, cleared on unmount).
  - The six buttons get `title` / `aria-keyshortcuts` from Global Constraints. Delete `src/hooks/useKeyboardNav.ts`.

- [ ] **Step 4: Gates** — `npm run check:keys && npm run check:side && npm run check:token && npm run lint && npm run build`.

- [ ] **Step 5: Browser check (5174, `/?try&side-ms=90000`, real keys via the browser tool)**
  - Carousel: ← → choose, Enter inserts (the flight runs); Enter again during the flight does nothing; Enter with the Tab-focused ‹ arrow presses that arrow, not Insert.
  - Deck: Space plays (PLAY latches, click sound), Space pauses, Space resumes; S stops; E ejects (eject sound) and the carousel returns; hold F → `__kassetteTry.player().element.playbackRate === 8`, release → 1; hold R → muted, release → seeks back, unmuted.
  - Hold F, then switch to another browser tab and back (or dispatch `blur` on `window`): rate 1. Same with R: unmuted.
  - Click PLAY with the mouse, then Space: pauses (doesn't stop). Click AUTO-REV, then Space: plays / pauses, AUTO-REV unchanged. Tab to RESET, Space: resets only.
  - Space during `loading` (press right after Enter-insert + Space): one start, no second queue. Space doesn't scroll the page.
  - Cmd+F opens find, no fast-forward. At END OF SIDE A, Space flips; Space / E / arrows during the flip: nothing, silent.
  - Sign-up card open (end of side B, signed out): Space / E do nothing to the deck; Tab to "Keep listening" + Enter closes the card.
  - Hover: tooltips show the keys.

- [ ] **Step 6: Commit** — `feat(keys): Space, Enter, E, S and hold F / R work the deck`

---

### Task 3: Benjamin's signed-in check
- [ ] **Step 1: Serve the branch on 5173** (stop main's dev server tab, run this worktree's `npm run dev -- --port 5173 --strictPort`) and hand Benjamin the checklist: Space / S / E / hold F / hold R on a real tape; Space after clicking PLAY; Space at the end of a side (`/?side-ms=600000`); Cmd+F / Cmd+R still the browser's.

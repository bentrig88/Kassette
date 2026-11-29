# Keyboard control: design (2026-11-29)

Proposal-list idea #11. A small change; approved by Benjamin as proposed.

## Intent
Play the deck without the mouse, and have it feel like pressing the hardware: a key presses the deck button you'd see, with its animation and click.

## The keys
| Key | Does | When |
|---|---|---|
| Space | Play / pause / resume; at a side's end, flip (= PLAY) | a tape is inserted |
| Enter | Insert the tape in front (= Insert Tape) | the selection screen, with the Insert Tape button showing |
| E | Eject | a tape is inserted |
| S | Stop (Claude's addition) | a tape is inserted and not stopped |
| Hold F / R | Fast-forward / rewind while held | playing (the buttons are disabled otherwise) |
| ← → | Unchanged: choose a tape / skip songs | as today |

Space from stopped or ended does what PLAY does (start, or flip); from playing it pauses; from paused it resumes — PAUSE's behaviour. (PLAY while playing stops on this deck; Space never stops: S does.)

## How keys behave (Claude's calls)
- **Like the buttons:** a key runs the button's own handler and shows its press (the `pressedBtn` animation, released on key-up) with its click sound (`playReg`; E uses `playEject`). F / R act exactly like holding F.F / REWIND: start on the first key-down, release on key-up, and also on window blur or the tab being hidden (a key-up that never arrives must not leave the tape at 8× or muted).
- **Out of the way** — a key does nothing when:
  - the focus is in a text field (text input, textarea, select, contenteditable): every key types there;
  - a slider (range input) has focus: the arrows move the slider, as today; the other keys still work;
  - a button, link, checkbox or role=button/checkbox/switch/option/menuitem has **keyboard** focus (reached with Tab): Space and Enter press that control, as the browser does. After a **mouse** click Chrome leaves the clicked button focused; there the deck keys win and the press is prevented — otherwise Space after clicking PLAY would press PLAY again (= stop), and after clicking AUTO-REV would toggle it back (found while writing this up). (Built: the hook tracks the input mode — pointer press vs Tab — and keeps it across a return to the window; `:focus-visible` can't tell, Chrome marks the element focus-visible on the key-down itself.)
  - Cmd, Ctrl or Alt is held (Cmd+F, Cmd+R, Cmd+E stay the browser's);
  - it is an auto-repeat (holding Space doesn't toggle play/pause over and over);
  - the deck is covered: the sign-up card (or any `aria-modal` dialog) is open, or the loading screen (`.ls-root`) is still up — so Enter can't insert a tape underneath it. The arrows get the same guard;
  - the tape is flipping (the handlers already ignore it; keys stay silent, like the arrows).
- A handled key calls `preventDefault` (Space would otherwise scroll the page).
- **Discoverable without clutter:** each deck button's tooltip names its key (`PLAY · Space`, `PAUSE · Space`, `STOP · S`, `EJECT · E`, `F.F · hold F`, `REWIND · hold R`; Insert Tape `· Enter`), with `aria-keyshortcuts`. No on-screen legend.

## Approaches
- **Extend the existing keyboard hooks (chosen).** `useKeyboardNav` already splits the arrows between the carousel (no tape) and the deck (tape in). One shared guard (`isKeyForDeck(e)` style) plus a deck-keys hook in CassettePlayer and Enter in CassetteCarousel, where the insert lives.
- **A shortcut library:** overkill for six keys, and it wouldn't know the deck's guards.
- **One global keymap module:** would have to reach into both the carousel's and the player's internals.

## Non-goals
Remapping keys; an on-screen legend; keys for the filters, the counter's RESET / AUTO-REV, the tape-type selector or volume.

## Checks (browser, signed out on 5174, try-it mode)
Each key on the deck and the carousel; the press animation and sound; Space doesn't scroll; RESET focused + Space only resets; Cmd+F doesn't fast-forward; nothing happens behind the sign-up card, on the loading screen or during the flip; holding F then switching tabs releases it (rate 1, not muted). Signed in on 5173: Benjamin's check.

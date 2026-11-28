# 3D Genre Tapes — Design

> **Built (2026-11-27)** on branch `genre-tapes-3d` — see CLAUDE.md "3D Genre Tapes" for how it works
> (stage projection + view-offset bay canvas for the pixel-identical hand-off, warm hidden bay canvas,
> artwork-alpha clear shells, off-axis lighting so printed dark shells stay dark).

## Intent
Roll the procedural 3D cassette out to the 8 genre tapes: the carousel, the tape in the player bay, and the
insert animation between them (a mix of 3D tape and 2D player).

## Decisions (agreed)
- **Looks — hybrid (C):**
  - 6 opaque designs (Rock, Hip-Hop, Electronic, Reggae, Classical, Jazz): the existing flattened artwork
    (`cassetteN-body-flat.webp`, 1115×700; each on its own layout, see "Fit to the artwork") is mapped onto the
    shell's front and back; edges use a colour sampled from the artwork. The genre sticker (bars, "A",
    genre, track count) is a canvas texture decal.
  - Folk (clear) and Pop (holographic): hollow shell in real transmissive plastic (iridescent for Pop)
    with a visible interior (packs/hubs, guide rollers, tape path, pressure pad, screw posts); only the
    label area of their artwork stays printed/opaque.
- **Carousel:** one shared WebGL canvas draws the visible tapes; the existing DOM items keep layout, drag,
  arrows and keyboard. 3D tapes mirror the current float, selection lift and the others' exit. The
  focused tape tilts toward the mouse; no spin in the carousel (drag scrolls). Shadows via the blurred
  silhouette technique, one pass for all tapes.
- **Player bay:** a small canvas in the cassette's slot (above the bay back, below the player's reels,
  door and hinges). Reels follow playback incl. FF/rewind. Not interactive.
- **Insert:** today's timing and SFX (lift with tilt 400 ms, flight 300 ms, door closes on landing). The
  flight is real 3D, drawn inside the player's bay layer so it passes UNDER the open door like the 2D
  tape did (first build drew it on the carousel overlay, on top of the door — fixed), handing off on
  landing to the bay canvas drawn identically at the same rect. Eject unchanged.
- **Fit to the artwork (follow-up fix):** the designs don't share one template, so each artwork is
  measured from its alpha (outline, hub holes, window, bottom holes) and its shell is cut to match;
  genre tapes carry no 3D screws or mouldings (the print has its own).
- **Fallback:** no WebGL → today's 2D tapes everywhere.
- **Dev:** `?player-preview` with sample cassettes for all 8 genres and Apple Music stand-ins where needed.
- Own branch (`genre-tapes-3d`), merged on request.

## Approaches considered (looks)
- A. Artwork on all 8 — fastest, faithful from the front; clear shells would look printed.
- B. Restyle all 8 as plain coloured shells with generated labels — consistent but loses the designs.
- **C. Hybrid — chosen:** A for the opaque designs, real clear / holographic materials for Folk and Pop.

## Risks
- Carousel performance with ~5 tapes on screen (measure).
- Clear shells: interior modelling + transmission cost.

# 3D Loading Tape — Design (experiment)

> **Outcome (2026-11-27):** adopted. The 3D tape is now the only loading tape; the 2D tape and the
> dev 2D/3D toggle were removed, with an error boundary falling back to an empty slot if WebGL or the
> lazy chunk fails. Later iterations added drag-to-spin, side B, a one-piece 8 mm shell, a raised
> head area and a real-silhouette shadow (see CLAUDE.md "3D Loading Tape").

## Intent
Try a realistic 3D cassette in place of the flat composite (WebP body + SVG reels), starting with the
red tape on the post-auth loading screen ("LOADING YOUR LIBRARY / BUILDING YOUR KASSETTES"). If it looks
good it may later roll out to all 8 genre tapes, so the model takes shell color/texture as parameters.

## Goals
- A 3D red tape that keeps what makes it a Kassette tape: red shell, screws, reel window with visible
  tape packs, a live NOW/NEXT LCD label (cycling tracks, BPM/NRG/MOOD), the cream loading bar driven by
  the same `progress` value, and the kassette wordmark.
- Animates like the 2D tape: endless reel spin, the existing drift/rotate, a soft shadow; plus a gentle
  tilt toward the mouse.
- 2D stays the default. A dev button (bottom-right) toggles 2D/3D; persisted in localStorage.
- Zero main-bundle cost when the toggle is off: all 3D code in a lazy chunk.
- A dev preview URL (`?tape-preview`) showing the real loading screen held open with sample tracks — no
  sign-in needed — so the model can be iterated without the ~1s post-auth window.

## Non-goals
- The carousel / in-player tapes (later, if the experiment lands).
- glTF / Blender asset pipeline.

## Approaches
1. **three.js + React Three Fiber, model built procedurally in code** — chosen. Real lighting and
   plastic reflections; colors/textures are material params so 8 genres stay cheap; no external
   modeling tool. ~257 KB gz lazy chunk (three ≈ 170 KB + R3F/reconciler).
2. CSS 3D transforms — rejected: no real lighting, a stack of flat planes reads as cardboard.
3. glTF modeled asset — rejected for now: best ceiling, but needs a modeling pass outside the repo and
   per-genre variants become asset work.

## Decisions
- LCD: `TrackScreen` is DOM and can't live in WebGL; the 3D label is a `CanvasTexture` redrawn from the
  same `now/next/meta` props in Kode Mono, styled to match `TrackScreen`.
- Toggle button sits **left of** the ⚙ BackgroundDebug button (`right: 64px`): ⚙ is already visible
  during the loading screen (the carousel mounts under the overlay, `.dbg-root` z 70 > `.ls-root` z 50),
  and its panel opens upward, so a button stacked above it would be covered. localStorage key
  `kassette-dbg-tape3d`. Rendered app-wide (so it can be flipped before a reload) and in production
  too, like the other debug panels.
- `?tape-preview`: dev-only (`import.meta.env.DEV`), renders `LoadingScreen` with sample tracks and an
  animated fake progress, never exits.
- Dependencies pinned exact: `three`, `@react-three/fiber` (+ `@types/three`). No drei: the few helpers
  needed (env map, soft shadow) are ~60 lines of our own.
- Lighting: procedural studio env map (emissive panels → PMREM, no HDRI download) + a shadow-casting
  spot key light (its falloff gives the face a gradient) + a weak fill.
- Shadow: a blurred-silhouette plane behind the tape matching the 2D `drop-shadow(0 40px 55px)`; the
  drift runs inside the scene so the shadow stays on the "wall".
- Tape packs wind from the right reel onto the left as `progress` grows (area-conserving radii); reel
  spin is ω = v / r, so the small pack turns faster.

## Left to the builder
Exact geometry proportions, materials, light rig, camera framing — tuned visually against the 2D tape.

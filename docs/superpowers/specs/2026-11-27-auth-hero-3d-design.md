# 3D Auth Hero — Design (experiment)

> **Outcome (2026-11-27):** adopted. The 3D hero is the sign-in screen's hero; the dev photo/3D toggle
> was removed. The photo stays rendered underneath as the loading / no-WebGL fallback. A follow-up fixed
> the ribbon path: the right strand runs behind the cassette and drapes over the top of the pencil.

## Intent
Recreate the sign-in screen's hero photo (`auth-tape.webp`: red cassette with a pencil through a hub,
unspooled tape looping over the pencil and curling into a spiral, soft floor shadow) as a live 3D object
users can play with, building on the procedural loading-screen tape.

## Decisions (agreed)
- **Interactive object**, not a still: hover tilt, drag-to-spin with fling, eases back to the photo's pose
  (same feel as the loading tape).
- **Springy ribbon:** the ribbon is shaped like the photo near the cassette and around the pencil; its
  free part (loop + curl) lags, swings and settles on a spring when the object moves, with a slight idle
  sway. No free physics (no tangling / passing through the shell).
- Photo stays the **default**; a dev toggle on the auth screen switches to 3D while we try it.
- **`?auth-preview`** (dev only) shows the auth screen without signing out.
- The VHS **glitch band** (a duplicated, displaced copy of the stage) shows a 2D mirror of the 3D canvas,
  not a second WebGL context.
- If WebGL / the chunk fails, the photo shows.
- Own branch (`auth-hero-3d`), merged on request.

## Approaches considered (ribbon)
1. Frozen ribbon — predictable, cheapest; feels like a plastic toy up close.
2. **Springy ribbon — chosen:** lively, stays photo-close, can't tangle.
3. Full chain physics — most playful but hard to control (twists, intersections, loses the photo's
   spiral) and heavier under the auth screen's SVG filters.

## Build notes (builder's calls)
- Reuse `tape3d/TapeModel` with a plain variant (no LCD / bar / wordmark / screws, static reels).
- New: procedural hexagonal pencil (striped yellow body, black dipped end, sharpened wood + graphite tip),
  ribbon swept along a Catmull-Rom path with per-point twist; free control points are spring-damped in
  world space and mapped back to the assembly's local space each frame.
- Floor shadow: the wall-shadow technique turned to the floor (silhouette from above, blurred), fading and
  shrinking as the object floats up — like `auth-tape-shadow.webp` today.
- Interaction / lighting / shadow code shared with `LoadingTape3D` instead of duplicated.
- Pose and framing tuned by overlaying the photo in the preview.

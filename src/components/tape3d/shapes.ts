import * as THREE from 'three'

/**
 * 2D shape helpers for the procedural cassette. All units are millimetres in
 * tape space: origin at the tape's centre, +x right, +y up, +z toward the
 * viewer. Proportions follow the flattened 2D body (cassette0-body-flat.webp,
 * 1115×700 px) mapped onto a 100 × 63 mm shell.
 */

// Curves are emitted as explicit line segments, sized by radius: three's own
// absarc/quadraticCurveTo give EVERY arc 2×curveSegments points, which made a
// 0.5 mm corner cost as much as a reel hole (≈218k triangles for one tape).
function arcSegments(r: number, sweep: number) {
  const perCircle = Math.min(64, Math.max(12, Math.round(r * 10)))
  return Math.max(2, Math.ceil((perCircle * Math.abs(sweep)) / (Math.PI * 2)))
}

/** Append an arc (centre cx,cy; radius r; a0 → a1) as line segments. */
function arcTo(p: THREE.Path, cx: number, cy: number, r: number, a0: number, a1: number, start: boolean) {
  const n = arcSegments(r, a1 - a0)
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r
    if (i === 0 && start) p.moveTo(x, y)
    else p.lineTo(x, y)
  }
}

/** Rounded polygon through `pts` (CCW or CW), each corner filleted by `r`. */
export function roundedPolygon<T extends THREE.Path>(p: T, pts: [number, number][], r: number | number[]): T {
  const n = pts.length
  for (let i = 0; i < n; i++) {
    const [px, py] = pts[(i - 1 + n) % n]
    const [cx, cy] = pts[i]
    const [nx, ny] = pts[(i + 1) % n]
    const ri = Array.isArray(r) ? r[i] : r
    const d1 = Math.hypot(px - cx, py - cy)
    const d2 = Math.hypot(nx - cx, ny - cy)
    const k = Math.min(ri, d1 / 2, d2 / 2)
    const ax = cx + ((px - cx) / d1) * k
    const ay = cy + ((py - cy) / d1) * k
    const bx = cx + ((nx - cx) / d2) * k
    const by = cy + ((ny - cy) / d2) * k
    // Quadratic fillet sampled at a radius-appropriate density.
    const m = arcSegments(k, Math.PI / 2)
    for (let j = 0; j <= m; j++) {
      const t = j / m, u = 1 - t
      const x = u * u * ax + 2 * u * t * cx + t * t * bx
      const y = u * u * ay + 2 * u * t * cy + t * t * by
      if (i === 0 && j === 0) p.moveTo(x, y)
      else p.lineTo(x, y)
    }
  }
  p.closePath()
  return p
}

export function roundedRect<T extends THREE.Path>(p: T, cx: number, cy: number, w: number, h: number, r: number): T {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2
  const rr = Math.min(r, w / 2, h / 2)
  arcTo(p, x1 - rr, y0 + rr, rr, -Math.PI / 2, 0, true)
  arcTo(p, x1 - rr, y1 - rr, rr, 0, Math.PI / 2, false)
  arcTo(p, x0 + rr, y1 - rr, rr, Math.PI / 2, Math.PI, false)
  arcTo(p, x0 + rr, y0 + rr, rr, Math.PI, Math.PI * 1.5, false)
  p.closePath()
  return p
}

export function circle<T extends THREE.Path = THREE.Path>(cx: number, cy: number, r: number, p?: T): T {
  const path = p ?? (new THREE.Path() as T)
  const n = arcSegments(r, Math.PI * 2)
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r
    if (i === 0) path.moveTo(x, y)
    else path.lineTo(x, y)
  }
  path.closePath()
  return path
}

/**
 * Extrude with a rounded edge whose OUTER silhouette is exactly the shape
 * (bevelOffset = −bevel insets the caps instead of growing the sides).
 * Result spans z ∈ [0, depth].
 */
export function extrude(shape: THREE.Shape, depth: number, bevel: number): THREE.ExtrudeGeometry {
  const b = Math.min(bevel, depth / 2 - 1e-3)
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: depth - 2 * b,
    bevelEnabled: b > 0,
    bevelThickness: b,
    bevelSize: b,
    bevelOffset: -b,
    bevelSegments: 3,
    curveSegments: 1, // all curves are pre-sampled lines
  })
  g.translate(0, 0, b)
  return g
}

// ── Tape layout (mm) ────────────────────────────────────────────────────────
export const TAPE_W = 100
export const TAPE_H = 63
// Real cassettes are 12 mm thick; on screen that (and 9.6) read too chunky,
// so the shell is slimmed to 8 mm. Faces sit at z = ±HALF_T.
export const HALF_T = 4
export const CORNER_R = 1.8

export const REEL_X = 21.3         // hub hole centres at ±REEL_X
export const REEL_Y = 4.0
export const REEL_HOLE_R = 5.4

export const WINDOW = { cx: 0, cy: 4.5, w: 21, h: 6.8, r: 0.6 }

/** Genre sticker: .ct-sticker's rect (left 6.55%, top 9.06%, 86.91% × 21.05% of the body). */
export const STICKER = { cx: 0, cy: TAPE_H / 2 - TAPE_H * (0.0906 + 0.2105 / 2), w: TAPE_W * 0.8691, h: TAPE_H * 0.2105 }

/** Capstan (round) + guide-pin (square) holes on the head-area trapezoid. */
export const BOTTOM_HOLES = {
  round: { x: 24.2, y: -27.2, r: 1.8 },
  square: { x: 14.2, y: -25.9, s: 3.0, r: 0.5 },
}

export const SCREWS: [number, number][] = [[-46.2, 27.5], [46.2, 27.5], [-46.2, -27.6], [46.2, -27.6]]

export function addThroughHoles(shape: THREE.Shape, opts: { reels?: boolean; window?: boolean; bottom?: boolean }) {
  if (opts.reels) {
    shape.holes.push(circle(-REEL_X, REEL_Y, REEL_HOLE_R), circle(REEL_X, REEL_Y, REEL_HOLE_R))
  }
  if (opts.window) {
    shape.holes.push(roundedRect(new THREE.Path(), WINDOW.cx, WINDOW.cy, WINDOW.w, WINDOW.h, WINDOW.r))
  }
  if (opts.bottom) {
    const { round, square } = BOTTOM_HOLES
    shape.holes.push(circle(-round.x, round.y, round.r), circle(round.x, round.y, round.r))
    shape.holes.push(
      roundedRect(new THREE.Path(), -square.x, square.y, square.s, square.s, square.r),
      roundedRect(new THREE.Path(), square.x, square.y, square.s, square.s, square.r),
    )
  }
  return shape
}

/** The shell outline with every through-hole (extruded once, full thickness). */
export function shellShape(): THREE.Shape {
  const s = roundedRect(new THREE.Shape(), 0, 0, TAPE_W, TAPE_H, CORNER_R)
  return addThroughHoles(s, { reels: true, window: true, bottom: true })
}

/** Raised rim around the label area — chamfered top corners (clears the screws). */
export function labelRidgeShape(): THREE.Shape {
  const top = 27.0, bottom = -14.9, half = 45.5, ch = 2.4, wdt = 0.9
  const outer: [number, number][] = [
    [-half, bottom], [half, bottom], [half, top - ch], [half - ch, top], [-half + ch, top], [-half, top - ch],
  ]
  // Inset the chamfered outline by the rim width (a 45° edge moves by w·(√2−1)).
  const i = wdt, k = wdt * (Math.SQRT2 - 1)
  const inner: [number, number][] = [
    [-half + i, bottom + i], [-half + i, top - ch - k], [-half + ch + k, top - i],
    [half - ch - k, top - i], [half - i, top - ch - k], [half - i, bottom + i],
  ]
  const s = roundedPolygon(new THREE.Shape(), outer, 0.6)
  s.holes.push(roundedPolygon(new THREE.Path(), inner, 0.3))
  return s
}

/** Stadium-shaped raised plateau around the reels + window. */
export function reelPlateauShape(): THREE.Shape {
  const s = roundedRect(new THREE.Shape(), 0, 2.5, 57.4, 14.8, 7.4)
  return addThroughHoles(s, { reels: true, window: true })
}

/**
 * Raised head-area trapezoid, running flush into the bottom edge (so the edge
 * where the tape is exposed is thicker there, like a real shell).
 */
export function trapezoidShape(): THREE.Shape {
  const y0 = -TAPE_H / 2
  const pts: [number, number][] = [[-35.4, y0], [35.4, y0], [32.8, -16.2], [-32.8, -16.2]]
  const s = roundedPolygon(new THREE.Shape(), pts, [0.2, 0.2, 1.4, 1.4])
  return addThroughHoles(s, { bottom: true })
}

/**
 * Second UV set mapping a face's (x, y) onto the artwork (0–1 across the
 * 100 × 63 body). Back-facing caps are mirrored so side B reads correctly from
 * behind; side walls get whatever (their material has no artwork).
 */
export function addArtUV<T extends THREE.BufferGeometry>(g: T): T {
  const pos = g.attributes.position as THREE.BufferAttribute
  const nor = g.attributes.normal as THREE.BufferAttribute
  const uv1 = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i)
    uv1[i * 2] = nor.getZ(i) < -0.5 ? 0.5 - x / TAPE_W : 0.5 + x / TAPE_W
    uv1[i * 2 + 1] = 0.5 + y / TAPE_H
  }
  g.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2))
  return g
}

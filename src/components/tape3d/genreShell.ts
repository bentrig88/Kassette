import * as THREE from 'three'
import type { ArtTemplate, Pt } from './artTemplate'
import { HALF_T, addArtUV, circle, extrude, roundedRect } from './shapes'

/**
 * Shell geometry for one genre artwork, built from its measured template
 * (artTemplate.ts) so every through-hole and the outline sit exactly on the
 * print. Cached per template (8 genres at most), never disposed.
 *
 * The extrusion's rounded edge (bevel) eats into the caps — holes come out
 * `BEVEL` larger at the face than the contour given — so each hole contour is
 * inset by BEVEL first: at the face it then matches the artwork's hole, and
 * the rounded lip runs down INTO the hole instead of covering the print.
 */
export const GENRE_BEVEL = 0.6

export interface GenreShell {
  /** Solid shell (opaque designs): face caps carry the artwork (uv1). */
  shell: THREE.ExtrudeGeometry
  seam: THREE.ExtrudeGeometry
  /** Clear designs: single-surface faces (art alpha = transparency) + walls. */
  clearFront: THREE.ShapeGeometry
  clearBack: THREE.ShapeGeometry
  clearWalls: THREE.ExtrudeGeometry
  windowPlane: THREE.PlaneGeometry | null
}

const cache = new WeakMap<ArtTemplate, GenreShell>()

export function genreShell(t: ArtTemplate): GenreShell {
  let hit = cache.get(t)
  if (!hit) {
    hit = build(t)
    cache.set(t, hit)
  }
  return hit
}

function build(t: ArtTemplate): GenreShell {
  const b = GENRE_BEVEL
  const outline = () => polyPath(new THREE.Shape(), t.outline)
  const hubHoles = (inset: number) => t.hubs.map((h) => circle(h.x, h.y, h.r - inset))

  // Solid shell: outline + every hole, inset by the bevel.
  const solid = outline()
  solid.holes.push(...hubHoles(b))
  if (t.window) {
    const w = t.window
    solid.holes.push(roundedRect(new THREE.Path(), w.cx, w.cy, w.w - 2 * b, w.h - 2 * b, 0.3))
  }
  for (const h of t.holes) {
    const inset = insetRing(h, b)
    solid.holes.push(polyPath(new THREE.Path(), inset ?? h))
  }
  const shell = addArtUV(extrude(solid, HALF_T * 2, b))

  // Hairline moulding seam around the sides: the outline, scaled about its centre.
  const xs = t.outline.map((p) => p[0]), ys = t.outline.map((p) => p[1])
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys)
  const scaled = (dx: number): Pt[] => t.outline.map(([x, y]) => [cx + (x - cx) * (1 + dx / w), cy + (y - cy) * (1 + dx / h)])
  const seamShape = polyPath(new THREE.Shape(), scaled(0.06))
  seamShape.holes.push(polyPath(new THREE.Path(), scaled(-2)))
  const seam = extrude(seamShape, 0.14, 0)
  seam.translate(0, 0, -0.07)

  // Clear shells: only the hub holes are real holes — the artwork's alpha
  // makes everything else see-through.
  const flat = outline()
  flat.holes.push(...hubHoles(0))
  const clearFront = addArtUV(new THREE.ShapeGeometry(flat, 1))
  const clearBack = clearFront.clone().rotateY(Math.PI)
  const walls = outline()
  walls.holes.push(...hubHoles(b))
  const clearWalls = addArtUV(extrude(walls, HALF_T * 2, b))

  const windowPlane = t.window ? new THREE.PlaneGeometry(t.window.w, t.window.h) : null
  return { shell, seam, clearFront, clearBack, clearWalls, windowPlane }
}

function polyPath<T extends THREE.Path>(p: T, pts: Pt[]): T {
  pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)))
  p.closePath()
  return p
}

/** Shrink a (small, roughly convex) hole contour by d; null if it would collapse. */
function insetRing(pts: Pt[], d: number): Pt[] | null {
  const n = pts.length
  const area = (r: Pt[]) => r.reduce((a, [x0, y0], i) => { const [x1, y1] = r[(i + 1) % r.length]; return a + x0 * y1 - x1 * y0 }, 0) / 2
  const a0 = area(pts)
  const s = a0 > 0 ? 1 : -1 // CCW: the inside is on the left of each edge
  const out: Pt[] = []
  for (let i = 0; i < n; i++) {
    const [px, py] = pts[(i - 1 + n) % n], [cx, cy] = pts[i], [qx, qy] = pts[(i + 1) % n]
    const l1 = Math.hypot(cx - px, cy - py) || 1, l2 = Math.hypot(qx - cx, qy - cy) || 1
    const n1x = (-(cy - py) / l1) * s, n1y = ((cx - px) / l1) * s
    const n2x = (-(qy - cy) / l2) * s, n2y = ((qx - cx) / l2) * s
    let mx = n1x + n2x, my = n1y + n2y
    const ml = Math.hypot(mx, my) || 1
    mx /= ml; my /= ml
    const k = d / Math.max(mx * n1x + my * n1y, 0.5)
    out.push([cx + mx * k, cy + my * k])
  }
  const a1 = area(out)
  return Math.sign(a1) === Math.sign(a0) && Math.abs(a1) > Math.abs(a0) * 0.15 ? out : null
}

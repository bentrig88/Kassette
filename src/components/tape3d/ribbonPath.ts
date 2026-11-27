import { PENCIL_R } from './Pencil'

/**
 * Rest shape of the sign-in hero's loose tape, hand-placed against the photo
 * (see TapeRibbon for how it's used). 'L' = tape-local mm; 'P' = rest-pose mm
 * around the cassette centre (x right, y up, z toward the viewer) — i.e. read
 * straight off the photo.
 */
export type Space = 'L' | 'P'
export interface RibbonNode {
  p: [number, number, number]
  /**
   * Width direction (same space as p). null = "face the viewer": computed from
   * the path so the ribbon's flat side faces the camera at rest, then rolled
   * by `tw` degrees about the path (pose-space nodes only).
   */
  up: [number, number, number] | null
  tw?: number
  s: Space
  k: number
}

const F = Infinity
/** Photo px (900-wide copy, 6 px/mm) → rest-pose mm around the cassette centre at (448, 240). */
const MM_PER_PX = 1 / 6
const P = (px: number, py: number, z: number): [number, number, number] =>
  [(px - 448) * MM_PER_PX, -(py - 240) * MM_PER_PX, z]

/**
 * Hand-placed against the photo. Pencil hub = (21.3, 4) local, tip toward −z;
 * the visible face is the −z side. Like the photo: the LEFT strand crosses in
 * front of the face; the RIGHT strand runs behind the cassette, around its +x
 * end, and comes forward to drape over the pencil before dropping to the coil.
 */
/**
 * The coil: ~2 turns, rings shrinking as they stack downward, on an axis that
 * points up and a little toward the viewer — so, like the photo, it reads as
 * flattened ellipses with the ribbon's flat side showing all the way round.
 */
function coil(): RibbonNode[] {
  const centre = P(738, 628, 2)
  const axis = norm([0.12, 0.8, 0.58])
  const e1 = norm(cross(axis, [0, 0, 1]))
  const e2 = cross(axis, e1)
  const nodes: RibbonNode[] = []
  const turns = 2, start = 200, step = 40
  const steps = Math.round((turns * 360) / step)
  for (let i = 0; i <= steps; i++) {
    const f = i / steps
    const a = ((start + i * step) * Math.PI) / 180
    const r = 14 - 5.5 * f + 3 * Math.max(0, f - 0.8) * 5 // in, then flaring back out to leave
    const adv = (0.5 - f) * 11 // mm along the axis: each ring sits a little lower
    nodes.push({
      p: [
        centre[0] + r * (Math.cos(a) * e1[0] + Math.sin(a) * e2[0]) + axis[0] * adv,
        centre[1] + r * (Math.cos(a) * e1[1] + Math.sin(a) * e2[1]) + axis[1] * adv,
        centre[2] + r * (Math.cos(a) * e1[2] + Math.sin(a) * e2[2]) + axis[2] * adv,
      ],
      up: axis,
      s: 'P',
      k: 16,
    })
  }
  return nodes
}

type V3 = [number, number, number]
function cross(a: V3, b: V3): V3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
function norm(a: V3): V3 { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }

export function defaultRibbonNodes(pencilX: number, pencilY: number): RibbonNode[] {
  // Hug the pencil: its hexagon circumradius + half the tape's thickness.
  const wrapR = PENCIL_R + 0.18
  const wrap = (deg: number, z: number, k = F): RibbonNode => ({
    p: [pencilX + wrapR * Math.cos((deg * Math.PI) / 180), pencilY + wrapR * Math.sin((deg * Math.PI) / 180), z],
    up: [0, 0, 1],
    s: 'L',
    k,
  })
  return [
    // Out of the head opening (bottom edge, y = −31.5), width across the shell thickness.
    { p: [-8, -30.6, 0], up: [0, 0, 1], s: 'L', k: F },
    { p: [-8.5, -35, -0.5], up: [0, 0, 1], s: 'L', k: F },
    // Over the edge and onto the visible (−z) face.
    { p: [-10, -40, -4], up: [0.4, 0, 1], s: 'L', k: 500 },
    { p: [-13, -38, -9], up: [1, 0, 0.6], s: 'L', k: 260 },
    // Across the face, toward the cassette's +y edge (the photo's lower corner).
    { p: [-18, -22, -9.5], up: [1, 0.2, 0], s: 'L', k: 160 },
    { p: [-26, -2, -9], up: [1, 0.3, 0], s: 'L', k: 120 },
    { p: [-34, 18, -8.5], up: [1, 0.3, 0], s: 'L', k: 100 },
    { p: [-38, 36, -8], up: [1, 0.2, -0.2], s: 'L', k: 80 },
    // Free: under the cassette, into the little loop…
    { p: P(470, 548, -6), up: null, tw: 10, s: 'P', k: 45 },
    { p: P(560, 548, -10), up: null, tw: -15, s: 'P', k: 30 },
    { p: P(622, 482, -14), up: null, tw: 35, s: 'P', k: 22 },
    { p: P(646, 508, -10), up: null, tw: 60, s: 'P', k: 20 },
    { p: P(622, 566, -4), up: null, tw: 30, s: 'P', k: 20 },
    // …then the coil (a loose helix, width along its axis), outer → inner → out again.
    ...coil(),
    // Climbing back up to the pencil, twisting as it goes; the last run is
    // straight and stiff (taut) so it meets the pencil on a tangent.
    { p: P(792, 548, -2), up: null, tw: 0, s: 'P', k: 22 },
    { p: P(742, 500, -6), up: null, tw: -25, s: 'P', k: 30 },
    { p: P(645, 455, -8), up: null, tw: 40, s: 'P', k: 45 },
    { p: P(580, 398, -6), up: null, tw: 55, s: 'P', k: 70 },
    { p: P(598, 322, -4.5), up: null, tw: 15, s: 'P', k: 160 },
    { p: P(614, 262, -3.5), up: null, tw: 0, s: 'P', k: 400 },
    // Draped OVER the pencil (rides with it): in from its left side, across
    // the top, off on the tangent toward the cassette's +x end. Angles are
    // local (−64° ≈ the top in the photo's view); hugging radius, slight helix.
    ...[-165, -152, -139, -126, -113, -100].map((deg, i) => wrap(deg, -21 - i * 0.12)),
    // Taut run to the cassette's +x end…
    { p: [36, -0.8, -13], up: [0, 0.6, 0.8], s: 'L', k: 400 },
    // …strapped around the end (front corner → end face → back corner)…
    { p: [50.7, -2, -4.3], up: [0, 1, 0], s: 'L', k: 800 },
    { p: [51.3, -2.6, 0], up: [0, 1, 0], s: 'L', k: 800 },
    { p: [50.7, -3.2, 4.3], up: [0, 1, 0], s: 'L', k: 800 },
    // …then BEHIND the cassette, across the back face (clear of the raised
    // head area), and over the bottom edge into the head opening.
    { p: [40, -11, 6.2], up: [-0.63, 0.78, 0], s: 'L', k: 600 },
    { p: [26, -23, 6.4], up: [-0.63, 0.78, 0], s: 'L', k: 600 },
    { p: [15, -32.6, 5.4], up: [-0.3, 0.4, 0.85], s: 'L', k: 800 },
    { p: [10.5, -36, 2.6], up: [0, 0, 1], s: 'L', k: F },
    { p: [8.5, -35, 0.5], up: [0, 0, 1], s: 'L', k: F },
    { p: [8, -30.6, 0], up: [0, 0, 1], s: 'L', k: F },
  ]
}


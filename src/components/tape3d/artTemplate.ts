import { TAPE_H, TAPE_W } from './shapes'

/**
 * Measures a genre artwork (flattened body image, mapped onto the 100 × 63 mm
 * shell) for the geometry the 3D shell must match: the 8 designs are NOT on
 * one template — hub holes differ by up to ±1 mm in position and 5.4–6.6 mm in
 * radius, and windows / outlines / bottom holes differ too. Holes and outline
 * come straight from the artwork's alpha, so the shell's through-holes sit
 * exactly on the printed ones.
 *
 * All coordinates in tape mm (origin at the centre, +y up).
 */
export type Pt = [number, number]
export interface Hub { x: number; y: number; r: number }
export interface ArtTemplate {
  /** Body silhouette (alpha ≥ 50%), simplified. */
  outline: Pt[]
  /** The two round hub holes, left then right. */
  hubs: [Hub, Hub]
  /** Bounding box of the window openings between the hubs (null: no see-through window). */
  window: { cx: number; cy: number; w: number; h: number } | null
  /** Every other through-hole (capstan / guide-pin holes…), traced. */
  holes: Pt[][]
  /** Lowest point of the outline (the bottom edge). */
  minY: number
}

/** ~20–40 ms for a 1115×700 artwork. */
export function measureArt(img: HTMLImageElement): ArtTemplate | null {
  const W = img.naturalWidth, H = img.naturalHeight
  if (!W || !H) return null
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, 0, 0)
  const data = ctx.getImageData(0, 0, W, H).data
  const N = W * H
  const opaque = new Uint8Array(N)
  for (let i = 0; i < N; i++) opaque[i] = data[i * 4 + 3] >= 128 ? 1 : 0

  // Label the transparent regions; those touching the border are "outside".
  const label = new Int32Array(N).fill(-1)
  interface Comp { area: number; minX: number; minY: number; maxX: number; maxY: number; sx: number; sy: number; border: boolean; start: number }
  const comps: Comp[] = []
  const stack: number[] = []
  for (let i = 0; i < N; i++) {
    if (opaque[i] || label[i] !== -1) continue
    const id = comps.length
    const k: Comp = { area: 0, minX: W, minY: H, maxX: 0, maxY: 0, sx: 0, sy: 0, border: false, start: i }
    comps.push(k)
    label[i] = id
    stack.push(i)
    while (stack.length) {
      const p = stack.pop()!
      const x = p % W, y = (p - x) / W
      k.area++; k.sx += x; k.sy += y
      if (x < k.minX) k.minX = x
      if (x > k.maxX) k.maxX = x
      if (y < k.minY) k.minY = y
      if (y > k.maxY) k.maxY = y
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) k.border = true
      if (x > 0) visit(p - 1, id)
      if (x < W - 1) visit(p + 1, id)
      if (y > 0) visit(p - W, id)
      if (y < H - 1) visit(p + W, id)
    }
  }
  function visit(q: number, id: number) {
    if (!opaque[q] && label[q] === -1) { label[q] = id; stack.push(q) }
  }

  const sx = TAPE_W / W, sy = TAPE_H / H
  const toMm = ([x, y]: Pt): Pt => [(x + 0.5 - W / 2) * sx, (H / 2 - y - 0.5) * sy]

  // Outline: boundary of everything that isn't "outside".
  const inBody = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < W && y < H && (opaque[y * W + x] === 1 || !comps[label[y * W + x]].border)
  let start = -1
  for (let i = 0; i < N && start < 0; i++) if (inBody(i % W, (i - (i % W)) / W)) start = i
  if (start < 0) return null
  const outline = simplify(trace(inBody, start % W, (start - (start % W)) / W), 1.2).map(toMm)

  // Inner holes (ignore specks < ~1 mm²).
  const inner = comps.map((k, id) => ({ k, id })).filter(({ k }) => !k.border && k.area > 120)
  const centre = (k: Comp) => toMm([k.sx / k.area, k.sy / k.area])

  // Hubs: round holes (square-ish bbox, ~π/4 fill), the largest on each side.
  const roundHoles = inner.filter(({ k }) => {
    const w = k.maxX - k.minX + 1, h = k.maxY - k.minY + 1
    const fill = k.area / (w * h)
    return k.area > 4000 && Math.abs(w - h) <= 0.1 * Math.max(w, h) && fill > 0.72 && fill < 0.84
  })
  const pick = (side: -1 | 1) => roundHoles
    .filter(({ k }) => centre(k)[0] * side > 8)
    .sort((a, b) => b.k.area - a.k.area)[0]
  const L = pick(-1), R = pick(1)
  if (!L || !R) return null
  const hub = (k: Comp): Hub => {
    const [x, y] = centre(k)
    return { x, y, r: Math.sqrt(k.area / Math.PI) * sx }
  }
  const hubs: [Hub, Hub] = [hub(L.k), hub(R.k)]

  // Window: the openings between the hubs, near their height (a printed glare
  // streak can split one window into several pieces).
  const hubY = (hubs[0].y + hubs[1].y) / 2
  const windowParts = inner.filter(({ k, id }) => {
    if (id === L.id || id === R.id) return false
    const [x, y] = centre(k)
    return x > hubs[0].x + hubs[0].r && x < hubs[1].x - hubs[1].r && Math.abs(y - hubY) < 9
  })
  let window: ArtTemplate['window'] = null
  if (windowParts.length) {
    const x0 = Math.min(...windowParts.map(({ k }) => k.minX)), x1 = Math.max(...windowParts.map(({ k }) => k.maxX + 1))
    const y0 = Math.min(...windowParts.map(({ k }) => k.minY)), y1 = Math.max(...windowParts.map(({ k }) => k.maxY + 1))
    window = { cx: ((x0 + x1) / 2 - W / 2) * sx, cy: (H / 2 - (y0 + y1) / 2) * sy, w: (x1 - x0) * sx, h: (y1 - y0) * sy }
  }

  // Everything else: traced as is.
  const used = new Set([L.id, R.id, ...windowParts.map((p) => p.id)])
  const holes = inner
    .filter(({ id }) => !used.has(id))
    .map(({ k, id }) => {
      const inHole = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && label[y * W + x] === id
      return simplify(trace(inHole, k.start % W, (k.start - (k.start % W)) / W), 0.7).map(toMm)
    })
    .filter((h) => h.length >= 4)

  return { outline, hubs, window, holes, minY: Math.min(...outline.map((p) => p[1])) }
}

/** Moore-neighbour boundary trace from the region's top-left pixel (pixel centres). */
function trace(inside: (x: number, y: number) => boolean, sx: number, sy: number): Pt[] {
  const dirs: Pt[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]
  const out: Pt[] = [[sx, sy]]
  let x = sx, y = sy, d = 6
  for (let n = 0; n < 400000; n++) {
    let moved = false
    for (let k = 0; k < 8; k++) {
      const nd = (d + 6 + k) % 8
      const nx = x + dirs[nd][0], ny = y + dirs[nd][1]
      if (inside(nx, ny)) { x = nx; y = ny; d = nd; moved = true; break }
    }
    if (!moved || (x === sx && y === sy)) break
    out.push([x, y])
  }
  return out
}

/** Douglas–Peucker on a closed ring (tolerance in px). */
function simplify(ring: Pt[], eps: number): Pt[] {
  if (ring.length < 8) return ring
  let far = 0, fd = 0
  for (let i = 1; i < ring.length; i++) {
    const dd = (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2
    if (dd > fd) { fd = dd; far = i }
  }
  const a = dp(ring.slice(0, far + 1), eps)
  const b = dp([...ring.slice(far), ring[0]], eps)
  return [...a.slice(0, -1), ...b.slice(0, -1)]
}
function dp(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts
  const [x0, y0] = pts[0], [x1, y1] = pts[pts.length - 1]
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1
  let idx = 0, best = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const dist = Math.abs(dy * pts[i][0] - dx * pts[i][1] + x1 * y0 - y1 * x0) / len
    if (dist > best) { best = dist; idx = i }
  }
  if (best <= eps) return [pts[0], pts[pts.length - 1]]
  const l = dp(pts.slice(0, idx + 1), eps), r = dp(pts.slice(idx), eps)
  return [...l.slice(0, -1), ...r]
}

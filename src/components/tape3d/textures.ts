import * as THREE from 'three'
import type { ScreenMeta, ScreenTrack } from '../TrackScreen'
import { formatTime } from '../TrackScreen'

/** Procedural canvas textures for the 3D tape. No image downloads. */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  return { c, ctx }
}

/** Fine moulded-plastic grain, used as a bump map (tiles every ~20 mm). */
export function makeGrainTexture(): THREE.CanvasTexture {
  const size = 256
  const { c, ctx } = canvas(size, size)
  const img = ctx.createImageData(size, size)
  for (let i = 0; i < size * size; i++) {
    const v = 128 + (Math.random() - 0.5) * 70
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v
    img.data[i * 4 + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(1 / 14, 1 / 14)
  return t
}

/**
 * Wound-tape pack face: concentric bands of slightly varying brown. Mapped on
 * the cylinder caps (planar radial UVs), so it rotates with the reel.
 */
export function makePackTexture(): THREE.CanvasTexture {
  const size = 512
  const { c, ctx } = canvas(size, size)
  const cx = size / 2
  ctx.fillStyle = '#2a1a0c'
  ctx.fillRect(0, 0, size, size)
  for (let r = cx; r > 0; r -= 1.5) {
    const l = 13 + Math.random() * 9
    ctx.strokeStyle = `hsl(28, 45%, ${l}%)`
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.arc(cx, cx, r, 0, Math.PI * 2)
    ctx.stroke()
  }
  // A couple of faint radial streaks so the spin is perceptible.
  ctx.globalAlpha = 0.08
  ctx.fillStyle = '#e8c9a0'
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.4
    ctx.beginPath()
    ctx.moveTo(cx, cx)
    ctx.arc(cx, cx, cx, a, a + 0.12)
    ctx.closePath()
    ctx.fill()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

/**
 * Soft drop shadow: a blurred rounded-rect silhouette, matching the 2D tape's
 * `drop-shadow(0 40px 55px rgba(0,0,0,.5))`. `planeW/H` is the plane it lands
 * on (mm); the silhouette is the tape footprint (mm) in its centre.
 */
export function makeShadowTexture(planeW: number, planeH: number, tapeW: number, tapeH: number, blurMm: number) {
  const pxPerMm = 4
  const w = Math.round(planeW * pxPerMm), h = Math.round(planeH * pxPerMm)
  const { c, ctx } = canvas(w, h)
  // Draw the shape far off-canvas and keep only its shadow (shadowBlur works
  // everywhere; ctx.filter isn't in every Safari).
  const off = w * 2
  ctx.shadowColor = 'rgba(0,0,0,1)'
  ctx.shadowBlur = blurMm * pxPerMm // both canvas shadowBlur and CSS blur radius are 2σ
  ctx.shadowOffsetX = off
  ctx.fillStyle = '#000'
  const sw = tapeW * pxPerMm, sh = tapeH * pxPerMm
  ctx.beginPath()
  ctx.roundRect((w - sw) / 2 - off, (h - sh) / 2, sw, sh, 2 * pxPerMm)
  ctx.fill()
  return new THREE.CanvasTexture(c)
}

/** The molded "100 · 50 · 0" footage scale under the window. */
export function makeScaleTexture(wMm: number, hMm: number): THREE.CanvasTexture {
  const px = 24
  const { c, ctx } = canvas(Math.round(wMm * px), Math.round(hMm * px))
  const W = c.width
  const left = W * 0.06, right = W * 0.94
  ctx.strokeStyle = ctx.fillStyle = 'rgba(255, 215, 200, 0.55)'
  ctx.lineWidth = 0.28 * px
  ctx.beginPath()
  ctx.moveTo(left, 0.3 * px)
  ctx.lineTo(right, 0.3 * px)
  ctx.stroke()
  for (let i = 0; i <= 10; i++) {
    const x = left + ((right - left) * i) / 10
    const long = i === 0 || i === 5 || i === 10
    ctx.beginPath()
    ctx.moveTo(x, 0.3 * px)
    ctx.lineTo(x, (long ? 1.7 : 1.0) * px)
    ctx.stroke()
  }
  ctx.font = `${1.9 * px}px Arial, Helvetica, sans-serif`
  ctx.textBaseline = 'top'
  const labels: [string, number][] = [['100', 0], ['50', 0.5], ['0', 1]]
  for (const [s, f] of labels) {
    const tw = ctx.measureText(s).width
    const x = left + (right - left) * f - tw / 2
    ctx.fillText(s, Math.min(Math.max(x, 0), W - tw), 2.2 * px)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** Rasterize an SVG URL into a texture (the kassette wordmark). */
export function makeImageTexture(url: string, widthPx: number, onReady: () => void): THREE.CanvasTexture {
  const { c, ctx } = canvas(widthPx, Math.round(widthPx / 3.5))
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  const img = new Image()
  img.onload = () => {
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.drawImage(img, 0, 0, c.width, c.height)
    t.needsUpdate = true
    onReady()
  }
  img.src = url
  return t
}

// ── LCD ─────────────────────────────────────────────────────────────────────

export interface LcdData {
  now: ScreenTrack | null
  next: ScreenTrack | null
  nowMeta: ScreenMeta | null
  nextMeta: ScreenMeta | null
  nowMetaFallback?: string
}

/** LCD drawn in TrackScreen's own CSS-pixel layout (410×67), at LCD_SCALE×. */
export const LCD_W = 410
export const LCD_H = 67
const LCD_SCALE = 4
const FONT = '"Kode Mono", monospace'

export function makeLcdCanvas() {
  return canvas(LCD_W * LCD_SCALE, LCD_H * LCD_SCALE)
}

function setSpacing(ctx: CanvasRenderingContext2D, px: number) {
  // letterSpacing: Chrome 99+, Safari 17+; harmless where unsupported.
  ;(ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${px}px`
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxW: number) {
  if (ctx.measureText(text).width <= maxW) return text
  let lo = 0, hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (ctx.measureText(text.slice(0, mid) + '…').width <= maxW) lo = mid
    else hi = mid - 1
  }
  return text.slice(0, lo) + '…'
}

/**
 * Mirrors TrackScreen's markup: NOW column left, divider, NEXT column right;
 * header, progress line, title (11px), artist (9px), boxed meta (8px).
 */
export function drawLcd(ctx: CanvasRenderingContext2D, d: LcdData) {
  ctx.setTransform(LCD_SCALE, 0, 0, LCD_SCALE, 0, 0)
  ctx.clearRect(0, 0, LCD_W, LCD_H)
  ctx.fillStyle = '#231e1e'
  ctx.beginPath()
  ctx.roundRect(0, 0, LCD_W, LCD_H, 4)
  ctx.fill()

  const padX = 8, padY = 5, gap = 12
  const colW = (LCD_W - padX * 2 - gap * 2 - 1) / 2
  const nowX = padX
  const divX = padX + colW + gap
  const nextX = divX + 1 + gap

  ctx.fillStyle = 'rgba(255,255,255,0.2)'
  ctx.fillRect(divX, padY, 1, LCD_H - padY * 2)

  ctx.textBaseline = 'top'
  const yHeader = padY + 1
  const yTrack = padY + 13
  const yTitle = yTrack + 5
  const yArtist = yTitle + 14
  const yMeta = yArtist + 13

  function header(x: number, label: string, time: string | null) {
    ctx.font = `400 8px ${FONT}`
    setSpacing(ctx, 1)
    ctx.fillStyle = 'rgba(255,255,255,0.6)'
    ctx.fillText(label, x, yHeader)
    if (time) {
      setSpacing(ctx, 0.5)
      const tw = ctx.measureText(time).width
      ctx.fillText(time, x + colW - tw, yHeader)
    }
    setSpacing(ctx, 0)
  }
  function track(x: number) {
    ctx.fillStyle = 'rgba(255,255,255,0.25)'
    ctx.fillRect(x, yTrack, colW, 2)
  }
  function lines(x: number, t: ScreenTrack, dim: boolean) {
    ctx.font = `400 11px ${FONT}`
    ctx.fillStyle = dim ? 'rgba(255,255,255,0.5)' : '#fff'
    ctx.fillText(ellipsize(ctx, t.name, colW), x, yTitle)
    ctx.font = `400 9px ${FONT}`
    ctx.fillStyle = dim ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.7)'
    ctx.fillText(ellipsize(ctx, t.artistName, colW), x, yArtist)
  }
  function meta(x: number, m: ScreenMeta, dim: boolean) {
    ctx.font = `400 8px ${FONT}`
    setSpacing(ctx, 0.3)
    const parts = [`${m.bpm} BPM`, `NRG ${m.nrg}`, `MOOD ${m.mood}`]
    const sep = 6
    const widths = parts.map((p) => ctx.measureText(p).width)
    const inner = widths.reduce((a, b) => a + b, 0) + sep * (parts.length - 1)
    const a = dim ? 0.5 : 1
    ctx.strokeStyle = `rgba(255,255,255,${0.4 * a})`
    ctx.lineWidth = 0.5
    ctx.strokeRect(x + 0.25, yMeta + 0.25, inner + 4, 11.5)
    ctx.fillStyle = `rgba(255,255,255,${a})`
    let cx = x + 2
    parts.forEach((p, i) => { ctx.fillText(p, cx, yMeta + 2); cx += widths[i] + sep })
    setSpacing(ctx, 0)
  }
  function metaText(x: number, s: string) {
    ctx.font = `400 8px ${FONT}`
    ctx.fillStyle = 'rgba(255,255,255,0.35)'
    ctx.fillText(s, x + 2, yMeta + 2)
  }

  // NOW (left)
  header(nowX, 'NOW', d.now ? `${formatTime(0)} / ${formatTime(0)}` : null)
  if (d.now) {
    track(nowX)
    lines(nowX, d.now, false)
  } else {
    ctx.font = `400 11px ${FONT}`
    setSpacing(ctx, 3)
    ctx.fillStyle = 'rgba(255,255,255,0.3)'
    const s = 'INSERT TAPE'
    ctx.fillText(s, nowX + (colW - ctx.measureText(s).width) / 2, yTitle + 4)
    setSpacing(ctx, 0)
  }
  if (d.nowMeta) meta(nowX, d.nowMeta, false)
  else metaText(nowX, d.now ? (d.nowMetaFallback ?? 'ANALYZING…') : 'NO DATA')

  // NEXT (right)
  header(nextX, 'NEXT', null)
  if (d.next) {
    track(nextX)
    lines(nextX, d.next, true)
  } else {
    ctx.font = `400 9px ${FONT}`
    ctx.fillStyle = 'rgba(255,255,255,0.28)'
    ctx.fillText('—', nextX, yTrack)
  }
  if (d.nextMeta) meta(nextX, d.nextMeta, true)
}

// ── Side B + bottom edge (seen when the tape is spun around) ───────────────

/** Side-B label: same panel as the LCD, with a "SIDE B" badge and ruled writing lines. */
export function makeBackLabelTexture(): THREE.CanvasTexture {
  const { c, ctx } = makeLcdCanvas()
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  const draw = () => {
    ctx.setTransform(LCD_SCALE, 0, 0, LCD_SCALE, 0, 0)
    ctx.clearRect(0, 0, LCD_W, LCD_H)
    ctx.fillStyle = '#231e1e'
    ctx.beginPath()
    ctx.roundRect(0, 0, LCD_W, LCD_H, 4)
    ctx.fill()

    // Badge
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'
    ctx.lineWidth = 0.75
    ctx.strokeRect(9.5, 8.5, 48, 50)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    ctx.fillStyle = 'rgba(255,255,255,0.6)'
    ctx.font = `400 7px ${FONT}`
    setSpacing(ctx, 1.5)
    ctx.fillText('SIDE', 34.5, 13)
    setSpacing(ctx, 0)
    ctx.fillStyle = '#fff'
    ctx.font = `700 32px ${FONT}`
    ctx.fillText('B', 33.5, 21)

    // Ruled lines to "write" the tracklist on
    ctx.fillStyle = 'rgba(255,255,255,0.16)'
    for (let i = 0; i < 3; i++) ctx.fillRect(72, 19 + i * 12, 326, 0.6)

    ctx.textAlign = 'left'
    ctx.fillStyle = 'rgba(255,255,255,0.45)'
    ctx.font = `400 7px ${FONT}`
    setSpacing(ctx, 1)
    ctx.fillText('KASSETTE  ·  C-60  ·  TYPE I  NORMAL BIAS', 72, 52)
    setSpacing(ctx, 0)
    tex.needsUpdate = true
  }
  draw()
  document.fonts?.load(`700 32px ${FONT}`).then(draw, () => {})
  return tex
}

/**
 * Bottom edge: the head / pinch-roller openings with the tape running across
 * them. Texture v runs toward the front face; transparent outside openings.
 */
export function makeHeadOpeningsTexture(wMm: number, hMm: number): THREE.CanvasTexture {
  const px = 20
  const { c, ctx } = canvas(Math.round(wMm * px), Math.round(hMm * px))
  const W = c.width, H = c.height
  const openH = Math.min(6, hMm - 1.6) * px, tapeH = 3.81 * px
  const openings: [number, number][] = [[0, 13], [-18.5, 6.5], [18.5, 6.5], [-27, 3], [27, 3]]
  for (const [cx, w] of openings) {
    const x = W / 2 + (cx - w / 2) * px, y = (H - openH) / 2
    const g = ctx.createLinearGradient(0, y, 0, y + openH)
    g.addColorStop(0, '#050302')
    g.addColorStop(0.5, '#1a110b')
    g.addColorStop(1, '#050302')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.roundRect(x, y, w * px, openH, 0.4 * px)
    ctx.fill()
    // Tape crossing the opening, with a thin sheen along its edge.
    ctx.fillStyle = '#3a2415'
    ctx.fillRect(x, (H - tapeH) / 2, w * px, tapeH)
    ctx.fillStyle = 'rgba(190, 140, 95, 0.35)'
    ctx.fillRect(x, (H - tapeH) / 2, w * px, 0.25 * px)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

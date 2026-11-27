import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import type { Cassette } from '../../types/music'
import { genreBodyMap } from '../../assets/tapes/cassetteAssets'
import clearBodyArt from '../../assets/tapes/cassette5-body-flat.webp'
import holoBodyArt from '../../assets/tapes/cassette8-body-flat.webp'
import { STICKER } from './shapes'
import type { TapeLook } from './TapeModel'

/**
 * Genre looks for the 3D tapes: each genre's flattened body artwork (shared
 * 1115×700 template) as a texture on the faces, an edge colour sampled from the
 * artwork's shell margin, and the genre sticker drawn to a canvas. Textures are
 * cached per URL / sticker content and never disposed (8 genres, ~3 MB GPU).
 */
const artCache = new Map<string, { tex: THREE.Texture; edge: Promise<string> }>()

/** Artworks of see-through shells (keyed by the artwork, so it follows a genre reassignment). */
const CLEAR_ART: Record<string, 'clear' | 'holo'> = { [clearBodyArt]: 'clear', [holoBodyArt]: 'holo' }

function loadArt(url: string) {
  let hit = artCache.get(url)
  if (hit) return hit
  const img = new Image()
  img.decoding = 'async'
  img.src = url
  const tex = new THREE.Texture(img)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  tex.channel = 1 // the faces' `uv1` (artwork) mapping
  const edge = new Promise<string>((resolve) => {
    const done = () => {
      tex.needsUpdate = true
      resolve(sampleEdge(img))
    }
    if (img.complete && img.naturalWidth) done()
    else img.onload = done
    img.onerror = () => resolve('#888888')
  })
  hit = { tex, edge }
  artCache.set(url, hit)
  return hit
}

/** Average colour of the shell margin (left/right/top bands, away from screws + labels). */
function sampleEdge(img: HTMLImageElement): string {
  const w = 112, h = 70
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) return '#888888'
  ctx.drawImage(img, 0, 0, w, h)
  const pts: [number, number][] = [
    [0.018, 0.35], [0.018, 0.5], [0.018, 0.65], [0.982, 0.35], [0.982, 0.5], [0.982, 0.65],
    [0.3, 0.025], [0.5, 0.025], [0.7, 0.025],
  ]
  let r = 0, g = 0, b = 0, n = 0
  for (const [fx, fy] of pts) {
    const d = ctx.getImageData(Math.round(fx * (w - 1)), Math.round(fy * (h - 1)), 1, 1).data
    if (d[3] < 200) continue
    r += d[0]; g += d[1]; b += d[2]; n++
  }
  if (!n) return '#888888'
  const hex = (v: number) => Math.round(v / n).toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

// ── Sticker (mirrors .ct-sticker: bars, white band with "A" box + genre / count) ──
const stickerCache = new Map<string, THREE.CanvasTexture>()

function makeSticker(color: string, genre: string, tracks: number): THREE.CanvasTexture {
  const key = `${color}|${genre}|${tracks}`
  const hit = stickerCache.get(key)
  if (hit) return hit
  const px = 20 // per mm
  const W = Math.round(STICKER.w * px), H = Math.round(STICKER.h * px)
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const ctx = c.getContext('2d')!
  const bodyH = (STICKER.h / 0.2105) * px // --ch: the body height, which the CSS sizes text by
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(0, 0, W, H, 0.012 * bodyH)
  ctx.clip()
  const bar = H / 6
  ctx.fillStyle = color
  ctx.fillRect(0, 0, W, bar)
  ctx.fillRect(0, H - bar, W, bar)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, bar, W, H - 2 * bar)
  // "A" box
  const box = 0.11 * bodyH
  const pad = 0.02 * W
  const cy = H / 2
  ctx.fillStyle = '#100f0f'
  ctx.fillRect(pad, cy - box / 2, box, box)
  ctx.fillStyle = '#ffffff'
  ctx.font = `bold ${0.07 * bodyH}px Arial, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('A', pad + box / 2, cy + 0.004 * bodyH)
  // genre + count
  const tx = pad + box + 0.03 * W
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#111111'
  ctx.font = `bold ${0.055 * bodyH}px Arial, sans-serif`
  ;(ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${0.0025 * bodyH}px`
  ctx.fillText(genre.toUpperCase(), tx, cy - 0.004 * bodyH)
  ;(ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px'
  ctx.fillStyle = '#444444'
  ctx.font = `${0.038 * bodyH}px Arial, sans-serif`
  ctx.fillText(`${tracks} tracks`, tx, cy + 0.045 * bodyH)
  ctx.restore()
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  stickerCache.set(key, tex)
  return tex
}

/** TapeLook for a genre cassette; the edge colour fills in once the artwork has loaded. */
export function useGenreLook(cassette: Cassette): TapeLook {
  const url = genreBodyMap[cassette.genre]
  const art = useMemo(() => (url ? loadArt(url) : null), [url])
  const [edge, setEdge] = useState<string>('#777777')
  useEffect(() => {
    let alive = true
    art?.edge.then((c) => { if (alive) setEdge(c) })
    return () => { alive = false }
  }, [art])
  const sticker = useMemo(
    () => makeSticker(cassette.color, cassette.genre, cassette.tracks.length),
    [cassette.color, cassette.genre, cassette.tracks.length],
  )
  const clear = url ? CLEAR_ART[url] ?? null : null
  return useMemo(() => ({ shellColor: edge, art: art?.tex ?? null, sticker, clear }), [edge, art, sticker, clear])
}

/** Kick off every genre's artwork load early (call once when the carousel mounts). */
export function preloadGenreArt() {
  Object.values(genreBodyMap).forEach((u) => loadArt(u))
}

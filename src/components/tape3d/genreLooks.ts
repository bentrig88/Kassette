import { useEffect, useMemo, useReducer } from 'react'
import * as THREE from 'three'
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
import type { Cassette } from '../../types/music'
import { genreBodyMap } from '../../assets/tapes/cassetteAssets'
import { bodyArtKtx2 } from '../../assets/tapes/bodyArtKtx2'
import clearBodyArt from '../../assets/tapes/cassette5-body-flat.webp'
import holoBodyArt from '../../assets/tapes/cassette8-body-flat.webp'
import { STICKER } from './shapes'
import type { TapeLook } from './TapeModel'
import { measureArt } from './artTemplate'
import type { Side } from '../../lib/tapeSide'
import type { ArtTemplate } from './artTemplate'

/**
 * Genre looks for the 3D tapes: each genre's flattened body artwork as a
 * texture on the faces, the artwork's measured template (outline, holes, hubs —
 * the shell is cut to match), an edge colour sampled from the artwork's shell
 * margin, and the genre sticker drawn to a canvas. Everything is cached per
 * URL / sticker content and never disposed (8 genres, ~3 MB GPU).
 */
interface ArtInfo { edge: string; template: ArtTemplate | null }
/** `tex` is set (KTX2, or the webp as a fallback) by the time `info` is. */
interface ArtEntry { tex: THREE.Texture | null; ready: Promise<ArtInfo>; info: ArtInfo | null }
const artCache = new Map<string, ArtEntry>()

/** Artworks of see-through shells (keyed by the artwork, so it follows a genre reassignment). */
const CLEAR_ART: Record<string, 'clear' | 'holo'> = { [clearBodyArt]: 'clear', [holoBodyArt]: 'holo' }

/** DEV ONLY: `?ktx2=off` puts the webp artworks on the GPU, as before (A/B checks). */
const KTX2_OFF = import.meta.env.DEV && new URLSearchParams(window.location.search).get('ktx2') === 'off'

/**
 * One KTX2 loader for every 3D canvas. Its GPU-format support is read from a
 * throwaway WebGL2 context (the carousel, flight and bay canvases share the
 * GPU, and preloadGenreArt runs before any of them exists); the textures it
 * returns are shared by all three canvases, like the webp ones were.
 */
let ktx2Loader: KTX2Loader | null | undefined
function getKtx2Loader(): KTX2Loader | null {
  if (ktx2Loader !== undefined) return ktx2Loader
  ktx2Loader = null
  if (KTX2_OFF) return null
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return null
    const loader = new KTX2Loader() // its Basis transcoder is bundled from three (version-matched)
    const extensions = { has: (n: string) => gl.getExtension(n) !== null, get: (n: string) => gl.getExtension(n) }
    loader.detectSupport({ extensions } as unknown as THREE.WebGLRenderer)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    ktx2Loader = loader
  } catch (e) {
    console.warn('[tapes3d] no KTX2 support, using the webp artworks', e)
  }
  return ktx2Loader
}

/** The webp artwork as an uncompressed texture (~4 MB of GPU memory with mipmaps). */
function webpTexture(img: HTMLImageElement): THREE.Texture {
  const tex = new THREE.Texture(img)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

/**
 * The GPU texture for an artwork: its KTX2 copy (Basis UASTC → BC7 / ASTC /
 * ETC2, ~1 MB with mipmaps; encoded Y-flipped, so it maps like the flipY'd
 * webp), or the webp when KTX2 isn't available or fails.
 */
async function gpuTexture(url: string, img: Promise<HTMLImageElement | null>): Promise<THREE.Texture | null> {
  const ktx2 = bodyArtKtx2[url]
  const loader = ktx2 ? getKtx2Loader() : null
  if (loader) {
    try {
      return await loader.loadAsync(ktx2)
    } catch (e) {
      console.warn('[tapes3d] KTX2 artwork failed, using the webp', ktx2, e)
    }
  }
  const loaded = await img
  return loaded ? webpTexture(loaded) : null
}

function loadArt(url: string): ArtEntry {
  const hit = artCache.get(url)
  if (hit) return hit
  // The webp is still decoded on the CPU: the shell is measured from its alpha
  // (and the 2D tapes show it anyway, so it's in the HTTP cache).
  const img = new Image()
  img.decoding = 'async'
  img.src = url
  const imgReady = new Promise<HTMLImageElement | null>((resolve) => {
    if (img.complete && img.naturalWidth) resolve(img)
    else { img.onload = () => resolve(img); img.onerror = () => resolve(null) }
  })
  const entry: ArtEntry = { tex: null, info: null, ready: Promise.resolve({ edge: '#888888', template: null }) }
  entry.ready = Promise.all([imgReady, gpuTexture(url, imgReady)]).then(([loaded, tex]) => {
    let info: ArtInfo = { edge: '#888888', template: null }
    if (loaded) {
      let template: ArtTemplate | null = null
      try { template = measureArt(loaded) } catch (e) { console.warn('[tapes3d] could not measure', url, e) }
      info = { edge: sampleEdge(loaded), template }
    }
    if (tex) {
      tex.channel = 1 // the faces' `uv1` (artwork) mapping
      tex.anisotropy = 8
    }
    entry.tex = tex
    entry.info = info
    return info
  })
  artCache.set(url, entry)
  return entry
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

// ── Sticker (mirrors .ct-sticker: bars, white band with the side-letter box + genre / count) ──
const stickerCache = new Map<string, THREE.CanvasTexture>()

function makeSticker(color: string, genre: string, tracks: number, letter: Side): THREE.CanvasTexture {
  const key = `${color}|${genre}|${tracks}|${letter}`
  const hit = stickerCache.get(key)
  if (hit) return hit
  // 12 px per mm covers the sharpest the sticker is ever drawn (a carousel
  // tape on a 1440-px-tall Retina screen ≈ 11 device px/mm); mipmaps take it
  // down from there. 20 px/mm cost 2.3 MB of GPU memory per sticker, now 0.9.
  const px = 12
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
  // Side-letter box
  const box = 0.11 * bodyH
  const pad = 0.02 * W
  const cy = H / 2
  ctx.fillStyle = '#100f0f'
  ctx.fillRect(pad, cy - box / 2, box, box)
  ctx.fillStyle = '#ffffff'
  ctx.font = `bold ${0.07 * bodyH}px Arial, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(letter, pad + box / 2, cy + 0.004 * bodyH)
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

/**
 * TapeLook for a genre cassette. Until its artwork has loaded + been measured
 * (instant once `preloadGenreArt` has resolved) it's a plain grey shell.
 * `sideB`: also the side-B sticker — only the bay tape ever turns over, so
 * the carousel and the flight don't upload one.
 */
export function useGenreLook(cassette: Cassette, { sideB = false }: { sideB?: boolean } = {}): TapeLook {
  const url = genreBodyMap[cassette.genre]
  const art = useMemo(() => (url ? loadArt(url) : null), [url])
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    let alive = true
    if (art && !art.info) art.ready.then(() => { if (alive) rerender() })
    return () => { alive = false }
  }, [art])
  const info = art?.info ?? null
  const sticker = useMemo(
    () => makeSticker(cassette.color, cassette.genre, cassette.tracks.length, 'A'),
    [cassette.color, cassette.genre, cassette.tracks.length],
  )
  // The same sticker on side B (seen when the bay tape is turned over).
  const stickerB = useMemo(
    () => (sideB ? makeSticker(cassette.color, cassette.genre, cassette.tracks.length, 'B') : null),
    [sideB, cassette.color, cassette.genre, cassette.tracks.length],
  )
  const clear = url ? CLEAR_ART[url] ?? null : null
  return useMemo(() => ({
    shellColor: info?.edge ?? '#777777',
    art: info ? art!.tex : null,
    template: info?.template ?? null,
    sticker,
    stickerB,
    clear,
  }), [info, art, sticker, stickerB, clear])
}

/** Load + measure every genre's artwork; resolves when all are ready. */
export function preloadGenreArt(): Promise<unknown> {
  return Promise.all(Object.values(genreBodyMap).map((u) => loadArt(u).ready))
}

import { useEffect, useMemo, useRef } from 'react'
import type { MutableRefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  HALF_T, REEL_X, REEL_Y, SCREWS, STICKER, TAPE_H, WINDOW, addArtUV,
  CORNER_R, TAPE_W, circle, extrude, labelRidgeShape, reelPlateauShape, roundedRect, shellShape, trapezoidShape,
} from './shapes'
import {
  makeBackLabelTexture, makeGrainTexture, makeHeadOpeningsTexture, makeImageTexture, makePackTexture, makeScaleTexture,
} from './textures'
import type { ArtTemplate } from './artTemplate'
import { genreShell } from './genreShell'
import { PACK_MAX, PACK_MIN } from '../../lib/tapeSide'

/**
 * Procedural compact cassette (mm units, faces at z = ±HALF_T).
 *
 * One solid extruded shell with through-holes: everything inside (hubs, tape
 * packs) is only ever seen through those holes, so the shell needn't be
 * hollow. Geometry + common textures are built ONCE per page and shared by
 * every tape (carousel, bay, loading screen, sign-in hero); each instance only
 * clones the (cheap) materials, so it can carry its own look and fade.
 */
export interface TapeLook {
  shellColor: string
  /** Optional albedo map for the shell (tiles every ~20 mm). */
  shellMap?: THREE.Texture | null
  roughness?: number
  /**
   * Genre artwork (a flattened body image, 1115×700 over the 100 × 63 body),
   * projected onto both faces through the `uv1` channel — side B mirrored so it
   * reads correctly from behind. Edges/hole walls use `shellColor`.
   */
  art?: THREE.Texture | null
  /**
   * The artwork's measured outline / holes / hubs: the genre shell is cut to
   * match the print exactly (without it, the default layout is used).
   */
  template?: ArtTemplate | null
  /** Genre sticker (bars, "A", genre, track count) — a decal on side A. */
  sticker?: THREE.Texture | null
  /** The same sticker with "B" — a decal on side B (the bay tape turns over). */
  stickerB?: THREE.Texture | null
  /**
   * Clear shell (with `art`): hollow, see-through faces whose transparency
   * comes from the artwork's alpha (labels opaque, plastic clear), visible
   * interior (rollers, pressure pad, tape path). 'holo' adds iridescence.
   */
  clear?: 'clear' | 'holo' | null
}

interface Props {
  look: TapeLook
  /**
   * 'loading' (default): live LCD label, side-B label, loading bar, wordmark,
   * screws. 'plain': a bare moulded shell like the sign-in photo's tape.
   * 'genre': artwork faces + sticker, shell cut to the artwork (no mouldings,
   * screws, label rim or scale: the artwork prints its own).
   */
  variant?: 'loading' | 'plain' | 'genre'
  /** 0–1. Drives the loading bar AND winds the tape from the right pack onto the left one. */
  progress?: number
  lcdTexture?: THREE.Texture | null
  logoUrl?: string | null
  /** Linear tape speed in mm/s (0 = reels still). Read every frame from `speedRef` if given. */
  reelSpeed?: number
  speedRef?: MutableRefObject<number>
  /** 0–1 fade, read every frame (carousel exit). */
  opacityRef?: MutableRefObject<number>
}

// LCD panel + wordmark + bar placement, measured off the 2D tape (495×330 px).
const LCD = { cx: 0, cy: 18.55, w: 84, h: 13.7 }
const LOGO = { cx: -31, cy: -10.2, w: 26, h: 26 / 3.5 }
const BAR = { cx: 0, cy: -19.95, w: 56, h: 1.72 }
const SCALE = { cx: 0, cy: -1.4, w: 24, h: 4.6 }
// Bottom-edge openings decal: x span, z span (the flat strip between the face bevels).
const HEAD_EDGE = { w: 64, h: 2 * (HALF_T - 0.9) }

// Tape packs: total tape area is conserved, so r_left² + r_right² is constant.
const HUB_R = 8.6
// PACK_MIN / PACK_MAX come from lib/tapeSide (the tape counter uses the same curve).
const TAPE_WIDTH = 3.81
// Linear tape speed (mm/s): ω = v / r, so the small pack spins faster — tuned
// so a mid-sized pack turns ~90°/s like the 2D reels.
export const TAPE_SPEED = 22

// Front-face detail heights (z of each part's base; parts sink 0.2 mm into the face).
const FACE = HALF_T
const PLATEAU_TOP = FACE + 0.5
const TRAP_RAISE = 1.5 // head-area trapezoid stands well proud of the face
const TRAP_TOP = FACE + TRAP_RAISE
const HUB_H = 2 * (HALF_T - 1) // hub face sits 1 mm under the shell face
// Clear-shell interior, placed where the clear artworks show them.
const ROLLER_R = 3.6
const ROLLERS: [number, number][] = [[-40.7, -23.8], [40.7, -23.8]]
const PAD_Y = -28.6
const TAPE_PATH_Y = -30.2
// Tape runs (2D, in the tape plane): pack edge → roller → along the head
// openings → roller → other pack.
const TAPE_RUNS: [number, number, number, number][] = [
  [-35.5, -6, -43.8, -22.5], [-40.7, TAPE_PATH_Y, 40.7, TAPE_PATH_Y], [43.8, -22.5, 33.5, -10],
]

function packRadii(p: number): [number, number] {
  const a = PACK_MIN * PACK_MIN, b = PACK_MAX * PACK_MAX
  const left = Math.sqrt(a + p * (b - a))
  const right = Math.sqrt(a + b - left * left)
  return [left, right]
}

/** Annulus cap (inner radius fixed at the hub) whose outer edge we can move. */
function makePackCap(z: number, flip: boolean) {
  const g = new THREE.RingGeometry(HUB_R, PACK_MAX, 96, 1)
  if (flip) g.rotateY(Math.PI)
  g.translate(0, 0, z)
  return g
}
function setCapOuter(g: THREE.BufferGeometry, r: number) {
  const pos = g.attributes.position as THREE.BufferAttribute
  const n = pos.count / 2 // phiSegments = 1 → inner ring then outer ring
  for (let i = n; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i)
    const k = r / Math.hypot(x, y)
    pos.setXY(i, x * k, y * k)
  }
  pos.needsUpdate = true
}

// ── Shared resources (built once, never disposed: a few hundred KB) ─────────

function buildShared() {
  const grain = makeGrainTexture()
  const packTex = makePackTexture()
  const scaleTex = makeScaleTexture(SCALE.w, SCALE.h)
  const backLabelTex = makeBackLabelTexture()
  const headTex = makeHeadOpeningsTexture(HEAD_EDGE.w, HEAD_EDGE.h)

  // One piece (two extruded halves met in a deep V-groove and read as two
  // tapes stacked); the moulding seam is a hairline ring instead.
  const shell = addArtUV(extrude(shellShape(), HALF_T * 2, 0.8))
  const seamShape = roundedRect(new THREE.Shape(), 0, 0, TAPE_W + 0.06, TAPE_H + 0.06, CORNER_R + 0.03)
  seamShape.holes.push(roundedRect(new THREE.Path(), 0, 0, TAPE_W - 2, TAPE_H - 2, CORNER_R))
  const seam = extrude(seamShape, 0.14, 0)
  seam.translate(0, 0, -0.07)
  const ridge = extrude(labelRidgeShape(), 0.55, 0.2)
  const plateau = addArtUV(extrude(reelPlateauShape(), 0.7, 0.28))
  const trapezoid = addArtUV(extrude(trapezoidShape(), TRAP_RAISE + 0.2, 0.55))

  const hubShape = circle(0, 0, HUB_R, new THREE.Shape())
  hubShape.holes.push(circle(0, 0, 4.4))
  const hub = extrude(hubShape, HUB_H, 0.25)
  hub.translate(0, 0, -HUB_H / 2)
  const tooth = new THREE.BoxGeometry(1.05, 1.3, HUB_H - 0.4)
  tooth.translate(0, 4.4 - 0.55, 0)

  const packSide = new THREE.CylinderGeometry(1, 1, TAPE_WIDTH, 96, 1, true)
  packSide.rotateX(Math.PI / 2)

  const lcdBezel = extrude(roundedRect(new THREE.Shape(), LCD.cx, LCD.cy, LCD.w, LCD.h, 0.9), 0.5, 0.15)
  const barTrack = extrude(roundedRect(new THREE.Shape(), BAR.cx, BAR.cy, BAR.w + 0.6, BAR.h + 0.6, 0.85), 0.2, 0.08)
  // Fill: left edge at x = 0 so scale.x = progress grows it rightward.
  const barFill = extrude(roundedRect(new THREE.Shape(), BAR.w / 2, 0, BAR.w, BAR.h, 0.55), 0.25, 0.1)

  const screwHead = new THREE.SphereGeometry(1.55, 28, 8, 0, Math.PI * 2, 0, Math.PI / 2)
  screwHead.rotateX(Math.PI / 2)
  screwHead.scale(1, 1, 0.32)
  const screwSlot = new THREE.BoxGeometry(2.1, 0.34, 0.32)
  const screwWell = new THREE.TorusGeometry(1.62, 0.22, 6, 28)

  const windowPlane = new THREE.PlaneGeometry(WINDOW.w, WINDOW.h)
  const scalePlane = new THREE.PlaneGeometry(SCALE.w, SCALE.h)
  const lcdPlane = new THREE.PlaneGeometry(LCD.w - 0.5, LCD.h - 0.5)
  const logoPlane = new THREE.PlaneGeometry(LOGO.w, LOGO.h)
  const headPlane = new THREE.PlaneGeometry(HEAD_EDGE.w, HEAD_EDGE.h)
  const stickerPlane = new THREE.PlaneGeometry(STICKER.w, STICKER.h)

  // Clear shells: single-surface faces (front, and side B turned to face −z —
  // its artwork mapping then reads correctly from behind) + interior parts.
  const clearFront = addArtUV(new THREE.ShapeGeometry(shellShape(), 1))
  const clearBack = clearFront.clone().rotateY(Math.PI)
  const roller = new THREE.CylinderGeometry(ROLLER_R, ROLLER_R, HALF_T * 2 - 1.6, 32)
  roller.rotateX(Math.PI / 2)
  const rollerPin = new THREE.CylinderGeometry(0.8, 0.8, HALF_T * 2 - 0.4, 12)
  rollerPin.rotateX(Math.PI / 2)
  const pad = new THREE.BoxGeometry(7, 1.6, TAPE_WIDTH + 1)
  const padSpring = new THREE.BoxGeometry(15, 0.35, TAPE_WIDTH + 0.6)
  const tapeSeg = new THREE.BoxGeometry(1, 0.12, TAPE_WIDTH) // scaled along x per segment

  // Base materials, cloned per instance. Parts inside the shell get little
  // image-based light: the env map has no occlusion, so without this they'd
  // glow as brightly as the open face.
  const base = {
    hub: new THREE.MeshStandardMaterial({ color: '#dedbd3', roughness: 0.55, envMapIntensity: 0.35 }),
    packSide: new THREE.MeshStandardMaterial({ color: '#24170b', roughness: 0.45, metalness: 0.15, envMapIntensity: 0.4 }),
    packCap: new THREE.MeshStandardMaterial({ map: packTex, roughness: 0.32, metalness: 0.2, envMapIntensity: 0.5 }),
    screw: new THREE.MeshStandardMaterial({ color: '#8a8a90', metalness: 1, roughness: 0.38 }),
    slot: new THREE.MeshStandardMaterial({ color: '#0b0b0c', roughness: 0.8 }),
    seam: new THREE.MeshStandardMaterial({ color: '#2a0505', roughness: 0.75 }),
    well: new THREE.MeshStandardMaterial({ color: '#000', transparent: true, opacity: 0.35, roughness: 1 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: '#3a3030', transparent: true, opacity: 0.22, roughness: 0.04,
      clearcoat: 1, clearcoatRoughness: 0.03, depthWrite: false, side: THREE.DoubleSide,
    }),
    bezel: new THREE.MeshPhysicalMaterial({ color: '#1b1616', roughness: 0.5, clearcoat: 0.6 }),
    backLabel: new THREE.MeshPhysicalMaterial({
      map: backLabelTex, emissiveMap: backLabelTex, emissive: '#ffffff', emissiveIntensity: 0.3,
      roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08, transparent: true,
    }),
    head: new THREE.MeshStandardMaterial({
      map: headTex, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    }),
    scale: new THREE.MeshStandardMaterial({ map: scaleTex, transparent: true, roughness: 0.6, depthWrite: false }),
    track: new THREE.MeshStandardMaterial({ color: '#5c0b0a', roughness: 0.55 }),
    fill: new THREE.MeshStandardMaterial({ color: '#FFFDBC', emissive: '#FFFDBC', emissiveIntensity: 0.22, roughness: 0.4 }),
    roller: new THREE.MeshPhysicalMaterial({ color: '#f1f0ec', roughness: 0.25, clearcoat: 0.6, envMapIntensity: 0.6 }),
    pin: new THREE.MeshStandardMaterial({ color: '#b9b9be', metalness: 1, roughness: 0.3 }),
    pad: new THREE.MeshStandardMaterial({ color: '#d9c7a1', roughness: 0.95, envMapIntensity: 0.4 }),
    spring: new THREE.MeshStandardMaterial({ color: '#b58a3c', metalness: 1, roughness: 0.35 }),
    tapePath: new THREE.MeshStandardMaterial({ color: '#2a1a0e', roughness: 0.4, metalness: 0.2, envMapIntensity: 0.5 }),
    hidden: new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
  }

  return {
    grain,
    geo: {
      shell, seam, ridge, plateau, trapezoid, hub, tooth, packSide, lcdBezel, barTrack, barFill,
      screwHead, screwSlot, screwWell, windowPlane, scalePlane, lcdPlane, logoPlane, headPlane, stickerPlane,
      clearFront, clearBack, roller, rollerPin, pad, padSpring, tapeSeg,
    },
    base,
  }
}
let SHARED: ReturnType<typeof buildShared> | null = null
const shared = () => (SHARED ??= buildShared())

type Mats = ReturnType<typeof buildShared>['base'] & {
  shell: THREE.MeshPhysicalMaterial
  edge: THREE.MeshPhysicalMaterial
  lcd: THREE.MeshPhysicalMaterial
  sticker: THREE.MeshPhysicalMaterial
  stickerB: THREE.MeshPhysicalMaterial
}

function shellMaterials(look: TapeLook, grain: THREE.Texture) {
  if (look.art && look.clear) {
    // Clear plastic: the artwork's alpha decides what's see-through (labels
    // print opaque). Glossy, with strong reflections — that's what sells it.
    const holo = look.clear === 'holo'
    const shell = new THREE.MeshPhysicalMaterial({
      map: look.art, transparent: true, depthWrite: false,
      roughness: 0.1, specularIntensity: 1, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.1,
      iridescence: holo ? 1 : 0, iridescenceIOR: 1.6, iridescenceThicknessRange: [140, 700],
    })
    const edge = new THREE.MeshPhysicalMaterial({
      color: holo ? '#f4d6ee' : '#e9eef1', transparent: true, opacity: 0.32, depthWrite: false,
      roughness: 0.05, specularIntensity: 1, clearcoat: 1, clearcoatRoughness: 0.04,
      iridescence: holo ? 1 : 0, iridescenceIOR: 1.6, iridescenceThicknessRange: [140, 700],
    })
    return { shell, edge }
  }
  const roughness = look.roughness ?? (look.art ? 0.42 : 0.5)
  const edge = new THREE.MeshPhysicalMaterial({
    color: look.shellColor, map: look.shellMap ?? null, roughness,
    clearcoat: 0.35, clearcoatRoughness: 0.25, bumpMap: grain, bumpScale: 0.35,
  })
  if (!look.art) return { shell: edge, edge }
  // Artwork faces: the print already carries the photo's lighting, so keep
  // specular low — a strong key reflection would film dark shells grey.
  // alphaTest: the artwork's own holes / outline stay open even where the
  // shell's (measured, simplified) contour leaves a sliver of face.
  const shell = new THREE.MeshPhysicalMaterial({
    map: look.art, roughness: 0.5, specularIntensity: 0.45, clearcoat: 0.12, clearcoatRoughness: 0.35,
    bumpMap: grain, bumpScale: 0.2, alphaTest: 0.5,
  })
  return { shell, edge }
}

export function TapeModel({
  look, variant = 'loading', progress = 0.5, lcdTexture = null, logoUrl = null,
  reelSpeed = TAPE_SPEED, speedRef, opacityRef,
}: Props) {
  const plain = variant === 'plain'
  const genre = variant === 'genre'
  const clear = genre && !!look.art && !!look.clear
  const { geo, base, grain } = shared()
  // Genre shells are cut to their artwork (holes, outline, hub positions).
  const tpl = genre ? look.template ?? null : null
  const gs = useMemo(() => (tpl ? genreShell(tpl) : null), [tpl])
  const hubs: [number, number][] = tpl
    ? tpl.hubs.map((h) => [h.x, h.y] as [number, number])
    : [[-REEL_X, REEL_Y], [REEL_X, REEL_Y]]
  const win = tpl
    ? (tpl.window && gs?.windowPlane && !clear ? { plane: gs.windowPlane, cx: tpl.window.cx, cy: tpl.window.cy } : null)
    : { plane: geo.windowPlane, cx: WINDOW.cx, cy: WINDOW.cy }

  // Per-instance materials (clones share shaders + textures).
  const mats = useMemo<Mats>(() => {
    const m = {} as Mats
    for (const [k, v] of Object.entries(base)) (m as Record<string, THREE.Material>)[k] = v.clone()
    Object.assign(m, shellMaterials(look, grain))
    m.lcd = new THREE.MeshPhysicalMaterial({
      map: lcdTexture, emissiveMap: lcdTexture, emissive: '#ffffff', emissiveIntensity: 0.45,
      roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06, transparent: true,
    })
    m.sticker = new THREE.MeshPhysicalMaterial({
      map: look.sticker ?? null, roughness: 0.6, specularIntensity: 0.4, clearcoat: 0.1, clearcoatRoughness: 0.4,
      transparent: true, polygonOffset: true, polygonOffsetFactor: -2,
    })
    m.stickerB = m.sticker.clone()
    m.stickerB.map = look.stickerB ?? null
    return m
    // Look / LCD changes are applied in place below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Materials remember whether they were transparent to begin with, for fading.
  const baseTransparent = useMemo(() => new Map(Object.values(mats).map((m) => [m, m.transparent])), [mats])

  // Apply look changes without rebuilding (e.g. the art / sticker arriving, or a
  // genre's sampled edge colour).
  useEffect(() => {
    const next = shellMaterials(look, grain)
    mats.edge.copy(next.edge)
    if (look.art) mats.shell.copy(next.shell)
    else mats.shell.copy(next.edge)
    mats.sticker.map = look.sticker ?? null
    mats.sticker.needsUpdate = true
    mats.stickerB.map = look.stickerB ?? null
    mats.stickerB.needsUpdate = true
    mats.shell.needsUpdate = true
    mats.edge.needsUpdate = true
    next.shell.dispose(); if (next.edge !== next.shell) next.edge.dispose()
  }, [look, mats, grain])
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats])

  // Per-reel cap geometries (their outer radius is rewritten as tape winds).
  const caps = useMemo(() => [0, 1].map(() => ({
    front: makePackCap(TAPE_WIDTH / 2, false),
    back: makePackCap(-TAPE_WIDTH / 2, true),
  })), [])
  useEffect(() => () => caps.forEach((c) => { c.front.dispose(); c.back.dispose() }), [caps])

  const logo = useMemo(() => {
    if (!logoUrl) return null
    const mat = new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.45, depthWrite: false })
    const tex = makeImageTexture(logoUrl, 1400, () => { mat.needsUpdate = true })
    mat.map = tex
    return { tex, mat }
  }, [logoUrl])
  useEffect(() => () => { logo?.tex.dispose(); logo?.mat.dispose() }, [logo])

  // Everything casts + receives the key light's shadow (recesses, hubs inside
  // the holes, the LCD panel on the label); see-through/decal layers only receive.
  const root = useRef<THREE.Group>(null)
  useEffect(() => {
    root.current?.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material
      m.receiveShadow = true
      m.castShadow = mat.depthWrite !== false && !mat.transparent
    })
  }, [gs, clear])

  const leftReel = useRef<THREE.Group>(null)
  const rightReel = useRef<THREE.Group>(null)
  const leftPack = useRef<THREE.Mesh>(null)
  const rightPack = useRef<THREE.Mesh>(null)
  const fill = useRef<THREE.Mesh>(null)
  const anim = useRef({ p: progress, rl: 0, rr: 0, lastL: -1, lastR: -1, opacity: 1 })
  const target = useRef(progress)
  useEffect(() => { target.current = progress }, [progress])
  const speed = useRef(reelSpeed)
  useEffect(() => { speed.current = reelSpeed }, [reelSpeed])

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1)
    const a = anim.current
    a.p = THREE.MathUtils.damp(a.p, target.current, 6, dt)
    const p = THREE.MathUtils.clamp(a.p, 0, 1)
    const [rl, rr] = packRadii(p)

    if (fill.current) {
      fill.current.scale.x = Math.max(p, 0.001)
      fill.current.visible = p > 0.004
    }
    // Clockwise (like the 2D reels): tape winds onto the LEFT pack.
    const v = speedRef ? speedRef.current : speed.current
    a.rl -= (v / rl) * dt
    a.rr -= (v / rr) * dt
    if (leftReel.current) leftReel.current.rotation.z = a.rl
    if (rightReel.current) rightReel.current.rotation.z = a.rr
    if (leftPack.current && Math.abs(rl - a.lastL) > 0.005) {
      leftPack.current.scale.set(rl, rl, 1)
      setCapOuter(caps[0].front, rl); setCapOuter(caps[0].back, rl)
      a.lastL = rl
    }
    if (rightPack.current && Math.abs(rr - a.lastR) > 0.005) {
      rightPack.current.scale.set(rr, rr, 1)
      setCapOuter(caps[1].front, rr); setCapOuter(caps[1].back, rr)
      a.lastR = rr
    }

    // Fade (carousel exit): every material at once, transparent only while < 1.
    const o = opacityRef ? THREE.MathUtils.clamp(opacityRef.current, 0, 1) : 1
    if (o !== a.opacity) {
      for (const [m, wasTransparent] of baseTransparent) {
        const t = wasTransparent || o < 0.999
        if (m.transparent !== t) { m.transparent = t; m.needsUpdate = true }
        m.opacity = (m.userData.baseOpacity ??= m.opacity) * o
      }
      if (root.current) root.current.visible = o > 0.002
      a.opacity = o
    }
  })

  const reel = (side: 0 | 1) => (
    <group position={[hubs[side][0], hubs[side][1], 0]}>
      <group ref={side === 0 ? leftReel : rightReel}>
        <mesh geometry={geo.hub} material={mats.hub} />
        {[0, 1, 2, 3, 4, 5].map((k) => (
          <mesh key={k} geometry={geo.tooth} material={mats.hub} rotation={[0, 0, (k * Math.PI) / 3]} />
        ))}
        <mesh ref={side === 0 ? leftPack : rightPack} geometry={geo.packSide} material={mats.packSide} />
        <mesh geometry={caps[side].front} material={mats.packCap} />
        <mesh geometry={caps[side].back} material={mats.packCap} />
      </group>
    </group>
  )

  const faceMats = [mats.shell, mats.edge] // ExtrudeGeometry groups: 0 = caps, 1 = side walls

  // One face's mouldings. Side B is the same layout turned 180° about Y (so it
  // reads correctly from behind), with a printed label instead of the LCD/bar.
  const face = (side: 'A' | 'B') => (
    <group rotation={[0, side === 'B' ? Math.PI : 0, 0]}>
      {!genre && <mesh geometry={geo.ridge} material={mats.shell} position={[0, 0, FACE - 0.2]} />}
      {/* (Genre faces are flat: the artwork prints its own mouldings + screws.) */}
      {!genre && <mesh geometry={geo.plateau} material={faceMats} position={[0, 0, PLATEAU_TOP - 0.7]} />}
      {!genre && <mesh geometry={geo.trapezoid} material={faceMats} position={[0, 0, FACE - 0.2]} />}

      {!plain && !genre && SCREWS.map(([x, y], i) => (
        <group key={i} position={[x, y, FACE]} rotation={[0, 0, 0.35 + i * 0.9 + (side === 'B' ? 0.6 : 0)]}>
          <mesh geometry={geo.screwWell} material={mats.well} position={[0, 0, 0.02]} />
          <mesh geometry={geo.screwHead} material={mats.screw} />
          <mesh geometry={geo.screwSlot} material={mats.slot} position={[0, 0, 0.36]} />
          <mesh geometry={geo.screwSlot} material={mats.slot} position={[0, 0, 0.36]} rotation={[0, 0, Math.PI / 2]} />
        </group>
      ))}

      {/* Footage scale under the window (the genre artwork prints its own) */}
      {!genre && <mesh geometry={geo.scalePlane} material={mats.scale} position={[SCALE.cx, SCALE.cy, PLATEAU_TOP + 0.01]} />}

      {/* Label panel: live LCD on side A, printed "SIDE B" label on the back */}
      {!plain && !genre && (
        <>
          <mesh geometry={geo.lcdBezel} material={mats.bezel} position={[0, 0, FACE - 0.1]} />
          <mesh geometry={geo.lcdPlane} material={side === 'A' && lcdTexture ? mats.lcd : mats.backLabel} position={[LCD.cx, LCD.cy, FACE + 0.41]} />
        </>
      )}

      {/* Genre sticker: "A" on side A, "B" on side B (same place on its face) */}
      {genre && (side === 'A' ? look.sticker : look.stickerB) && (
        <mesh geometry={geo.stickerPlane} material={side === 'A' ? mats.sticker : mats.stickerB} position={[STICKER.cx, STICKER.cy, FACE + 0.03]} />
      )}

      {/* Wordmark (pad-printed) */}
      {logo && <mesh geometry={geo.logoPlane} material={logo.mat} position={[LOGO.cx, LOGO.cy, FACE + 0.02]} />}

      {/* Loading bar on the head-area trapezoid (side A only) */}
      {side === 'A' && !plain && !genre && (
        <>
          <mesh geometry={geo.barTrack} material={mats.track} position={[0, 0, TRAP_TOP - 0.05]} />
          <mesh ref={fill} geometry={geo.barFill} material={mats.fill} position={[BAR.cx - BAR.w / 2, BAR.cy, TRAP_TOP + 0.05]} />
        </>
      )}
    </group>
  )

  return (
    // dispose={null}: geometry / textures are shared across every tape — don't
    // let R3F dispose them when one tape unmounts.
    <group ref={root} dispose={null}>
      {clear ? (
        <>
          {/* Clear shell: see-through faces (back first, front last — blended
              over the interior) + clear side walls; no solid fill. */}
          <mesh geometry={gs?.clearBack ?? geo.clearBack} material={mats.shell} position={[0, 0, -FACE]} renderOrder={3} />
          <mesh geometry={gs?.clearWalls ?? geo.shell} material={[mats.hidden, mats.edge]} position={[0, 0, -HALF_T]} renderOrder={4} />
          <mesh geometry={gs?.clearFront ?? geo.clearFront} material={mats.shell} position={[0, 0, FACE]} renderOrder={5} />
          {/* Interior: guide rollers, pressure pad on its leaf spring, tape path */}
          {ROLLERS.map(([x, y]) => (
            <group key={x} position={[x, y, 0]}>
              <mesh geometry={geo.roller} material={mats.roller} />
              <mesh geometry={geo.rollerPin} material={mats.pin} />
            </group>
          ))}
          <mesh geometry={geo.pad} material={mats.pad} position={[0, PAD_Y, 0]} />
          <mesh geometry={geo.padSpring} material={mats.spring} position={[0, PAD_Y + 1.2, 0]} />
          {TAPE_RUNS.map(([x0, y0, x1, y1], i) => (
            <mesh
              key={i}
              geometry={geo.tapeSeg}
              material={mats.tapePath}
              position={[(x0 + x1) / 2, (y0 + y1) / 2, 0]}
              rotation={[0, 0, Math.atan2(y1 - y0, x1 - x0)]}
              scale={[Math.hypot(x1 - x0, y1 - y0), 1, 1]}
            />
          ))}
        </>
      ) : (
        <>
          {/* Shell: one solid piece + hairline moulding seam around the sides */}
          <mesh geometry={gs?.shell ?? geo.shell} material={faceMats} position={[0, 0, -HALF_T]} />
          <mesh geometry={gs?.seam ?? geo.seam} material={mats.seam} />
        </>
      )}

      {face('A')}
      {face('B')}

      {/* Reels: hub + wound tape pack, seen through the hub holes and window */}
      {reel(0)}
      {reel(1)}

      {/* Window glazing, front and back */}
      {win && (
        <>
          <mesh geometry={win.plane} material={mats.glass} position={[win.cx, win.cy, FACE - 0.4]} renderOrder={2} />
          <mesh geometry={win.plane} material={mats.glass} position={[win.cx, win.cy, -FACE + 0.4]} rotation={[0, Math.PI, 0]} renderOrder={1} />
        </>
      )}

      {/* Bottom edge: head + pinch-roller openings with the tape across them */}
      <mesh geometry={geo.headPlane} material={mats.head} position={[0, (tpl ? tpl.minY : -TAPE_H / 2) - 0.03, 0]} rotation={[Math.PI / 2, 0, 0]} />
    </group>
  )
}

import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  HALF_T, REEL_X, REEL_Y, SCREWS, TAPE_H, WINDOW,
  CORNER_R, TAPE_W, circle, extrude, labelRidgeShape, reelPlateauShape, roundedRect, shellShape, trapezoidShape,
} from './shapes'
import {
  makeBackLabelTexture, makeGrainTexture, makeHeadOpeningsTexture, makeImageTexture, makePackTexture, makeScaleTexture,
} from './textures'

/**
 * Procedural compact cassette (mm units, front face at z = +6).
 *
 * Built as two solid shell halves with through-holes: everything inside the
 * shell (hubs, tape packs) is only ever seen through those holes, so the
 * halves don't need to be hollow — the hidden parts simply intersect the
 * solid. Look (colour / optional albedo map) is a prop so the same model can
 * later dress all 8 genre tapes.
 */
export interface TapeLook {
  shellColor: string
  /** Optional albedo map for the shell (tiles every ~20 mm). */
  shellMap?: THREE.Texture | null
  roughness?: number
}

interface Props {
  look: TapeLook
  /**
   * 'loading' (default): live LCD label, side-B label, loading bar, wordmark,
   * screws. 'plain': a bare moulded shell like the sign-in photo's tape.
   */
  variant?: 'loading' | 'plain'
  /** 0–1. Drives the loading bar AND winds the tape from the right pack onto the left one. */
  progress?: number
  lcdTexture?: THREE.Texture | null
  logoUrl?: string | null
  /** Linear tape speed in mm/s (0 = reels still). */
  reelSpeed?: number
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
const PACK_MIN = 9.2
const PACK_MAX = 19.5
const TAPE_WIDTH = 3.81
// Linear tape speed (mm/s): ω = v / r, so the small pack spins faster — tuned
// so a mid-sized pack turns ~90°/s like the 2D reels.
const TAPE_SPEED = 22

// Front-face detail heights (z of each part's base; parts sink 0.2 mm into the face).
const FACE = HALF_T
const PLATEAU_TOP = FACE + 0.5
const TRAP_RAISE = 1.5 // head-area trapezoid stands well proud of the face
const TRAP_TOP = FACE + TRAP_RAISE
const HUB_H = 2 * (HALF_T - 1) // hub face sits 1 mm under the shell face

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

export function TapeModel({ look, variant = 'loading', progress = 0.5, lcdTexture = null, logoUrl = null, reelSpeed = TAPE_SPEED }: Props) {
  const plain = variant === 'plain'
  const res = useMemo(() => {
    const grain = makeGrainTexture()
    const packTex = makePackTexture()
    const scaleTex = makeScaleTexture(SCALE.w, SCALE.h)
    const backLabelTex = makeBackLabelTexture()
    const headTex = makeHeadOpeningsTexture(HEAD_EDGE.w, HEAD_EDGE.h)

    // One piece (two extruded halves met in a deep V-groove and read as two
    // tapes stacked); the moulding seam is a hairline ring instead.
    const shell = extrude(shellShape(), HALF_T * 2, 0.8)
    const seamShape = roundedRect(new THREE.Shape(), 0, 0, TAPE_W + 0.06, TAPE_H + 0.06, CORNER_R + 0.03)
    seamShape.holes.push(roundedRect(new THREE.Path(), 0, 0, TAPE_W - 2, TAPE_H - 2, CORNER_R))
    const seam = extrude(seamShape, 0.14, 0)
    seam.translate(0, 0, -0.07)
    const ridge = extrude(labelRidgeShape(), 0.55, 0.2)
    const plateau = extrude(reelPlateauShape(), 0.7, 0.28)
    const trapezoid = extrude(trapezoidShape(), TRAP_RAISE + 0.2, 0.55)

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

    const shellMat = new THREE.MeshPhysicalMaterial({
      color: look.shellColor,
      map: look.shellMap ?? null,
      roughness: look.roughness ?? 0.5,
      clearcoat: 0.35,
      clearcoatRoughness: 0.25,
      bumpMap: grain,
      bumpScale: 0.35,
    })
    // Parts inside the shell get little image-based light: the env map has no
    // occlusion, so without this they'd glow as brightly as the open face.
    const hubMat = new THREE.MeshStandardMaterial({ color: '#dedbd3', roughness: 0.55, envMapIntensity: 0.35 })
    const packSideMat = new THREE.MeshStandardMaterial({ color: '#24170b', roughness: 0.45, metalness: 0.15, envMapIntensity: 0.4 })
    const packCapMat = new THREE.MeshStandardMaterial({ map: packTex, roughness: 0.32, metalness: 0.2, envMapIntensity: 0.5 })
    const screwMat = new THREE.MeshStandardMaterial({ color: '#8a8a90', metalness: 1, roughness: 0.38 })
    const slotMat = new THREE.MeshStandardMaterial({ color: '#0b0b0c', roughness: 0.8 })
    const seamMat = new THREE.MeshStandardMaterial({ color: '#2a0505', roughness: 0.75 })
    const wellMat = new THREE.MeshStandardMaterial({ color: '#000', transparent: true, opacity: 0.35, roughness: 1 })
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#3a3030', transparent: true, opacity: 0.22, roughness: 0.04,
      clearcoat: 1, clearcoatRoughness: 0.03, depthWrite: false, side: THREE.DoubleSide,
    })
    const bezelMat = new THREE.MeshPhysicalMaterial({ color: '#1b1616', roughness: 0.5, clearcoat: 0.6 })
    const lcdMat = new THREE.MeshPhysicalMaterial({
      map: lcdTexture, emissiveMap: lcdTexture, emissive: '#ffffff', emissiveIntensity: 0.45,
      roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06, transparent: true,
    })
    const backLabelMat = new THREE.MeshPhysicalMaterial({
      map: backLabelTex, emissiveMap: backLabelTex, emissive: '#ffffff', emissiveIntensity: 0.3,
      roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08, transparent: true,
    })
    const headMat = new THREE.MeshStandardMaterial({
      map: headTex, transparent: true, roughness: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    })
    const scaleMat = new THREE.MeshStandardMaterial({ map: scaleTex, transparent: true, roughness: 0.6, depthWrite: false })
    const trackMat = new THREE.MeshStandardMaterial({ color: '#5c0b0a', roughness: 0.55 })
    const fillMat = new THREE.MeshStandardMaterial({ color: '#FFFDBC', emissive: '#FFFDBC', emissiveIntensity: 0.22, roughness: 0.4 })

    return {
      grain, packTex, scaleTex, backLabelTex, headTex, backLabelMat, headMat,
      shell, seam, seamMat, ridge, plateau, trapezoid, hub, tooth, packSide, lcdBezel, barTrack, barFill,
      screwHead, screwSlot, screwWell,
      shellMat, hubMat, packSideMat, packCapMat, screwMat, slotMat, wellMat, glassMat, bezelMat, lcdMat,
      scaleMat, trackMat, fillMat,
    }
    // Look changes are applied in place below; lcdTexture is stable per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Per-reel cap geometries (their outer radius is rewritten as tape winds).
  const caps = useMemo(() => [0, 1].map(() => ({
    front: makePackCap(TAPE_WIDTH / 2, false),
    back: makePackCap(-TAPE_WIDTH / 2, true),
  })), [])

  const logo = useMemo(() => {
    if (!logoUrl) return null
    const mat = new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.45, depthWrite: false })
    const tex = makeImageTexture(logoUrl, 1400, () => { mat.needsUpdate = true })
    mat.map = tex
    return { tex, mat }
  }, [logoUrl])

  // Apply look changes without rebuilding.
  useEffect(() => {
    res.shellMat.color.set(look.shellColor)
    res.shellMat.map = look.shellMap ?? null
    res.shellMat.roughness = look.roughness ?? 0.5
    res.shellMat.needsUpdate = true
  }, [look.shellColor, look.shellMap, look.roughness, res])

  // GPU cleanup on unmount (separate effects so one changing dep can't dispose the rest).
  useEffect(() => () => {
    Object.values(res).forEach((v) => (v as { dispose?: () => void }).dispose?.())
  }, [res])
  useEffect(() => () => caps.forEach((c) => { c.front.dispose(); c.back.dispose() }), [caps])
  useEffect(() => () => { logo?.tex.dispose(); logo?.mat.dispose() }, [logo])

  // Everything casts + receives the key light's shadow (recesses, hubs inside
  // the holes, the LCD panel on the label); see-through/decal layers only receive.
  const root = useRef<THREE.Group>(null)
  useEffect(() => {
    root.current?.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh) return
      const mat = m.material as THREE.Material
      m.receiveShadow = true
      m.castShadow = mat.depthWrite !== false && !mat.transparent
    })
  }, [])

  const leftReel = useRef<THREE.Group>(null)
  const rightReel = useRef<THREE.Group>(null)
  const leftPack = useRef<THREE.Mesh>(null)
  const rightPack = useRef<THREE.Mesh>(null)
  const fill = useRef<THREE.Mesh>(null)
  const anim = useRef({ p: progress, rl: 0, rr: 0, lastL: -1, lastR: -1 })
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
    a.rl -= (speed.current / rl) * dt
    a.rr -= (speed.current / rr) * dt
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
  })

  const reel = (side: 0 | 1) => (
    <group position={[side === 0 ? -REEL_X : REEL_X, REEL_Y, 0]}>
      <group ref={side === 0 ? leftReel : rightReel}>
        <mesh geometry={res.hub} material={res.hubMat} />
        {[0, 1, 2, 3, 4, 5].map((k) => (
          <mesh key={k} geometry={res.tooth} material={res.hubMat} rotation={[0, 0, (k * Math.PI) / 3]} />
        ))}
        <mesh ref={side === 0 ? leftPack : rightPack} geometry={res.packSide} material={res.packSideMat} />
        <mesh geometry={caps[side].front} material={res.packCapMat} />
        <mesh geometry={caps[side].back} material={res.packCapMat} />
      </group>
    </group>
  )

  // One face's mouldings. Side B is the same layout turned 180° about Y (so it
  // reads correctly from behind), with a printed label instead of the LCD/bar.
  const face = (side: 'A' | 'B') => (
    <group rotation={[0, side === 'B' ? Math.PI : 0, 0]}>
      <mesh geometry={res.ridge} material={res.shellMat} position={[0, 0, FACE - 0.2]} />
      <mesh geometry={res.plateau} material={res.shellMat} position={[0, 0, PLATEAU_TOP - 0.7]} />
      <mesh geometry={res.trapezoid} material={res.shellMat} position={[0, 0, FACE - 0.2]} />

      {!plain && SCREWS.map(([x, y], i) => (
        <group key={i} position={[x, y, FACE]} rotation={[0, 0, 0.35 + i * 0.9 + (side === 'B' ? 0.6 : 0)]}>
          <mesh geometry={res.screwWell} material={res.wellMat} position={[0, 0, 0.02]} />
          <mesh geometry={res.screwHead} material={res.screwMat} />
          <mesh geometry={res.screwSlot} material={res.slotMat} position={[0, 0, 0.36]} />
          <mesh geometry={res.screwSlot} material={res.slotMat} position={[0, 0, 0.36]} rotation={[0, 0, Math.PI / 2]} />
        </group>
      ))}

      {/* Footage scale under the window */}
      <mesh material={res.scaleMat} position={[SCALE.cx, SCALE.cy, PLATEAU_TOP + 0.01]}>
        <planeGeometry args={[SCALE.w, SCALE.h]} />
      </mesh>

      {/* Label panel: live LCD on side A, printed "SIDE B" label on the back */}
      {!plain && (
        <>
          <mesh geometry={res.lcdBezel} material={res.bezelMat} position={[0, 0, FACE - 0.1]} />
          <mesh material={side === 'A' && lcdTexture ? res.lcdMat : res.backLabelMat} position={[LCD.cx, LCD.cy, FACE + 0.41]}>
            <planeGeometry args={[LCD.w - 0.5, LCD.h - 0.5]} />
          </mesh>
        </>
      )}

      {/* Wordmark (pad-printed) */}
      {logo && (
        <mesh material={logo.mat} position={[LOGO.cx, LOGO.cy, FACE + 0.02]}>
          <planeGeometry args={[LOGO.w, LOGO.h]} />
        </mesh>
      )}

      {/* Loading bar on the head-area trapezoid (side A only) */}
      {side === 'A' && !plain && (
        <>
          <mesh geometry={res.barTrack} material={res.trackMat} position={[0, 0, TRAP_TOP - 0.05]} />
          <mesh ref={fill} geometry={res.barFill} material={res.fillMat} position={[BAR.cx - BAR.w / 2, BAR.cy, TRAP_TOP + 0.05]} />
        </>
      )}
    </group>
  )

  return (
    <group ref={root}>
      {/* Shell: one solid piece + hairline moulding seam around the sides */}
      <mesh geometry={res.shell} material={res.shellMat} position={[0, 0, -HALF_T]} />
      <mesh geometry={res.seam} material={res.seamMat} />

      {face('A')}
      {face('B')}

      {/* Reels: hub + wound tape pack, seen through the hub holes and window */}
      {reel(0)}
      {reel(1)}

      {/* Window glazing, front and back */}
      <mesh material={res.glassMat} position={[WINDOW.cx, WINDOW.cy, FACE - 0.4]} renderOrder={2}>
        <planeGeometry args={[WINDOW.w, WINDOW.h]} />
      </mesh>
      <mesh material={res.glassMat} position={[WINDOW.cx, WINDOW.cy, -FACE + 0.4]} rotation={[0, Math.PI, 0]} renderOrder={1}>
        <planeGeometry args={[WINDOW.w, WINDOW.h]} />
      </mesh>

      {/* Bottom edge: head + pinch-roller openings with the tape across them */}
      <mesh material={res.headMat} position={[0, -TAPE_H / 2 - 0.03, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <planeGeometry args={[HEAD_EDGE.w, HEAD_EDGE.h]} />
      </mesh>
    </group>
  )
}

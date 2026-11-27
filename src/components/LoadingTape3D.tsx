import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import logoUrl from '../assets/auth/auth-logo.svg'
import type { ScreenMeta, ScreenTrack } from './TrackScreen'
import { TapeModel } from './tape3d/TapeModel'
import type { TapeLook } from './tape3d/TapeModel'
import { HALF_T, TAPE_H, TAPE_W } from './tape3d/shapes'
import { drawLcd, makeLcdCanvas } from './tape3d/textures'
import type { LcdData } from './tape3d/textures'
import { KeyLight, StudioEnvironment } from './tape3d/lighting'
import { useSpinInteraction } from './tape3d/interaction'
import { makeSilhouetteShadow } from './tape3d/silhouetteShadow'

/**
 * The post-auth loading-screen tape: a procedural three.js cassette. Lazy
 * chunk (three.js stays out of the main bundle; main.tsx warms it at boot).
 *
 * Occupies the 495×330 slot the old 2D tape used (so the loading screen's
 * layout — e.g. the heading's height calc — is unchanged); the WebGL canvas overhangs it (PAD_X / PAD_Y) far
 * enough that the tape AND its shadow fit at any rotation. The drift/rotate
 * that framer-motion applies to the 2D tape runs inside the scene instead, so
 * the shadow stays put on the "wall" while the tape moves.
 */
export interface LoadingTape3DProps {
  progress: number // 0–1
  now: ScreenTrack | null
  next: ScreenTrack | null
  nowMeta: ScreenMeta | null
  nextMeta: ScreenMeta | null
  /** Shadow fades in with the concrete phase, like the 2D drop-shadow. */
  shadow: boolean
  look?: TapeLook
}

const TAPE_PX = 495                    // .loading-tape --cw
const PX_PER_MM = TAPE_PX / TAPE_W
// Canvas overhang around the 495×330 slot. Vertically it must hold a tape
// spun on end (≈ ±60 mm × perspective) plus the shadow's drop + blur below.
const PAD_X = 180
const PAD_Y = 240
const FOV = 18
const TAPE_T = HALF_T * 2
const RED: TapeLook = { shellColor: '#ff1010' }

// Wall shadow, matching the 2D drop-shadow(0 40px 55px rgba(0,0,0,0.5)):
// each frame the tape's real silhouette is rendered straight-on into a small
// target, gaussian-blurred (CSS blur radius = 2σ) and laid on a plane behind.
const SHADOW_DROP = 40 / PX_PER_MM
const SHADOW_SIGMA = 55 / 2 / PX_PER_MM // mm
const SHADOW_OPACITY = 0.5
const SHADOW_Z = -HALF_T - 8
const SHADOW_LAYER = 1      // only the hit-box silhouette is drawn into the shadow
const SHADOW_SPAN = 240     // mm square seen by the silhouette camera

export default function LoadingTape3D(props: LoadingTape3DProps) {
  const [ready, setReady] = useState(false)
  return (
    <div className="loading-tape">
      <div
        className="loading-tape-3d-canvas"
        style={{ inset: `${-PAD_Y}px ${-PAD_X}px`, opacity: ready ? 1 : 0 }}
      >
        <Canvas
          dpr={[1, 2]}
          shadows="soft"
          gl={{ antialias: true, alpha: true, toneMapping: THREE.NeutralToneMapping }}
          camera={{ fov: FOV, near: 50, far: 3000, position: [0, 0, 500] }}
          onCreated={(state) => {
            requestAnimationFrame(() => setReady(true))
            // Dev handle for perf / visual debugging from the console.
            if (import.meta.env.DEV) Object.assign(window, { __tape3d: state })
          }}
        >
          <Scene {...props} />
        </Canvas>
      </div>
    </div>
  )
}

/** Keeps the tape's FRONT FACE exactly TAPE_PX wide on screen at any canvas size. */
function CameraRig() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const height = useThree((s) => s.size.height)
  useEffect(() => {
    const visH = height / PX_PER_MM
    const d = visH / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2))
    camera.position.set(0, 0, d + HALF_T)
    camera.lookAt(0, 0, 0)
    camera.updateProjectionMatrix()
  }, [camera, height])
  return null
}

// three.js objects are mutable by design; this keeps the write out of the
// component body (react-hooks/immutability is about React values).
function paintLcd(lcd: { ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture }, data: LcdData) {
  drawLcd(lcd.ctx, data)
  lcd.tex.needsUpdate = true
}

function useFontReady(font: string) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let alive = true
    document.fonts.load(font).then(() => { if (alive) setReady(true) }, () => {})
    return () => { alive = false }
  }, [font])
  return ready
}

function Scene({ progress, now, next, nowMeta, nextMeta, shadow, look = RED }: LoadingTape3DProps) {
  // LCD: TrackScreen's layout redrawn into a canvas texture whenever the
  // cycling tracks change (every 450ms) or Kode Mono finishes loading.
  const lcd = useMemo(() => {
    const { c, ctx } = makeLcdCanvas()
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.anisotropy = 8
    return { ctx, tex }
  }, [])
  const fontReady = useFontReady('400 11px "Kode Mono"')
  useEffect(() => {
    paintLcd(lcd, { now, next, nowMeta, nextMeta, nowMetaFallback: '—' })
  }, [lcd, now, next, nowMeta, nextMeta, fontReady])
  useEffect(() => () => lcd.tex.dispose(), [lcd])

  const wall = useMemo(() => makeSilhouetteShadow({
    facing: 'wall', layer: SHADOW_LAYER, span: SHADOW_SPAN, sigma: SHADOW_SIGMA,
  }), [])
  useEffect(() => () => wall.dispose(), [wall])

  const { tilt, spin, onGrab, onOver, onOut, step } = useSpinInteraction()
  const drift = useRef<THREE.Group>(null)
  const shadowMesh = useRef<THREE.Mesh>(null)
  const hitBox = useRef<THREE.Mesh>(null)
  // The hit box doubles as the shadow caster: it's the only thing on SHADOW_LAYER.
  useEffect(() => { hitBox.current?.layers.enable(SHADOW_LAYER) }, [])
  const shadowOn = useRef(shadow)
  useEffect(() => { shadowOn.current = shadow }, [shadow])

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1)
    const t = state.clock.elapsedTime
    // Same keyframes/periods as the old 2D tape's framer-motion drift
    // (repeatType 'reverse', easeInOut ≈ half-cosine).
    const yoyo = (period: number, a: number, b: number) => {
      const u = (t / period) % 2
      const f = u < 1 ? u : 2 - u
      return a + (b - a) * (1 - Math.cos(Math.PI * f)) / 2
    }
    const g = drift.current, s = shadowMesh.current
    if (!g || !s) return
    g.position.x = yoyo(5, -10, 12) / PX_PER_MM
    g.position.y = -yoyo(6, -8, 10) / PX_PER_MM       // CSS y is down
    g.rotation.z = -THREE.MathUtils.degToRad(yoyo(7, -2, 2.5)) // CSS rotate is clockwise

    step(dt) // hover tilt + drag spin / fling / settle

    // Shadow: render the tape's current silhouette, blur it, show it on the wall.
    wall.update(state.gl, state.scene)
    s.position.set(0, -SHADOW_DROP, SHADOW_Z)
    const m = s.material as THREE.MeshBasicMaterial
    m.opacity = THREE.MathUtils.damp(m.opacity, shadowOn.current ? SHADOW_OPACITY : 0, 5, dt)
  })

  return (
    <>
      <CameraRig />
      <StudioEnvironment />
      <KeyLight />
      <directionalLight position={[90, -40, 120]} intensity={0.5} color="#eef3ff" />
      {/* Scaled up slightly: it sits SHADOW_Z behind the tape, so perspective shrinks it. */}
      <mesh ref={shadowMesh} geometry={wall.planeGeo} material={wall.planeMat} scale={1.03} renderOrder={-1} />
      <group ref={drift}>
        <group ref={tilt}>
          <group ref={spin}>
            <TapeModel look={look} progress={progress} lcdTexture={lcd.tex} logoUrl={logoUrl} />
            {/* Invisible grab handle: one box to raycast instead of ~50k triangles. */}
            <mesh ref={hitBox} onPointerDown={onGrab} onPointerOver={onOver} onPointerOut={onOut}>
              <boxGeometry args={[TAPE_W, TAPE_H, TAPE_T]} />
              <meshBasicMaterial colorWrite={false} depthWrite={false} />
            </mesh>
          </group>
        </group>
      </group>
    </>
  )
}

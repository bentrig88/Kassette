import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { Cassette } from '../types/music'
import { usePlayerStore } from '../store/playerStore'
import { carouselItems, getTapes3d, setTapes3d } from '../lib/tapes3d'
import type { TapePose } from '../lib/tapes3d'
import { TapeModel } from './tape3d/TapeModel'
import { HALF_T, TAPE_H, TAPE_W } from './tape3d/shapes'
import { StudioEnvironment } from './tape3d/lighting'
import { StageLights } from './tape3d/stageLights'
import { makeSilhouetteShadow } from './tape3d/silhouetteShadow'
import { applyStageCamera, screenToWorld, stagePxPerMm } from './tape3d/stage'
import { preloadGenreArt, useGenreLook } from './tape3d/genreLooks'

/**
 * The carousel's genre tapes in 3D: ONE full-screen canvas (z 30, pointer-
 * events off) drawing the tapes whose (now invisible) DOM items are on screen.
 * Each frame every tape copies its item's layout box + the live Framer motion
 * values (selection spring, lift, exit fade, float) from lib/tapes3d, so drag /
 * arrows / keyboard / insert keep working exactly as before. Extra: the
 * focused tape tilts toward the mouse.
 *
 * Insert: the lifted tape's flight into the bay is drawn by FlightTape3D,
 * INSIDE the player (so it passes under the open door like the 2D tape did).
 * This canvas parks a copy at the lifted pose until that one has drawn.
 *
 * Shown (DOM tapes hidden) once every genre artwork is loaded + measured, so
 * the tapes never flash grey.
 */
const SHADOW_LAYER = 1
const MARGIN_PX = 260 // keep tapes mounted a little beyond the viewport edges
const TILT_MAX = THREE.MathUtils.degToRad(24) // hover tilt of the focused tape (was 12°)
const TILT_RANGE_PX = 320 // cursor distance from the tape centre for full tilt (was 420)
const PARK_TIMEOUT_S = 0.6 // drop the parked copy even if the flight canvas never reports in

type Pose = TapePose

export default function CarouselTapes3D({ onReady }: { onReady: () => void }) {
  const [ready, setReady] = useState(false)
  return (
    <div className="carousel-3d" style={{ opacity: ready ? 1 : 0 }}>
      <Canvas
        dpr={[1, 2]}
        shadows="soft"
        // R3F sets pointer-events: auto on its container — this canvas covers
        // the player while a tape plays, so it must never take clicks.
        style={{ pointerEvents: 'none' }}
        gl={{ antialias: true, alpha: true, toneMapping: THREE.NeutralToneMapping }}
        onCreated={(state) => {
          const timeout = new Promise((r) => setTimeout(r, 2500))
          Promise.race([preloadGenreArt(), timeout]).then(() => {
            requestAnimationFrame(() => requestAnimationFrame(() => { setReady(true); onReady() }))
          })
          if (import.meta.env.DEV) Object.assign(window, { __carousel3d: state })
        }}
      >
        <CarouselScene />
      </Canvas>
    </div>
  )
}

function StageCamera() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  useEffect(() => { applyStageCamera(camera, size.width, size.height) }, [camera, size.width, size.height])
  return null
}

/** Pose of a DOM carousel item in viewport px, from its layout box + motion values. */
function readPose(key: string, wrapperOpacity: number): Pose | null {
  const h = carouselItems.get(key)
  if (!h) return null
  const r = h.wrapper.getBoundingClientRect()
  const s = h.mv.scale.get()
  return {
    // The float layer sits inside the scaled layer, so its offsets scale too.
    px: r.left + r.width / 2 + s * h.mv.levX.get(),
    py: r.top + r.height / 2 + h.mv.y.get() + s * h.mv.levY.get(),
    s,
    rotX: THREE.MathUtils.degToRad(h.mv.rotateX.get()),
    rotZ: THREE.MathUtils.degToRad(h.mv.rot.get()),
    o: h.mv.opacity.get() * wrapperOpacity,
  }
}

function CarouselScene() {
  const size = useThree((s) => s.size)

  // Which items are near the viewport (mounted as 3D tapes).
  const [visible, setVisible] = useState<{ key: string; cassette: Cassette }[]>([])
  const visibleSig = useRef('')
  // Last pose of every tape (the flight starts from the insert target's).
  const poses = useRef(new Map<string, Pose & { cassette: Cassette; insertTarget: boolean }>())
  const wrapperOpacity = useRef(1)
  const pointer = useRef({ x: -1e6, y: -1e6 })
  useEffect(() => {
    const onMove = (e: PointerEvent) => { pointer.current.x = e.clientX; pointer.current.y = e.clientY }
    window.addEventListener('pointermove', onMove)
    return () => window.removeEventListener('pointermove', onMove)
  }, [])

  // Shadow on the "wall": all tapes' silhouettes in one pass (2D: drop-shadow(0 45px 60px .55)).
  const ppmNow = size.height ? stagePxPerMm(size.height) : 3
  const wall = useMemo(() => makeSilhouetteShadow({
    facing: 'wall', layer: SHADOW_LAYER, span: size.width / ppmNow + 80, spanY: size.height / ppmNow + 80,
    sigma: 30 / ppmNow, res: 192,
  }), [size.width, size.height, ppmNow])
  useEffect(() => () => wall.dispose(), [wall])
  const wallMesh = useRef<THREE.Mesh>(null)

  // Insert: start the flight (drawn under the player's door by FlightTape3D)
  // and park a copy of the lifted tape here until that canvas has drawn.
  const inserted = usePlayerStore((s) => s.isInserted)
  const current = usePlayerStore((s) => s.currentCassette)
  const [parked, setParked] = useState<{ cassette: Cassette; from: Pose; t0: number } | null>(null)
  const prevInserted = useRef(inserted)
  useEffect(() => {
    if (inserted && !prevInserted.current && current) {
      const hit = [...poses.current.values()].find((p) => p.insertTarget && p.cassette.id === current.id)
      if (hit) {
        const from: Pose = { px: hit.px, py: hit.py, s: hit.s, rotX: hit.rotX, rotZ: hit.rotZ, o: hit.o }
        const flight = { cassette: current, from, t0: performance.now() / 1000 }
        setTapes3d({ flight, flightShown: false, landed: false, bayVisible: false })
        setParked(flight)
      } else {
        setTapes3d({ flight: null, landed: true }) // nothing to fly (shouldn't happen): just show the bay
      }
    }
    if (!inserted && prevInserted.current) {
      setParked(null)
      setTapes3d({ flight: null, flightShown: false, landed: false, bayVisible: false })
    }
    prevInserted.current = inserted
  }, [inserted, current])

  // Nothing to draw while a tape sits in the player: stop redrawing the
  // full-screen canvas until it's ejected.
  const setFrameloop = useThree((st) => st.setFrameloop)
  useEffect(() => { setFrameloop(inserted && !parked ? 'demand' : 'always') }, [inserted, parked, setFrameloop])

  useFrame((state) => {
    // The DOM carousel wrapper fades in on eject — follow it.
    const w = document.querySelector('.carousel-wrapper')
    wrapperOpacity.current = w ? Number(getComputedStyle(w).opacity) : 0

    // Mount tapes for items within the viewport (± margin).
    const vw = state.size.width
    // (Cassettes are captured here: by the time React mounts a tape, its DOM
    // item may already be gone — e.g. the carousel unmounts on insert.)
    const next: { key: string; cassette: Cassette }[] = []
    for (const [key, h] of carouselItems) {
      const r = h.wrapper.getBoundingClientRect()
      if (r.right > -MARGIN_PX && r.left < vw + MARGIN_PX) next.push({ key, cassette: h.cassette })
    }
    next.sort((a, b) => (a.key < b.key ? -1 : 1))
    const sig = next.map((v) => v.key).join('|')
    if (sig !== visibleSig.current) {
      visibleSig.current = sig
      setVisible(next)
    }

    // Shadow pass (after the tapes' own frames have placed them).
    wall.update(state.gl, state.scene)
    if (wallMesh.current) {
      const ppm = state.size.height ? stagePxPerMm(state.size.height) : 3
      wallMesh.current.position.set(0, -45 / ppm, -HALF_T - 30)
      const m = wallMesh.current.material as THREE.MeshBasicMaterial
      m.opacity = 0.55
    }
  }) // default priority: runs after the tapes (−1) have placed themselves

  return (
    <>
      <StageCamera />
      <StudioEnvironment />
      <StageLights />
      {/* Slightly larger than the viewport: it sits behind the tapes, so perspective shrinks it. */}
      <mesh ref={wallMesh} geometry={wall.planeGeo} material={wall.planeMat} scale={1.04} renderOrder={-1} />
      {visible.map(({ key, cassette }) => (
        <CarouselTape key={key} itemKey={key} cassette={cassette} poses={poses} pointer={pointer} wrapperOpacity={wrapperOpacity} />
      ))}
      {parked && <ParkedTape key={parked.cassette.id + parked.t0} {...parked} onDone={() => setParked(null)} />}
    </>
  )
}

/** The cheap proxy every tape casts its wall shadow with. */
function ShadowCaster() {
  const ref = useRef<THREE.Mesh>(null)
  useEffect(() => { ref.current?.layers.set(SHADOW_LAYER) }, [])
  return (
    <mesh ref={ref}>
      <boxGeometry args={[TAPE_W, TAPE_H, HALF_T * 2]} />
      <meshBasicMaterial colorWrite={false} depthWrite={false} />
    </mesh>
  )
}

function CarouselTape({ itemKey, cassette, poses, pointer, wrapperOpacity }: {
  itemKey: string
  cassette: Cassette
  poses: React.MutableRefObject<Map<string, Pose & { cassette: Cassette; insertTarget: boolean }>>
  pointer: React.MutableRefObject<{ x: number; y: number }>
  wrapperOpacity: React.MutableRefObject<number>
}) {
  const look = useGenreLook(cassette)
  const group = useRef<THREE.Group>(null)
  const tilt = useRef<THREE.Group>(null)
  const caster = useRef<THREE.Group>(null)
  const opacity = useRef(1)

  useFrame((state, dtRaw) => {
    const g = group.current, t = tilt.current
    if (!g || !t) return
    const pose = readPose(itemKey, wrapperOpacity.current)
    const h = carouselItems.get(itemKey)
    if (!pose || !h) { g.visible = false; return }
    poses.current.set(itemKey, { ...pose, cassette, insertTarget: h.insertTarget })
    const { width: vw, height: vh } = state.size
    const ppm = stagePxPerMm(vh)
    const [x, y] = screenToWorld(pose.px, pose.py, vw, vh, ppm)
    g.visible = pose.o > 0.002
    g.position.set(x, y, 0)
    g.scale.setScalar(pose.s)
    g.rotation.set(-pose.rotX, 0, -pose.rotZ) // CSS rotateX(+) tips the top away; CSS rotate(+) is clockwise
    opacity.current = pose.o
    if (caster.current) caster.current.visible = pose.o > 0.4

    // Focused tape leans toward the mouse (not while inserting).
    const dt = Math.min(dtRaw, 0.1)
    const focus = h.selected && pose.rotX === 0
    const dx = focus ? THREE.MathUtils.clamp((pointer.current.x - pose.px) / TILT_RANGE_PX, -1, 1) : 0
    const dy = focus ? THREE.MathUtils.clamp((pointer.current.y - pose.py) / TILT_RANGE_PX, -1, 1) : 0
    t.rotation.y = THREE.MathUtils.damp(t.rotation.y, dx * TILT_MAX, 5, dt)
    t.rotation.x = THREE.MathUtils.damp(t.rotation.x, dy * TILT_MAX, 5, dt)
  }, -1)

  return (
    <group ref={group}>
      <group ref={tilt}>
        {/* progress 0: a fresh tape, all wound on one reel (as it lands in the bay) */}
        <TapeModel look={look} variant="genre" progress={0} reelSpeed={0} opacityRef={opacity} />
        <group ref={caster}><ShadowCaster /></group>
      </group>
    </group>
  )
}

/** The inserted tape, held at its lifted pose until the flight canvas has drawn it. */
function ParkedTape({ cassette, from, t0, onDone }: { cassette: Cassette; from: Pose; t0: number; onDone: () => void }) {
  const look = useGenreLook(cassette)
  const group = useRef<THREE.Group>(null)
  const done = useRef(false)

  useFrame((state) => {
    const g = group.current
    if (!g || done.current) return
    const { width: vw, height: vh } = state.size
    const ppm = stagePxPerMm(vh)
    const [x, y] = screenToWorld(from.px, from.py, vw, vh, ppm)
    g.position.set(x, y, 0)
    g.scale.setScalar(from.s)
    g.rotation.set(-from.rotX, 0, -from.rotZ)
    if (getTapes3d().flightShown || performance.now() / 1000 - t0 > PARK_TIMEOUT_S) {
      done.current = true
      g.visible = false
      onDone()
    }
  }, -1)

  return (
    <group ref={group}>
      <TapeModel look={look} variant="genre" progress={0} reelSpeed={0} />
    </group>
  )
}

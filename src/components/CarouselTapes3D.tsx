import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { Cassette } from '../types/music'
import { usePlayerStore } from '../store/playerStore'
import { carouselItems, getTapes3d, setTapes3d } from '../lib/tapes3d'
import { TapeModel } from './tape3d/TapeModel'
import { HALF_T, TAPE_H, TAPE_W } from './tape3d/shapes'
import { StudioEnvironment } from './tape3d/lighting'
import { makeSilhouetteShadow } from './tape3d/silhouetteShadow'
import { applyStageCamera, screenToWorld } from './tape3d/stage'
import { preloadGenreArt, useGenreLook } from './tape3d/genreLooks'

/**
 * The carousel's genre tapes in 3D: ONE full-screen canvas (z 30, pointer-
 * events off) drawing the tapes whose (now invisible) DOM items are on screen.
 * Each frame every tape copies its item's layout box + the live Framer motion
 * values (selection spring, lift, exit fade, float) from lib/tapes3d, so drag /
 * arrows / keyboard / insert keep working exactly as before. Extra: the
 * focused tape tilts toward the mouse.
 *
 * Insert: the lifted tape keeps flying after the DOM carousel unmounts — into
 * the bay rect over 300 ms (the old FLIP's timing + ease) — then hands off to
 * the bay canvas (same stage projection → pixel-identical) and disappears.
 */
const SHADOW_LAYER = 1
const MARGIN_PX = 260 // keep tapes mounted a little beyond the viewport edges
const TILT_MAX = THREE.MathUtils.degToRad(12)
const TILT_RANGE_PX = 420
const FLIGHT_S = 0.3
const LANDING_TIMEOUT_S = 0.8 // drop the flight copy even if the bay never reports in

interface Pose { px: number; py: number; s: number; rotX: number; rotZ: number; o: number }

export default function CarouselTapes3D({ onReady }: { onReady: () => void }) {
  const [ready, setReady] = useState(false)
  return (
    <div className="carousel-3d" style={{ opacity: ready ? 1 : 0 }}>
      <Canvas
        dpr={[1, 2]}
        shadows="soft"
        gl={{ antialias: true, alpha: true, toneMapping: THREE.NeutralToneMapping }}
        onCreated={(state) => {
          requestAnimationFrame(() => requestAnimationFrame(() => { setReady(true); onReady() }))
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
  useEffect(() => { preloadGenreArt() }, [])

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
  const ppmNow = size.height ? Math.round(size.height * 0.22 * 550 / 342) / TAPE_W : 3
  const wall = useMemo(() => makeSilhouetteShadow({
    facing: 'wall', layer: SHADOW_LAYER, span: size.width / ppmNow + 80, spanY: size.height / ppmNow + 80,
    sigma: 30 / ppmNow, res: 192,
  }), [size.width, size.height, ppmNow])
  useEffect(() => () => wall.dispose(), [wall])
  const wallMesh = useRef<THREE.Mesh>(null)

  // Insert flight.
  const inserted = usePlayerStore((s) => s.isInserted)
  const current = usePlayerStore((s) => s.currentCassette)
  const [flight, setFlight] = useState<{ cassette: Cassette; from: Pose; t0: number } | null>(null)
  const prevInserted = useRef(inserted)
  useEffect(() => {
    if (inserted && !prevInserted.current && current) {
      const from = [...poses.current.values()].find((p) => p.insertTarget && p.cassette.id === current.id)
      if (from) setFlight({ cassette: current, from, t0: performance.now() / 1000 })
      else setTapes3d({ landed: true }) // nothing to fly (shouldn't happen): just show the bay
    }
    if (!inserted && prevInserted.current) {
      setFlight(null)
      setTapes3d({ landed: false, bayVisible: false })
    }
    prevInserted.current = inserted
  }, [inserted, current])

  // Nothing to draw while a tape sits in the player (after its flight): stop
  // redrawing the full-screen canvas until it's ejected.
  const setFrameloop = useThree((st) => st.setFrameloop)
  useEffect(() => { setFrameloop(inserted && !flight ? 'demand' : 'always') }, [inserted, flight, setFrameloop])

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
      const ppm = state.size.height ? Math.round(state.size.height * 0.22 * 550 / 342) / TAPE_W : 3
      wallMesh.current.position.set(0, -45 / ppm, -HALF_T - 30)
      const m = wallMesh.current.material as THREE.MeshBasicMaterial
      m.opacity = 0.55
    }
  }) // default priority: runs after the tapes (−1) have placed themselves

  return (
    <>
      <StageCamera />
      <StudioEnvironment />
      {/* Key + fill sit well off the viewing axis: with a narrow lens every flat
          face reflects a near-axis light uniformly, which filmed dark shells grey. */}
      <directionalLight
        position={[-260, 420, 240]}
        intensity={1.9}
        color="#fff4ea"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-320}
        shadow-camera-right={320}
        shadow-camera-top={220}
        shadow-camera-bottom={-220}
        shadow-camera-near={100}
        shadow-camera-far={1200}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
        shadow-radius={3}
      />
      <directionalLight position={[300, -150, 150]} intensity={0.6} color="#eef3ff" />
      {/* Slightly larger than the viewport: it sits behind the tapes, so perspective shrinks it. */}
      <mesh ref={wallMesh} geometry={wall.planeGeo} material={wall.planeMat} scale={1.04} renderOrder={-1} />
      {visible.map(({ key, cassette }) => (
        <CarouselTape key={key} itemKey={key} cassette={cassette} poses={poses} pointer={pointer} wrapperOpacity={wrapperOpacity} />
      ))}
      {flight && <FlightTape key={flight.cassette.id + flight.t0} {...flight} onDone={() => setFlight(null)} />}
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
    const ppm = Math.round(vh * 0.22 * 550 / 342) / TAPE_W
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

const easeOut = (t: number) => 1 - Math.pow(1 - t, 2.2) // ≈ cubic-bezier(0, 0, 0.58, 1)

function FlightTape({ cassette, from, t0, onDone }: { cassette: Cassette; from: Pose; t0: number; onDone: () => void }) {
  const look = useGenreLook(cassette)
  const group = useRef<THREE.Group>(null)
  const landedAt = useRef<number | null>(null)

  useFrame((state) => {
    const g = group.current
    if (!g) return
    const { width: vw, height: vh } = state.size
    const ppm = Math.round(vh * 0.22 * 550 / 342) / TAPE_W
    // Target: the in-bay cassette box (no CSS FLIP transforms in 3D mode).
    const bay = document.querySelector('.np-cassette-in-bay') as HTMLElement | null
    const r = bay?.getBoundingClientRect()
    const to = r && r.width > 0
      ? { px: r.left + r.width / 2, py: r.top + r.height / 2, s: r.width / (ppm * TAPE_W) }
      : { px: from.px, py: from.py, s: from.s }
    const now = performance.now() / 1000
    // Dev: `window.__flightSlowmo = 10` to inspect the flight frame by frame.
    const slow = import.meta.env.DEV ? Number((window as unknown as { __flightSlowmo?: number }).__flightSlowmo ?? 1) : 1
    const k = easeOut(THREE.MathUtils.clamp((now - t0) / (FLIGHT_S * slow), 0, 1))
    const px = THREE.MathUtils.lerp(from.px, to.px, k)
    const py = THREE.MathUtils.lerp(from.py, to.py, k)
    const s = THREE.MathUtils.lerp(from.s, to.s, k)
    const [x, y] = screenToWorld(px, py, vw, vh, ppm)
    g.position.set(x, y, 0)
    g.scale.setScalar(s)
    g.rotation.set(-from.rotX * (1 - k), 0, -from.rotZ * (1 - k))

    if (k >= 1 && landedAt.current === null) {
      landedAt.current = now
      setTapes3d({ landed: true })
    }
    // Hand-off: the bay canvas draws the same pixels; drop this copy once it has.
    const keep = import.meta.env.DEV && (window as unknown as { __keepFlight?: boolean }).__keepFlight
    if (!keep && landedAt.current !== null && (getTapes3d().bayVisible || now - landedAt.current > LANDING_TIMEOUT_S)) {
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

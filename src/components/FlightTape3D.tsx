import { useEffect, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { Cassette } from '../types/music'
import { getTapes3d, setTapes3d, useTapes3d } from '../lib/tapes3d'
import { TapeModel } from './tape3d/TapeModel'
import { TAPE_W } from './tape3d/shapes'
import { StudioEnvironment } from './tape3d/lighting'
import { StageLights } from './tape3d/stageLights'
import { applyStageCamera, screenToWorld } from './tape3d/stage'
import { useGenreLook } from './tape3d/genreLooks'

/**
 * The insert flight, drawn INSIDE the player's bay layer — under the door,
 * hinges and door shadow, exactly where the 2D tape's FLIP used to run — so the
 * tape slides in behind the open door instead of over it.
 *
 * The canvas covers the whole viewport from inside the (CSS-scaled) player, and
 * renders the shared stage projection, so the tape is pixel-identical to the
 * carousel's lifted copy at take-off (the carousel drops that copy once this
 * canvas has drawn: `flightShown`) and to the bay canvas at landing (`landed`
 * → the bay draws → `bayVisible` → this copy goes).
 *
 * Mounted while the carousel is up (hidden, redrawing on demand, posed with
 * the SELECTED tape) so its shaders and textures are warm at insert.
 */
const FLIGHT_S = 0.3
const LANDING_TIMEOUT_S = 0.8 // show the bay even if it never reports in
const easeOut = (t: number) => 1 - Math.pow(1 - t, 2.2) // ≈ cubic-bezier(0, 0, 0.58, 1)

export default function FlightTape3D({ cassette }: { cassette: Cassette }) {
  const flying = useTapes3d((s) => !!s.flight && !s.bayVisible)
  const wrap = useRef<HTMLDivElement>(null)
  return (
    <div ref={wrap} className="flight-tape-3d" style={{ visibility: flying ? 'visible' : 'hidden' }}>
      <Canvas
        dpr={[1, 2]}
        shadows="soft"
        frameloop={flying ? 'always' : 'demand'}
        resize={{ offsetSize: true }}
        style={{ pointerEvents: 'none' }}
        gl={{ antialias: true, alpha: true, toneMapping: THREE.NeutralToneMapping }}
        onCreated={(state) => { if (import.meta.env.DEV) Object.assign(window, { __flight3d: state }) }}
      >
        <FlightScene cassette={cassette} wrap={wrap} />
      </Canvas>
    </div>
  )
}

function FlightScene({ cassette, wrap }: { cassette: Cassette; wrap: React.RefObject<HTMLDivElement | null> }) {
  const gl = useThree((s) => s.gl)
  const setDpr = useThree((s) => s.setDpr)
  const flight = useTapes3d((s) => s.flight)
  const look = useGenreLook(flight?.cassette ?? cassette)
  const group = useRef<THREE.Group>(null)
  const landedAt = useRef<number | null>(null)
  const shownReported = useRef(false)
  const placed = useRef('')

  // Cover the viewport from inside the scaled player (and keep the buffer at
  // the carousel's device-pixel density, whatever the player's CSS scale).
  const place = () => {
    const el = wrap.current, parent = el?.parentElement
    if (!el || !parent || !parent.offsetWidth) return
    const r = parent.getBoundingClientRect()
    const s = r.width / parent.offsetWidth
    const key = `${r.left}|${r.top}|${s}|${window.innerWidth}|${window.innerHeight}`
    if (key === placed.current) return
    placed.current = key
    el.style.left = `${-r.left / s}px`
    el.style.top = `${-r.top / s}px`
    el.style.width = `${window.innerWidth / s}px`
    el.style.height = `${window.innerHeight / s}px`
    setDpr(Math.min(window.devicePixelRatio || 1, 2) * s)
  }
  useEffect(() => {
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A new flight: reset the hand-off bookkeeping.
  useEffect(() => {
    landedAt.current = null
    shownReported.current = false
  }, [flight])

  useFrame((state) => {
    const g = group.current
    if (!g) return
    if (flight) place()
    const cam = state.camera as THREE.PerspectiveCamera
    const r = gl.domElement.getBoundingClientRect()
    const vw = window.innerWidth, vh = window.innerHeight
    if (r.width <= 0 || r.height <= 0) return
    const ppm = applyStageCamera(cam, vw, vh, { x: r.left, y: r.top, w: r.width, h: r.height })

    // Target: the in-bay cassette box.
    const bay = wrap.current?.parentElement?.getBoundingClientRect()
    const to = bay && bay.width > 0
      ? { px: bay.left + bay.width / 2, py: bay.top + bay.height / 2, s: bay.width / (ppm * TAPE_W) }
      : null
    if (!flight || !to) {
      // Idle (warming up): park the tape on the bay, out of sight anyway.
      if (to) {
        const [x, y] = screenToWorld(to.px, to.py, vw, vh, ppm)
        g.position.set(x, y, 0)
        g.scale.setScalar(to.s)
        g.rotation.set(0, 0, 0)
      }
      return
    }

    const { from, t0 } = flight
    const now = performance.now() / 1000
    // Dev: `window.__flightSlowmo = 10` to inspect the flight frame by frame.
    const slow = import.meta.env.DEV ? Number((window as unknown as { __flightSlowmo?: number }).__flightSlowmo ?? 1) : 1
    const k = easeOut(THREE.MathUtils.clamp((now - t0) / (FLIGHT_S * slow), 0, 1))
    const [x, y] = screenToWorld(
      THREE.MathUtils.lerp(from.px, to.px, k), THREE.MathUtils.lerp(from.py, to.py, k), vw, vh, ppm,
    )
    g.position.set(x, y, 0)
    g.scale.setScalar(THREE.MathUtils.lerp(from.s, to.s, k))
    g.rotation.set(-from.rotX * (1 - k), 0, -from.rotZ * (1 - k))

    // This frame draws the tape: the carousel can drop its parked copy next frame.
    if (!shownReported.current) {
      shownReported.current = true
      requestAnimationFrame(() => setTapes3d({ flightShown: true }))
    }
    if (k >= 1 && landedAt.current === null) {
      landedAt.current = now
      setTapes3d({ landed: true })
    }
    const keep = import.meta.env.DEV && (window as unknown as { __keepFlight?: boolean }).__keepFlight
    if (!keep && landedAt.current !== null && !getTapes3d().bayVisible && now - landedAt.current > LANDING_TIMEOUT_S) {
      setTapes3d({ bayVisible: true })
    }
  }, -1)

  return (
    <>
      <StudioEnvironment />
      <StageLights follow={group} />
      <group ref={group}>
        <TapeModel look={look} variant="genre" progress={0} reelSpeed={0} />
      </group>
    </>
  )
}

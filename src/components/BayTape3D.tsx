import { useEffect, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { Cassette } from '../types/music'
import { sidePositionOf, usePlayerStore } from '../store/playerStore'
import { FLIP } from '../lib/tapeSide'
import { getTapes3d, setTapes3d, useTapes3d } from '../lib/tapes3d'
import { TAPE_SPEED, TapeModel } from './tape3d/TapeModel'
import { TAPE_W } from './tape3d/shapes'
import { StudioEnvironment } from './tape3d/lighting'
import { StageLights } from './tape3d/stageLights'
import { applyStageCamera, screenToWorld } from './tape3d/stage'
import { useGenreLook } from './tape3d/genreLooks'

/**
 * The inserted tape, inside the player's bay: a small canvas in the
 * cassette's slot — above the bay back, below the player's reels, door and
 * hinges (all 2D), exactly where the 2D body used to sit.
 *
 * It renders the SAME stage projection as the full-screen flight canvas
 * (camera view-offset to this sub-rectangle of the viewport, same lights), so
 * when the insert flight lands on this rect the hand-off is pixel-identical:
 * the canvas stays hidden until the flight has landed, draws one frame, then
 * shows and tells the flight canvas to drop its copy.
 *
 * It's mounted (hidden, redrawing on demand) while the carousel is up, showing
 * the SELECTED tape, so its shaders + textures are warm by the time a tape
 * lands — a cold canvas took ~0.6 s to show.
 *
 * Reels follow playback (FF / rewind 3×); the packs wind with the position on
 * the current side (lib/tapeSide — the counter reads the same). At a flip the
 * tape turns 180° about its vertical axis and shows side B; the model's own
 * pack mapping and spin are mirrored there, so as you see it the full pack is
 * on the right at a side's start and the reels turn the same way on both sides.
 */
export default function BayTape3D({ cassette, reelSpeed, active }: { cassette: Cassette; reelSpeed: number; active: boolean }) {
  const show = useTapes3d((s) => s.landed && s.bayVisible)
  return (
    <div className="bay-tape-3d" style={{ visibility: active && show ? 'visible' : 'hidden' }}>
      <Canvas
        dpr={[1, 2]}
        shadows="soft"
        frameloop={active ? 'always' : 'demand'}
        // The player is CSS-scaled (--player-scale): measure the canvas's LAYOUT
        // size, or the scaled size gets applied as its CSS size and scaled twice.
        resize={{ offsetSize: true }}
        style={{ pointerEvents: 'none' }}
        gl={{ antialias: true, alpha: true, toneMapping: THREE.NeutralToneMapping }}
        onCreated={(state) => { if (import.meta.env.DEV) Object.assign(window, { __bay3d: state }) }}
      >
        <BayScene cassette={cassette} reelSpeed={reelSpeed} />
      </Canvas>
    </div>
  )
}

function BayScene({ cassette, reelSpeed }: { cassette: Cassette; reelSpeed: number }) {
  const gl = useThree((s) => s.gl)
  const look = useGenreLook(cassette, { sideB: true })
  const group = useRef<THREE.Group>(null)
  const side = usePlayerStore((s) => s.side)
  const sign = side === 'B' ? -1 : 1
  const speed = useRef(reelSpeed * TAPE_SPEED * sign)
  useEffect(() => { speed.current = reelSpeed * TAPE_SPEED * sign }, [reelSpeed, sign])

  // Position on the side → pack radii (side B: the turned model's mapping, mirrored).
  const progress = usePlayerStore((s) => {
    const f = THREE.MathUtils.clamp(sidePositionOf(s) / s.sideMs, 0, 1)
    return s.side === 'A' ? f : 1 - f
  })

  // The turn: +180° about Y on every side change — eased while the flip runs,
  // snapped otherwise (insert / eject reset, a hidden-tab flip).
  const turn = useRef<THREE.Group>(null)
  const turnAnim = useRef({ from: side === 'B' ? Math.PI : 0, to: side === 'B' ? Math.PI : 0, t0: 0 })
  const shownSide = useRef(side)
  useEffect(() => {
    if (shownSide.current === side) return
    shownSide.current = side
    const a = turnAnim.current
    const now = performance.now()
    const to = a.to + Math.PI
    turnAnim.current = usePlayerStore.getState().flipping
      ? { from: turnAngle(a, now).angle, to, t0: now }
      : { from: to, to, t0: now }
  }, [side])

  const reporting = useRef(false)
  useFrame((state) => {
    const g = group.current
    if (!g) return
    if (turn.current) {
      const { angle, lift } = turnAngle(turnAnim.current, performance.now())
      turn.current.rotation.y = angle
      turn.current.position.z = -lift
    }
    const cam = state.camera as THREE.PerspectiveCamera
    const r = gl.domElement.getBoundingClientRect()
    const vw = window.innerWidth, vh = window.innerHeight
    if (r.width <= 0 || r.height <= 0) return
    // Render only this canvas's rectangle of the shared stage.
    const ppm = applyStageCamera(cam, vw, vh, { x: r.left, y: r.top, w: r.width, h: r.height })
    const [x, y] = screenToWorld(r.left + r.width / 2, r.top + r.height / 2, vw, vh, ppm)
    g.position.set(x, y, 0)
    g.scale.setScalar(r.width / (ppm * TAPE_W))
    // Once the flight has landed, this frame draws the tape on its rect: show
    // the canvas from the next frame (and the carousel drops its copy).
    const s = getTapes3d()
    if (s.landed && !s.bayVisible && !reporting.current) {
      reporting.current = true
      requestAnimationFrame(() => { reporting.current = false; setTapes3d({ bayVisible: true }) })
    }
  })

  return (
    <>
      <StudioEnvironment />
      <StageLights follow={group} />
      <group ref={group}>
        <group ref={turn}>
          <TapeModel look={look} variant="genre" progress={progress} reelSpeed={0} speedRef={speed} />
        </group>
      </group>
    </>
  )
}

/** How far (mm) the tape draws back mid-turn — like lifting it out to flip it; keeps it inside the bay. */
const TURN_LIFT_MM = 30

/** The turn's angle (ease-in-out over FLIP.turnS) and draw-back at time `now`. */
function turnAngle(a: { from: number; to: number; t0: number }, now: number): { angle: number; lift: number } {
  if (a.from === a.to) return { angle: a.to, lift: 0 }
  const k = THREE.MathUtils.clamp((now - a.t0) / (FLIP.turnS * 1000), 0, 1)
  const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
  return { angle: a.from + (a.to - a.from) * e, lift: TURN_LIFT_MM * Math.sin(Math.PI * k) }
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, addAfterEffect, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { TapeModel } from './tape3d/TapeModel'
import { HALF_T, REEL_X, REEL_Y, TAPE_H, TAPE_W } from './tape3d/shapes'
import { Pencil, PENCIL_LEN, PENCIL_R } from './tape3d/Pencil'
import { TapeRibbon } from './tape3d/TapeRibbon'
import { KeyLight, StudioEnvironment } from './tape3d/lighting'
import { useSpinInteraction } from './tape3d/interaction'
import { makeSilhouetteShadow } from './tape3d/silhouetteShadow'
import { hasMirrorSubscribers, publishMirrorFrame } from '../lib/canvasMirror'

/**
 * The sign-in hero: the original photo (auth-tape.webp: cassette + pencil +
 * loose tape) recreated as a live 3D object — hover tilt, drag to spin,
 * fling; it eases back to the photo's pose. The photo itself stays mounted
 * under it as the loading / no-WebGL fallback. Lazy chunk (shares three.js
 * with the loading tape).
 *
 * Framing: the canvas covers 40–100% of the stage width (wider than the
 * photo's box so a spun pencil isn't clipped; the red panel and the copy sit
 * above it). The scene is shifted so its centre lands on the .auth-tape-wrap
 * centre (75% / 50%), and the camera distance comes from the same rule that
 * sizes the photo (wrap = min(44vw, 1000px)) — so the 3D object lands where
 * the photo was at every viewport size.
 */
const FOV = 13 // long lens: the photo is close to orthographic
const PHOTO_W = 900                      // measurements below are in a 900-px-wide copy of the photo
// Scale of the photo, solved from its perspective: the pencil (175 mm) is drawn
// 892 px long but is only ~85% in the image plane, the hub axis ~68%, the short
// side ~90% — consistent at 6 px per mm.
const PHOTO_PX_PER_MM = 6
// The photo's cassette centre relative to the image centre (px, y down).
const PHOTO_TAPE_OFFSET: [number, number] = [-20, -79]
const FLOAT_FRAC = 0.03                  // CSS: translateY(-3%) of the image height
const CANVAS_W = 0.6                     // .auth-hero-3d: left 40%, width 60% (see index.css)
const PHOTO_ASPECT = 702 / 900

// Rest pose (the photo's), as where the tape's local axes point in view space
// (x right, y up, z toward the viewer). The photo shows SIDE B (local −z) —
// the head-opening edge sits top-left of the hub axis — with the pencil's tip
// coming out of that face toward the right.
const REST_Z: [number, number, number] = [-0.848, 0.053, -0.53] // local +z (the pencil's tip points along −z)
const REST_X_HINT: [number, number, number] = [0.52, 0.437, -0.73] // local +x: up-right, receding
const REST_ROLL = THREE.MathUtils.degToRad(-1.5) // final in-plane trim (clockwise) against the photo
// Pencil through the +x hub (top-right in the photo), tip toward −z.
const PENCIL_HUB: [number, number] = [REEL_X, REEL_Y]
// Pencil centre along its axis: in the photo ~58% of it is on the eraser side of the hub.
const PENCIL_Z = 13

function basisQuat(z: [number, number, number], xHint: [number, number, number], roll: number) {
  const Z = new THREE.Vector3(...z).normalize()
  const X = new THREE.Vector3(...xHint)
  X.addScaledVector(Z, -X.dot(Z)).normalize()
  const Y = new THREE.Vector3().crossVectors(Z, X)
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z))
  return q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll))
}

const SHADOW_LAYER = 1
const RED = { shellColor: '#ff1010' }

export default function AuthHero3D({ onReady }: { onReady?: () => void }) {
  const [ready, setReady] = useState(false)
  return (
    <div className="auth-hero-3d" style={{ opacity: ready ? 1 : 0 }}>
      <Canvas
        dpr={[1, 2]}
        shadows="soft"
        gl={{ antialias: true, alpha: true, toneMapping: THREE.NeutralToneMapping }}
        camera={{ fov: FOV, near: 20, far: 6000, position: [0, 0, 900] }}
        onCreated={(state) => {
          // Two frames in, so the first real render is on screen before the
          // photo underneath is faded out.
          requestAnimationFrame(() => requestAnimationFrame(() => { setReady(true); onReady?.() }))
          if (import.meta.env.DEV) Object.assign(window, { __hero: { state } })
        }}
      >
        <HeroScene />
      </Canvas>
    </div>
  )
}

/** mm per CSS px so the 3D assembly matches the photo's on-screen size. */
function useFraming() {
  const size = useThree((s) => s.size)
  return useMemo(() => {
    const vw = size.width / CANVAS_W                    // canvas = CANVAS_W of the viewport
    const wrapW = Math.min(0.44 * vw, 1000)             // .auth-tape-wrap: min(44vw, 1000px)
    const photoPx = wrapW / PHOTO_W
    const mmPerPx = 1 / (PHOTO_PX_PER_MM * photoPx)
    const centreShiftPx = (0.75 - (1 - CANVAS_W / 2)) * vw // photo centre vs canvas centre
    return {
      mmPerPx,
      offset: new THREE.Vector3(
        PHOTO_TAPE_OFFSET[0] * photoPx * mmPerPx + centreShiftPx * mmPerPx,
        -PHOTO_TAPE_OFFSET[1] * photoPx * mmPerPx,
        0,
      ),
      floatMm: FLOAT_FRAC * wrapW * PHOTO_ASPECT * mmPerPx,
      // Floor: just under the photo's bottom edge (the CSS shadow sat at −6%).
      floorY: -(0.5 + 0.06) * wrapW * PHOTO_ASPECT * mmPerPx,
      height: size.height,
    }
  }, [size.width, size.height])
}

function CameraRig({ mmPerPx, height }: { mmPerPx: number; height: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  useEffect(() => {
    const d = (height * mmPerPx) / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2))
    camera.position.set(0, 0, d)
    camera.lookAt(0, 0, 0)
    camera.updateProjectionMatrix()
  }, [camera, height, mmPerPx])
  return null
}

/** After every render, hand the frame to the glitch-band mirror (if one is listening). */
function MirrorPublisher() {
  const gl = useThree((s) => s.gl)
  useEffect(() => addAfterEffect(() => {
    if (hasMirrorSubscribers()) publishMirrorFrame(gl.domElement)
  }), [gl])
  return null
}

function HeroScene() {
  const framing = useFraming()
  const rest = useMemo(() => basisQuat(REST_Z, REST_X_HINT, REST_ROLL), [])
  // The object sits at 75% of the viewport = (0.75 − 0.4) / 0.6 of the canvas, a bit above centre.
  const { tilt, spin, onGrab, onOver, onOut, step } = useSpinInteraction({ rest, tiltRangePx: 520, anchor: [0.35 / CANVAS_W, 0.45] })

  const floor = useMemo(() => makeSilhouetteShadow({ facing: 'floor', layer: SHADOW_LAYER, span: 320, sigma: 9 }), [])
  useEffect(() => () => floor.dispose(), [floor])

  const lift = useRef<THREE.Group>(null)
  const floorMesh = useRef<THREE.Mesh>(null)
  const casters = useRef<THREE.Group>(null)
  // Cheap proxies (tape box + pencil cylinder) are the grab handles AND the
  // only things the floor-shadow camera sees.
  useEffect(() => {
    casters.current?.traverse((o) => o.layers.enable(SHADOW_LAYER))
  }, [])

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1)
    const g = lift.current, f = floorMesh.current
    if (!g || !f) return
    // Levitate like the CSS float: 5 s, eased, up by 3% of the photo height.
    const t = state.clock.elapsedTime
    const up = (1 - Math.cos((t / 5) * Math.PI * 2)) / 2 // 0 → 1 → 0
    g.position.set(framing.offset.x, framing.offset.y + up * framing.floatMm, 0)

    step(dt)

    // Floor shadow under the object; lighter + smaller as it rises.
    floor.update(state.gl, state.scene)
    f.position.set(framing.offset.x, framing.floorY, 0)
    const k = 1 - 0.1 * up
    f.scale.set(k, 1, k)
    const m = f.material as THREE.MeshBasicMaterial
    m.opacity = 0.42 - 0.12 * up
  })

  return (
    <>
      <CameraRig mmPerPx={framing.mmPerPx} height={framing.height} />
      <MirrorPublisher />
      <StudioEnvironment />
      <KeyLight />
      <directionalLight position={[90, -40, 120]} intensity={0.5} color="#eef3ff" />
      <mesh ref={floorMesh} geometry={floor.planeGeo} material={floor.planeMat} renderOrder={-1} />
      <group ref={lift}>
        <group ref={tilt}>
          <group ref={spin}>
            <TapeModel look={RED} variant="plain" reelSpeed={0} />
            <group position={[PENCIL_HUB[0], PENCIL_HUB[1], PENCIL_Z]} rotation={[0, Math.PI, 0]}>
              <Pencil />
            </group>
            <TapeRibbon rest={rest} pencil={PENCIL_HUB} />
            {/* Grab handles + shadow casters (invisible) */}
            <group ref={casters}>
              <mesh onPointerDown={onGrab} onPointerOver={onOver} onPointerOut={onOut}>
                <boxGeometry args={[TAPE_W, TAPE_H, HALF_T * 2]} />
                <meshBasicMaterial colorWrite={false} depthWrite={false} />
              </mesh>
              <mesh
                position={[PENCIL_HUB[0], PENCIL_HUB[1], PENCIL_Z]}
                rotation={[Math.PI / 2, 0, 0]}
                onPointerDown={onGrab} onPointerOver={onOver} onPointerOut={onOut}
              >
                <cylinderGeometry args={[PENCIL_R + 1, PENCIL_R + 1, PENCIL_LEN, 8]} />
                <meshBasicMaterial colorWrite={false} depthWrite={false} />
              </mesh>
            </group>
          </group>
        </group>
      </group>
    </>
  )
}

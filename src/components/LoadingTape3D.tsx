import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import type { ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import logoUrl from '../assets/auth/auth-logo.svg'
import type { ScreenMeta, ScreenTrack } from './TrackScreen'
import { TapeModel } from './tape3d/TapeModel'
import type { TapeLook } from './tape3d/TapeModel'
import { HALF_T, TAPE_H, TAPE_W } from './tape3d/shapes'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'
import { drawLcd, makeLcdCanvas } from './tape3d/textures'
import type { LcdData } from './tape3d/textures'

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
// Hover tilt: measured from the TAPE's centre (not the window's), so it
// answers within a few hundred px of the tape.
const MAX_TILT = THREE.MathUtils.degToRad(16)
const TILT_RANGE_PX = 380
// Drag-to-spin: one full turn per ~540 px of drag; a fling keeps spinning and
// decays; after SETTLE_AFTER s of calm the tape eases back to face front.
const SPIN_RAD_PER_PX = (Math.PI * 2) / 540
const FLING_DECAY = 2.2
const SETTLE_AFTER = 2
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
const SHADOW_RES = 128      // px (blurred anyway)
const SHADOW_TAPS = 8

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

/**
 * Procedural studio lighting baked to an env map (no HDRI download). The
 * camera-facing wall carries a top-bright → bottom-dark gradient: the tape's
 * face reflects it as a soft sheen that slides as the tape tilts. A soft box
 * overhead and two side strips put highlights on the bevels; the room is dim
 * so recesses stay readable.
 */
function StudioEnvironment() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  useEffect(() => {
    const env = new THREE.Scene()
    env.background = new THREE.Color('#2b2725')
    const disposables: { dispose: () => void }[] = []
    const panel = (w: number, h: number, pos: [number, number, number], intensity: number, color = '#ffffff', map?: THREE.Texture) => {
      const geo = new THREE.PlaneGeometry(w, h)
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), map: map ?? null, side: THREE.DoubleSide })
      const m = new THREE.Mesh(geo, mat)
      m.position.set(...pos)
      m.lookAt(0, 0, 0)
      env.add(m)
      disposables.push(geo, mat)
    }
    // Camera-side gradient wall (what the face mostly reflects).
    const gc = document.createElement('canvas')
    gc.width = 4; gc.height = 256
    const g2 = gc.getContext('2d')!
    const grad = g2.createLinearGradient(0, 0, 0, 256)
    grad.addColorStop(0, '#ffffff')
    grad.addColorStop(0.3, '#9a9a9a')
    grad.addColorStop(0.5, '#262626')
    grad.addColorStop(1, '#0c0c0c')
    g2.fillStyle = grad
    g2.fillRect(0, 0, 4, 256)
    const gradTex = new THREE.CanvasTexture(gc)
    gradTex.colorSpace = THREE.SRGBColorSpace
    disposables.push(gradTex)

    panel(16, 10, [0, 0.6, 7], 0.7, '#ffffff', gradTex)  // camera-side sweep
    panel(10, 4, [0, 7, 2], 2.6)                          // overhead soft box
    panel(1.6, 8, [-8, 1, 2.5], 2.0, '#fff3e6')           // left strip (warm)
    panel(1.6, 8, [8, 0, 2.5], 1.0, '#e8f0ff')            // right strip (cool)
    panel(14, 8, [0, 0, -8], 0.15)                        // back wall
    const pmrem = new THREE.PMREMGenerator(gl)
    const rt = pmrem.fromScene(env, 0.02)
    applyEnvironment(scene, rt.texture)
    disposables.forEach((d) => d.dispose())
    return () => {
      applyEnvironment(scene, null)
      rt.dispose()
      pmrem.dispose()
    }
  }, [gl, scene])
  return null
}

function KeyLight() {
  const light = useMemo(() => {
    const l = new THREE.SpotLight('#fff4ea', 380, 0, 0.62, 0.85, 1)
    l.position.set(-55, 85, 125)
    l.castShadow = true
    l.shadow.mapSize.set(2048, 2048)
    l.shadow.camera.near = 60
    l.shadow.camera.far = 400
    l.shadow.bias = -0.0003
    l.shadow.normalBias = 0.03
    l.shadow.radius = 3
    return l
  }, [])
  useEffect(() => () => light.dispose(), [light])
  // target stays at the origin (default), where the tape sits.
  return <primitive object={light} />
}

// three.js objects are mutable by design; these helpers keep those writes out
// of component bodies (react-hooks/immutability is about React values).
function applyEnvironment(scene: THREE.Scene, tex: THREE.Texture | null) {
  scene.environment = tex
}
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

  const wall = useMemo(() => makeWallShadow(), [])
  useEffect(() => () => wall.dispose(), [wall])

  const gl = useThree((st) => st.gl)
  const drift = useRef<THREE.Group>(null)
  const tilt = useRef<THREE.Group>(null)
  const spin = useRef<THREE.Group>(null)
  const shadowMesh = useRef<THREE.Mesh>(null)
  const hitBox = useRef<THREE.Mesh>(null)
  // The hit box doubles as the shadow caster: it's the only thing on SHADOW_LAYER.
  useEffect(() => { hitBox.current?.layers.enable(SHADOW_LAYER) }, [])
  const shadowOn = useRef(shadow)
  useEffect(() => { shadowOn.current = shadow }, [shadow])

  // Hover-tilt target (−1…1) and drag state. vx / vy are angular velocities
  // (rad/s) about the screen's X / Y axes, kept for the fling.
  const pointer = useRef({ x: 0, y: 0 })
  const drag = useRef({ active: false, x: 0, y: 0, t: 0, vx: 0, vy: 0, calmSince: 0 })

  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const onMove = (e: PointerEvent) => {
      const r = gl.domElement.getBoundingClientRect()
      if (!reduce) {
        pointer.current.x = THREE.MathUtils.clamp((e.clientX - (r.left + r.width / 2)) / TILT_RANGE_PX, -1, 1)
        pointer.current.y = THREE.MathUtils.clamp(-(e.clientY - (r.top + r.height / 2)) / TILT_RANGE_PX, -1, 1)
      }
      const d = drag.current
      if (!d.active || !spin.current) return
      const now = performance.now() / 1000
      const dt = Math.max(now - d.t, 1 / 240)
      const ax = (e.clientY - d.y) * SPIN_RAD_PER_PX // drag down → top comes toward you
      const ay = (e.clientX - d.x) * SPIN_RAD_PER_PX // drag right → face turns right
      rotateInParent(spin.current, ax, ay)
      d.vx = THREE.MathUtils.lerp(d.vx, ax / dt, 0.5)
      d.vy = THREE.MathUtils.lerp(d.vy, ay / dt, 0.5)
      d.x = e.clientX; d.y = e.clientY; d.t = now
    }
    const onUp = () => {
      const d = drag.current
      if (!d.active) return
      d.active = false
      // Held still before letting go (or reduced motion) → no fling.
      if (reduce || performance.now() / 1000 - d.t > 0.08) { d.vx = 0; d.vy = 0 }
      setCursor(gl.domElement, '')
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      setCursor(gl.domElement, '')
    }
  }, [gl])

  const onGrab = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    // (No preventDefault: R3F's listeners are passive. Text selection during a
    // drag is blocked by user-select: none on .ls-root instead.)
    const d = drag.current
    d.active = true
    d.x = e.nativeEvent.clientX
    d.y = e.nativeEvent.clientY
    d.t = performance.now() / 1000
    d.vx = 0; d.vy = 0
    setCursor(gl.domElement, 'grabbing')
  }

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1)
    const t = state.clock.elapsedTime
    // Same keyframes/periods as the 2D tape's framer-motion drift
    // (repeatType 'reverse', easeInOut ≈ half-cosine).
    const yoyo = (period: number, a: number, b: number) => {
      const u = (t / period) % 2
      const f = u < 1 ? u : 2 - u
      return a + (b - a) * (1 - Math.cos(Math.PI * f)) / 2
    }
    const g = drift.current, tg = tilt.current, sp = spin.current, s = shadowMesh.current
    if (!g || !tg || !sp || !s) return
    g.position.x = yoyo(5, -10, 12) / PX_PER_MM
    g.position.y = -yoyo(6, -8, 10) / PX_PER_MM       // CSS y is down
    g.rotation.z = -THREE.MathUtils.degToRad(yoyo(7, -2, 2.5)) // CSS rotate is clockwise

    // Spin: fling, then settle back to the front once calm.
    const d = drag.current
    const now = performance.now() / 1000
    if (d.active) {
      d.calmSince = now
    } else {
      if (Math.hypot(d.vx, d.vy) > 0.05) {
        rotateInParent(sp, d.vx * dt, d.vy * dt)
        const k = Math.exp(-FLING_DECAY * dt)
        d.vx *= k; d.vy *= k
        if (Math.hypot(d.vx, d.vy) > 0.6) d.calmSince = now
      } else {
        d.vx = 0; d.vy = 0
      }
      if (now - d.calmSince > SETTLE_AFTER) sp.quaternion.slerp(FRONT, 1 - Math.exp(-2.5 * dt))
    }

    // Hover tilt (paused while dragging so the two don't fight).
    const tx = d.active ? 0 : pointer.current.x * MAX_TILT
    const ty = d.active ? 0 : pointer.current.y * MAX_TILT
    tg.rotation.y = THREE.MathUtils.damp(tg.rotation.y, tx, 5, dt)
    tg.rotation.x = THREE.MathUtils.damp(tg.rotation.x, -ty, 5, dt)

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
      {/* Key: a close spot from top-left — its falloff across the face gives
          the plastic a soft light-to-dark gradient instead of flat shading. */}
      <KeyLight />
      <directionalLight position={[90, -40, 120]} intensity={0.5} color="#eef3ff" />
      {/* Scaled up slightly: it sits SHADOW_Z behind the tape, so perspective shrinks it. */}
      <mesh ref={shadowMesh} geometry={wall.planeGeo} material={wall.planeMat} scale={1.03} renderOrder={-1} />
      <group ref={drift}>
        <group ref={tilt}>
          <group ref={spin}>
            <TapeModel look={look} progress={progress} lcdTexture={lcd.tex} logoUrl={logoUrl} />
            {/* Invisible grab handle: one box to raycast instead of ~40k triangles. */}
            <mesh
              ref={hitBox}
              onPointerDown={onGrab}
              onPointerOver={() => { if (!drag.current.active) setCursor(gl.domElement, 'grab') }}
              onPointerOut={() => { if (!drag.current.active) setCursor(gl.domElement, '') }}
            >
              <boxGeometry args={[TAPE_W, TAPE_H, TAPE_T]} />
              <meshBasicMaterial colorWrite={false} depthWrite={false} />
            </mesh>
          </group>
        </group>
      </group>
    </>
  )
}

const FRONT = new THREE.Quaternion()
const _q = new THREE.Quaternion()
const _axisX = new THREE.Vector3(1, 0, 0)
const _axisY = new THREE.Vector3(0, 1, 0)

/** Rotate about the PARENT's (≈ screen's) X and Y axes, so a drag always spins the way the cursor moves. */
function rotateInParent(obj: THREE.Object3D, ax: number, ay: number) {
  obj.quaternion.premultiply(_q.setFromAxisAngle(_axisY, ay))
  obj.quaternion.premultiply(_q.setFromAxisAngle(_axisX, ax))
}

/** Cursor on the canvas, and on <body> too so "grabbing" holds outside the canvas mid-drag. */
function setCursor(el: HTMLElement, cursor: string) {
  el.style.cursor = cursor
  document.body.style.cursor = cursor === 'grabbing' ? cursor : ''
}

// ── Wall shadow ─────────────────────────────────────────────────────────────

const BLUR_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`

const BLUR_FRAG = /* glsl */ `
uniform sampler2D tMap;
uniform vec2 uStep;
uniform float uW[${SHADOW_TAPS}];
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tMap, vUv) * uW[0];
  for (int i = 1; i < ${SHADOW_TAPS}; i++) {
    vec2 o = uStep * float(i);
    c += (texture2D(tMap, vUv + o) + texture2D(tMap, vUv - o)) * uW[i];
  }
  gl_FragColor = c;
}`

function gaussianWeights(sigmaPx: number, taps: number) {
  const w = Array.from({ length: taps }, (_, i) => Math.exp(-(i * i) / (2 * sigmaPx * sigmaPx)))
  const sum = w.reduce((a, v, i) => a + (i === 0 ? v : 2 * v), 0)
  return w.map((v) => v / sum)
}

/**
 * Silhouette → separable gaussian blur → alpha map of a black plane on the
 * "wall". The silhouette camera looks straight down −z (orthographic) and
 * only sees SHADOW_LAYER (the tape's hit box), so the pass costs a 12-triangle
 * draw + two 128² blur passes per frame.
 */
function makeWallShadow() {
  const rtOpts = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }
  const a = new THREE.WebGLRenderTarget(SHADOW_RES, SHADOW_RES, rtOpts)
  const b = new THREE.WebGLRenderTarget(SHADOW_RES, SHADOW_RES, rtOpts)
  const half = SHADOW_SPAN / 2
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 800)
  cam.position.set(0, 0, 400)
  cam.layers.set(SHADOW_LAYER)
  const mask = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide })
  const blur = new THREE.ShaderMaterial({
    uniforms: {
      tMap: { value: null },
      uStep: { value: new THREE.Vector2() },
      uW: { value: gaussianWeights((SHADOW_SIGMA * SHADOW_RES) / SHADOW_SPAN, SHADOW_TAPS) },
    },
    vertexShader: BLUR_VERT,
    fragmentShader: BLUR_FRAG,
    depthTest: false,
    depthWrite: false,
  })
  const quad = new FullScreenQuad(blur)
  const planeGeo = new THREE.PlaneGeometry(SHADOW_SPAN, SHADOW_SPAN)
  const planeMat = new THREE.MeshBasicMaterial({
    color: '#000000', alphaMap: a.texture, transparent: true, opacity: 0, depthWrite: false, toneMapped: false,
  })
  const clear = new THREE.Color()

  function update(gl: THREE.WebGLRenderer, scene: THREE.Scene) {
    const prevTarget = gl.getRenderTarget()
    const prevAlpha = gl.getClearAlpha()
    const prevShadowAuto = gl.shadowMap.autoUpdate
    gl.getClearColor(clear)

    gl.shadowMap.autoUpdate = false // the key light's shadow map isn't needed for this pass
    gl.setClearColor(0x000000, 0)
    scene.overrideMaterial = mask
    gl.setRenderTarget(a)
    gl.render(scene, cam)
    scene.overrideMaterial = null

    blur.uniforms.tMap.value = a.texture
    blur.uniforms.uStep.value.set(1 / SHADOW_RES, 0)
    gl.setRenderTarget(b)
    quad.render(gl)
    blur.uniforms.tMap.value = b.texture
    blur.uniforms.uStep.value.set(0, 1 / SHADOW_RES)
    gl.setRenderTarget(a)
    quad.render(gl)

    gl.setRenderTarget(prevTarget)
    gl.setClearColor(clear, prevAlpha)
    gl.shadowMap.autoUpdate = prevShadowAuto
  }

  function dispose() {
    a.dispose(); b.dispose(); mask.dispose(); blur.dispose(); quad.dispose(); planeGeo.dispose(); planeMat.dispose()
  }

  return { planeGeo, planeMat, update, dispose }
}

import { useCallback, useEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import type { ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'

/**
 * Shared "play with it" behaviour for the 3D tapes:
 *   - hover tilt toward the cursor, measured from the CANVAS centre (where the
 *     object sits), full tilt at `tiltRangePx`;
 *   - click-drag spins the `spin` group about the screen's X / Y axes (one
 *     turn per `pxPerTurn`); a fling keeps spinning and decays; after
 *     `settleAfter` s of calm it eases back to `rest`.
 * Nest: <group ref={tilt}><group ref={spin}>…</group></group>, put `onGrab` /
 * `onOver` / `onOut` on a cheap hit mesh, and call `step(dt)` from useFrame.
 */
export interface SpinOptions {
  rest?: THREE.Quaternion
  /** Where the object sits on the canvas (fractions of its width / height); default centre. */
  anchor?: [number, number]
  maxTilt?: number
  tiltRangePx?: number
  pxPerTurn?: number
  flingDecay?: number
  settleAfter?: number
}

const _q = new THREE.Quaternion()
const _axisX = new THREE.Vector3(1, 0, 0)
const _axisY = new THREE.Vector3(0, 1, 0)

/** Rotate about the PARENT's (≈ screen's) X and Y axes, so a drag always spins the way the cursor moves. */
function rotateInParent(obj: THREE.Object3D, ax: number, ay: number) {
  obj.quaternion.premultiply(_q.setFromAxisAngle(_axisY, ay))
  obj.quaternion.premultiply(_q.setFromAxisAngle(_axisX, ax))
}

/**
 * Cursor on the canvas, and on <body> too so "grabbing" holds outside the
 * canvas mid-drag; text selection is off for the duration of a drag.
 */
function setCursor(el: HTMLElement, cursor: string) {
  el.style.cursor = cursor
  const grabbing = cursor === 'grabbing'
  document.body.style.cursor = grabbing ? cursor : ''
  document.body.style.userSelect = grabbing ? 'none' : ''
}

export function useSpinInteraction({
  rest,
  anchor = [0.5, 0.5],
  maxTilt = THREE.MathUtils.degToRad(16),
  tiltRangePx = 380,
  pxPerTurn = 540,
  flingDecay = 2.2,
  settleAfter = 2,
}: SpinOptions = {}) {
  const gl = useThree((s) => s.gl)
  const tilt = useRef<THREE.Group>(null)
  const spin = useRef<THREE.Group>(null)
  const restQ = useRef(rest?.clone() ?? new THREE.Quaternion())
  // Hover-tilt target (−1…1) and drag state; vx / vy are angular velocities
  // (rad/s) about the screen's X / Y axes, kept for the fling.
  const pointer = useRef({ x: 0, y: 0 })
  const drag = useRef({ active: false, x: 0, y: 0, t: 0, vx: 0, vy: 0, calmSince: 0 })
  const radPerPx = (Math.PI * 2) / pxPerTurn
  const [ax0, ay0] = anchor

  // Start at rest.
  useEffect(() => { spin.current?.quaternion.copy(restQ.current) }, [])

  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const onMove = (e: PointerEvent) => {
      const r = gl.domElement.getBoundingClientRect()
      if (!reduce) {
        pointer.current.x = THREE.MathUtils.clamp((e.clientX - (r.left + r.width * ax0)) / tiltRangePx, -1, 1)
        pointer.current.y = THREE.MathUtils.clamp(-(e.clientY - (r.top + r.height * ay0)) / tiltRangePx, -1, 1)
      }
      const d = drag.current
      if (!d.active || !spin.current) return
      const now = performance.now() / 1000
      const dt = Math.max(now - d.t, 1 / 240)
      const ax = (e.clientY - d.y) * radPerPx // drag down → top comes toward you
      const ay = (e.clientX - d.x) * radPerPx // drag right → face turns right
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
  }, [gl, tiltRangePx, radPerPx, ax0, ay0])

  const onGrab = useCallback((e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    // (No preventDefault: R3F's listeners are passive. Text selection during a
    // drag is blocked with user-select: none on the host page instead.)
    const d = drag.current
    d.active = true
    d.x = e.nativeEvent.clientX
    d.y = e.nativeEvent.clientY
    d.t = performance.now() / 1000
    d.vx = 0; d.vy = 0
    setCursor(gl.domElement, 'grabbing')
  }, [gl])
  const onOver = useCallback(() => { if (!drag.current.active) setCursor(gl.domElement, 'grab') }, [gl])
  const onOut = useCallback(() => { if (!drag.current.active) setCursor(gl.domElement, '') }, [gl])

  const step = useCallback((dt: number) => {
    const sp = spin.current, tg = tilt.current
    if (!sp || !tg) return
    const d = drag.current
    const now = performance.now() / 1000
    if (d.active) {
      d.calmSince = now
    } else {
      if (Math.hypot(d.vx, d.vy) > 0.05) {
        rotateInParent(sp, d.vx * dt, d.vy * dt)
        const k = Math.exp(-flingDecay * dt)
        d.vx *= k; d.vy *= k
        if (Math.hypot(d.vx, d.vy) > 0.6) d.calmSince = now
      } else {
        d.vx = 0; d.vy = 0
      }
      if (now - d.calmSince > settleAfter) sp.quaternion.slerp(restQ.current, 1 - Math.exp(-2.5 * dt))
    }
    // Hover tilt (paused while dragging so the two don't fight).
    const tx = d.active ? 0 : pointer.current.x * maxTilt
    const ty = d.active ? 0 : pointer.current.y * maxTilt
    tg.rotation.y = THREE.MathUtils.damp(tg.rotation.y, tx, 5, dt)
    tg.rotation.x = THREE.MathUtils.damp(tg.rotation.x, -ty, 5, dt)
  }, [flingDecay, settleAfter, maxTilt])

  return { tilt, spin, onGrab, onOver, onOut, step }
}

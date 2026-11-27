import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { defaultRibbonNodes } from './ribbonPath'
import type { RibbonNode } from './ribbonPath'

/**
 * The loose tape of the sign-in hero: ONE ribbon that leaves the head opening,
 * crosses in front of the visible face, drops into a loop + coil, climbs back
 * up, drapes over the pencil, straps around the cassette's end and runs behind
 * it back into the head opening (see ribbonPath.ts).
 *
 * Shape = a centripetal Catmull-Rom curve through `RIBBON_NODES`. Each node
 * has a rest position (tape-local 'L' or rest-pose 'P' space — pose space is
 * what the photo shows: mm from the cassette centre, x right, y up, z to the
 * viewer), a width direction ("up") and a stiffness k. Nodes with k = ∞ ride
 * rigidly with the cassette / pencil; the others are spring-damped toward
 * their rest spot IN WORLD SPACE, so when the object is tilted, spun or flung
 * the loop and coil lag, swing and settle — plus a faint idle sway.
 * Geometry (a flat double-sided strip) is rebuilt in place every frame.
 */
const WIDTH = 4.2       // mm (real tape is 3.81; a touch wider reads better)
const SAMPLES = 420
const DAMPING = 0.28    // ζ
const SUBSTEPS = 3
const SWAY = 1.4        // mm, for the softest nodes

interface Props {
  /** The object's rest pose (pose-space nodes are converted with its inverse). */
  rest: THREE.Quaternion
  pencil: [number, number]
}

const _v = new THREE.Vector3()
const _t = new THREE.Vector3()
const _u = new THREE.Vector3()
const _w = new THREE.Vector3()
const _n = new THREE.Vector3()
const _m = new THREE.Matrix4()
const _mi = new THREE.Matrix4()

export function TapeRibbon({ rest, pencil }: Props) {
  const group = useRef<THREE.Group>(null)

  // Geometry: SAMPLES × 2 vertices, updated in place.
  const res = useMemo(() => {
    const geo = new THREE.BufferGeometry()
    const pos = new Float32Array((SAMPLES + 1) * 2 * 3)
    const nor = new Float32Array((SAMPLES + 1) * 2 * 3)
    const uv = new Float32Array((SAMPLES + 1) * 2 * 2)
    const idx: number[] = []
    for (let i = 0; i <= SAMPLES; i++) {
      uv.set([i / SAMPLES, 0, i / SAMPLES, 1], i * 4)
      if (i < SAMPLES) {
        const a = i * 2, b = a + 1, c = a + 2, d = a + 3
        idx.push(a, b, c, b, d, c)
      }
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage))
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage))
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    geo.setIndex(idx)
    // Glossy dark-brown polyester base on both sides (the photo shows sheen on each).
    const mat = new THREE.MeshPhysicalMaterial({
      color: '#1f150f', roughness: 0.34, metalness: 0.1, clearcoat: 0.5, clearcoatRoughness: 0.2,
      envMapIntensity: 0.7, side: THREE.DoubleSide,
    })
    return { geo, mat, pos, nor }
  }, [])
  useEffect(() => () => { res.geo.dispose(); res.mat.dispose() }, [res])

  // Simulation state (rebuilt from the node spec; dev can swap the spec live).
  const sim = useRef<{
    spec: RibbonNode[]
    restLocal: THREE.Vector3[]
    upLocal: THREE.Vector3[]
    k: number[]
    x: THREE.Vector3[]   // world positions
    v: THREE.Vector3[]   // world velocities
    phase: number[]
    init: boolean
    curve: THREE.CatmullRomCurve3
  } | null>(null)

  const build = useMemo(() => (spec: RibbonNode[]) => {
    const inv = rest.clone().invert()
    const restLocal = spec.map((n) => {
      const v = new THREE.Vector3(...n.p)
      return n.s === 'P' ? v.applyQuaternion(inv) : v
    })
    // Widths: explicit, or "face the viewer" — perpendicular to the path within
    // the rest-pose screen plane, rolled by `tw` — kept sign-consistent so the
    // strip never flips between neighbours.
    const view = new THREE.Vector3(0, 0, 1)
    const prevUp = new THREE.Vector3()
    const upLocal = spec.map((n, i) => {
      let v: THREE.Vector3
      if (n.up) {
        v = new THREE.Vector3(...n.up).normalize()
      } else {
        const toPose = (m: RibbonNode) => {
          const q = new THREE.Vector3(...m.p)
          return m.s === 'P' ? q : q.applyQuaternion(rest)
        }
        const a = toPose(spec[Math.max(0, i - 1)])
        const b = toPose(spec[Math.min(spec.length - 1, i + 1)])
        const tan = b.sub(a).normalize()
        v = new THREE.Vector3().crossVectors(tan, view).normalize()
        v.applyAxisAngle(tan, THREE.MathUtils.degToRad(n.tw ?? 0))
        if (i > 0 && v.dot(prevUp) < 0) v.negate()
      }
      const out = n.s === 'P' ? v.clone().applyQuaternion(inv) : v.clone()
      prevUp.copy(n.s === 'P' ? v : v.clone().applyQuaternion(rest))
      return out
    })
    sim.current = {
      spec,
      restLocal,
      upLocal,
      k: spec.map((n) => n.k),
      x: spec.map(() => new THREE.Vector3()),
      v: spec.map(() => new THREE.Vector3()),
      phase: spec.map((_, i) => i * 1.7),
      init: false,
      curve: new THREE.CatmullRomCurve3(restLocal.map((p) => p.clone()), false, 'centripetal'),
    }
  }, [rest])

  useEffect(() => {
    build(defaultRibbonNodes(pencil[0], pencil[1]))
    if (import.meta.env.DEV) {
      const w = window as unknown as { __hero?: Record<string, unknown> }
      w.__hero = { ...(w.__hero ?? {}), ribbon: { build, get spec() { return sim.current?.spec } } }
    }
  }, [build, pencil])

  useFrame((state, dtRaw) => {
    const s = sim.current, g = group.current
    if (!s || !g) return
    const dt = Math.min(dtRaw, 1 / 30)
    g.updateWorldMatrix(true, false)
    _m.copy(g.matrixWorld)
    _mi.copy(_m).invert()
    const t = state.clock.elapsedTime
    const n = s.restLocal.length

    // Springs in world space toward each node's (swaying) rest spot.
    const h = dt / SUBSTEPS
    for (let i = 0; i < n; i++) {
      const target = _v.copy(s.restLocal[i]).applyMatrix4(_m)
      const k = s.k[i]
      if (!Number.isFinite(k) || !s.init) {
        s.x[i].copy(target)
        s.v[i].set(0, 0, 0)
        continue
      }
      const softness = THREE.MathUtils.clamp(1 - k / 200, 0, 1)
      const ph = s.phase[i]
      target.x += SWAY * softness * Math.sin(t * 1.3 + ph)
      target.y += SWAY * softness * Math.sin(t * 0.9 + ph * 1.3)
      target.z += SWAY * softness * Math.sin(t * 1.1 + ph * 0.7)
      const c = 2 * DAMPING * Math.sqrt(k)
      for (let j = 0; j < SUBSTEPS; j++) {
        _w.copy(target).sub(s.x[i]).multiplyScalar(k)
        _w.addScaledVector(s.v[i], -c)
        s.v[i].addScaledVector(_w, h)
        s.x[i].addScaledVector(s.v[i], h)
      }
    }
    s.init = true

    // Back to the ribbon group's local space → curve control points.
    const pts = s.curve.points
    for (let i = 0; i < n; i++) pts[i].copy(s.x[i]).applyMatrix4(_mi)

    // Sweep the strip: centre ± width/2 along the (twisted) width direction.
    const { pos, nor } = res
    for (let j = 0; j <= SAMPLES; j++) {
      const u = j / SAMPLES
      s.curve.getPoint(u, _v)
      s.curve.getTangent(u, _t)
      const fi = u * (n - 1)
      const i0 = Math.min(Math.floor(fi), n - 2)
      const f = fi - i0
      const e = f * f * (3 - 2 * f)
      _u.copy(s.upLocal[i0]).lerp(s.upLocal[i0 + 1], e)
      _w.copy(_u).addScaledVector(_t, -_u.dot(_t))
      if (_w.lengthSq() < 1e-6) _w.set(0, 0, 1)
      _w.normalize()
      _n.crossVectors(_t, _w).normalize()
      const o = j * 6
      pos[o] = _v.x - _w.x * WIDTH / 2; pos[o + 1] = _v.y - _w.y * WIDTH / 2; pos[o + 2] = _v.z - _w.z * WIDTH / 2
      pos[o + 3] = _v.x + _w.x * WIDTH / 2; pos[o + 4] = _v.y + _w.y * WIDTH / 2; pos[o + 5] = _v.z + _w.z * WIDTH / 2
      nor[o] = nor[o + 3] = _n.x; nor[o + 1] = nor[o + 4] = _n.y; nor[o + 2] = nor[o + 5] = _n.z
    }
    res.geo.attributes.position.needsUpdate = true
    res.geo.attributes.normal.needsUpdate = true
  })

  return (
    <group ref={group}>
      <mesh geometry={res.geo} material={res.mat} castShadow receiveShadow frustumCulled={false} />
    </group>
  )
}

import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { HALF_T, TAPE_H, TAPE_W } from './shapes'
import { stagePxPerMm } from './stage'

/**
 * The genre-tape stage's light rig, shared by the carousel, flight and bay
 * canvases so a tape looks the same in each (the hand-offs depend on it).
 * Key + fill sit well off the viewing axis: with a narrow lens every flat face
 * reflects a near-axis light uniformly, which filmed dark shells grey.
 *
 * Shadows: the key's shadow frustum is fitted as tightly as possible — with
 * `follow`, around that one tape (bay, flight: ~0.06 mm per shadow texel);
 * without, around the viewport's slab of stage (carousel). A loose frustum
 * stair-stepped the shadows inside the hub holes.
 */
const KEY_OFFSET = new THREE.Vector3(-260, 420, 240)
const tmp = new THREE.Vector3()

export function StageLights({ follow }: { follow?: RefObject<THREE.Object3D | null> }) {
  const key = useRef<THREE.DirectionalLight>(null)
  const size = useThree((s) => s.size)

  // Carousel: fit the frustum to the whole viewport slab (tapes are all on it).
  useEffect(() => {
    const l = key.current
    if (!l || follow) return
    const ppm = stagePxPerMm(size.height)
    // (The canvas may be CSS-scaled: use the viewport, which the stage spans.)
    const hx = window.innerWidth / 2 / ppm, hy = window.innerHeight / 2 / ppm, hz = HALF_T * 3
    const pts: THREE.Vector3[] = []
    for (const x of [-hx, hx]) for (const y of [-hy, hy]) for (const z of [-hz, hz]) pts.push(new THREE.Vector3(x, y, z))
    l.position.copy(KEY_OFFSET)
    l.target.position.set(0, 0, 0)
    fitShadow(l, pts, 6)
  }, [follow, size.width, size.height])

  // Bay / flight: the light (and its frustum) ride with the tape.
  useFrame(() => {
    const l = key.current, o = follow?.current
    if (!l || !o) return
    o.getWorldPosition(tmp)
    const s = o.getWorldScale(new THREE.Vector3()).x
    l.target.position.copy(tmp)
    l.position.copy(tmp).add(KEY_OFFSET)
    l.target.updateMatrixWorld()
    const r = 0.5 * Math.hypot(TAPE_W, TAPE_H, HALF_T * 2) * s + 3
    const cam = l.shadow.camera
    const d = KEY_OFFSET.length()
    if (cam.right !== r) {
      cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r
      cam.near = d - r - 20; cam.far = d + r + 20
      cam.updateProjectionMatrix()
    }
  }) // default priority: after the tapes (−1) have placed themselves

  return (
    <>
      <directionalLight
        ref={key}
        position={KEY_OFFSET.toArray()}
        intensity={1.9}
        color="#fff4ea"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
        shadow-radius={3}
      />
      <directionalLight position={[300, -150, 150]} intensity={0.6} color="#eef3ff" />
    </>
  )
}

/** Fit a directional light's orthographic shadow camera around points (world). */
function fitShadow(l: THREE.DirectionalLight, pts: THREE.Vector3[], margin: number) {
  const cam = l.shadow.camera
  l.target.updateMatrixWorld()
  cam.position.copy(l.position)
  cam.lookAt(l.target.position)
  cam.updateMatrixWorld()
  const box = new THREE.Box3()
  for (const p of pts) box.expandByPoint(p.clone().applyMatrix4(cam.matrixWorldInverse))
  cam.left = box.min.x - margin; cam.right = box.max.x + margin
  cam.bottom = box.min.y - margin; cam.top = box.max.y + margin
  cam.near = Math.max(1, -box.max.z - margin); cam.far = -box.min.z + margin
  cam.updateProjectionMatrix()
}

import { useEffect, useMemo } from 'react'
import * as THREE from 'three'

/**
 * Procedural pencil (mm, axis along +z, tip toward +z, centred at the
 * origin): hexagonal lacquered body with pale pinstripes on the facet edges,
 * black dipped end, sharpened wood cone and a graphite point — the one pushed
 * through a hub in the sign-in hero.
 */
export const PENCIL_LEN = 175
export const PENCIL_R = 3.2 // hexagon circumradius (a slim pencil, as in the photo)

const END_LEN = 8
const CONE_LEN = 19
const LEAD_LEN = 4.5
const LEAD_R = 1.05

function makeStripeTexture() {
  const facets = 6, w = 128 * facets
  const c = document.createElement('canvas')
  c.width = w; c.height = 4
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#f6b23c'
  ctx.fillRect(0, 0, w, 4)
  for (let k = 0; k <= facets; k++) {
    const x = (k / facets) * w
    ctx.fillStyle = '#f8e6b8' // pale pinstripe on each facet edge
    ctx.fillRect(x - 3, 0, 6, 4)
    ctx.fillStyle = 'rgba(120, 60, 0, 0.35)'
    ctx.fillRect(x + 3, 0, 2, 4)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

export function Pencil() {
  const res = useMemo(() => {
    const bodyLen = PENCIL_LEN - END_LEN - CONE_LEN
    const zBody0 = -PENCIL_LEN / 2 + END_LEN
    const toZ = (g: THREE.BufferGeometry, zCenter: number) => {
      g.rotateX(Math.PI / 2) // cylinder axis y → z (top → +z)
      g.translate(0, 0, zCenter)
      return g
    }
    const body = toZ(new THREE.CylinderGeometry(PENCIL_R, PENCIL_R, bodyLen, 6, 1), zBody0 + bodyLen / 2)
    const end = toZ(new THREE.CylinderGeometry(PENCIL_R * 1.01, PENCIL_R * 1.01, END_LEN, 6, 1), -PENCIL_LEN / 2 + END_LEN / 2)
    const woodLen = CONE_LEN - LEAD_LEN
    const zCone0 = zBody0 + bodyLen
    const wood = toZ(new THREE.CylinderGeometry(LEAD_R, PENCIL_R * 0.94, woodLen, 32, 1), zCone0 + woodLen / 2)
    const lead = toZ(new THREE.CylinderGeometry(0.08, LEAD_R, LEAD_LEN, 20, 1), zCone0 + woodLen + LEAD_LEN / 2)

    const stripes = makeStripeTexture()
    const bodyMat = new THREE.MeshPhysicalMaterial({
      map: stripes, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.2, flatShading: true,
    })
    const endMat = new THREE.MeshPhysicalMaterial({ color: '#121212', roughness: 0.3, clearcoat: 0.8, flatShading: true })
    const woodMat = new THREE.MeshStandardMaterial({ color: '#e3bb8a', roughness: 0.78 })
    const leadMat = new THREE.MeshStandardMaterial({ color: '#2e2e31', metalness: 0.5, roughness: 0.35 })
    return { body, end, wood, lead, stripes, bodyMat, endMat, woodMat, leadMat }
  }, [])
  useEffect(() => () => Object.values(res).forEach((v) => v.dispose()), [res])

  return (
    <group>
      <mesh geometry={res.body} material={res.bodyMat} castShadow receiveShadow />
      <mesh geometry={res.end} material={res.endMat} castShadow receiveShadow />
      <mesh geometry={res.wood} material={res.woodMat} castShadow receiveShadow />
      <mesh geometry={res.lead} material={res.leadMat} castShadow receiveShadow />
    </group>
  )
}

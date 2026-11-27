import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'

/**
 * Procedural studio lighting baked to an env map (no HDRI download). The
 * camera-facing wall carries a top-bright → bottom-dark gradient: a face
 * reflects it as a soft sheen that slides as the object tilts. A soft box
 * overhead and two side strips put highlights on the bevels; the room is dim
 * so recesses stay readable. Shared by every tape scene.
 */
export function StudioEnvironment() {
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

/**
 * Key: a close, shadow-casting spot from top-left — its falloff across a face
 * gives the plastic a soft light-to-dark gradient instead of flat shading.
 * Target stays at the origin, where the object sits.
 */
export function KeyLight({ intensity = 380, position = [-55, 85, 125] }: { intensity?: number; position?: [number, number, number] }) {
  const [px, py, pz] = position
  const light = useMemo(() => {
    const l = new THREE.SpotLight('#fff4ea', intensity, 0, 0.62, 0.85, 1)
    l.position.set(px, py, pz)
    l.castShadow = true
    l.shadow.mapSize.set(2048, 2048)
    l.shadow.camera.near = 60
    l.shadow.camera.far = 400
    l.shadow.bias = -0.0003
    l.shadow.normalBias = 0.03
    l.shadow.radius = 3
    return l
  }, [intensity, px, py, pz])
  useEffect(() => () => light.dispose(), [light])
  return <primitive object={light} />
}

// three.js objects are mutable by design; this keeps the write out of the
// component body (react-hooks/immutability is about React values).
function applyEnvironment(scene: THREE.Scene, tex: THREE.Texture | null) {
  scene.environment = tex
}

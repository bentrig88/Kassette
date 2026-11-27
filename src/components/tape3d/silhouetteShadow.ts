import * as THREE from 'three'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'

/**
 * Soft projected shadow: each frame, objects on `layer` are drawn as a white
 * silhouette by an orthographic camera, separably gaussian-blurred, and used
 * as the alpha map of a black plane.
 *   - 'wall':  camera looks down −z; the plane stands in XY behind the object.
 *   - 'floor': camera looks down −y; the plane lies in XZ under the object.
 * Keep the layer to a few cheap proxy meshes (hit boxes), not the full model.
 */
export interface SilhouetteShadowOptions {
  facing: 'wall' | 'floor'
  layer: number
  /** mm covered by the silhouette camera (and the plane): width, and height if not square */
  span: number
  spanY?: number
  /** blur σ in mm (CSS blur radius = 2σ) */
  sigma: number
  /** render-target width in px (height follows the aspect) */
  res?: number
}

const TAPS = 8

const BLUR_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`

const BLUR_FRAG = /* glsl */ `
uniform sampler2D tMap;
uniform vec2 uStep;
uniform float uW[${TAPS}];
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tMap, vUv) * uW[0];
  for (int i = 1; i < ${TAPS}; i++) {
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

export function makeSilhouetteShadow({ facing, layer, span, spanY = span, sigma, res = 128 }: SilhouetteShadowOptions) {
  const rtOpts = { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }
  const resY = Math.max(16, Math.round((res * spanY) / span))
  const a = new THREE.WebGLRenderTarget(res, resY, rtOpts)
  const b = new THREE.WebGLRenderTarget(res, resY, rtOpts)
  const hx = span / 2, hy = spanY / 2
  const cam = new THREE.OrthographicCamera(-hx, hx, hy, -hy, 1, 1600)
  if (facing === 'wall') {
    cam.position.set(0, 0, 800)
  } else {
    // Looking straight down with image-up = −z, so the render lines up with a
    // plane rotated −90° about X (its UV "up" also points to −z).
    cam.up.set(0, 0, -1)
    cam.position.set(0, 800, 0)
    cam.lookAt(0, 0, 0)
  }
  cam.layers.set(layer)

  const mask = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide })
  const blur = new THREE.ShaderMaterial({
    uniforms: {
      tMap: { value: null },
      uStep: { value: new THREE.Vector2() },
      uW: { value: gaussianWeights((sigma * res) / span, TAPS) },
    },
    vertexShader: BLUR_VERT,
    fragmentShader: BLUR_FRAG,
    depthTest: false,
    depthWrite: false,
  })
  const quad = new FullScreenQuad(blur)
  const planeGeo = new THREE.PlaneGeometry(span, spanY)
  if (facing === 'floor') planeGeo.rotateX(-Math.PI / 2)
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
    blur.uniforms.uStep.value.set(1 / res, 0)
    gl.setRenderTarget(b)
    quad.render(gl)
    blur.uniforms.tMap.value = b.texture
    blur.uniforms.uStep.value.set(0, 1 / resY)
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

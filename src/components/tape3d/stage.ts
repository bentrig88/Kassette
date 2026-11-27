import * as THREE from 'three'
import { TAPE_W } from './shapes'

/**
 * The shared "stage" of the genre tapes: one world, in mm, laid over the
 * viewport. The carousel canvas (full screen) and the bay canvas (a small
 * window inside the player) both use THIS projection — the bay one through
 * `setViewOffset` for its sub-rectangle — so a tape drawn at the same screen
 * rect looks pixel-identical in either canvas. That's what makes the insert
 * flight's hand-off from one canvas to the other invisible.
 *
 * Scale: a carousel tape (DOM width = 22vh × 550/342) is TAPE_W mm wide at z = 0.
 * A narrow lens keeps off-centre tapes from looking skewed.
 */
export const STAGE_FOV = 12

export function stagePxPerMm(viewportH = window.innerHeight) {
  return Math.round(viewportH * 0.22 * 550 / 342) / TAPE_W
}

export function stageDistance(viewportH: number, pxPerMm: number) {
  return (viewportH / pxPerMm) / 2 / Math.tan(THREE.MathUtils.degToRad(STAGE_FOV / 2))
}

/** Viewport px → stage world (mm) on the z = 0 plane. */
export function screenToWorld(px: number, py: number, vw: number, vh: number, pxPerMm: number): [number, number] {
  return [(px - vw / 2) / pxPerMm, -(py - vh / 2) / pxPerMm]
}

/** Point a perspective camera at the stage (optionally rendering only a sub-rect of the viewport). */
export function applyStageCamera(
  cam: THREE.PerspectiveCamera,
  vw: number,
  vh: number,
  sub?: { x: number; y: number; w: number; h: number },
) {
  const ppm = stagePxPerMm(vh)
  cam.fov = STAGE_FOV
  cam.aspect = vw / vh
  cam.near = 50
  cam.far = 20000
  cam.position.set(0, 0, stageDistance(vh, ppm))
  cam.lookAt(0, 0, 0)
  if (sub) cam.setViewOffset(vw, vh, sub.x, sub.y, sub.w, sub.h)
  else cam.clearViewOffset()
  cam.updateProjectionMatrix()
  return ppm
}

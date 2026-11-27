import { useSyncExternalStore } from 'react'
import type { MotionValue } from 'framer-motion'
import type { Cassette } from '../types/music'

/**
 * Bridge between the DOM carousel / player (main bundle) and the lazy 3D tape
 * canvases. Kept tiny and dependency-free so it costs nothing when WebGL is off.
 *
 * - `carouselItems`: every mounted carousel item registers its layout box
 *   (`wrapper`, which moves with the dragged track) and the live Framer
 *   motion values that animate it. The 3D carousel reads them every frame, so
 *   Framer stays the single source of truth for drag / selection / lift / exit
 *   and the 3D tapes can't drift from the (now invisible) DOM tapes.
 * - the store: whether 3D tapes are on (DOM tapes hidden), and the insert
 *   flight → bay hand-off.
 */
export interface CarouselItemHandle {
  key: string
  cassette: Cassette
  wrapper: HTMLElement
  selected: boolean
  insertTarget: boolean
  mv: {
    y: MotionValue<number>
    scale: MotionValue<number>
    opacity: MotionValue<number>
    rotateX: MotionValue<number>
    levX: MotionValue<number>
    levY: MotionValue<number>
    rot: MotionValue<number>
  }
}

export const carouselItems = new Map<string, CarouselItemHandle>()

export interface Tapes3dState {
  /** The 3D carousel has drawn: hide the DOM tapes, use the 3D bay. False = 2D fallback. */
  enabled: boolean
  /** Insert flight reached the bay (the bay canvas may now show its tape). */
  landed: boolean
  /** The bay canvas has drawn the inserted tape (the flight copy can go). */
  bayVisible: boolean
}

let state: Tapes3dState = { enabled: false, landed: false, bayVisible: false }
const listeners = new Set<() => void>()

export function setTapes3d(patch: Partial<Tapes3dState>) {
  const next = { ...state, ...patch }
  if (next.enabled === state.enabled && next.landed === state.landed && next.bayVisible === state.bayVisible) return
  state = next
  listeners.forEach((l) => l())
}

export function getTapes3d(): Tapes3dState {
  return state
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function useTapes3d<T>(select: (s: Tapes3dState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

import { useSyncExternalStore } from 'react'

/**
 * Dev toggle: render the loading-screen tape as the experimental 3D model
 * (LoadingTape3D) instead of the flat 2D composite. Default off (2D).
 * Persisted to localStorage like the other debug panels. Module-level state so
 * the toggle button (App root) and LoadingScreen share it without a store.
 */
const KEY = 'kassette-dbg-tape3d'

let enabled = (() => {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
})()
const listeners = new Set<() => void>()

export function setTape3d(value: boolean) {
  enabled = value
  try { localStorage.setItem(KEY, value ? '1' : '0') } catch { /* private mode */ }
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function useTape3d(): boolean {
  return useSyncExternalStore(subscribe, () => enabled)
}

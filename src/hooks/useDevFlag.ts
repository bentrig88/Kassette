import { useSyncExternalStore } from 'react'

/**
 * Boolean dev flag persisted in localStorage (like the other debug panels'
 * values). Module-level so several components share one value without a store.
 */
const values = new Map<string, boolean>()
const listeners = new Set<() => void>()

function read(key: string): boolean {
  if (!values.has(key)) {
    let v = false
    try { v = localStorage.getItem(key) === '1' } catch { /* storage blocked */ }
    values.set(key, v)
  }
  return values.get(key)!
}

export function setDevFlag(key: string, value: boolean) {
  values.set(key, value)
  try { localStorage.setItem(key, value ? '1' : '0') } catch { /* storage blocked */ }
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function useDevFlag(key: string): boolean {
  return useSyncExternalStore(subscribe, () => read(key))
}

/** Read without subscribing (e.g. at boot, to decide what to prefetch). */
export function getDevFlag(key: string): boolean {
  return read(key)
}

export const HERO_3D_FLAG = 'kassette-dbg-hero3d'

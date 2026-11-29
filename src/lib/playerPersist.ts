/**
 * What `playerStore` persists (localStorage `kassette-player`) and how older
 * versions migrate. Pure — no imports — so `npm run check:side` checks it.
 */

export const PLAYER_PERSIST_VERSION = 3

export type PersistedPlayer = {
  volume: number
  filters: { tempo: number | null; energy: number | null; mood: number | null }
  autoReverse: boolean
}

const NO_TARGETS = { tempo: null, energy: null, mood: null }

/**
 * v2 → v3 keeps volume + slider targets; v0/v1 keep the volume and start every
 * target at Any (v0's stored slider values were mostly auto-snapped positions,
 * not user intent). Auto-reverse always starts off.
 */
export function migratePlayer(persisted: unknown, version: number): PersistedPlayer {
  const p = (persisted ?? {}) as { volume?: unknown; filters?: PersistedPlayer['filters'] }
  const volume = typeof p.volume === 'number' && Number.isFinite(p.volume) ? p.volume : 0.8
  const filters = version >= 2 && p.filters && typeof p.filters === 'object' ? p.filters : { ...NO_TARGETS }
  return { volume, filters, autoReverse: false }
}

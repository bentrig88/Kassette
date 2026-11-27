/**
 * IndexedDB cache for per-track audio features.
 * Tracks are analyzed once as they play and results are stored here permanently.
 */

export interface TrackFeatures {
  id: string
  bpm: number               // RhythmExtractor2013, clamped 50–200
  bpmConfidence?: number    // 0–1, multifeature only — i.e. only records analyzed before both passes moved to degara
  loudness: number          // Loudness (Steven's-law energy^0.67)
  onsetRate: number         // OnsetRate — onsets per second (activity)
  dynamicComplexity: number // DynamicComplexity — loudness fluctuation
  centroidHz: number        // SpectralCentroidTime — brightness
  modeScore: number         // 0–1: major → 0.5+0.5·strength, minor → 0.5−0.5·strength
  danceability: number      // Danceability — groove/pulse strength
  analyzedAt: number
  // Tombstone: the track can't be analyzed (no catalog entry / no preview
  // clip). Cached so it is excluded from analysis retries, normalizer
  // distributions, sort scoring, and "N/M analyzed" denominators. The numeric
  // fields are zeroed sentinels — always check this flag before reading them.
  unanalyzable?: true
  // Why it was tombstoned. Only written when the catalog actually ANSWERED
  // (a failed lookup is retried, never tombstoned). Tombstones without a
  // reason predate that rule and may come from a transient failure — they are
  // swept on startup (see loadSessionFeatures). `analyzedAt` is the timestamp.
  unanalyzableReason?: UnanalyzableReason
}

export type UnanalyzableReason = 'no-catalog' | 'no-preview'

/** Cache entry marking a track as unanalyzable (no catalog entry / no preview). */
export function makeTombstone(id: string, reason: UnanalyzableReason): TrackFeatures {
  return {
    id, bpm: 0, loudness: 0, onsetRate: 0, dynamicComplexity: 0,
    centroidHz: 0, modeScore: 0, danceability: 0,
    analyzedAt: Date.now(), unanalyzable: true, unanalyzableReason: reason,
  }
}

// Catalog availability changes (a song gets a preview, a storefront gains it),
// so even confirmed tombstones are retried after this long.
export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000

/**
 * A tombstone that should be dropped and retried: written before tombstones
 * carried a reason (possibly from a transient catalog failure), or older than
 * TOMBSTONE_TTL_MS.
 */
export function isStaleTombstone(f: TrackFeatures, now = Date.now()): boolean {
  return Boolean(f.unanalyzable) && (!f.unanalyzableReason || now - f.analyzedAt > TOMBSTONE_TTL_MS)
}

const DB_NAME = 'kassette-features'
const STORE = 'tracks'
const VERSION = 8 // bumped: component-based features (loudness/onsetRate/dynamicComplexity/centroidHz/modeScore/danceability) — re-analyze

let _dbPromise: Promise<IDBDatabase> | null = null

function openDB(): Promise<IDBDatabase> {
  if (_dbPromise) return _dbPromise
  _dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE)
      db.createObjectStore(STORE, { keyPath: 'id' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => { _dbPromise = null; reject(req.error) }
  })
  return _dbPromise
}

export async function getFeatures(id: string): Promise<TrackFeatures | null> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).get(id)
    req.onsuccess = () => resolve(req.result ?? null)
    req.onerror = () => reject(req.error)
  })
}

export async function setFeatures(features: TrackFeatures): Promise<void> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(features)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function getAllFeatures(): Promise<Map<string, TrackFeatures>> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).getAll()
    req.onsuccess = () => {
      const map = new Map<string, TrackFeatures>()
      for (const f of req.result) map.set(f.id, f)
      resolve(map)
    }
    req.onerror = () => reject(req.error)
  })
}

export async function getAllKeys(): Promise<Set<string>> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).getAllKeys()
    req.onsuccess = () => resolve(new Set(req.result as string[]))
    req.onerror = () => reject(req.error)
  })
}

export async function deleteFeatures(ids: string[]): Promise<void> {
  if (ids.length === 0) return
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    const store = tx.objectStore(STORE)
    for (const id of ids) store.delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/** Split cached entries into those to keep and stale tombstones to retry. */
export function partitionStaleTombstones(all: Iterable<TrackFeatures>, now = Date.now()): { keep: TrackFeatures[]; stale: string[] } {
  const keep: TrackFeatures[] = []
  const stale: string[] = []
  for (const f of all) {
    if (isStaleTombstone(f, now)) stale.push(f.id)
    else keep.push(f)
  }
  return { keep, stale }
}

/**
 * Startup load: every cached entry EXCEPT stale tombstones, which are deleted
 * from IndexedDB first so both analysis passes see them as uncached and retry
 * them. This is also the one-time recovery for tombstones written by the old
 * rule (any failed catalog request tombstoned its whole 300-track chunk).
 */
export async function loadSessionFeatures(): Promise<{ features: TrackFeatures[]; retried: number }> {
  const all = await getAllFeatures()
  const { keep, stale } = partitionStaleTombstones(all.values())
  await deleteFeatures(stale)
  return { features: keep, retried: stale.length }
}

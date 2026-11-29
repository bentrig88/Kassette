import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { Cassette, PlaybackState, AudioQuality, Track } from '../types/music'
import type { TrackFeatures } from '../services/featureCache'
import type { FilterTargets } from '../services/appleMusic'
import { SIDE_MS, sideEndIndex, sidePositionMs } from '../lib/tapeSide'
import type { Side } from '../lib/tapeSide'
import { PLAYER_PERSIST_VERSION, migratePlayer } from '../lib/playerPersist'

/**
 * Side A / Side B (see lib/tapeSide.ts). A side is the stretch of the mixtape
 * from `sideStart` whose songs fit in `sideMs`; its last index is derived from
 * the current queue (sideEndOf), so a re-sort moves it. Reset on insert/eject.
 */
export interface SideState {
  side: Side
  /** Length of a side: 45:00 signed in, half the demo tape in try-it mode. */
  sideMs: number
  /** Queue index of the side's first song. */
  sideStart: number
  /** The side played to its end: the deck is stopped until PLAY flips the tape. */
  sideEnded: boolean
  /** Position on the side (ms) frozen while it's ended. */
  endedPosMs: number
  /** Position (ms) the counter's RESET zeroed it at. */
  counterMarkMs: number
  /** The flip (door, turn, door) is running; transport input is ignored. */
  flipping: boolean
  /** The mixtape ran out (or the demo is over): the flip starts this fresh shuffle… */
  restartBase: Track[] | null
  /** …ordered by the current subgenres + targets (PlaylistController keeps it fresh). */
  restartQueue: Track[] | null
}

const SIDE_RESET = {
  side: 'A' as Side, sideStart: 0, sideEnded: false, endedPosMs: 0, counterMarkMs: 0,
  flipping: false, restartBase: null, restartQueue: null,
}

export interface PlayerState extends SideState {
  currentCassette: Cassette | null
  queuedTracks: Track[]
  baseQueue: Track[]      // full shuffled queue at insert — source for subgenre re-filtering
  isInserted: boolean
  playbackState: PlaybackState
  volume: number
  quality: AudioQuality
  currentTrackIndex: number
  currentTime: number
  duration: number

  // Slider targets: 0–100 within the inserted tape, null = Any (no filter).
  // They are the user's intent ONLY: they persist across tracks, tapes and
  // reloads and change only when the user moves or resets a slider. The
  // playing track's own values are drawn as markers on the sliders
  // (PlaylistController) and never written here — the old auto-snap wrote them
  // into the sliders and had to clear "touched" flags, so a filter was
  // forgotten at every track change.
  filters: FilterTargets
  setFilter: (which: keyof FilterTargets, value: number | null) => void
  // Half-width of the match band the last queue ordering used (it widens on
  // sparse tapes); drawn around each set target. Derived, not persisted.
  matchBand: number
  setMatchBand: (band: number) => void

  // True when queuedTracks was re-sorted while MusicKit was mid-playback (its
  // internal 20-track window then holds the OLD order). Checked at the next
  // track boundary, which re-issues the window from the fresh queue; cleared
  // by every playQueueFrom (any manual window sync makes it moot).
  queueDirty: boolean
  /** Try-it mode: the inserted demo tape played to its end (sign-up card). */
  tapeEnded: boolean
  setQueueDirty: (dirty: boolean) => void
  setTapeEnded: (ended: boolean) => void

  // Ids of tracks that have actually started playing since the tape was
  // inserted (filled on nowPlayingItemDidChange). Filter changes exclude them
  // from the upcoming list and only rebuild NOW while it's empty — the
  // listening history, rather than "playbackState is stopped" or an index slice.
  playedIds: ReadonlySet<string>
  markPlayed: (id: string) => void

  // Audio features keyed by track ID — grows as tracks are analyzed
  featuresMap: Map<string, TrackFeatures>
  analyzedCount: number

  insertSourceRect: { top: number; left: number; width: number; height: number } | null
  setInsertSourceRect: (rect: { top: number; left: number; width: number; height: number } | null) => void

  setSide: (patch: Partial<SideState>) => void
  /** AUTO-REV: a side's end flips the tape by itself (persisted, off by default). */
  autoReverse: boolean
  setAutoReverse: (on: boolean) => void
  /** +1 on every insert (PlaylistController orders a fresh insert by the targets). */
  insertSeq: number
  /** The flip after the mixtape ran out: a fresh shuffle, heard history cleared. */
  restartMixtape: (base: Track[], queue: Track[]) => void
  /**
   * Orders `restartBase` into `restartQueue` by the current subgenres + targets,
   * synchronously (registered by PlaylistController, which owns the subgenre
   * selection). endSide calls it at once: a hidden-tab auto-reverse flips
   * before any React effect could run.
   */
  orderRestart: (() => void) | null

  insertCassette: (cassette: Cassette, sideMs: number) => void
  setQueuedTracks: (tracks: Track[]) => void
  setBaseQueue: (tracks: Track[]) => void
  ejectCassette: () => void
  setPlaybackState: (state: PlaybackState) => void
  setVolume: (volume: number) => void
  setQuality: (quality: AudioQuality) => void
  setCurrentTrackIndex: (index: number) => void
  setCurrentTime: (time: number) => void
  setDuration: (duration: number) => void
  addFeatures: (features: TrackFeatures) => void
  bulkAddFeatures: (features: TrackFeatures[]) => void
}

export const usePlayerStore = create<PlayerState>()(persist((set) => ({
  currentCassette: null,
  queuedTracks: [],
  baseQueue: [],
  isInserted: false,
  playbackState: 'stopped',
  volume: 0.8,
  quality: 'hi',
  currentTrackIndex: 0,
  currentTime: 0,
  duration: 0,

  filters: { tempo: null, energy: null, mood: null },
  setFilter: (which, value) => set((s) => ({ filters: { ...s.filters, [which]: value } })),
  matchBand: 0,
  setMatchBand: (band) => set({ matchBand: band }),

  queueDirty: false,
  tapeEnded: false,
  setQueueDirty: (dirty) => set({ queueDirty: dirty }),
  setTapeEnded: (ended) => set({ tapeEnded: ended }),

  playedIds: new Set<string>(),
  markPlayed: (id) => set((s) => (s.playedIds.has(id) ? {} : { playedIds: new Set(s.playedIds).add(id) })),

  featuresMap: new Map(),
  analyzedCount: 0,

  insertSourceRect: null,
  setInsertSourceRect: (rect) => set({ insertSourceRect: rect }),

  ...SIDE_RESET,
  sideMs: SIDE_MS,
  setSide: (patch) => set(patch),
  autoReverse: false,
  setAutoReverse: (on) => set({ autoReverse: on }),
  insertSeq: 0,
  orderRestart: null,
  restartMixtape: (base, queue) =>
    set({
      baseQueue: base, queuedTracks: queue, currentTrackIndex: 0, playedIds: new Set<string>(),
      sideStart: 0, restartBase: null, restartQueue: null,
    }),

  insertCassette: (cassette, sideMs) =>
    set((s) => ({
      currentCassette: cassette, isInserted: true, currentTrackIndex: 0, playbackState: 'stopped',
      queuedTracks: [], baseQueue: [], queueDirty: false, playedIds: new Set<string>(), tapeEnded: false,
      // filters are kept: a target applies to the next tape too.
      ...SIDE_RESET, sideMs, insertSeq: s.insertSeq + 1,
    })),

  setQueuedTracks: (tracks) => set({ queuedTracks: tracks }),
  setBaseQueue: (tracks) => set({ baseQueue: tracks }),

  ejectCassette: () =>
    set({ currentCassette: null, queuedTracks: [], baseQueue: [], isInserted: false, playbackState: 'stopped', currentTime: 0, duration: 0, queueDirty: false, playedIds: new Set<string>(), tapeEnded: false, ...SIDE_RESET }),

  setPlaybackState: (state) => set({ playbackState: state }),
  setVolume: (volume) => set({ volume }),
  setQuality: (quality) => set({ quality }),
  setCurrentTrackIndex: (index) => set({ currentTrackIndex: index }),
  setCurrentTime: (time) => set({ currentTime: time }),
  setDuration: (duration) => set({ duration }),

  // analyzedCount counts REAL analyses only — unanalyzable tombstones live in
  // featuresMap (so lookups know about them) but don't count as data.
  addFeatures: (features) =>
    set((s) => {
      const prev = s.featuresMap.get(features.id)
      const next = new Map(s.featuresMap)
      next.set(features.id, features)
      const delta = (features.unanalyzable ? 0 : 1) - (prev && !prev.unanalyzable ? 1 : 0)
      return { featuresMap: next, analyzedCount: s.analyzedCount + delta }
    }),

  bulkAddFeatures: (features) =>
    set((s) => {
      const next = new Map(s.featuresMap)
      let count = s.analyzedCount
      for (const f of features) {
        const prev = next.get(f.id)
        next.set(f.id, f)
        count += (f.unanalyzable ? 0 : 1) - (prev && !prev.unanalyzable ? 1 : 0)
      }
      return { featuresMap: next, analyzedCount: count }
    }),
}), {
  // Session persistence: volume, the slider targets (what the user set;
  // null = Any) and AUTO-REV. Everything transient (queue, playback, the side
  // and counter, featuresMap — a Map that lives in IndexedDB anyway) stays out.
  name: 'kassette-player',
  version: PLAYER_PERSIST_VERSION,
  migrate: migratePlayer, // lib/playerPersist.ts (checked by npm run check:side)
  partialize: (s) => ({ volume: s.volume, filters: s.filters, autoReverse: s.autoReverse }),
}))

/** The queue the deck plays: the (sorted) queue, else the tape's own order before it's built. */
export function deckQueue(s: PlayerState): Track[] {
  return s.queuedTracks.length > 0 ? s.queuedTracks : (s.currentCassette?.tracks ?? [])
}

/** Queue index of the current side's last song (-1: the side starts past the queue). */
export function sideEndOf(s: PlayerState): number {
  return sideEndIndex(deckQueue(s), s.sideStart, s.sideMs)
}

/** Position on the current side (ms) — the counter, the 3D packs and the side's end all read this. */
export function sidePositionOf(s: PlayerState): number {
  if (s.sideEnded) return s.endedPosMs
  return sidePositionMs(deckQueue(s), s.sideStart, s.currentTrackIndex, s.currentTime * 1000)
}

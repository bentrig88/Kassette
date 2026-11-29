/**
 * Side A / Side B math: where a side of the mixtape ends, where you are on it,
 * and what the tape counter reads. Pure — no imports — so `npm run check:side`
 * runs it under Node (scripts/check-side.ts).
 *
 * A side is the run of consecutive songs, from its first, whose lengths add up
 * to at most the side length; it never cuts a song, and a song longer than a
 * side gets a side to itself. The position on the side (songs before the
 * current one + time into it) drives the counter, the 3D packs and the side's end.
 */

/** A signed-in side: 45 minutes, like one side of a C90. */
export const SIDE_MS = 45 * 60 * 1000
/** Length counted for a song whose duration is missing / zero / not a number. */
export const FALLBACK_TRACK_MS = 210_000
/** The 3D tape packs' radii (mm) — the counter uses the same curve. */
export const PACK_MIN = 9.2
export const PACK_MAX = 19.5
/** Counter reading at a side's full length. */
export const COUNTER_FULL = 700
/** MusicKit is handed at most this many songs at a time. */
export const WINDOW = 20
/** Flip choreography (from the PLAY press): door opens, tape turns, door closes, side starts. */
export const FLIP = { doorS: 0.35, turnAtMs: 350, turnS: 0.5, closeAtMs: 850, startAtMs: 1200 } as const

export type Side = 'A' | 'B'

type Timed = { durationInMillis: number }

export function otherSide(s: Side): Side {
  return s === 'A' ? 'B' : 'A'
}

export function trackMs(t: Timed): number {
  const ms = t.durationInMillis
  return Number.isFinite(ms) && ms > 0 ? ms : FALLBACK_TRACK_MS
}

/** Last queue index of the side that starts at `start`; -1 when `start` is past the queue. */
export function sideEndIndex(tracks: readonly Timed[], start: number, sideMs: number): number {
  if (start < 0 || start >= tracks.length) return -1
  let end = start
  let total = trackMs(tracks[start])
  while (end + 1 < tracks.length && total + trackMs(tracks[end + 1]) <= sideMs) {
    end++
    total += trackMs(tracks[end])
  }
  return end
}

/** Position on the side (ms): the side's songs before `index` + `timeMs` into it (clamped to its length). */
export function sidePositionMs(tracks: readonly Timed[], start: number, index: number, timeMs: number): number {
  let pos = 0
  for (let i = Math.max(0, start); i < index && i < tracks.length; i++) pos += trackMs(tracks[i])
  const cur = tracks[index]
  if (cur) pos += Math.min(Math.max(0, timeMs), trackMs(cur))
  return pos
}

/** Try-it side length: half the tape (rounded up) × its longest song, so the tape makes exactly two sides. */
export function demoSideMs(tracks: readonly Timed[]): number {
  if (tracks.length === 0) return SIDE_MS
  let longest = 0
  for (const t of tracks) longest = Math.max(longest, trackMs(t))
  return Math.ceil(tracks.length / 2) * longest
}

/** Counter units at `fraction` of a side: 0 → 0, 1 → 700, square-root shaped like the take-up pack. */
export function counterUnits(fraction: number): number {
  const a = PACK_MIN * PACK_MIN
  const b = PACK_MAX * PACK_MAX
  const r = Math.sqrt(a + Math.max(0, fraction) * (b - a))
  return (COUNTER_FULL * (r - PACK_MIN)) / (PACK_MAX - PACK_MIN)
}

/** The 3-digit counter (0–999) at `posMs`, zeroed at `markMs`; going back past the mark wraps to 999. */
export function counterReading(posMs: number, markMs: number, sideMs: number): number {
  const units = Math.floor(counterUnits(posMs / sideMs) - counterUnits(markMs / sideMs) + 1e-6)
  return ((units % 1000) + 1000) % 1000
}

/** The slice [from, to) of the queue MusicKit gets: at most `size` songs, never past the side's last. */
export function windowBounds(start: number, sideEnd: number, size: number = WINDOW): [number, number] {
  return [start, Math.max(start, Math.min(start + size, sideEnd + 1))]
}

/**
 * Where the side starts after a re-sort: the first index ≤ `newCur` in the new
 * queue whose song was on the side so far (old start … old current); `newCur`
 * when none of them is left.
 */
export function remapSideStart(
  oldQ: readonly { id: string }[], oldStart: number, oldCur: number,
  newQ: readonly { id: string }[], newCur: number,
): number {
  const onSide = new Set<string>()
  for (let i = Math.max(0, oldStart); i <= oldCur && i < oldQ.length; i++) onSide.add(oldQ[i].id)
  for (let i = 0; i <= newCur && i < newQ.length; i++) if (onSide.has(newQ[i].id)) return i
  return newCur
}

/** A fresh mixtape from `pool`: only the selected subgenres (all when none), then `sort`ed. */
export function freshQueue<T extends { genreNames: string[] }>(pool: T[], subgenres: string[], sort: (c: T[]) => T[]): T[] {
  const candidates = subgenres.length === 0 ? pool : pool.filter((t) => t.genreNames.some((g) => subgenres.includes(g)))
  return sort(candidates)
}

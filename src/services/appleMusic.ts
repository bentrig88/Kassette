import { GENRES, GENRE_COLORS } from '../types/music'
import type { Genre, Cassette, Track, PlaybackState } from '../types/music'
import { tapeForTrack } from './genreTable'
import { getNormalizer, isFreeTempo } from './featureNormalize'
import type { UnanalyzableReason } from './featureCache'
import { mapPool } from '../lib/mapPool'
import { usePlayerStore } from '../store/playerStore'
import { getPreviewPlayer } from './previewPlayer'
import type { PreviewItem } from './previewPlayer'
import { getDeveloperToken } from './developerToken'
import { WINDOW, windowBounds } from '../lib/tapeSide'

let configured = false

// Cache of original MusicKit.MediaItem objects keyed by track ID.
// MusicKit sets cloudId and other internal fields on these during the API
// response — we must reuse them for setQueue rather than constructing new ones.
const rawItemCache = new Map<string, MusicKit.MediaItem>()

// Try-it mode: who plays, and the demo tracks' queue items. Kept apart from
// rawItemCache so demo items never end up in a signed-in library snapshot.
let playerMode: 'musickit' | 'preview' = 'musickit'
const previewItems = new Map<string, PreviewItem>()

/** 'preview' routes playback to the preview player (try-it mode). */
export function setPlayerMode(mode: 'musickit' | 'preview'): void {
  playerMode = mode
}

export function isPreviewMode(): boolean {
  return playerMode === 'preview'
}

/** Makes demo tracks queueable by the preview player. */
export function registerPreviewItems(tracks: Track[]): void {
  for (const t of tracks) {
    if (!t.previewUrl) continue
    previewItems.set(t.id, {
      id: t.id,
      type: 'songs',
      previewUrl: t.previewUrl,
      attributes: {
        name: t.name,
        artistName: t.artistName,
        albumName: t.albumName,
        genreNames: t.genreNames,
        durationInMillis: t.durationInMillis,
        isrc: t.isrc,
      },
    })
  }
}

/** The queue item for a track in the current mode (undefined: not playable). */
function queueItem(id: string): MusicKit.MediaItem | undefined {
  return playerMode === 'preview' ? previewItems.get(id) : rawItemCache.get(id)
}

/** The <audio> element that is playing: FF / rewind act on it directly. */
export function getPlaybackElement(): HTMLMediaElement | null {
  return playerMode === 'preview' ? getPreviewPlayer().element : document.querySelector('audio')
}

/** Call synchronously at the start of a transport click (try-it mode unlocks its audio there). */
export function primePlayback(): void {
  if (playerMode === 'preview') getPreviewPlayer().prime()
}

/** Snapshot of the raw MediaItem cache (for the library IndexedDB snapshot). */
export function getRawItemEntries(): [string, MusicKit.MediaItem][] {
  return [...rawItemCache.entries()]
}

/** Restore raw MediaItems from a library snapshot (they carry setQueue's cloudId). */
export function restoreRawItems(entries: [string, MusicKit.MediaItem][]): void {
  for (const [id, item] of entries) rawItemCache.set(id, item)
}

export async function configureMusicKit(): Promise<void> {
  if (configured) return
  // From /api/token, or the baked token as fallback; rejects when neither is
  // usable (the caller treats that as signed out).
  const developerToken = await getDeveloperToken()

  await MusicKit.configure({
    developerToken,
    app: {
      name: 'Kassette',
      build: '1.0.0',
      // Shown large in Apple's Access Request popup; without it Apple falls
      // back to the site favicon rendered tiny. origin-relative so it works
      // on localhost, Vercel previews, and production alike.
      icon: `${window.location.origin}/apple-touch-icon.png`,
    },
  })

  configured = true
}

export async function authorize(): Promise<void> {
  const music = MusicKit.getInstance()
  await music.authorize()
}

/**
 * The "Connect with Apple Music" flow, shared by the sign-in screen and
 * try-it mode: Apple's authorization popup (centred), then a reload.
 * MusicKit's api pipeline doesn't attach the user token to library requests
 * in the session where the user just authorized, so the reload restores the
 * session via the known-good path. Drops `?try` first, so the reload opens
 * the signed-in app. Throws when authorization fails or is cancelled.
 */
export async function connectAppleMusic(): Promise<void> {
  // MusicKit opens its auth window via window.open(); we don't call it
  // ourselves, so to center that popup we temporarily wrap window.open and
  // inject centered left/top (preserving MusicKit's requested width/height).
  const originalOpen = window.open.bind(window)
  window.open = ((url?: string | URL, target?: string, features?: string) => {
    const num = (key: string, fallback: number) => {
      const m = features?.match(new RegExp(`${key}\\s*=\\s*(\\d+)`))
      return m ? parseInt(m[1], 10) : fallback
    }
    const w = num('width', 500)
    const h = num('height', 700)
    const baseLeft = window.screenLeft ?? window.screenX
    const baseTop = window.screenTop ?? window.screenY
    const vw = window.innerWidth || document.documentElement.clientWidth || screen.width
    const vh = window.innerHeight || document.documentElement.clientHeight || screen.height
    const left = Math.round(baseLeft + (vw - w) / 2)
    const top = Math.round(baseTop + (vh - h) / 2)
    const centered = `${features ? features + ',' : ''}width=${w},height=${h},left=${left},top=${top}`
    return originalOpen(url as string, target ?? '_blank', centered)
  }) as typeof window.open
  try {
    await configureMusicKit()
    await authorize()
  } finally {
    window.open = originalOpen
  }
  const url = new URL(window.location.href)
  url.searchParams.delete('try')
  window.history.replaceState(null, '', url)
  window.location.reload()
}

export async function unauthorize(): Promise<void> {
  const music = MusicKit.getInstance()
  await music.unauthorize()
}

export function isAuthorized(): boolean {
  try {
    return MusicKit.getInstance().isAuthorized
  } catch {
    return false
  }
}

/**
 * Fetches all library songs (Apple Music API returns max 100 per page).
 *
 * The first page reveals the library's true size (`meta.total`), so the
 * remaining pages are fetched IN PARALLEL with bounded concurrency — a large
 * library is dominated by round-trip latency, and the old one-page-at-a-time
 * loop took 50–150 sequential requests. Knowing the total also makes the
 * progress callback honest (the old running estimate pinned the loading bar
 * near-full for the whole fetch). Falls back to sequential `next`-based paging
 * if the API ever omits `meta.total`.
 */
const PAGE_LIMIT = 100
const PAGE_CONCURRENCY = 5

export async function fetchLibraryTracks(
  onProgress?: (loaded: number, total: number, tracksSoFar: Track[]) => void
): Promise<Track[]> {
  const music = MusicKit.getInstance()

  async function fetchPage(offset: number) {
    const request = () => music.api.music('/v1/me/library/songs', { limit: PAGE_LIMIT, offset })
    try {
      return (await request()).data
    } catch {
      // One retry after a short backoff (transient 429 / network hiccup)
      await new Promise((r) => setTimeout(r, 1000))
      return (await request()).data
    }
  }

  function toTracks(items: MusicKit.MediaItem[]): Track[] {
    return items.map((item) => {
      rawItemCache.set(item.id, item)
      return mapMediaItemToTrack(item)
    })
  }

  const firstPage = await fetchPage(0)
  const firstTracks = toTracks(firstPage.data)
  const total = firstPage.meta?.total

  if (typeof total !== 'number' || total <= 0) {
    // No meta.total — sequential next-based paging with the running estimate.
    const tracks = [...firstTracks]
    let offset = PAGE_LIMIT
    let hasMore = Boolean(firstPage.next) && firstPage.data.length === PAGE_LIMIT
    onProgress?.(tracks.length, hasMore ? tracks.length + PAGE_LIMIT : tracks.length, tracks)
    while (hasMore) {
      const page = await fetchPage(offset)
      tracks.push(...toTracks(page.data))
      hasMore = Boolean(page.next) && page.data.length === PAGE_LIMIT
      offset += PAGE_LIMIT
      onProgress?.(tracks.length, hasMore ? tracks.length + PAGE_LIMIT : tracks.length, tracks)
    }
    return tracks
  }

  onProgress?.(firstTracks.length, total, firstTracks)
  if (firstTracks.length >= total) return firstTracks

  const offsets: number[] = []
  for (let o = PAGE_LIMIT; o < total; o += PAGE_LIMIT) offsets.push(o)
  console.log(`[Kassette] Library: ${total} tracks — fetching ${offsets.length} pages, ${PAGE_CONCURRENCY} in parallel`)

  // `arrived` accumulates in completion order (fine for the loading-screen LCD
  // pool); the returned array is assembled in offset order for determinism.
  const arrived: Track[] = [...firstTracks]
  const pages: Track[][] = new Array(offsets.length)
  await mapPool(offsets, PAGE_CONCURRENCY, async (offset, i) => {
    const page = await fetchPage(offset)
    const pageTracks = toTracks(page.data)
    pages[i] = pageTracks
    arrived.push(...pageTracks)
    onProgress?.(arrived.length, total, arrived)
  })

  return [...firstTracks, ...pages.flat()]
}

function mapMediaItemToTrack(item: MusicKit.MediaItem): Track {
  const artwork = item.attributes.artwork
  const artworkUrl = artwork
    ? artwork.url.replace('{w}', '300').replace('{h}', '300')
    : undefined

  const playParams = (item.attributes as unknown as { playParams?: { catalogId?: string } }).playParams
  const catalogId: string | undefined = playParams?.catalogId

  return {
    id: item.id,
    catalogId,
    name: item.attributes.name,
    artistName: item.attributes.artistName,
    albumName: item.attributes.albumName,
    durationInMillis: item.attributes.durationInMillis,
    isrc: item.attributes.isrc,
    artworkUrl,
    genreNames: item.attributes.genreNames ?? [],
  }
}

export interface PreviewLookup {
  /** libraryTrackId → preview URL */
  urls: Map<string, string>
  /**
   * Library ids whose catalog request SUCCEEDED. Only these can be tombstoned
   * when they have no URL — a failed request (offline, 429, 5xx, expired
   * token) says nothing about the track and must stay retryable.
   */
  answered: Set<string>
}

/**
 * Fetches 30-second preview URLs from the Apple Music catalog for a batch of tracks.
 * Preview audio is unencrypted and can be decoded offline for BPM/energy/mood analysis.
 * Each 300-id request is retried once after a short backoff.
 */
export async function fetchPreviewUrls(tracks: Track[]): Promise<PreviewLookup> {
  const urls = new Map<string, string>()
  const answered = new Set<string>()
  // Try-it mode's demo tracks already carry their preview (from the chart
  // response): answer them here, so no catalog request (and no MusicKit) is
  // needed for them.
  for (const t of tracks) {
    if (t.previewUrl) { urls.set(t.id, t.previewUrl); answered.add(t.id) }
  }
  const withCatalog = tracks.filter((t) => t.catalogId && !t.previewUrl)
  if (withCatalog.length === 0) return { urls, answered }

  const music = getMusicKitInstance()
  const storefront: string = (music as unknown as { storefrontId?: string }).storefrontId ?? 'us'

  // Several library entries can point at the same catalog song.
  const catalogToLibrary = new Map<string, string[]>()
  for (const t of withCatalog) {
    const ids = catalogToLibrary.get(t.catalogId!)
    if (ids) ids.push(t.id)
    else catalogToLibrary.set(t.catalogId!, [t.id])
  }

  const CHUNK = 300
  for (let i = 0; i < withCatalog.length; i += CHUNK) {
    const chunk = withCatalog.slice(i, i + CHUNK)
    const ids = chunk.map((t) => t.catalogId!).join(',')
    const request = () => music.api.music(`/v1/catalog/${storefront}/songs`, { ids })
    let res: Awaited<ReturnType<typeof request>>
    try {
      res = await request()
    } catch {
      try {
        await new Promise((r) => setTimeout(r, 1000))
        res = await request()
      } catch {
        continue // unanswered: these tracks stay retryable, never tombstoned
      }
    }
    for (const t of chunk) answered.add(t.id)
    for (const song of (res.data.data ?? []) as { id: string; attributes: { previews?: { url: string }[] } }[]) {
      const url = song.attributes.previews?.[0]?.url
      if (!url) continue
      for (const libraryId of catalogToLibrary.get(song.id) ?? []) urls.set(libraryId, url)
    }
  }
  return { urls, answered }
}

/**
 * Why a track has no preview URL after a lookup, or null when the lookup
 * didn't answer for it (retry later; do NOT tombstone).
 */
export function noPreviewReason(track: Track, lookup: PreviewLookup): UnanalyzableReason | null {
  if (!track.catalogId) return 'no-catalog'
  return lookup.answered.has(track.id) ? 'no-preview' : null
}

export function buildCassettes(tracks: Track[]): Cassette[] {
  // One tape per track (services/genreTable.ts), not every tape whose keyword
  // its genre name contains.
  const byTape = new Map<Genre, Track[]>()
  let none = 0
  for (const t of tracks) {
    const tape = tapeForTrack(t)
    if (!tape) { none++; continue }
    const list = byTape.get(tape)
    if (list) list.push(t)
    else byTape.set(tape, [t])
  }
  if (import.meta.env.DEV && none > 0) {
    const names = new Set(tracks.filter((t) => !tapeForTrack(t)).flatMap((t) => t.genreNames))
    console.log(`[Kassette] ${none} tracks on no tape; their genres: ${[...names].join(', ')}`)
  }

  const cassettes: Cassette[] = []
  for (const genre of GENRES) {
    const matched = byTape.get(genre)
    if (matched) cassettes.push({ id: genre, genre, tracks: matched, color: GENRE_COLORS[genre] })
  }
  return cassettes
}

/** Uniform Fisher-Yates shuffle (returns a new array). */
export function shuffleTracks(tracks: Track[]): Track[] {
  const shuffled = [...tracks]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  return shuffled
}

/**
 * Shuffles the WHOLE cassette into the insert-time queue (no 100-track cap any
 * more: filters reach every track of the tape) and pre-loads MusicKit with the
 * first window of it. MusicKit only ever holds one 20-track window — Play
 * re-issues it from our queue via playQueueFrom.
 */
export async function loadCassetteQueue(cassette: Cassette, startIndex = 0): Promise<Track[]> {
  const music = getMusicKitInstance()

  const shuffled = shuffleTracks(cassette.tracks)

  // Use original MediaItems from cache — they carry cloudId set by MusicKit's API
  const items = shuffled
    .slice(startIndex, startIndex + WINDOW)
    .map((t) => queueItem(t.id))
    .filter((item): item is MusicKit.MediaItem => item !== undefined)

  await music.setQueue({ items })

  return shuffled
}

export function getMusicKitInstance(): MusicKit.MusicKitInstance {
  return playerMode === 'preview' ? getPreviewPlayer() : MusicKit.getInstance()
}

/** Slider targets, 0–100 within the inserted tape; null = Any (that slider doesn't filter). */
export interface FilterTargets {
  tempo: number | null
  energy: number | null
  mood: number | null
}

export function hasFilters(t: FilterTargets): boolean {
  return t.tempo !== null || t.energy !== null || t.mood !== null
}

// RhythmExtractor2013 confidence below 1.5 (of 5.32) is "low" per Essentia's
// docs; rescaled to 0–1 that's 0.28. Below it, the Pace penalty ramps up to
// LOW_CONFIDENCE_PENALTY percentile points at confidence 0.
const LOW_CONFIDENCE = 1.5 / 5.32
const LOW_CONFIDENCE_PENALTY = 20

/** Extra Pace distance for a low-confidence BPM; 0 for confident or confidence-less (degara) records. */
export function lowConfidencePenalty(conf: number | undefined): number {
  if (conf === undefined || conf >= LOW_CONFIDENCE) return 0
  return LOW_CONFIDENCE_PENALTY * (1 - conf / LOW_CONFIDENCE)
}

/**
 * Extra Pace distance for a BPM that can't be trusted: the full penalty for a
 * free-tempo track (no steady beat — see isFreeTempo), the ramp for a legacy
 * low-confidence one, 0 otherwise. Never a good match for any Pace target.
 */
export function pacePenalty(f: import('../services/featureCache').TrackFeatures): number {
  return isFreeTempo(f) ? LOW_CONFIDENCE_PENALTY : lowConfidencePenalty(f.bpmConfidence)
}

// Match band: a track "matches" when it is within ±MATCH_BAND of EVERY set
// target (per slider, on the tape's 0–100 scale). If fewer than
// MIN_BAND_TRACKS candidates match, the band widens in BAND_STEP steps up to
// MAX_BAND, so a sparse tape still yields a playable set.
export const MATCH_BAND = 20
const MIN_BAND_TRACKS = 15
const BAND_STEP = 5
const MAX_BAND = 50

// How far ahead artist spacing may pull a track forward to break up a run.
const ARTIST_SPACING_WINDOW = 12

const artistKey = (t: Track) => t.artistName.trim().toLowerCase()

/**
 * Reorders `list` so no two consecutive tracks share an artist where that can
 * be fixed by pulling a different-artist track forward from the next
 * ARTIST_SPACING_WINDOW positions (order otherwise preserved). `prev` is the
 * artist just before the list.
 */
export function spaceArtists(list: Track[], prev: string | null = null): Track[] {
  const out = [...list]
  let last = prev
  for (let i = 0; i < out.length; i++) {
    if (last !== null && artistKey(out[i]) === last) {
      const end = Math.min(out.length, i + 1 + ARTIST_SPACING_WINDOW)
      for (let j = i + 1; j < end; j++) {
        if (artistKey(out[j]) !== last) {
          const [t] = out.splice(j, 1)
          out.splice(i, 0, t)
          break
        }
      }
    }
    last = artistKey(out[i])
  }
  return out
}

export interface FilterOrder {
  tracks: Track[]
  /** The match band actually used (± per set slider); 0 when no target is set. */
  band: number
}

/**
 * Orders tracks for the slider TARGETS (0–100 within the inserted tape; null
 * = Any, no preference):
 *
 * 1. The MATCH BAND — tracks within ±band of every set target — in the order
 *    they come in (the pool's per-insert shuffle, so the order is mixtape-like
 *    and stable while a slider is dragged), never the same artist twice in a
 *    row where avoidable.
 * 2. Then the rest, closest first: a track's distance is the summed
 *    |target − track percentile| over the set sliders. Before, the whole tape
 *    was closest-first, so it played as a gradient (90, 88, 86…) that drifted
 *    toward the OPPOSITE of the target once the matches ran out.
 *    Tracks without features (not analyzed yet, or no preview) are never in
 *    the band; they sit among the rest at their EXPECTED distance — the
 *    average distance of a random track, (t² + (100 − t)²) / 200 per set
 *    slider — so a known poor match never outranks a track that simply hasn't
 *    been analyzed yet (they used to go last, behind every analyzed track).
 *
 * A track whose BPM can't be trusted gets a Pace penalty (pacePenalty): a
 * free-tempo track (no steady beat in its preview) or a (legacy, multifeature)
 * BPM confidence in Essentia's "low" band, so rubato/ambient detections never
 * count as a match for ANY Pace target.
 *
 * With no targets set the pool order is preserved verbatim.
 */
export function orderByFilters(
  tracks: Track[],
  featuresMap: Map<string, import('../services/featureCache').TrackFeatures>,
  targets: FilterTargets,
  normalizer?: import('../services/featureNormalize').FeatureNormalizer,
): FilterOrder {
  if (!hasFilters(targets)) return { tracks: [...tracks], band: 0 }
  const { tempo, energy, mood } = targets
  const norm = normalizer ?? getNormalizer(featuresMap)

  // Per analyzed track: summed distance, and the WORST single-slider distance
  // (band membership needs every set slider within the band).
  const analyzed: { t: Track; d: number; worst: number; i: number }[] = []
  const unknown: { t: Track; d: number; i: number }[] = []
  const expected = expectedDistance(targets)
  tracks.forEach((t, i) => {
    const f = featuresMap.get(t.id)
    if (!f || f.unanalyzable) { unknown.push({ t, d: expected, i }); return }
    const n = norm.normalize(f)
    let d = 0
    let worst = 0
    const add = (x: number) => { d += x; worst = Math.max(worst, x) }
    if (tempo !== null) add(Math.abs(tempo - n.pace) + pacePenalty(f))
    if (energy !== null) add(Math.abs(energy - n.energy))
    if (mood !== null) add(Math.abs(mood - n.mood))
    analyzed.push({ t, d, worst, i })
  })

  let band = MATCH_BAND
  while (band < MAX_BAND && analyzed.filter((a) => a.worst <= band).length < MIN_BAND_TRACKS) band += BAND_STEP

  const inBand = analyzed.filter((a) => a.worst <= band).map((a) => a.t) // pool order
  const rest = [...analyzed.filter((a) => a.worst > band), ...unknown].sort((a, b) => a.d - b.d || a.i - b.i).map((a) => a.t)

  const bandPart = spaceArtists(inBand)
  const restPart = spaceArtists(rest, bandPart.length ? artistKey(bandPart[bandPart.length - 1]) : null)
  return { tracks: [...bandPart, ...restPart], band }
}

/**
 * Expected summed distance of a track whose values are unknown — a uniform
 * random position: E|t − U| = (t² + (100 − t)²) / 200 per set slider.
 */
export function expectedDistance(targets: FilterTargets): number {
  let e = 0
  for (const t of [targets.tempo, targets.energy, targets.mood]) if (t !== null) e += (t * t + (100 - t) * (100 - t)) / 200
  return e
}

/** orderByFilters' track order only. */
export function sortTracksByFilters(
  tracks: Track[],
  featuresMap: Map<string, import('../services/featureCache').TrackFeatures>,
  targets: FilterTargets,
  normalizer?: import('../services/featureNormalize').FeatureNormalizer,
): Track[] {
  return orderByFilters(tracks, featuresMap, targets, normalizer).tracks
}

export interface QueueRebuildInput {
  queuedTracks: Track[]
  currentTrackIndex: number
  /** Ids that have actually started playing since the tape was inserted. */
  playedIds: ReadonlySet<string>
  playbackState: PlaybackState
  /** Candidate pool (baseQueue for "All", the shuffled full tape for subgenres). */
  pool: Track[]
  /** Selected subgenres; empty = All. */
  subgenres: string[]
  /** Orders the upcoming candidates (the slider sort). */
  sort: (candidates: Track[]) => Track[]
  /** Keep NOW even before the first Play (live re-sorts as analyses arrive). */
  keepNow?: boolean
}

/**
 * Rebuilds the queue after a filter change (slider or subgenre).
 *
 * Before anything has played (stopped AND no track started since insert) the
 * WHOLE queue is rebuilt, so NOW follows the filters. Otherwise the queue keeps
 * the listening history — the tracks before the current one that were actually
 * heard, plus the current track — and only the upcoming list is re-sorted, with
 * every heard track excluded. "Stopped" alone isn't enough: STOP mid-tape (and
 * the brief stop at each 20-track window end) used to restart the tape from
 * scratch and bring heard tracks back.
 *
 * Tracks that sat before the current index without being heard (skipped over
 * by a re-sync jump) go back into the candidates.
 */
export function rebuildQueue(input: QueueRebuildInput): { queue: Track[]; currentTrackIndex: number; rebuiltNow: boolean } {
  const { queuedTracks, currentTrackIndex, playedIds, playbackState, pool, subgenres, sort, keepNow } = input
  const rebuiltNow = !keepNow && playbackState === 'stopped' && playedIds.size === 0
  const current = rebuiltNow ? undefined : queuedTracks[currentTrackIndex]
  const history = rebuiltNow
    ? []
    : queuedTracks.slice(0, currentTrackIndex + 1).filter((t) => playedIds.has(t.id) || t.id === current?.id)
  const exclude = new Set<string>(playedIds)
  for (const t of history) exclude.add(t.id)
  let candidates = pool.filter((t) => !exclude.has(t.id))
  if (subgenres.length > 0) candidates = candidates.filter((t) => t.genreNames.some((g) => subgenres.includes(g)))
  return {
    queue: [...history, ...sort(candidates)],
    currentTrackIndex: Math.max(0, history.length - 1),
    rebuiltNow,
  }
}

/**
 * The ids playQueueFrom(tracks, startIndex, sideEnd) would load (tracks without
 * a cached MediaItem are skipped). MusicKit is only ever handed WINDOW (20)
 * tracks at a time, and never past the side's last song (`sideEnd`).
 */
export function queueWindowIds(tracks: Track[], startIndex: number, sideEnd: number = Infinity): string[] {
  return tracks.slice(...windowBounds(startIndex, sideEnd)).filter((t) => queueItem(t.id) !== undefined).map((t) => t.id)
}

/**
 * True when MusicKit's remaining window (`actualIds`, from the now-playing item
 * on) plays in the order our queue intends (`expectedIds`, from the intended
 * track on). A shorter window that matches is in sync — the window-end
 * 'completed' handler continues from our queue.
 */
export function windowInSync(actualIds: string[], expectedIds: string[]): boolean {
  return actualIds.length > 0 && actualIds.every((id, i) => id === expectedIds[i])
}

/**
 * Loads a window of sorted tracks into MusicKit starting at startIndex,
 * then stops and plays. This keeps MusicKit's queue in sync with our sorted
 * queuedTracks so auto-advance and the next button both follow the right order.
 *
 * Returns false when there was nothing to play (empty/stale window) so callers
 * can unlatch any pending-play UI state.
 */
export async function playQueueFrom(tracks: Track[], startIndex: number, sideEnd: number = Infinity): Promise<boolean> {
  // Any window re-issue synchronizes MusicKit with the current queue — pending
  // mid-play re-sort staleness (queueDirty) is moot from here on.
  usePlayerStore.getState().setQueueDirty(false)
  const music = getMusicKitInstance()
  // Clipped at the side's last song, so MusicKit's own auto-advance stops
  // there: its 'completed' then means the side is over (CassettePlayer).
  const items = tracks
    .slice(...windowBounds(startIndex, sideEnd))
    .map((t) => queueItem(t.id))
    .filter((item): item is MusicKit.MediaItem => item !== undefined)
  if (items.length === 0) return false
  await music.setQueue({ items })
  // setQueue already resets playback state — calling stop() before play() confuses MusicKit
  await music.play()
  return true
}

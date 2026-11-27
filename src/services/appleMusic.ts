import { GENRES, GENRE_KEYWORDS, GENRE_COLORS } from '../types/music'
import type { Genre, Cassette, Track, PlaybackState } from '../types/music'
import { getNormalizer, isFreeTempo } from './featureNormalize'
import type { UnanalyzableReason } from './featureCache'
import { mapPool } from '../lib/mapPool'
import { usePlayerStore } from '../store/playerStore'

const DEVELOPER_TOKEN = import.meta.env.VITE_APPLE_MUSIC_DEVELOPER_TOKEN ?? ''

let configured = false

// Cache of original MusicKit.MediaItem objects keyed by track ID.
// MusicKit sets cloudId and other internal fields on these during the API
// response — we must reuse them for setQueue rather than constructing new ones.
const rawItemCache = new Map<string, MusicKit.MediaItem>()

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
  if (!DEVELOPER_TOKEN) {
    throw new Error('Missing VITE_APPLE_MUSIC_DEVELOPER_TOKEN in .env.local')
  }

  await MusicKit.configure({
    developerToken: DEVELOPER_TOKEN,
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
  const withCatalog = tracks.filter((t) => t.catalogId)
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

function matchesGenre(lowerGenres: string[], genre: Genre): boolean {
  const keywords = GENRE_KEYWORDS[genre]
  return keywords.some((kw) => lowerGenres.some((tg) => tg.includes(kw)))
}

export function buildCassettes(tracks: Track[]): Cassette[] {
  const lowered = tracks.map((t) => ({ track: t, lower: t.genreNames.map((g) => g.toLowerCase()) }))
  const cassettes: Cassette[] = []

  for (const genre of GENRES) {
    const matched = lowered.filter((x) => matchesGenre(x.lower, genre)).map((x) => x.track)
    if (matched.length > 0) {
      cassettes.push({
        id: genre,
        genre,
        tracks: matched,
        color: GENRE_COLORS[genre],
      })
    }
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
  const music = MusicKit.getInstance()

  const shuffled = shuffleTracks(cassette.tracks)

  // Use original MediaItems from cache — they carry cloudId set by MusicKit's API
  const items = shuffled
    .slice(startIndex, startIndex + WINDOW)
    .map((t) => rawItemCache.get(t.id))
    .filter((item): item is MusicKit.MediaItem => item !== undefined)

  await music.setQueue({ items })

  return shuffled
}

export function getMusicKitInstance(): MusicKit.MusicKitInstance {
  return MusicKit.getInstance()
}

export interface TouchedFilters {
  tempo: boolean
  energy: boolean
  mood: boolean
}

/**
 * Sorts tracks so the ones closest to the slider TARGETS come first.
 *
 * Each slider (0–100) is a target percentile within the analyzed library, but
 * it only participates once the user has actually moved it (`touched`) — an
 * untouched slider expresses no preference. A track's score is the summed
 * distance |target − track percentile| over the touched dimensions; lower =
 * earlier in the queue. This makes every slider position meaningful (Pace 70
 * prefers mid-fast tracks over the very fastest), unlike the old directional-
 * weight scheme where 55 and 100 produced the same order.
 *
 * A track whose BPM can't be trusted gets a Pace penalty (pacePenalty): a
 * free-tempo track (no steady beat in its preview) or a (legacy, multifeature)
 * BPM confidence in Essentia's "low" band. Rubato/ambient detections then
 * never rank as a good match for ANY Pace target. This replaced a shrink toward 50, which made
 * shaky tracks look ideal for mid targets and kept confident multifeature
 * tracks from ever reaching the extremes (degara records, with no confidence,
 * then filled 98% of the top 20 at Pace 100). Records without a confidence
 * (degara) and normal-confidence ones are scored as-is. Display (LCD BPM,
 * slider snap) is unaffected.
 *
 * With no touched sliders the pool order is preserved verbatim; otherwise
 * unanalyzed tracks go to the end in their original (shuffled) order.
 */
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

export function sortTracksByFilters(
  tracks: Track[],
  featuresMap: Map<string, import('../services/featureCache').TrackFeatures>,
  tempo: number,
  energy: number,
  mood: number,
  normalizer?: import('../services/featureNormalize').FeatureNormalizer,
  touched: TouchedFilters = { tempo: true, energy: true, mood: true }
): Track[] {
  if (!touched.tempo && !touched.energy && !touched.mood) return [...tracks]

  const analyzed: Track[] = []
  const unanalyzed: Track[] = []
  for (const t of tracks) {
    const f = featuresMap.get(t.id)
    if (f && !f.unanalyzable) analyzed.push(t)
    else unanalyzed.push(t)
  }

  // Precompute each analyzed track's target-distance score once (the
  // comparator stays O(1) per pair).
  const norm = normalizer ?? getNormalizer(featuresMap)
  const score = new Map<string, number>()
  for (const t of analyzed) {
    const f = featuresMap.get(t.id)!
    const n = norm.normalize(f)
    let d = 0
    if (touched.tempo) d += Math.abs(tempo - n.pace) + pacePenalty(f)
    if (touched.energy) d += Math.abs(energy - n.energy)
    if (touched.mood) d += Math.abs(mood - n.mood)
    score.set(t.id, d)
  }

  analyzed.sort((a, b) => score.get(a.id)! - score.get(b.id)!)

  return [...analyzed, ...unanalyzed]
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
  const { queuedTracks, currentTrackIndex, playedIds, playbackState, pool, subgenres, sort } = input
  const rebuiltNow = playbackState === 'stopped' && playedIds.size === 0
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

// MusicKit is only ever handed this many tracks at a time.
const WINDOW = 20

/** The ids playQueueFrom(tracks, startIndex) would load (tracks without a cached MediaItem are skipped). */
export function queueWindowIds(tracks: Track[], startIndex: number): string[] {
  return tracks.slice(startIndex, startIndex + WINDOW).filter((t) => rawItemCache.has(t.id)).map((t) => t.id)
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
export async function playQueueFrom(tracks: Track[], startIndex: number): Promise<boolean> {
  // Any window re-issue synchronizes MusicKit with the current queue — pending
  // mid-play re-sort staleness (queueDirty) is moot from here on.
  usePlayerStore.getState().setQueueDirty(false)
  const music = getMusicKitInstance()
  const items = tracks
    .slice(startIndex, startIndex + WINDOW)
    .map((t) => rawItemCache.get(t.id))
    .filter((item): item is MusicKit.MediaItem => item !== undefined)
  if (items.length === 0) return false
  await music.setQueue({ items })
  // setQueue already resets playback state — calling stop() before play() confuses MusicKit
  await music.play()
  return true
}

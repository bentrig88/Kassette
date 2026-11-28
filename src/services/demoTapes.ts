import { GENRES, GENRE_COLORS } from '../types/music'
import type { Cassette, Genre, Track } from '../types/music'
import { getDeveloperToken } from './developerToken'

/**
 * Try-it mode's tapes: Apple's current top-songs chart for each genre,
 * fetched with the developer token alone (no sign-in, no MusicKit script).
 * Each song carries its 30 s preview URL, so analysis needs no lookup.
 */

/** A signed-out visitor has no storefront; everyone gets the US charts. */
const STOREFRONT = 'us'

/** Apple chart genre per tape (ids from GET /v1/catalog/us/genres, 2026-11-28). */
export const CHART_GENRE_IDS: Record<Genre, string> = {
  'Rock': '21',
  'Hip-Hop': '18',       // Hip-Hop/Rap
  'Electronic': '7',
  'Reggae': '24',
  'Classical': '5',
  'Folk': '10',          // Singer/Songwriter: Apple has no top-level Folk chart
  'Jazz': '11',
  'Pop': '14',
}

export const GET_APPLE_MUSIC_URL = 'https://www.apple.com/apple-music/'

/** Every demo track is a preview: everything that shows or sums durations matches what plays. */
export const PREVIEW_MS = 30_000

/** Past this the demo counts as unavailable (error card with Retry). */
export const DEMO_TIMEOUT_MS = 10_000

const TRACKS_PER_TAPE = 50

/** The slice of a catalog song the demo uses. */
export interface CatalogSong {
  id: string
  attributes: {
    name: string
    artistName: string
    albumName: string
    genreNames?: string[]
    isrc?: string
    artwork?: { url: string }
    previews?: { url: string }[]
  }
}

interface ChartResponse {
  results?: { songs?: { data?: CatalogSong[] }[] }
}

/** A chart song as a demo track, or null when it has no preview to play. */
export function chartSongToTrack(song: CatalogSong): Track | null {
  const a = song.attributes
  const previewUrl = a.previews?.[0]?.url
  if (!previewUrl) return null
  return {
    id: song.id,
    catalogId: song.id,
    name: a.name,
    artistName: a.artistName,
    albumName: a.albumName,
    durationInMillis: PREVIEW_MS,
    isrc: a.isrc,
    artworkUrl: a.artwork?.url,
    // "Music" is Apple's catch-all; it would only clutter the subgenre picker.
    genreNames: (a.genreNames ?? []).filter((g) => g !== 'Music'),
    previewUrl,
  }
}

/** DEV only: `?demo-fail=all` or `?demo-fail=Pop,Jazz` makes those charts fail. */
function devFailing(genre: Genre): boolean {
  if (!import.meta.env.DEV) return false
  const v = new URLSearchParams(window.location.search).get('demo-fail')
  if (!v) return false
  return v === 'all' || v.split(',').includes(genre)
}

async function fetchChart(genre: Genre, token: string, signal: AbortSignal): Promise<Track[]> {
  if (devFailing(genre)) throw new Error(`demo-fail ${genre}`)
  const url = `https://api.music.apple.com/v1/catalog/${STOREFRONT}/charts`
    + `?types=songs&genre=${CHART_GENRE_IDS[genre]}&limit=${TRACKS_PER_TAPE}`
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal })
  if (!res.ok) throw new Error(`chart ${genre}: HTTP ${res.status}`)
  const body = (await res.json()) as ChartResponse
  const songs = body.results?.songs?.[0]?.data ?? []
  return songs.map(chartSongToTrack).filter((t): t is Track => t !== null)
}

/**
 * The 8 demo tapes (in GENRES order). A genre whose chart fails or comes back
 * empty is left out; throws `demo-unavailable` when no tape could be filled
 * or the charts take longer than DEMO_TIMEOUT_MS.
 */
export async function fetchDemoTapes(): Promise<{ cassettes: Cassette[]; tracks: Track[] }> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), DEMO_TIMEOUT_MS)
  try {
    const token = await getDeveloperToken()
    const results = await Promise.allSettled(GENRES.map((g) => fetchChart(g, token, controller.signal)))
    const cassettes: Cassette[] = []
    const byId = new Map<string, Track>()
    results.forEach((r, i) => {
      if (r.status !== 'fulfilled' || r.value.length === 0) return
      const genre = GENRES[i]
      cassettes.push({ id: genre, genre, tracks: r.value, color: GENRE_COLORS[genre] })
      for (const t of r.value) if (!byId.has(t.id)) byId.set(t.id, t)
    })
    if (cassettes.length === 0) throw new Error('demo-unavailable')
    return { cassettes, tracks: [...byId.values()] }
  } catch (err) {
    if (err instanceof Error && err.message === 'demo-unavailable') throw err
    throw new Error('demo-unavailable', { cause: err })
  } finally {
    window.clearTimeout(timer)
  }
}

import { useEffect } from 'react'
import { GENRES, GENRE_COLORS } from '../types/music'
import type { Cassette, Track } from '../types/music'
import { useMusicStore } from '../store/musicStore'
import { SceneBackground } from '../components/SceneBackground'
import { CassetteCarousel } from '../components/CassetteCarousel'
import { CassettePlayer } from '../components/CassettePlayer'
import { PlaylistController } from '../components/PlaylistController'
import { VhsOverlay } from '../components/VhsOverlay'
import { useVhsParams } from '../hooks/useVhsParams'

/**
 * DEV ONLY — `http://localhost:5173/?player-preview`
 *
 * The tape-selection carousel + player with sample cassettes for all 8 genres,
 * no sign-in. Apple Music is replaced by a do-nothing stub (setQueue / play /
 * events resolve instantly), so inserting / ejecting / transport buttons run
 * their UI paths without playing audio. main.tsx only imports this behind
 * `import.meta.env.DEV`.
 */
const SAMPLE_TRACKS = 30

function sampleCassettes(): Cassette[] {
  return GENRES.map((genre) => {
    const tracks: Track[] = Array.from({ length: SAMPLE_TRACKS }, (_, i) => ({
      id: `pv-${genre}-${i}`,
      name: `${genre} Sample ${i + 1}`,
      artistName: `The ${genre} Preview Band`,
      albumName: 'Preview',
      durationInMillis: 180_000 + i * 1000,
      genreNames: [genre],
    }))
    return { id: `pv-${genre}`, genre, tracks, color: GENRE_COLORS[genre] }
  })
}

/** Point MusicKit.getInstance() at a stub (re-applied if the CDN script loads later). */
function installMusicKitStub() {
  const listeners = new Map<string, Set<(...a: unknown[]) => void>>()
  const stub = {
    isAuthorized: true,
    volume: 1,
    currentPlaybackTime: 0,
    currentPlaybackDuration: 0,
    playbackState: 0,
    nowPlayingItem: null,
    queue: { position: 0, items: [], length: 0, isEmpty: true },
    authorize: async () => '',
    unauthorize: async () => {},
    play: async () => {},
    pause: () => {},
    stop: () => {},
    seekToTime: async () => {},
    setQueue: async () => stub.queue,
    changeToMediaAtIndex: async () => {},
    skipToNextItem: async () => {},
    skipToPreviousItem: async () => {},
    addEventListener: (e: string, f: (...a: unknown[]) => void) => {
      if (!listeners.has(e)) listeners.set(e, new Set())
      listeners.get(e)!.add(f)
    },
    removeEventListener: (e: string, f: (...a: unknown[]) => void) => { listeners.get(e)?.delete(f) },
    api: { music: async () => ({ data: { data: [] } }) },
  }
  const w = window as unknown as { MusicKit?: Record<string, unknown> }
  const patch = () => {
    const mk = (w.MusicKit ??= {})
    if (mk.getInstance === stubGet) return
    mk.PlaybackStates ??= { none: 0, loading: 1, playing: 2, paused: 3, stopped: 4, ended: 5, seeking: 6, waiting: 8, stalled: 9, completed: 10 }
    mk.getInstance = stubGet
  }
  const stubGet = () => stub
  patch()
  const id = window.setInterval(patch, 250)
  window.setTimeout(() => window.clearInterval(id), 10_000)
}

// One-time setup when this (dev-only) module loads, before the first render.
installMusicKitStub()
{
  const cassettes = sampleCassettes()
  const store = useMusicStore.getState()
  store.setAllTracks(cassettes.flatMap((c) => c.tracks))
  store.setCassettes(cassettes)
  store.setSelectedIndex(0)
}

export function PlayerPreview() {
  useVhsParams() // writes the VHS CSS vars the overlay reads

  // Same --player-scale rule as App.
  useEffect(() => {
    const update = () => document.documentElement.style.setProperty('--player-scale', String((window.innerHeight * 0.5) / 530))
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  return (
    <>
      <SceneBackground />
      <div className="app">
        <div className="app-main">
          <CassetteCarousel />
          <div className="player-filter-wrapper">
            <div className="player-scale-container">
              <div className="np-player-wrapper">
                <CassettePlayer />
              </div>
            </div>
            <PlaylistController />
          </div>
        </div>
      </div>
      <VhsOverlay animate={false} />
    </>
  )
}

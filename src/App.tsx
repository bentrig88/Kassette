import { useCallback, useEffect, useState } from 'react'
import type { Track } from './types/music'
import { useMusicStore } from './store/musicStore'
import { usePlayerStore } from './store/playerStore'
import {
  configureMusicKit,
  isAuthorized,
  fetchLibraryTracks,
  buildCassettes,
  getMusicKitInstance,
  getRawItemEntries,
  restoreRawItems,
  setPlayerMode,
  isPreviewMode,
  registerPreviewItems,
  connectAppleMusic,
} from './services/appleMusic'
import { getPreviewPlayer } from './services/previewPlayer'
import { isPhone } from './lib/device'
import { fetchDemoTapes, GET_APPLE_MUSIC_URL } from './services/demoTapes'
import { loadLibrarySnapshot, saveLibrarySnapshot, clearLibrarySnapshot } from './services/libraryCache'
import { backgroundForGenre } from './assets/background/genreBackgrounds'
import { loadSessionFeatures } from './services/featureCache'
import { useBackgroundAnalysis } from './hooks/useBackgroundAnalysis'
import { AuthScreen } from './components/AuthScreen'
import { AuthIntro } from './components/AuthIntro'
import { CassetteCarousel } from './components/CassetteCarousel'
import { CassettePlayer } from './components/CassettePlayer'
import { PlaylistController } from './components/PlaylistController'
import { SceneBackground } from './components/SceneBackground'
import { LoadingScreen } from './components/LoadingScreen'
import { VhsOverlay } from './components/VhsOverlay'
import { TryCard } from './components/TryCard'
import { AppleLogo } from './components/AppleLogo'
import { VhsDebug } from './components/VhsDebug'
import { useVhsParams } from './hooks/useVhsParams'
import './index.css'

function usePlayerScale() {
  useEffect(() => {
    function update() {
      const scale = (window.innerHeight * 0.5) / 530
      document.documentElement.style.setProperty('--player-scale', String(scale))
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
}

/** `?try` in the URL: open straight into try-it mode (and stay there on reload). */
function hasTryParam(): boolean {
  return new URLSearchParams(window.location.search).has('try')
}

function setTryParam(on: boolean): void {
  const url = new URL(window.location.href)
  if (on) url.searchParams.set('try', '')
  else url.searchParams.delete('try')
  // `?try=` reads better as `?try`.
  window.history.replaceState(null, '', url.toString().replace(/([?&])try=(?=&|$)/, '$1try'))
}

export default function App() {
  usePlayerScale()
  const isAuthenticated = useMusicStore((s) => s.isAuthenticated)
  const isLoading = useMusicStore((s) => s.isLoading)
  const loadingProgress = useMusicStore((s) => s.loadingProgress)
  const error = useMusicStore((s) => s.error)
  const setAuthenticated = useMusicStore((s) => s.setAuthenticated)
  const setLoading = useMusicStore((s) => s.setLoading)
  const setLoadingProgress = useMusicStore((s) => s.setLoadingProgress)
  const setCassettes = useMusicStore((s) => s.setCassettes)
  const setAllTracks = useMusicStore((s) => s.setAllTracks)
  const allTracks = useMusicStore((s) => s.allTracks)
  const setError = useMusicStore((s) => s.setError)
  const cassettes = useMusicStore((s) => s.cassettes)
  const tryMode = useMusicStore((s) => s.tryMode)
  const setTryMode = useMusicStore((s) => s.setTryMode)
  const { vals: vhsVals, set: setVhs } = useVhsParams()
  // A `?try` link skips the intro loader: the visitor came for the demo.
  const [introDone, setIntroDone] = useState(hasTryParam)
  const [demoError, setDemoError] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [connectError, setConnectError] = useState(false)
  const [phoneCard, setPhoneCard] = useState(false)
  const [linkCopied, setLinkCopied] = useState(false)
  const [loadingComplete, setLoadingComplete] = useState(false)
  const [tracksSoFar, setTracksSoFar] = useState<Track[]>([])

  useBackgroundAnalysis(allTracks)
  const bulkAddFeatures = usePlayerStore((s) => s.bulkAddFeatures)
  const tapeEnded = usePlayerStore((s) => s.tapeEnded)
  const setTapeEnded = usePlayerStore((s) => s.setTapeEnded)

  // Try-it mode: demo tapes from Apple's genre charts, played as 30 s
  // previews by the preview player (no account, no MusicKit at runtime).
  const startTryMode = useCallback(async () => {
    // No phone layout yet: phones get a "bigger screen" card instead.
    if (isPhone()) { setPhoneCard(true); return }
    const signedIn = useMusicStore.getState().isAuthenticated
    // Start from an empty deck: a tape left inserted belongs to the other player.
    usePlayerStore.getState().ejectCassette()
    useMusicStore.getState().setSelectedIndex(0)
    setPlayerMode('preview')
    setTryMode(true)
    setDemoError(false)
    setError(null)
    setLoadingComplete(false)
    setLoading(true)
    setLoadingProgress(0)
    if (!signedIn) setTryParam(true)
    try {
      const { cassettes, tracks } = await fetchDemoTapes()
      registerPreviewItems(tracks)
      setCassettes(cassettes)
      setAllTracks(tracks)
      setTracksSoFar(tracks)
      setLoadingProgress(100)
    } catch {
      setDemoError(true)
    } finally {
      setLoading(false)
    }
  }, [setTryMode, setError, setLoading, setLoadingProgress, setCassettes, setAllTracks])

  const handleConnect = async () => {
    setConnecting(true)
    setConnectError(false)
    try {
      await connectAppleMusic() // reloads on success
    } catch {
      setConnectError(true)
      setConnecting(false)
    }
  }

  // On mount: try to restore existing MusicKit session + load cached audio features
  useEffect(() => {
    async function tryRestore() {
      try {
        await configureMusicKit()
        if (isAuthorized()) {
          // Sign-in wins over `?try`: a connected visitor gets their own library.
          setAuthenticated(true)
          if (hasTryParam()) setTryParam(false)
          return
        }
      } catch {
        // No token configured, or MusicKit's script didn't load — signed out.
      }
      if (hasTryParam()) startTryMode()
    }
    tryRestore()

    // Stale tombstones (no reason = written by the old rule, which tombstoned
    // whole chunks on a failed catalog request; or older than the TTL) are
    // deleted here so both analysis passes retry them.
    loadSessionFeatures().then(({ features, retried }) => {
      if (features.length > 0) {
        bulkAddFeatures(features)
        console.log(`[Kassette] Loaded ${features.length} cached track features from IndexedDB`)
      }
      if (retried > 0) console.log(`[Kassette] Retrying ${retried} stale "no preview" tombstones`)
    }).catch(() => {/* IndexedDB not available */})
  }, [setAuthenticated, bulkAddFeatures, startTryMode])

  // When authenticated, load library
  useEffect(() => {
    if (!isAuthenticated) return

    // Compare by ordered ids — Apple returns a stable library order, so any
    // add/remove/reorder shows up as a mismatch.
    function sameLibrary(a: Track[], b: Track[]): boolean {
      return a.length === b.length && a.every((t, i) => t.id === b[i].id)
    }

    async function loadLibrary() {
      setLoading(true)
      setLoadingProgress(0)
      setError(null)

      // DEV ONLY: `?force-empty` / `?force-library-error` show the screens a
      // brand-new (empty) or subscription-less account would get.
      if (import.meta.env.DEV) {
        const dev = new URLSearchParams(window.location.search)
        if (dev.has('force-empty') || dev.has('force-library-error')) {
          if (dev.has('force-library-error')) setError('Forced library error (dev)')
          else { setCassettes([]); setAllTracks([]); setLoadingProgress(100) }
          setLoading(false)
          return
        }
      }

      // Cache-first: render cassettes instantly from the IndexedDB snapshot,
      // then revalidate against the API in the background. The snapshot also
      // restores the raw MediaItems (cloudId) so playback works from cache.
      const cached = await loadLibrarySnapshot()
      if (cached && cached.tracks.length > 0) {
        restoreRawItems(cached.rawItems)
        setCassettes(buildCassettes(cached.tracks))
        setAllTracks(cached.tracks)
        setTracksSoFar(cached.tracks)
        setLoadingProgress(100)
        setLoading(false)

        fetchLibraryTracks()
          .then((fresh) => {
            saveLibrarySnapshot(fresh, getRawItemEntries())
            if (!sameLibrary(fresh, cached.tracks)) {
              setCassettes(buildCassettes(fresh))
              setAllTracks(fresh)
            }
          })
          .catch(() => {/* revalidation is best-effort; cache already rendered */})
        return
      }

      try {
        const tracks = await fetchLibraryTracks((loaded, est, soFar) => {
          setLoadingProgress(Math.min(95, (loaded / est) * 95))
          setTracksSoFar([...soFar])
        })
        const cassettes = buildCassettes(tracks)
        setCassettes(cassettes)
        setAllTracks(tracks)
        setLoadingProgress(100)
        saveLibrarySnapshot(tracks, getRawItemEntries())
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load library'
        setError(msg)
      } finally {
        setLoading(false)
      }
    }

    loadLibrary()
  }, [isAuthenticated, setLoading, setLoadingProgress, setError, setCassettes, setAllTracks])

  const handleSignOut = async () => {
    // Leaving a signed-in demo: silence the previews and hand playback back
    // to MusicKit, so the unauthorize below reaches Apple, not the preview player.
    if (isPreviewMode()) getPreviewPlayer().stop()
    setPlayerMode('musickit')
    setTryMode(false)
    // Leave nothing in the deck: the next session on this page (the demo, or
    // another account) must not open with this tape inserted.
    usePlayerStore.getState().ejectCassette()
    useMusicStore.getState().setSelectedIndex(0)
    try {
      getMusicKitInstance().stop()
      await getMusicKitInstance().unauthorize()
    } catch {/* */}
    clearLibrarySnapshot() // don't flash this library to the next account
    setAuthenticated(false)
    setCassettes([])
    setIntroDone(false) // replay the intro loader next time auth is shown
    setLoadingComplete(false)
    setTracksSoFar([])
  }

  const inApp = isAuthenticated || tryMode
  let screen
  if (!inApp) {
    screen = (
      <>
        <AuthScreen vhs={vhsVals} onTry={startTryMode} />
        {!introDone && <AuthIntro onDone={() => setIntroDone(true)} />}
      </>
    )
  } else if (tryMode && demoError) {
    screen = (
      <div className="loading-screen">
        <div className="loading-card">
          <div className="loading-title">Couldn't load the demo tapes</div>
          <p style={{ marginBottom: '1rem' }}>Apple's charts didn't answer. Check your connection and try again.</p>
          <button className="auth-button" onClick={startTryMode}>Retry</button>
          {!isAuthenticated && (
            <button className="auth-button" onClick={handleConnect} disabled={connecting}>Connect Apple Music</button>
          )}
        </div>
      </div>
    )
  } else if (error) {
    screen = (
      <div className="loading-screen">
        <div className="loading-card">
          <div className="loading-title">Something went wrong</div>
          <p style={{ color: '#e74c3c', marginBottom: '1rem' }}>{error}</p>
          <button
            className="auth-button"
            onClick={() => {
              setError(null)
              setAuthenticated(false)
            }}
          >
            Try again
          </button>
          <button className="auth-button" onClick={startTryMode}>Try the demo tapes</button>
          <a className="auth-button" href={GET_APPLE_MUSIC_URL} target="_blank" rel="noopener">Get Apple Music</a>
        </div>
      </div>
    )
  } else if (cassettes.length > 0) {
    screen = (
      <>
        <SceneBackground />
        <div className="app">
          {tryMode && !isAuthenticated ? (
            <div className="try-top-controls">
              <a className="try-getam-btn" href={GET_APPLE_MUSIC_URL} target="_blank" rel="noopener" aria-label="Get Apple Music">
                Get <AppleLogo className="try-getam-apple" /> Music
              </a>
              <button className="signout-btn" onClick={handleConnect} disabled={connecting}>
                Connect Apple Music
              </button>
              {connectError && <p className="try-connect-error">Couldn't connect. Try again.</p>}
            </div>
          ) : (
            <button
              className="signout-btn signout-btn--floating"
              onClick={handleSignOut}
            >
              Sign out
            </button>
          )}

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
        {tryMode && !isAuthenticated && tapeEnded && (
          <TryCard
            title="Hear full songs from your own library"
            body="Kassette turns your Apple Music library into tapes."
            onClose={() => setTapeEnded(false)}
            actions={[
              { label: 'Connect Apple Music', onClick: handleConnect, primary: true },
              { label: 'Get Apple Music', href: GET_APPLE_MUSIC_URL },
              { label: 'Keep listening', onClick: () => setTapeEnded(false) },
            ]}
          />
        )}
      </>
    )
  } else if (loadingComplete) {
    // Authed, load finished, no error, but zero cassettes — no track matched a
    // genre. The LoadingScreen overlay has unmounted, so show an empty state
    // instead of a blank viewport.
    screen = (
      <TryCard
        title="Your library has no music yet"
        body="Add songs or albums in Apple Music, then come back. Meanwhile, try the demo tapes."
        actions={[
          { label: 'Try the demo tapes', onClick: startTryMode, primary: true },
          { label: 'Get Apple Music', href: GET_APPLE_MUSIC_URL },
          { label: 'Sign out', onClick: handleSignOut },
        ]}
      />
    )
  }
  // While the library is still fetching (authed, no error, cassettes not built
  // yet), `screen` stays undefined — the opaque LoadingScreen overlay covers the
  // viewport. Gating the player on cassettes.length > 0 also avoids a one-render
  // race where the player would mount before loadLibrary populates the store.

  return (
    <>
      {screen}
      {inApp && !error && !demoError && !loadingComplete && (
        <LoadingScreen
          variant={tryMode ? 'demo' : 'library'}
          libraryProgress={loadingProgress}
          libraryDone={!isLoading && loadingProgress >= 100}
          tracksPool={tracksSoFar}
          firstBackgroundUrl={cassettes.length > 0 ? backgroundForGenre(cassettes[0].genre) : null}
          onComplete={() => setLoadingComplete(true)}
        />
      )}
      {phoneCard && (
        <TryCard
          title="Kassette is made for a bigger screen."
          body="Open this link on your computer to try it."
          onClose={() => setPhoneCard(false)}
          actions={[
            {
              label: linkCopied ? 'Copied' : 'Copy link',
              primary: true,
              onClick: () => {
                navigator.clipboard?.writeText(`${window.location.origin}/?try`)
                  .then(() => setLinkCopied(true))
                  .catch(() => {})
              },
            },
            { label: 'Get Apple Music', href: GET_APPLE_MUSIC_URL },
          ]}
        />
      )}
      {/* VHS overlay + tuning panel — on top of every screen, click-through.
          Animated only on the auth state; static on loading + player screens. */}
      <VhsOverlay animate={!inApp} />
      <VhsDebug vals={vhsVals} onChange={setVhs} />
    </>
  )
}

import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { motion } from 'framer-motion'
import type { Track } from '../types/music'
import { getNormalizer, isFreeTempo } from '../services/featureNormalize'
import { useAssetPreloader } from '../hooks/useAssetPreloader'

// Lazy: three.js + R3F live in their own chunk (kept out of the main bundle);
// main.tsx starts fetching it at boot so it's usually ready by now.
const LoadingTape3D = lazy(() => import('./LoadingTape3D'))

/**
 * If WebGL is unavailable or the 3D chunk fails to load, show an empty tape
 * slot instead of letting the error unmount the app — the heading still says
 * we're loading and the screen still exits normally.
 */
class TapeBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(err: unknown) { console.warn('[LoadingScreen] 3D tape unavailable:', err) }
  render() { return this.state.failed ? <div className="loading-tape" /> : this.props.children }
}
import type { ScreenTrack, ScreenMeta } from './TrackScreen'
import authBg from '../assets/auth/auth-background.webp'
import { usePlayerStore } from '../store/playerStore'

const INTRO_MS = 1000        // red phase duration before crossfade to concrete
const CYCLE_MS = 450         // LCD track cycle interval

interface Props {
  libraryProgress: number   // 0–100
  libraryDone: boolean
  tracksPool: Track[]
  /** Focused genre's tape-selection background (null until cassettes exist). */
  firstBackgroundUrl: string | null
  onComplete: () => void
  /** 'demo' = try-it mode's chart tapes (different heading). */
  variant?: 'library' | 'demo'
}

/** A random integer in [min, max]. Index-free, purely visual. */
function randInt(min: number, max: number) {
  return Math.floor(min + Math.random() * (max - min + 1))
}

export function LoadingScreen({ libraryProgress, libraryDone, tracksPool, firstBackgroundUrl, onComplete, variant = 'library' }: Props) {
  const featuresMap = usePlayerStore((s) => s.featuresMap)
  const [phase, setPhase] = useState<'red' | 'concrete'>('red')
  const [exiting, setExiting] = useState(false)
  const [now, setNow] = useState<ScreenTrack | null>(null)
  const [next, setNext] = useState<ScreenTrack | null>(null)
  const [nowMeta, setNowMeta] = useState<ScreenMeta | null>(null)
  const [nextMeta, setNextMeta] = useState<ScreenMeta | null>(null)

  const { progress: assetProgress, done: assetDone } = useAssetPreloader()
  // Refresh the normalizer only every 50 new analyses, not on every
  // featuresMap change — it's read solely by the 450ms LCD tick, where
  // percentile drift of a few tracks is invisible.
  const analyzedCount = usePlayerStore((s) => s.analyzedCount)
  const normBucket = Math.floor(analyzedCount / 50)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const normalizer = useMemo(() => getNormalizer(usePlayerStore.getState().featuresMap), [normBucket])

  // Keep the latest pool/features/normalizer in refs so the cycle interval
  // (set up once) always reads fresh values without resetting.
  const poolRef = useRef(tracksPool)
  const featRef = useRef(featuresMap)
  const normRef = useRef(normalizer)
   
  poolRef.current = tracksPool
   
  featRef.current = featuresMap
   
  normRef.current = normalizer

  // Phase: red → concrete after the intro beat.
  useEffect(() => {
    const t = setTimeout(() => setPhase('concrete'), INTRO_MS)
    return () => clearTimeout(t)
  }, [])

  // Fast LCD cycling — real meta if cached, else an honest placeholder (null →
  // the LCD's dim "—"; fabricated random numbers used to contradict what the
  // player later shows for the same track).
  useEffect(() => {
    function metaFor(track: Track | undefined): ScreenMeta | null {
      if (track) {
        const f = featRef.current.get(track.id)
        if (f && !f.unanalyzable) {
          const n = normRef.current.normalize(f)
          return { bpm: isFreeTempo(f) ? null : f.bpm, nrg: n.energy, mood: n.mood }
        }
      }
      return null
    }
    function toScreen(t: Track | undefined): ScreenTrack | null {
      return t ? { name: t.name, artistName: t.artistName } : null
    }
    function tick() {
      const pool = poolRef.current
      if (pool.length === 0) return
      const a = pool[randInt(0, pool.length - 1)]
      const b = pool[randInt(0, pool.length - 1)]
      setNow(toScreen(a)); setNowMeta(metaFor(a))
      setNext(toScreen(b)); setNextMeta(metaFor(b))
    }
    tick()
    const id = setInterval(tick, CYCLE_MS)
    return () => clearInterval(id)
  }, [])

  // The tape-selection screen's focused genre background is lazy-loaded; if
  // the overlay drops before that photo is decoded, the player blinks through
  // the transparent background layer for a few frames. Hold the exit until
  // it's fully decoded (safety timeout so a failed image can't trap the user).
  const [bgReady, setBgReady] = useState(false)
  useEffect(() => {
    if (!firstBackgroundUrl) return
    let cancelled = false
    const ready = () => { if (!cancelled) setBgReady(true) }
    const img = new Image()
    img.src = firstBackgroundUrl
    img.decode().then(ready, ready)
    const safety = setTimeout(ready, 5000)
    return () => { cancelled = true; clearTimeout(safety) }
  }, [firstBackgroundUrl])

  // Begin the exit fade when library + assets + the focused genre background
  // are ready AND the intro elapsed. The player is already mounted underneath
  // (App renders it once cassettes exist), so fading .ls-root out crossfades
  // to it. (No firstBackgroundUrl with libraryDone = zero cassettes — the
  // empty state has no genre background to wait for.)
  const firedRef = useRef(false)
  useEffect(() => {
    if (firedRef.current) return
    if (libraryDone && assetDone && (firstBackgroundUrl ? bgReady : true) && phase === 'concrete') {
      firedRef.current = true
      setExiting(true)
    }
  }, [libraryDone, assetDone, bgReady, firstBackgroundUrl, phase])

  const combined = 0.5 * (Math.min(100, libraryProgress) / 100) + 0.5 * assetProgress
  const concrete = phase === 'concrete'

  return (
    <motion.div
      className="ls-root"
      initial={{ opacity: 1 }}
      animate={{ opacity: exiting ? 0 : 1 }}
      transition={{ duration: 0.45, ease: 'easeInOut' }}
      onAnimationComplete={() => { if (exiting) onComplete() }}
    >
      {/* Background layers: red (state 1) crossfades to concrete (state 2). */}
      <div className="ls-bg ls-bg-red" style={{ opacity: concrete ? 0 : 1 }} />
      <div className="ls-bg ls-bg-concrete" style={{ opacity: concrete ? 1 : 0 }}>
        <div className="ls-bg-concrete-img" style={{ backgroundImage: `url(${authBg})` }} />
        <div className="ls-bg-concrete-grad" />
      </div>

      {/* Heading — fades in with the concrete phase. */}
      <div className="ls-heading" style={{ opacity: concrete ? 1 : 0 }}>
        <div className="ls-heading-top">{variant === 'demo' ? "LOADING TODAY'S TOP SONGS" : 'LOADING YOUR LIBRARY'}</div>
        <div className="ls-heading-main">BUILDING YOUR KASSETTES</div>
      </div>

      {/* Tape — fades in on mount. The 3D scene runs its own drift, mouse
          tilt / drag-to-spin, and a shadow that fades in on concrete. */}
      <motion.div
        className="ls-tape-wrap"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.6, ease: 'easeOut' }}
      >
        <TapeBoundary>
          <Suspense fallback={<div className="loading-tape" />}>
            <LoadingTape3D
              progress={combined}
              now={now}
              next={next}
              nowMeta={nowMeta}
              nextMeta={nextMeta}
              shadow={concrete}
            />
          </Suspense>
        </TapeBoundary>
      </motion.div>
    </motion.div>
  )
}

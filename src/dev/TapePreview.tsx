import { useEffect, useState } from 'react'
import type { Track } from '../types/music'
import type { TrackFeatures } from '../services/featureCache'
import { usePlayerStore } from '../store/playerStore'
import { LoadingScreen } from '../components/LoadingScreen'
import { VhsOverlay } from '../components/VhsOverlay'
import { Tape3dToggle } from '../components/Tape3dToggle'
import { useVhsParams } from '../hooks/useVhsParams'

/**
 * DEV ONLY — `http://localhost:5173/?tape-preview`
 *
 * The real post-auth LoadingScreen, held open (libraryDone never flips) with
 * sample tracks and a looping fake library progress, so the loading tape (2D
 * or 3D, via the bottom-right toggle) can be inspected without signing in to
 * Apple Music. main.tsx only imports this behind `import.meta.env.DEV`, so it
 * never reaches a production build.
 */
const SAMPLE: [string, string][] = [
  ['Velvet Static', 'The Night Shift'],
  ['Side B Forever', 'Magnetic Youth'],
  ['Chrome Hearts on Tape', 'Low Fidelity Club'],
  ['Rewind (Extended Mix)', 'Kassette Kids'],
  ['Slow Motion Summer', 'Paper Lanterns'],
  ['Headphones at 3AM', 'Mono Lake'],
  ['Analog Soul', 'Deck & The Reels'],
  ['Dance for the Borderline', 'Satellite Choir'],
  ['Pocket Full of Hiss', 'Dolby Noise'],
  ['Untitled Mixtape #7', 'Various Artists'],
]

const TRACKS: Track[] = SAMPLE.map(([name, artistName], i) => ({
  id: `preview-${i}`,
  name,
  artistName,
  albumName: 'Preview',
  durationInMillis: 200_000,
  genreNames: ['Pop'],
}))

// Fake analyses (all but two tracks) so the LCD shows BPM / NRG / MOOD.
const FEATURES: TrackFeatures[] = TRACKS.slice(0, -2).map((t, i) => ({
  id: t.id,
  bpm: 78 + ((i * 17) % 70),
  loudness: 5 + ((i * 7) % 11),
  onsetRate: 1 + ((i * 3) % 5),
  dynamicComplexity: 2 + ((i * 5) % 7),
  centroidHz: 900 + ((i * 431) % 2200),
  modeScore: ((i * 37) % 100) / 100,
  danceability: 0.6 + ((i * 13) % 10) / 10,
  analyzedAt: 0,
}))

export function TapePreview() {
  const { vals } = useVhsParams() // writes the VHS CSS vars the overlay reads
  void vals
  const [progress, setProgress] = useState(0)

  useEffect(() => {
    usePlayerStore.getState().bulkAddFeatures(FEATURES)
  }, [])

  // Library progress 0 → 100 over ~8s, hold, repeat (asset progress adds the
  // other half of the bar, as in the real screen).
  useEffect(() => {
    const start = performance.now()
    const id = setInterval(() => {
      const t = ((performance.now() - start) / 1000) % 10
      setProgress(Math.min(100, (t / 8) * 100))
    }, 100)
    return () => clearInterval(id)
  }, [])

  return (
    <>
      <LoadingScreen
        libraryProgress={progress}
        libraryDone={false}
        tracksPool={TRACKS}
        firstBackgroundUrl={null}
        onComplete={() => {}}
      />
      <VhsOverlay animate={false} />
      <Tape3dToggle />
    </>
  )
}

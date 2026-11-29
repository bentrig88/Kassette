import { memo } from 'react'
import { usePlayerStore } from '../store/playerStore'
import { getNormalizer, getTapeNormalizer, isFreeTempo } from '../services/featureNormalize'
import { TrackScreen } from './TrackScreen'
import { isPreviewMode } from '../services/appleMusic'
import type { Track } from '../types/music'
import type { TrackFeatures } from '../services/featureCache'
import type { Side } from '../lib/tapeSide'

interface Props {
  currentTrack: Track | undefined
  nextTrack: Track | undefined
  currentTime: number
  duration: number
  progress: number
  /** NEXT column heading. */
  nextLabel: string
  /** The side that played to its end (null: not ended). */
  endedSide: Side | null
  /** Show the blinking PRESS PLAY TO FLIP (hidden while the tape flips). */
  endPrompt: boolean
}

/**
 * Owns the featuresMap subscription + normalizer so the player shell doesn't
 * re-render on every analyzed track. Renders the shared now/next LCD.
 */
function TrackDisplayBase({ currentTrack, nextTrack, currentTime, duration, progress, nextLabel, endedSide, endPrompt }: Props) {
  const featuresMap = usePlayerStore((s) => s.featuresMap)
  const currentCassette = usePlayerStore((s) => s.currentCassette)
  // NRG / MOOD on the LCD use the same per-tape scale as the sliders.
  const normalizer = currentCassette ? getTapeNormalizer(featuresMap, currentCassette.tracks) : getNormalizer(featuresMap)

  // Tombstoned tracks (no preview clip) have no real features — show NO
  // PREVIEW rather than the (false) ANALYZING… promise.
  const currentFeatures: TrackFeatures | undefined = currentTrack ? featuresMap.get(currentTrack.id) : undefined
  const currentNorm = currentFeatures && !currentFeatures.unanalyzable ? normalizer.normalize(currentFeatures) : undefined
  const nextFeatures: TrackFeatures | undefined = nextTrack ? featuresMap.get(nextTrack.id) : undefined
  const nextNorm = nextFeatures && !nextFeatures.unanalyzable ? normalizer.normalize(nextFeatures) : undefined

  return (
    <TrackScreen
      now={currentTrack ? { name: currentTrack.name, artistName: currentTrack.artistName } : null}
      nowTime={currentTime}
      nowDuration={duration}
      nowProgress={progress}
      nowMeta={currentFeatures && currentNorm
        ? { bpm: isFreeTempo(currentFeatures) ? null : currentFeatures.bpm, nrg: currentNorm.energy, mood: currentNorm.mood }
        : null}
      nowMetaFallback={currentFeatures?.unanalyzable ? 'NO PREVIEW' : undefined}
      tag={isPreviewMode() ? 'PREVIEW' : undefined}
      nextLabel={nextLabel}
      ended={endedSide ? { side: endedSide, prompt: endPrompt } : undefined}
      next={nextTrack ? { name: nextTrack.name, artistName: nextTrack.artistName } : null}
      nextMeta={nextFeatures && nextNorm
        ? { bpm: isFreeTempo(nextFeatures) ? null : nextFeatures.bpm, nrg: nextNorm.energy, mood: nextNorm.mood }
        : null}
    />
  )
}

export const TrackDisplay = memo(TrackDisplayBase)

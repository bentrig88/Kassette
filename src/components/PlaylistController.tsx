import { useCallback, useMemo, useState } from 'react'
import { usePlayerStore } from '../store/playerStore'
import { sortTracksByFilters, shuffleTracks, rebuildQueue } from '../services/appleMusic'
import { getNormalizer } from '../services/featureNormalize'
import { SubgenreSelect } from './SubgenreSelect'
import type { Track } from '../types/music'

interface SliderProps {
  label: string
  leftLabel: string
  rightLabel: string
  value: number
  onChange: (v: number) => void
}

function Slider({ label, leftLabel, rightLabel, value, onChange }: SliderProps) {
  return (
    <div className="pf-filter">
      <div className="pf-filter-label">{label}</div>
      <div className="pf-slider-track">
        <input
          type="range"
          className="pf-slider"
          min={0}
          max={100}
          value={value}
          style={{ '--pf-fill': `${value}%` } as React.CSSProperties}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </div>
      <div className="pf-labels">
        <span>{leftLabel}</span>
        <span>{rightLabel}</span>
      </div>
    </div>
  )
}

export function PlaylistController() {
  const tempoFilter = usePlayerStore((s) => s.tempoFilter)
  const energyFilter = usePlayerStore((s) => s.energyFilter)
  const moodFilter = usePlayerStore((s) => s.moodFilter)
  const setTempoFilter = usePlayerStore((s) => s.setTempoFilter)
  const setEnergyFilter = usePlayerStore((s) => s.setEnergyFilter)
  const setMoodFilter = usePlayerStore((s) => s.setMoodFilter)
  const markFilterTouched = usePlayerStore((s) => s.markFilterTouched)
  const featuresMap = usePlayerStore((s) => s.featuresMap)
  const currentCassette = usePlayerStore((s) => s.currentCassette)
  const currentTrackIndex = usePlayerStore((s) => s.currentTrackIndex)
  const isInserted = usePlayerStore((s) => s.isInserted)
  const queuedTracks = usePlayerStore((s) => s.queuedTracks)

  // Selected subgenres; empty = "All" (no subgenre restriction).
  const [subgenres, setSubgenres] = useState<string[]>([])

  // All distinct subgenres in the cassette. Selecting one filters across the
  // FULL track set (see applyAll), so listing the full set here is correct.
  const subgenreOptions = useMemo(() => {
    const set = new Set<string>()
    for (const t of currentCassette?.tracks ?? []) for (const g of t.genreNames) set.add(g)
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [currentCassette])

  // Full-cassette pool, shuffled once per insert. cassette.tracks is in library
  // order; without this, a subgenre selection with neutral sliders would come
  // out in album/alphabetical clumps (the zero-weight sort is stable) instead
  // of feeling like a mixtape. Shuffled once (not per drag) so the order is
  // stable across slider moves within one insert.
  const [shuffledPool, setShuffledPool] = useState<Track[]>(() => shuffleTracks(currentCassette?.tracks ?? []))

  // Reset to All whenever a new cassette is inserted (adjust-state-on-change
  // pattern — runs during render, no effect).
  const [seenCassetteId, setSeenCassetteId] = useState(currentCassette?.id)
  if (currentCassette?.id !== seenCassetteId) {
    setSeenCassetteId(currentCassette?.id)
    setSubgenres([])
    setShuffledPool(shuffleTracks(currentCassette?.tracks ?? []))
  }

  // Rebuild the upcoming queue from the full base queue (minus already-heard),
  // optionally restricted to the selected subgenres (ANY match), then sorted by
  // the sliders. Basing on baseQueue (not the current, possibly-filtered queue)
  // lets clearing the selection restore everything.
  // Reads all store state imperatively via getState() so the callback is stable
  // (empty dep array) — applyAll is only ever called from event handlers, never
  // during render, so getState() always returns the latest committed state.
  const applyAll = useCallback(
    (tempo: number, energy: number, mood: number, subs: string[], subgenrePool: Track[]) => {
      const s = usePlayerStore.getState()
      if (!s.isInserted) return

      // Subgenre filter searches the FULL cassette via the per-insert shuffled
      // pool (so niche subgenres beyond the shuffled 100-track queue still
      // surface their tracks, in mixtape order). "All" uses the fresh 100-track
      // baseQueue to preserve the per-insert shuffle.
      const pool = subs.length > 0
        ? (subgenrePool.length > 0 ? subgenrePool : (s.currentCassette?.tracks ?? []))
        : (s.baseQueue.length > 0 ? s.baseQueue : (s.currentCassette?.tracks ?? []))
      if (pool.length === 0) return

      // Before anything has played, ANY filter change rebuilds the WHOLE queue
      // — including NOW — so the NOW display reflects the new filters (the
      // slider auto-snap is suppressed while stopped, so this can't yank the
      // sliders out of the user's hands). After that, the listening history
      // and the current track are kept, and heard tracks never come back.
      const norm = getNormalizer(s.featuresMap)
      const { queue, currentTrackIndex: idx, rebuiltNow } = rebuildQueue({
        queuedTracks: s.queuedTracks,
        currentTrackIndex: s.currentTrackIndex,
        playedIds: s.playedIds,
        playbackState: s.playbackState,
        pool,
        subgenres: subs,
        sort: (candidates) => sortTracksByFilters(candidates, s.featuresMap, tempo, energy, mood, norm, s.touchedFilters),
      })
      s.setQueuedTracks(queue)
      // Rebuilt: re-point to the new first track (the next Play re-syncs
      // MusicKit via playQueueFrom). Kept: the history may have shrunk (unheard
      // tracks went back into the candidates), so the current index moves too.
      s.setCurrentTrackIndex(idx)
      // Re-sorted after playback started: MusicKit's internal window still
      // holds the old order. Flag it; the next track boundary re-issues the
      // window from the fresh queue (see onNowPlayingChange in CassettePlayer).
      // Harmless while stopped: the next Play's playQueueFrom clears it.
      if (!rebuiltNow) s.setQueueDirty(true)
    },
    [],
  )

  function handleTempo(v: number) {
    setTempoFilter(v)
    markFilterTouched('tempo')
    applyAll(v, energyFilter, moodFilter, subgenres, shuffledPool)
  }

  function handleEnergy(v: number) {
    setEnergyFilter(v)
    markFilterTouched('energy')
    applyAll(tempoFilter, v, moodFilter, subgenres, shuffledPool)
  }

  function handleMood(v: number) {
    setMoodFilter(v)
    markFilterTouched('mood')
    applyAll(tempoFilter, energyFilter, v, subgenres, shuffledPool)
  }

  function handleSubgenres(next: string[]) {
    setSubgenres(next)
    applyAll(tempoFilter, energyFilter, moodFilter, next, shuffledPool)
  }

  const upcoming = useMemo(
    () => (queuedTracks.length > 0 ? queuedTracks : (currentCassette?.tracks ?? [])).slice(currentTrackIndex + 1),
    [queuedTracks, currentCassette, currentTrackIndex]
  )
  // Unanalyzable tombstones (no preview clip) are excluded from BOTH sides of
  // the "N/M ready" fraction — they can never analyze, so counting them would
  // stall the unlock (and the message) forever.
  const { analyzedUpcoming, analyzableUpcoming } = useMemo(() => {
    let analyzed = 0
    let analyzable = 0
    for (const t of upcoming) {
      const f = featuresMap.get(t.id)
      if (f?.unanalyzable) continue
      analyzable++
      if (f) analyzed++
    }
    return { analyzedUpcoming: analyzed, analyzableUpcoming: analyzable }
  }, [upcoming, featuresMap])
  // Also require ≥5 REAL analyses library-wide so the percentile normalizer
  // can actually rank (with ≤1 it returns a flat 50 and the sliders do nothing).
  const analyzedCount = usePlayerStore((s) => s.analyzedCount)
  // Unlock threshold — also the "N/M ready" denominator, so the counter shows
  // what the unlock actually waits for.
  const unlockAt = Math.min(5, analyzableUpcoming)
  const enoughData = analyzedUpcoming >= unlockAt && analyzedCount >= 5
  // Whole tape has no preview clips — filtering can never work; say so.
  const noPreviews = upcoming.length > 0 && analyzableUpcoming === 0
  const disabled = !isInserted || !enoughData || noPreviews

  return (
    <div className="pf-container">
      <div className="pf-header">
        <div className="pf-header-titles">
          <span className="pf-title">MIXTAPE FILTERS</span>
          <span className="pf-analyzed">
            {isInserted && (noPreviews
              ? 'No previews available for this tape'
              : !enoughData
                ? (analyzedCount < 5
                    ? 'Analyzing your library…'
                    : `Analyzing your tape… ${analyzedUpcoming}/${unlockAt} tracks ready`)
                : analyzedUpcoming > 0 ? `${analyzedUpcoming} upcoming tracks analyzed` : '')}
          </span>
        </div>
        <SubgenreSelect
          options={subgenreOptions}
          selected={subgenres}
          onChange={handleSubgenres}
          disabled={!isInserted}
        />
      </div>
      <div className={`pf-sliders${disabled ? ' pf-sliders--disabled' : ''}`}>
        <Slider label="Pace" leftLabel="Slow" rightLabel="Fast" value={tempoFilter} onChange={disabled ? () => {} : handleTempo} />
        <Slider label="Energy" leftLabel="Low" rightLabel="High" value={energyFilter} onChange={disabled ? () => {} : handleEnergy} />
        <Slider label="Mood" leftLabel="Sad" rightLabel="Happy" value={moodFilter} onChange={disabled ? () => {} : handleMood} />
      </div>
    </div>
  )
}

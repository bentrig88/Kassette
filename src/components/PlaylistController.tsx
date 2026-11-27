import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePlayerStore } from '../store/playerStore'
import { orderByFilters, rebuildQueue, hasFilters } from '../services/appleMusic'
import type { FilterTargets } from '../services/appleMusic'
import { getTapeNormalizer, isFreeTempo } from '../services/featureNormalize'
import { SubgenreSelect } from './SubgenreSelect'

const NO_MARKERS: FilterTargets = { tempo: null, energy: null, mood: null }

interface SliderProps {
  label: string
  leftLabel: string
  rightLabel: string
  /** The user's target (0–100 within the tape); null = Any, the slider doesn't filter. */
  value: number | null
  /** The playing track's value on this slider; null = unknown (not analyzed, free tempo). */
  marker: number | null
  /** Half-width of the match band around the target (0 = none). */
  band: number
  onChange: (v: number) => void
  onReset: () => void
}

/**
 * One Mixtape Filter. The thumb is the user's TARGET and only moves when they
 * move it; the playing track's own value is a tick on the rail. "Any" (no
 * target) shows a hollow thumb; × resets a set slider to Any.
 */
function Slider({ label, leftLabel, rightLabel, value, marker, band, onChange, onReset }: SliderProps) {
  const any = value === null
  return (
    <div className="pf-filter">
      <div className="pf-filter-head">
        <span className="pf-filter-label">{label}</span>
        <span className="pf-filter-value">
          {any ? 'Any' : value}
          {!any && (
            <button type="button" className="pf-reset" aria-label={`Reset ${label} to Any`} title="Reset to Any" onClick={onReset}>
              ×
            </button>
          )}
        </span>
      </div>
      <div className={`pf-slider-track${any ? ' pf-slider-track--any' : ''}`}>
        <div className="pf-slider-rail">
          {!any && band > 0 && (
            // The match band: tracks within ±band of this target (and of the
            // other set targets) play first, shuffled.
            <span
              className="pf-band"
              style={{ '--pf-lo': Math.max(0, value - band), '--pf-hi': Math.min(100, value + band) } as React.CSSProperties}
              aria-hidden="true"
            />
          )}
          <input
            type="range"
            className="pf-slider"
            min={0}
            max={100}
            value={value ?? 50}
            aria-label={`${label} target`}
            aria-valuetext={any ? 'Any' : undefined}
            onChange={(e) => onChange(Number(e.target.value))}
            // Clicking an Any slider's thumb without moving it sets the target there.
            onClick={(e) => { if (any) onChange(Number(e.currentTarget.value)) }}
          />
          {marker !== null && (
            <span
              className="pf-marker"
              style={{ '--pf-pos': marker } as React.CSSProperties}
              title={`Playing track: ${marker}`}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
      <div className="pf-labels">
        <span>{leftLabel}</span>
        <span>{rightLabel}</span>
      </div>
    </div>
  )
}

export function PlaylistController() {
  const filters = usePlayerStore((s) => s.filters)
  const setFilter = usePlayerStore((s) => s.setFilter)
  const featuresMap = usePlayerStore((s) => s.featuresMap)
  const currentCassette = usePlayerStore((s) => s.currentCassette)
  const currentTrackIndex = usePlayerStore((s) => s.currentTrackIndex)
  const isInserted = usePlayerStore((s) => s.isInserted)
  const queuedTracks = usePlayerStore((s) => s.queuedTracks)
  const baseQueue = usePlayerStore((s) => s.baseQueue)
  const band = usePlayerStore((s) => s.matchBand)

  // Selected subgenres; empty = "All" (no subgenre restriction).
  const [subgenres, setSubgenres] = useState<string[]>([])

  // All distinct subgenres in the cassette. Selecting one filters across the
  // FULL track set (see applyAll), so listing the full set here is correct.
  const subgenreOptions = useMemo(() => {
    const set = new Set<string>()
    for (const t of currentCassette?.tracks ?? []) for (const g of t.genreNames) set.add(g)
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [currentCassette])

  // Reset to All whenever a new cassette is inserted (adjust-state-on-change
  // pattern — runs during render, no effect).
  const [seenCassetteId, setSeenCassetteId] = useState(currentCassette?.id)
  if (currentCassette?.id !== seenCassetteId) {
    setSeenCassetteId(currentCassette?.id)
    setSubgenres([])
  }

  // Rebuild the queue from the whole shuffled tape (minus already-heard),
  // optionally restricted to the selected subgenres (ANY match), then ordered
  // by the slider targets. Basing on baseQueue (not the current, possibly-
  // filtered queue) lets clearing a filter restore everything.
  // Reads store state via getState() so the callback is stable; it only runs
  // from event handlers and effects, never during render.
  const applyAll = useCallback((targets: FilterTargets, subs: string[]) => {
    const s = usePlayerStore.getState()
    if (!s.isInserted) return

    // The pool is baseQueue: the WHOLE tape, shuffled once per insert, so
    // both "All" and a subgenre selection reach every track, in mixtape order
    // (stable across slider moves within one insert).
    const pool = s.baseQueue.length > 0 ? s.baseQueue : (s.currentCassette?.tracks ?? [])
    if (pool.length === 0) return

    // Before anything has played, ANY filter change rebuilds the WHOLE queue
    // — including NOW — so the NOW display reflects the new filters. After
    // that, the listening history and the current track are kept, and heard
    // tracks never come back. Ranked within this tape, so every slider spans
    // the tape's own range.
    const norm = getTapeNormalizer(s.featuresMap, s.currentCassette?.tracks ?? pool)
    let usedBand = 0
    const { queue, currentTrackIndex: idx, rebuiltNow } = rebuildQueue({
      queuedTracks: s.queuedTracks,
      currentTrackIndex: s.currentTrackIndex,
      playedIds: s.playedIds,
      playbackState: s.playbackState,
      pool,
      subgenres: subs,
      sort: (candidates) => {
        const order = orderByFilters(candidates, s.featuresMap, targets, norm)
        usedBand = order.band
        return order.tracks
      },
    })
    s.setMatchBand(usedBand)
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
  }, [])

  // Targets persist across tapes: a tape inserted while some are set is
  // ordered by them right away (baseQueue changes once per insert).
  useEffect(() => {
    if (baseQueue.length === 0) return
    const { filters: targets } = usePlayerStore.getState()
    if (hasFilters(targets)) applyAll(targets, [])
  }, [baseQueue, applyAll])

  function setTarget(which: keyof FilterTargets, v: number | null) {
    setFilter(which, v)
    applyAll({ ...filters, [which]: v }, subgenres)
  }

  function handleSubgenres(next: string[]) {
    setSubgenres(next)
    applyAll(filters, next)
  }

  // The playing (or, while stopped, the next-to-play) track's own values,
  // drawn as a tick on each slider. Same per-tape scale as the targets.
  const currentTrack = queuedTracks[currentTrackIndex]
  const markers = useMemo<FilterTargets>(() => {
    const f = currentTrack ? featuresMap.get(currentTrack.id) : undefined
    if (!f || f.unanalyzable || !currentCassette) return NO_MARKERS
    const n = getTapeNormalizer(featuresMap, currentCassette.tracks).normalize(f)
    // Free tempo: no steady beat, so no meaningful Pace position.
    return { tempo: isFreeTempo(f) ? null : n.pace, energy: n.energy, mood: n.mood }
  }, [currentTrack, featuresMap, currentCassette])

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
  const marks = isInserted ? markers : NO_MARKERS
  const noop = () => {}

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
        <Slider label="Pace" leftLabel="Slow" rightLabel="Fast" value={filters.tempo} marker={marks.tempo} band={band}
          onChange={disabled ? noop : (v) => setTarget('tempo', v)} onReset={() => setTarget('tempo', null)} />
        <Slider label="Energy" leftLabel="Low" rightLabel="High" value={filters.energy} marker={marks.energy} band={band}
          onChange={disabled ? noop : (v) => setTarget('energy', v)} onReset={() => setTarget('energy', null)} />
        <Slider label="Mood" leftLabel="Sad" rightLabel="Happy" value={filters.mood} marker={marks.mood} band={band}
          onChange={disabled ? noop : (v) => setTarget('mood', v)} onReset={() => setTarget('mood', null)} />
      </div>
    </div>
  )
}

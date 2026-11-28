import { useEffect, useRef } from 'react'
import { usePlayerStore } from '../store/playerStore'
import { useMusicStore } from '../store/musicStore'
import { getAllKeys } from '../services/featureCache'
import type { TrackFeatures } from '../services/featureCache'
import { planAnalysis, runAnalysisJobs } from '../lib/analysisJob'
import type { AnalysisJob } from '../lib/analysisJob'
import { whenActiveIdle } from '../lib/analysisShared'
import type { Track } from '../types/music'

// How often buffered results are flushed into the store. Per-track store
// updates each copy the whole featuresMap (and re-render every subscriber) —
// over a 10k-track run that's 10k Map copies for no visible benefit.
const FLUSH_MS = 1000

// How many preview clips to fetch + decode + analyze in parallel.
const CONCURRENCY = 6

/**
 * Which jobs the next chunk should start with: the inserted tape's tracks, or
 * with no tape in, the carousel's focused tape — so browsing to a tape gets it
 * analyzed before you insert it.
 */
function favourCurrentTape(): ((job: AnalysisJob) => boolean) | null {
  const inserted = usePlayerStore.getState().currentCassette
  const { cassettes, selectedCassetteIndex } = useMusicStore.getState()
  const tape = inserted ?? cassettes[selectedCassetteIndex]
  if (!tape) return null
  const ids = new Set(tape.tracks.map((t) => t.id))
  return (job) => ids.has(job.track.id)
}

// Head start for the active cassette's analysis, counted from the FIRST run of
// the session (a restart only waits for whatever is left of it).
const START_DELAY_MS = 10_000

/**
 * Analyzes ALL library tracks in the background using a bounded concurrency
 * pool. Runs after a 10s delay so the active cassette's analysis gets priority.
 * Already-cached tracks are skipped; records from an older analysis schema are
 * topped up after every unanalyzed track. It works chunk by chunk, the current
 * tape first, and pauses while the active-tape pass has work.
 *
 * Restarts whenever the track list changes — e.g. the cached library snapshot
 * is replaced by a revalidated one. (It used to run once per session behind a
 * started-flag, so a revalidation cancelled it for good.) In-flight tracks of
 * the cancelled run finish and are kept; the new run skips everything cached.
 */
export function useBackgroundAnalysis(tracks: Track[]) {
  const bulkAddFeatures = usePlayerStore((s) => s.bulkAddFeatures)
  const firstRunAtRef = useRef<number | null>(null)

  useEffect(() => {
    if (tracks.length === 0) return
    firstRunAtRef.current ??= Date.now()
    const delay = Math.max(0, START_DELAY_MS - (Date.now() - firstRunAtRef.current))

    let cancelled = false

    // Buffer results and flush ~1/s (IndexedDB writes stay per-track; only the
    // store update is coalesced).
    const buf: TrackFeatures[] = []
    let flushTimer: ReturnType<typeof setTimeout> | null = null
    const flush = () => {
      flushTimer = null
      if (buf.length > 0) bulkAddFeatures(buf.splice(0))
    }
    const queueFeature = (f: TrackFeatures) => {
      buf.push(f)
      flushTimer ??= setTimeout(flush, FLUSH_MS)
    }

    async function run() {
      // Let the active-cassette analysis run first
      if (delay > 0) await new Promise((r) => setTimeout(r, delay))
      if (cancelled) return

      // What's left: unanalyzed tracks, then outdated records (one key read,
      // not N round-trips).
      const cached = await getAllKeys()
      const jobs = planAnalysis(tracks, cached, usePlayerStore.getState().featuresMap)
      if (cancelled || jobs.length === 0) return

      console.log(`[Kassette] Background analysis: ${jobs.length} tracks to analyze`)

      await runAnalysisJobs(jobs, {
        priority: 'background',
        concurrency: CONCURRENCY,
        recheck: true, // the active-tape pass may have covered it meanwhile
        shouldStop: () => cancelled,
        onResult: queueFeature,
        beforeEach: whenActiveIdle,
        favour: favourCurrentTape,
      })

      flush() // final partial batch
    }

    run()
    return () => {
      cancelled = true
      if (flushTimer) clearTimeout(flushTimer)
      flush() // don't drop already-analyzed results on unmount
    }
  }, [tracks, bulkAddFeatures])
}

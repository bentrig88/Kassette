import { useEffect, useMemo, useRef } from 'react'
import { usePlayerStore } from '../store/playerStore'
import { getAllKeys } from '../services/featureCache'
import { planAnalysis, runAnalysisJobs } from '../lib/analysisJob'
import { holdActive } from '../lib/analysisShared'
import type { Track } from '../types/music'

// How many preview clips to fetch + decode + analyze in parallel.
const CONCURRENCY = 6

/**
 * Analyzes the active queue's tracks using their 30s Apple Music preview clips,
 * with a bounded concurrency pool. Runs as soon as a cassette is inserted.
 * Results are cached in IndexedDB so each track is only analyzed once; records
 * from an older analysis schema are topped up after the unanalyzed tracks.
 */
export function usePreviewAnalysis(tracks: Track[]) {
  const addFeatures = usePlayerStore((s) => s.addFeatures)
  const tracksRef = useRef(tracks)

  // Mirror the latest tracks into a ref so the analysis loop reads the current
  // queue. (Updated in an effect — never during render.)
  useEffect(() => { tracksRef.current = tracks }, [tracks])

  // Re-run only when the SET of track ids changes — NOT on reorder. This way
  // subgenre filtering (different tracks) triggers fresh analysis, while slider
  // re-sorts (same tracks, new order) don't restart it.
  const idKey = useMemo(() => tracks.map((t) => t.id).slice().sort().join('|'), [tracks])

  useEffect(() => {
    const queue = tracksRef.current
    if (queue.length === 0) return
    let cancelled = false

    async function run() {
      // From the playing track on: after a mid-tape subgenre change, the
      // already-played start of the queue comes last, not first.
      const idx = usePlayerStore.getState().currentTrackIndex
      const ordered = idx > 0 && idx < queue.length ? queue.slice(idx).concat(queue.slice(0, idx)) : queue
      // Cached ids: one key read, not one get per track (the queue is the
      // whole tape, possibly thousands of tracks).
      const cached = await getAllKeys()
      const jobs = planAnalysis(ordered, cached, usePlayerStore.getState().featuresMap)
      if (cancelled || jobs.length === 0) return

      // While this runs, the background pass waits (see whenActiveIdle).
      const release = holdActive()
      try {
        await runAnalysisJobs(jobs, {
          priority: 'active',
          concurrency: CONCURRENCY,
          shouldStop: () => cancelled,
          onResult: addFeatures,
        })
      } finally {
        release()
      }
    }

    run()
    // Changing queue (new idKey) cancels the in-flight run and starts a fresh
    // one for the new set, so a subgenre filter's tracks get analyzed promptly.
    return () => { cancelled = true }
  }, [idKey, addFeatures])
}

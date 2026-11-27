import { useEffect, useRef } from 'react'
import { usePlayerStore } from '../store/playerStore'
import { fetchPreviewUrls, noPreviewReason } from '../services/appleMusic'
import type { PreviewLookup } from '../services/appleMusic'
import { analyzeAudioBuffer } from '../services/analysisClient'
import { getFeatures, setFeatures, getAllKeys, makeTombstone } from '../services/featureCache'
import type { TrackFeatures } from '../services/featureCache'
import { getSharedAudioContext, beginAnalysis, endAnalysis } from '../lib/analysisShared'
import { mapPool } from '../lib/mapPool'
import type { Track } from '../types/music'

// How often buffered results are flushed into the store. Per-track store
// updates each copy the whole featuresMap (and re-render every subscriber) —
// over a 10k-track run that's 10k Map copies for no visible benefit.
const FLUSH_MS = 1000

// How many preview clips to fetch + decode + analyze in parallel.
const CONCURRENCY = 6

// Head start for the active cassette's analysis, counted from the FIRST run of
// the session (a restart only waits for whatever is left of it).
const START_DELAY_MS = 10_000

/**
 * Analyzes ALL library tracks in the background using a bounded concurrency
 * pool. Runs after a 10s delay so the active cassette's analysis gets priority.
 * Already-cached tracks are skipped.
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

      // Filter to uncached tracks only (one key read, not N round-trips)
      const have = await getAllKeys()
      const uncached = tracks.filter((t) => !have.has(t.id))
      if (cancelled || uncached.length === 0) return

      console.log(`[Kassette] Background analysis: ${uncached.length} tracks to analyze`)

      // Fetch preview URLs in chunks (cancellable between chunks)
      const CHUNK = 300
      const lookup: PreviewLookup = { urls: new Map(), answered: new Set() }
      for (let i = 0; i < uncached.length; i += CHUNK) {
        if (cancelled) return
        const part = await fetchPreviewUrls(uncached.slice(i, i + CHUNK))
        for (const [id, url] of part.urls) lookup.urls.set(id, url)
        for (const id of part.answered) lookup.answered.add(id)
      }

      const audioCtx = getSharedAudioContext()

      await mapPool(uncached, CONCURRENCY, async (track) => {
        // Skip if analyzed while we were fetching URLs (another lane / the
        // active-queue pass may have covered it).
        if (await getFeatures(track.id) !== null) return
        const url = lookup.urls.get(track.id)
        if (!url) {
          // Tombstone only when the catalog ANSWERED (no catalog entry / no
          // preview clip). An unanswered lookup stays retryable.
          const reason = noPreviewReason(track, lookup)
          if (!reason) return
          const tomb = makeTombstone(track.id, reason)
          await setFeatures(tomb).catch(() => {})
          queueFeature(tomb)
          return
        }
        if (!beginAnalysis(track.id)) return
        try {
          const res = await fetch(url)
          if (!res.ok) return
          const decoded = await audioCtx.decodeAudioData(await res.arrayBuffer())
          // degara: ~4-5x faster than multifeature — right trade for bulk
          // coverage (the active cassette's pass keeps multifeature accuracy).
          const features = await analyzeAudioBuffer(track.id, decoded, 'degara')
          await setFeatures(features)
          queueFeature(features)
        } catch {/* skip on CORS or decode error */}
        finally { endAnalysis(track.id) }
      }, () => cancelled)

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

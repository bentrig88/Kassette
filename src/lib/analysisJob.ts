/**
 * One track's analysis, shared by the active-tape pass (usePreviewAnalysis)
 * and the background library pass (useBackgroundAnalysis): preview lookup →
 * fetch → decode → worker DSP → IndexedDB.
 */
import { noPreviewReason } from '../services/appleMusic'
import type { PreviewLookup } from '../services/appleMusic'
import { analyzeAudioBuffer } from '../services/analysisClient'
import { getFeatures, setFeatures, makeTombstone, isOutdated } from '../services/featureCache'
import type { TrackFeatures } from '../services/featureCache'
import { getSharedAudioContext, beginAnalysis, endAnalysis } from './analysisShared'
import type { Track } from '../types/music'

export interface AnalysisJob {
  track: Track
  /** Set for a top-up: the outdated record to complete (see isOutdated). */
  prev?: TrackFeatures
}

/**
 * What is left to do for `tracks`, in order: tracks never analyzed (not in
 * the cache) first, then outdated records to top up. `cached` = the ids in
 * IndexedDB; `known` = the in-memory records (for the schema check).
 */
export function planAnalysis(
  tracks: readonly Track[],
  cached: Set<string>,
  known: Map<string, TrackFeatures>,
): AnalysisJob[] {
  const fresh: AnalysisJob[] = []
  const topUps: AnalysisJob[] = []
  for (const track of tracks) {
    if (!cached.has(track.id)) {
      fresh.push({ track })
      continue
    }
    const prev = known.get(track.id)
    if (prev && isOutdated(prev)) topUps.push({ track, prev })
  }
  return fresh.concat(topUps)
}

/**
 * Runs one job and returns the record to put in the store (features or a
 * tombstone), or null when there is nothing to add: the catalog lookup failed
 * (retried later), another pass owns the track, or the clip couldn't be
 * fetched or decoded (retried next session).
 *
 * `recheck`: read the cache first and skip a track covered in the meantime
 * (the background pass plans its list long before a lane reaches a track).
 */
export async function runAnalysisJob(
  job: AnalysisJob,
  lookup: PreviewLookup,
  recheck = false,
): Promise<TrackFeatures | null> {
  const { track } = job
  let prev = job.prev
  if (recheck) {
    const now = await getFeatures(track.id)
    if (now && !isOutdated(now)) return null
    if (now) prev = now
  }
  const url = lookup.urls.get(track.id)
  if (!url) {
    // A top-up whose preview has gone keeps its old record.
    if (prev) return null
    // No catalog entry / no preview clip: tombstone it, so it stops counting
    // toward "N/M analyzed" and isn't retried (until its TTL). Only when the
    // catalog ANSWERED: a failed lookup (offline, 429, expired token) stays
    // retryable, like fetch/decode errors.
    const reason = noPreviewReason(track, lookup)
    if (!reason) return null
    const tomb = makeTombstone(track.id, reason)
    await setFeatures(tomb).catch(() => {})
    return tomb
  }
  if (!beginAnalysis(track.id)) return null // another pass owns it
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const decoded = await getSharedAudioContext().decodeAudioData(await res.arrayBuffer())
    // degara on both passes: multifeature measured no more accurate at ~3× the
    // cost, and one method keeps BPMs consistent (the two disagreed by an
    // octave on ~10% of clips).
    const features = await analyzeAudioBuffer(track.id, decoded, 'degara', prev)
    await setFeatures(features)
    return features
  } catch {
    return null // CORS, decode or worker error
  } finally {
    endAnalysis(track.id)
  }
}

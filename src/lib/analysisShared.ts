// Shared analysis resources so the active-tape pass and the background pass
// don't each set up their own decoder or double-analyze the same track.

/** Essentia's RhythmExtractor2013 has no sampleRate parameter and assumes 44.1 kHz. */
export const ANALYSIS_RATE = 44100

let decodeCtx: OfflineAudioContext | null = null

/**
 * One OfflineAudioContext at 44.1 kHz, used only to decode preview clips:
 * decodeAudioData resamples to its context's rate, so clips come out at the
 * rate the analysis needs in one step. (Decoding in a real-time AudioContext
 * produced the output device's rate, 48 kHz on some devices, and every clip
 * was then re-rendered to 44.1 kHz: two resamplings, and the audio device
 * opened for nothing.) Never rendered, never closed.
 */
export function getDecodeContext(): OfflineAudioContext {
  decodeCtx ??= new OfflineAudioContext(1, 1, ANALYSIS_RATE)
  return decodeCtx
}

const inFlight = new Set<string>()

/** Claim a track for analysis. Returns false if another pass is already on it. */
export function beginAnalysis(id: string): boolean {
  if (inFlight.has(id)) return false
  inFlight.add(id)
  return true
}

/** Release a track once analysis (or its failure) is done. */
export function endAnalysis(id: string): void {
  inFlight.delete(id)
}

// The active-tape pass holds this while it has tracks left; the background
// pass waits for it before each track, so its lanes don't compete for the
// network, decoding and workers while the inserted tape is still unanalyzed.
let activeHolds = 0
let idleWaiters: (() => void)[] = []

/** Mark the active-tape pass busy. Call the returned function once, when it stops. */
export function holdActive(): () => void {
  activeHolds++
  let released = false
  return () => {
    if (released) return
    released = true
    activeHolds--
    if (activeHolds === 0) {
      const waiters = idleWaiters
      idleWaiters = []
      for (const resolve of waiters) resolve()
    }
  }
}

/** Resolves when the active-tape pass has nothing left to analyze. */
export function whenActiveIdle(): Promise<void> {
  if (activeHolds === 0) return Promise.resolve()
  return new Promise((resolve) => idleWaiters.push(resolve))
}

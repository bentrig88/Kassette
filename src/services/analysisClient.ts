/**
 * Main-thread client for the analysis worker pool.
 *
 * Decoding stays on the main thread (native + async; lib/analysisShared's
 * decode context already yields 44.1 kHz), the channels are averaged to mono
 * and the PCM is transferred to a worker, which runs the heavy DSP
 * (Essentia.js WASM). 44100 Hz is required: Essentia's RhythmExtractor2013 has
 * no sampleRate parameter and assumes it.
 *
 * Scheduling: each worker runs one clip at a time, and clips wait HERE, in a
 * two-level priority queue, rather than in the workers' message queues, so a
 * request for the active tape always goes to the next free worker ahead of any
 * background request (with plain round-robin posting, the background pass
 * slowed the active tape by ~30% in the audit's model). The global `pending`
 * map is keyed by `reqId` (monotonically increasing, unique across the pool),
 * so responses route correctly regardless of which worker handled them.
 */
import type { TrackFeatures } from './featureCache'
import type { RhythmMethod } from './audioAnalysis'
import { ANALYSIS_RATE } from '../lib/analysisShared'

export type AnalysisPriority = 'active' | 'background'

interface WorkerResponse {
  reqId: number
  features?: TrackFeatures
  error?: string
}

interface Request {
  reqId: number
  message: object
  transfer: Transferable[]
  resolve: (f: TrackFeatures) => void
  reject: (e: unknown) => void
}

// Global seq + pending map — reqIds are unique across all workers in the pool.
// Each entry records its owning worker so a worker-level failure only rejects
// that worker's in-flight request, not the whole pool's.
let seq = 0
const pending = new Map<number, { resolve: (f: TrackFeatures) => void; reject: (e: unknown) => void; worker: Worker }>()
const waiting: Record<AnalysisPriority, Request[]> = { active: [], background: [] }

// Worker pool. Each worker holds its own Essentia WASM heap (35–60 MB), so
// the pool stays at 4 even on many-core machines.
const POOL_SIZE = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1))
let workers: Worker[] | null = null
const busy = new Set<Worker>()

function makeWorker(): Worker {
  const w = new Worker(new URL('../workers/analysis.worker.ts', import.meta.url), { type: 'module' })
  w.onmessage = (e: MessageEvent<WorkerResponse>) => {
    const { reqId, features, error } = e.data
    const entry = pending.get(reqId)
    if (entry) {
      pending.delete(reqId)
      if (features) entry.resolve(features)
      else entry.reject(new Error(error ?? 'analysis failed'))
    }
    busy.delete(w)
    pump()
  }
  w.onerror = (e) => {
    // A worker-level failure can't be tied to ONE request, but it can be tied
    // to this worker — reject only its in-flight request; siblings continue.
    for (const [reqId, entry] of pending) {
      if (entry.worker !== w) continue
      pending.delete(reqId)
      entry.reject(e.error ?? new Error('analysis worker error'))
    }
    busy.delete(w)
    pump()
  }
  return w
}

/** Hand waiting requests to free workers, active ones first. */
function pump(): void {
  workers ??= Array.from({ length: POOL_SIZE }, makeWorker)
  for (const w of workers) {
    if (busy.has(w)) continue
    const req = waiting.active.shift() ?? waiting.background.shift()
    if (!req) return
    busy.add(w)
    pending.set(req.reqId, { resolve: req.resolve, reject: req.reject, worker: w })
    w.postMessage(req.message, req.transfer)
  }
}

/** Average a decoded buffer's channels to mono PCM at ANALYSIS_RATE. */
async function toMonoPCM(buffer: AudioBuffer): Promise<Float32Array> {
  if (buffer.sampleRate !== ANALYSIS_RATE) {
    // Not from the shared decode context: resample with an offline render.
    const length = Math.max(1, Math.ceil(buffer.duration * ANALYSIS_RATE))
    const offline = new OfflineAudioContext(1, length, ANALYSIS_RATE)
    const src = offline.createBufferSource()
    src.buffer = buffer
    src.connect(offline.destination)
    src.start()
    buffer = await offline.startRendering()
  }
  const channels = buffer.numberOfChannels
  // .slice() gives a standalone ArrayBuffer we can transfer without harming
  // the AudioBuffer's internal storage.
  const mono = buffer.getChannelData(0).slice()
  if (channels > 1) {
    for (let c = 1; c < channels; c++) {
      const data = buffer.getChannelData(c)
      for (let i = 0; i < mono.length; i++) mono[i] += data[i]
    }
    const scale = 1 / channels
    for (let i = 0; i < mono.length; i++) mono[i] *= scale
  }
  return mono
}

/**
 * Downmix `buffer` and run feature analysis in the worker pool. Rejects if the
 * worker reports an error (callers already skip failed tracks).
 *
 * `method`: 'degara' (both analysis passes) or 'multifeature' (~3× slower,
 * adds a confidence; kept for experiments — see analyzePCM).
 * `prev`: an outdated record to top up instead of a full analysis.
 * `priority`: 'active' (the inserted tape) is always dispatched before
 * 'background'.
 */
export async function analyzeAudioBuffer(
  id: string,
  buffer: AudioBuffer,
  method: RhythmMethod = 'degara',
  prev?: TrackFeatures,
  priority: AnalysisPriority = 'active',
): Promise<TrackFeatures> {
  const samples = await toMonoPCM(buffer)
  const reqId = ++seq
  return new Promise<TrackFeatures>((resolve, reject) => {
    waiting[priority].push({
      reqId,
      message: { reqId, id, samples, sampleRate: ANALYSIS_RATE, method, prev },
      transfer: [samples.buffer],
      resolve,
      reject,
    })
    pump()
  })
}

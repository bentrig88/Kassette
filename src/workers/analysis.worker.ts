/**
 * Dedicated worker: runs the CPU-bound audio DSP off the main thread.
 * Receives raw mono PCM (transferred), returns TrackFeatures via analysisClient.
 */
import { analyzePCM } from '../services/audioAnalysis'
import type { RhythmMethod } from '../services/audioAnalysis'
import type { TrackFeatures } from '../services/featureCache'

interface AnalyzeRequest {
  reqId: number
  id: string
  samples: Float32Array
  sampleRate: number
  method?: RhythmMethod
  prev?: TrackFeatures // outdated record to top up (see analyzePCM)
}

// `self.postMessage` is typed for Window under the DOM lib; cast to the worker shape.
const post = (msg: unknown) => (self as unknown as { postMessage: (m: unknown) => void }).postMessage(msg)

self.onmessage = async (e: MessageEvent<AnalyzeRequest>) => {
  const { reqId, id, samples, sampleRate, method, prev } = e.data
  try {
    const features = await analyzePCM(id, samples, sampleRate, method, prev)
    post({ reqId, features })
  } catch (err) {
    post({ reqId, error: String(err) })
  }
}

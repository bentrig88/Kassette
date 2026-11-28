/**
 * Level-independent spectral flux: how much the spectrum's SHAPE changes from
 * frame to frame (2048-sample Hann frames, hop 1024, at 44.1 kHz). Each
 * magnitude spectrum is L1-normalised before differencing, so the value doesn't
 * move with the clip's mastering level (a −6 dB copy gives the same number);
 * the mean of the half-rectified differences is "how busy" the music is.
 *
 * On the audit's 52 energy-labelled preview clips it was the strongest single
 * Energy signal measured (AUC 0.93; loudness 0.82, onset rate 0.79). Plain JS
 * (a radix-2 FFT), ~70 ms per 30 s clip; it runs in the analysis worker.
 */
const N = 2048
const HOP = 1024
const BINS = N / 2 + 1

let tables: { rev: Uint32Array; cos: Float64Array; sin: Float64Array; win: Float64Array } | null = null
function getTables() {
  if (tables) return tables
  const bits = Math.log2(N)
  const rev = new Uint32Array(N)
  for (let i = 0; i < N; i++) {
    let r = 0
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
    rev[i] = r
  }
  const cos = new Float64Array(N / 2)
  const sin = new Float64Array(N / 2)
  for (let i = 0; i < N / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / N)
    sin[i] = -Math.sin((2 * Math.PI * i) / N)
  }
  const win = new Float64Array(N)
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1))
  tables = { rev, cos, sin, win }
  return tables
}

/** Mean level-normalised spectral flux of mono 44.1 kHz PCM (0 for clips shorter than two frames). */
export function spectralFlux(pcm: Float32Array): number {
  const { rev, cos, sin, win } = getTables()
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  let prev = new Float64Array(BINS)
  let cur = new Float64Array(BINS)
  let havePrev = false
  let sum = 0
  let frames = 0
  for (let start = 0; start + N <= pcm.length; start += HOP) {
    for (let i = 0; i < N; i++) {
      re[rev[i]] = pcm[start + i] * win[i]
      im[rev[i]] = 0
    }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1
      const step = N / size
      for (let i = 0; i < N; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j
          const b = a + half
          const tr = re[b] * cos[k] - im[b] * sin[k]
          const ti = re[b] * sin[k] + im[b] * cos[k]
          re[b] = re[a] - tr
          im[b] = im[a] - ti
          re[a] += tr
          im[a] += ti
        }
      }
    }
    let total = 0
    for (let k = 0; k < BINS; k++) {
      cur[k] = Math.hypot(re[k], im[k])
      total += cur[k]
    }
    if (total <= 1e-9) {
      havePrev = false // digital silence: no shape to compare
      continue
    }
    for (let k = 0; k < BINS; k++) cur[k] /= total
    if (havePrev) {
      let d = 0
      for (let k = 0; k < BINS; k++) {
        const x = cur[k] - prev[k]
        if (x > 0) d += x
      }
      sum += d
      frames++
    }
    const t = prev
    prev = cur
    cur = t
    havePrev = true
  }
  return frames > 0 ? sum / frames : 0
}

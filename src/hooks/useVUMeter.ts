import { useEffect, useRef, useState } from 'react'
import { vuStep, vuTarget } from '../lib/vuModel'
import type { VuMusic } from '../lib/vuModel'

const BAR_COUNT = 12

/**
 * The VU meter's bars while playing.
 * Try-it mode passes `getAnalyser` (previews aren't protected) and the bars
 * follow the real spectrum. Signed in, DRM-protected content prevents Web
 * Audio tapping, so `music` (the playing track's tempo + Energy) drives a
 * model (lib/vuModel.ts) through VU ballistics; every bar reads that level.
 * With neither, pseudo-random values seeded by time.
 */
export function useVUMeter(isPlaying: boolean, getAnalyser?: () => AnalyserNode | null, music?: VuMusic) {
  const [bars, setBars] = useState<number[]>(new Array(BAR_COUNT).fill(0))
  const rafRef = useRef<number | null>(null)
  const lastTimeRef = useRef(0)
  const getAnalyserRef = useRef(getAnalyser)
  const binsRef = useRef<Uint8Array<ArrayBuffer> | null>(null)
  const musicRef = useRef(music)
  const levelRef = useRef(0)
  const lastModelTimeRef = useRef(0)
  useEffect(() => { getAnalyserRef.current = getAnalyser; musicRef.current = music })

  useEffect(() => {
    if (!isPlaying) {
      // Animate bars falling to zero
      let falling = true
      function fall() {
        setBars((prev) => {
          const next = prev.map((v) => Math.max(0, v - 0.08))
          falling = next.some((v) => v > 0)
          return next
        })
        if (falling) {
          rafRef.current = requestAnimationFrame(fall)
        }
      }
      rafRef.current = requestAnimationFrame(fall)
      return () => {
        if (rafRef.current) cancelAnimationFrame(rafRef.current)
      }
    }

    // Animate VU bars: the real spectrum, else the music model, else pseudo-random values
    levelRef.current = 0
    lastModelTimeRef.current = performance.now()
    function animate(time: number) {
      const analyser = getAnalyserRef.current?.() ?? null
      const music = musicRef.current
      if (!analyser && music) {
        // Ballistics need every frame's dt; the bars update at ~30 fps.
        const dt = (time - lastModelTimeRef.current) / 1000
        lastModelTimeRef.current = time
        levelRef.current = vuStep(levelRef.current, vuTarget(time / 1000, music), dt)
        if (time - lastTimeRef.current > 33) {
          lastTimeRef.current = time
          setBars(new Array(BAR_COUNT).fill(levelRef.current))
        }
      } else if (time - lastTimeRef.current > (analyser ? 50 : 80)) {
        lastTimeRef.current = time
        if (analyser) {
          if (binsRef.current?.length !== analyser.frequencyBinCount) {
            binsRef.current = new Uint8Array(analyser.frequencyBinCount)
          }
          setBars(spectrumBars(analyser, binsRef.current))
        } else {
          setBars(generateBars(time))
        }
      }
      rafRef.current = requestAnimationFrame(animate)
    }

    rafRef.current = requestAnimationFrame(animate)
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
  }, [isPlaying])

  return bars
}

const LOW_HZ = 60
const HIGH_HZ = 16000
const BAR_GAIN = 1.0

/** 12 log-spaced bands from ~60 Hz to ~16 kHz, each the band's mean level, 0–1. */
function spectrumBars(analyser: AnalyserNode, bins: Uint8Array<ArrayBuffer>): number[] {
  analyser.getByteFrequencyData(bins)
  const binHz = analyser.context.sampleRate / 2 / bins.length
  const bars: number[] = []
  for (let i = 0; i < BAR_COUNT; i++) {
    const f0 = LOW_HZ * Math.pow(HIGH_HZ / LOW_HZ, i / BAR_COUNT)
    const f1 = LOW_HZ * Math.pow(HIGH_HZ / LOW_HZ, (i + 1) / BAR_COUNT)
    const b0 = Math.min(bins.length - 1, Math.floor(f0 / binHz))
    const b1 = Math.min(bins.length, Math.max(b0 + 1, Math.ceil(f1 / binHz)))
    let sum = 0
    for (let b = b0; b < b1; b++) sum += bins[b]
    bars.push(Math.min(1, (sum / (b1 - b0) / 255) * BAR_GAIN))
  }
  return bars
}

function generateBars(seed: number): number[] {
  const bars: number[] = []
  // Simple LCG-based pseudo random for smooth-ish animation
  let s = Math.floor(seed / 100)
  for (let i = 0; i < BAR_COUNT; i++) {
    s = (s * 1664525 + 1013904223) & 0xffffffff
    const base = Math.abs(s) / 0xffffffff
    // Shape: more energy in mid frequencies (bars 3-8)
    const shape = 1 - Math.abs((i - BAR_COUNT / 2) / (BAR_COUNT / 2)) * 0.4
    bars.push(Math.min(1, base * shape * 1.3))
  }
  return bars
}

import type { AudioQuality } from '../types/music'
import { HISS_GAIN } from '../lib/tapeCharacter'
import { CUTOFF } from '../lib/tapeQuality'

/**
 * Tape hiss: looped white noise in its own AudioContext, like the motor sound
 * — Apple's DRM can't block it, and it doesn't touch the music's signal path.
 * MID adds a light hiss, LO a clear one, HI none. Like hiss coming off a real
 * tape, it goes through the same treble roll-off as the music (the LO / MID
 * cutoff); a fixed 2–12 kHz band refilled exactly the treble the LO filter
 * removes, so LO stopped sounding narrow.
 */

// Long enough that the loop doesn't read as a repeating swish in quiet passages (~1.9 MB at 48 kHz).
const NOISE_SECONDS = 10
const HIGH_PASS_HZ = 300 // no rumble
const HISS_Q = 0.7071 // gentle roll-off: the music filter's resonant Q whistles on noise
const RAMP_TAU = 0.03 // s — gain changes glide, so the switch and knob never click

let ctx: AudioContext | null = null
let gain: GainNode | null = null
let input: AudioNode | null = null // the filter chain's first node
let lowPassNode: BiquadFilterNode | null = null
let source: AudioBufferSourceNode | null = null
let noise: AudioBuffer | null = null
let target = 0
/** Web Audio refused (disabled, or the browser's audio-context limit): stay silent, never throw. */
let unavailable = false

function ensureGraph(): AudioContext {
  if (ctx && gain && noise) return ctx
  ctx = new AudioContext()
  const buffer = ctx.createBuffer(1, NOISE_SECONDS * ctx.sampleRate, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  noise = buffer
  const highPass = ctx.createBiquadFilter()
  highPass.type = 'highpass'
  highPass.frequency.value = HIGH_PASS_HZ
  const lowPass = ctx.createBiquadFilter()
  lowPass.type = 'lowpass'
  lowPass.frequency.value = CUTOFF.lo.frequency
  lowPass.Q.value = HISS_Q
  gain = ctx.createGain()
  gain.gain.value = 0
  highPass.connect(lowPass)
  lowPass.connect(gain)
  gain.connect(ctx.destination)
  input = highPass
  lowPassNode = lowPass
  return ctx
}

function startSource(c: AudioContext): void {
  if (source || !noise || !input) return
  source = c.createBufferSource()
  source.buffer = noise
  source.loop = true
  source.connect(input)
  source.start()
}

function stopSource(): void {
  if (!source) return
  try { source.stop() } catch { /* already stopped */ }
  source.disconnect()
  source = null
}

/** Drive the hiss: on while the tape runs at MID/LO, at HISS_GAIN × volume. */
export function setTapeHiss({ running, quality, volume }: { running: boolean; quality: AudioQuality; volume: number }): void {
  if (unavailable) return
  try {
    applyHiss(running, quality, volume)
  } catch {
    // A throw here would unmount the whole app (it runs in a React effect).
    unavailable = true
    stopSource()
  }
}

function applyHiss(running: boolean, quality: AudioQuality, volume: number): void {
  target = running ? HISS_GAIN[quality] * Math.max(0, Math.min(1, volume)) : 0
  if (target === 0) {
    if (gain && ctx) gain.gain.setTargetAtTime(0, ctx.currentTime, RAMP_TAU)
    stopSource()
    return
  }
  const c = ensureGraph()
  if (c.state === 'suspended') void c.resume()
  lowPassNode!.frequency.setTargetAtTime(CUTOFF[quality].frequency, c.currentTime, RAMP_TAU)
  startSource(c)
  gain!.gain.setTargetAtTime(target, c.currentTime, RAMP_TAU)
}

/** The hiss low-pass corner in Hz (null before first use) — for checks. */
export function tapeHissCutoff(): number | null {
  return lowPassNode ? Math.round(lowPassNode.frequency.value) : null
}

/** Length of the noise loop in seconds (null before first use) — for checks. */
export function tapeHissLoopSeconds(): number | null {
  return noise?.duration ?? null
}

/** The hiss gain being aimed at right now (0 when silent) — for checks. */
export function tapeHissLevel(): number {
  return source ? target : 0
}

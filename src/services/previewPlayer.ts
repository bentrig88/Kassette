import type { AudioQuality } from '../types/music'
import { CUTOFF } from '../lib/tapeQuality'
import { PLAYBACK_STATES as S } from '../lib/playbackStates'

/** A queue item the preview player can play: a MediaItem plus its 30 s clip. */
export type PreviewItem = MusicKit.MediaItem & { previewUrl: string }

type Listener = (...args: unknown[]) => void

/**
 * Try-it mode's player: the slice of MusicKit's instance the deck uses,
 * playing preview clips through one <audio> element. It emits MusicKit's
 * state sequence (loading → playing, paused, stopped, waiting, completed)
 * and fires `nowPlayingItemDidChange` when an item starts playing, so
 * CassettePlayer, playQueueFrom and the queue logic run unchanged.
 *
 * Previews aren't DRM-protected, so its own Web Audio graph (built in
 * prime(), inside a click) gives the tape filter and a real analyser.
 */
export class PreviewPlayer implements MusicKit.MusicKitInstance {
  readonly element: HTMLAudioElement
  isAuthorized = false
  playbackState: number = S.stopped
  nowPlayingItem: MusicKit.MediaItem | null = null
  queue: MusicKit.Queue = { items: [], position: 0, length: 0 }
  api: MusicKit.API = { music: () => Promise.reject(new Error('no catalog API in try mode')) }

  private listeners = new Map<string, Set<Listener>>()
  /** Bumped by setQueue / stop / item loads: async work from an older token does nothing. */
  private token = 0
  /** Queue position whose nowPlayingItemDidChange has fired (-1 = none since setQueue). */
  private announced = -1
  private quality: AudioQuality = 'hi'
  private ctx: AudioContext | null = null
  private filter: BiquadFilterNode | null = null
  private analyser: AnalyserNode | null = null

  constructor() {
    const el = document.createElement('audio')
    el.crossOrigin = 'anonymous' // previews send ACAO: *; without this Web Audio outputs silence
    el.preload = 'auto'
    // Tape fast-forward: let 8× playback raise the pitch (browsers keep it by default).
    el.preservesPitch = false
    ;(el as HTMLAudioElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch = false
    el.style.display = 'none'
    el.setAttribute('data-kassette-preview', '')
    document.body.appendChild(el)
    this.element = el

    // (A `playing` queued before a stop/pause must not flip the state back.)
    el.addEventListener('playing', () => { if (!el.paused) this.setState(S.playing) })
    // Only `waiting` means playback halted for data. `stalled` just means the
    // network went quiet — buffered audio keeps playing and no `playing`
    // follows — so mapping it left the deck in "loading" over live music.
    el.addEventListener('waiting', () => { if (this.playbackState === S.playing) this.setState(S.waiting) })
    el.addEventListener('ended', () => this.advance())
    // A clip that fails mid-tape is skipped, never left stalling.
    // (`element.error` resets when a new src loads, so a stale event is ignored.)
    el.addEventListener('error', () => {
      if (this.isActive() && this.element.error) this.advance()
    })
  }

  // --- MusicKit surface -----------------------------------------------------

  get volume(): number { return this.element.volume }
  set volume(v: number) { this.element.volume = Math.max(0, Math.min(1, v)) }

  get currentPlaybackTime(): number { return this.element.currentTime }
  get currentPlaybackDuration(): number {
    const d = this.element.duration
    return Number.isFinite(d) ? d : 0
  }

  async setQueue(options: MusicKit.QueueOptions): Promise<MusicKit.Queue> {
    this.token++
    this.element.pause()
    // A new queue starts from stopped, so the play() that follows (Next / Prev /
    // window re-sync while playing or paused) starts its first item. Silent: the
    // deck then sees loading → playing, never a stopped flicker in between.
    this.playbackState = S.stopped
    const items = (options.items ?? []) as MusicKit.MediaItem[]
    this.queue = { items, position: 0, length: items.length }
    this.announced = -1
    if (items.length > 0) this.load(0)
    else {
      this.nowPlayingItem = null
      this.element.removeAttribute('src')
      this.element.load()
    }
    return this.queue
  }

  async play(): Promise<void> {
    if (this.queue.items.length === 0) return
    if (this.playbackState === S.paused) {
      const token = this.token
      try { await this.element.play() } catch { if (token === this.token) this.setState(S.paused) }
      return
    }
    if (this.isActive()) return // already loading / playing
    if (this.element.error) { this.advance(); return } // the clip failed while preloading
    await this.startPlayback()
  }

  pause(): void {
    if (!this.isActive()) return
    this.element.pause()
    this.setState(S.paused)
  }

  stop(): void {
    this.token++
    this.element.pause()
    if (this.element.getAttribute('src')) this.element.currentTime = 0
    this.setState(S.stopped)
  }

  async seekToTime(time: number): Promise<void> {
    if (this.element.getAttribute('src')) this.element.currentTime = Math.max(0, time)
  }

  async authorize(): Promise<string> { return '' }
  async unauthorize(): Promise<void> {}
  async changeToMediaAtIndex(): Promise<void> {}
  async skipToNextItem(): Promise<void> {}
  async skipToPreviousItem(): Promise<void> {}

  addEventListener(event: string, callback: Listener): void {
    let set = this.listeners.get(event)
    if (!set) this.listeners.set(event, (set = new Set()))
    set.add(callback)
  }

  removeEventListener(event: string, callback: Listener): void {
    this.listeners.get(event)?.delete(callback)
  }

  // --- Try-mode extras ------------------------------------------------------

  /**
   * Call synchronously inside a click: builds the Web Audio graph on first use
   * (element → low-pass → speakers, element → analyser) and resumes a
   * suspended context, so the browser lets the sound out.
   */
  prime(): void {
    if (!this.ctx) {
      try {
        const ctx = new AudioContext()
        const source = ctx.createMediaElementSource(this.element)
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.value = CUTOFF[this.quality].frequency
        filter.Q.value = CUTOFF[this.quality].Q
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 256
        analyser.smoothingTimeConstant = 0.6
        // A wider window than the default −100…−30 dB, which pins loud masters at the top.
        analyser.minDecibels = -90
        analyser.maxDecibels = -20
        source.connect(filter)
        filter.connect(ctx.destination)
        source.connect(analyser)
        this.ctx = ctx
        this.filter = filter
        this.analyser = analyser
      } catch {
        // No Web Audio: the element still plays straight to the speakers.
      }
    }
    if (this.ctx?.state === 'suspended') void this.ctx.resume()
  }

  setQuality(q: AudioQuality): void {
    this.quality = q
    if (!this.filter || !this.ctx) return
    this.filter.frequency.setTargetAtTime(CUTOFF[q].frequency, this.ctx.currentTime, 0.05)
    this.filter.Q.setTargetAtTime(CUTOFF[q].Q, this.ctx.currentTime, 0.05)
  }

  getAnalyser(): AnalyserNode | null { return this.analyser }

  get filterFrequency(): number | null { return this.filter?.frequency.value ?? null }

  // --- internals ------------------------------------------------------------

  private isActive(): boolean {
    const s = this.playbackState
    return s === S.loading || s === S.playing || s === S.waiting
  }

  private load(position: number): void {
    this.token++
    this.queue.position = position
    const item = this.queue.items[position] as PreviewItem
    this.nowPlayingItem = item
    this.element.src = item.previewUrl
  }

  /** Announce the item (once per position), then loading → playing. */
  private async startPlayback(): Promise<void> {
    if (this.announced !== this.queue.position) {
      this.announced = this.queue.position
      this.emit('nowPlayingItemDidChange')
    }
    const token = this.token
    this.setState(S.loading)
    try {
      await this.element.play()
    } catch (err) {
      if (token !== this.token) return
      const name = err instanceof DOMException ? err.name : ''
      if (name === 'AbortError') return // interrupted by pause / a new load
      if (name === 'NotAllowedError') { this.setState(S.stopped); return } // no gesture: never a latched Play
      this.advance() // unplayable clip: skip it
    }
  }

  /** Next item in the window, or `completed` at its end (the deck loads the next window). */
  private advance(): void {
    const next = this.queue.position + 1
    if (next < this.queue.items.length) {
      this.load(next)
      void this.startPlayback()
    } else {
      this.token++
      this.setState(S.completed)
    }
  }

  private setState(state: number): void {
    if (this.playbackState === state) return
    this.playbackState = state
    this.emit('playbackStateDidChange')
  }

  private emit(event: string): void {
    for (const f of this.listeners.get(event) ?? []) f()
  }
}

let instance: PreviewPlayer | null = null

/** The one preview player (its <audio> element is created on first use). */
export function getPreviewPlayer(): PreviewPlayer {
  return (instance ??= new PreviewPlayer())
}

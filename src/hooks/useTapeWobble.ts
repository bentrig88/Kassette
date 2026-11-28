import { useEffect } from 'react'
import type { AudioQuality } from '../types/music'
import { TAPE_WOBBLE_ENABLED, WOBBLE, wobbleRate } from '../lib/tapeCharacter'
import { getPlaybackElement } from '../services/appleMusic'

/** DEV A/B switch (`__kassetteTape.wobble(on)`); null = TAPE_WOBBLE_ENABLED. */
let override: boolean | null = null
export function setWobbleOverride(on: boolean | null): void { override = on }
function wobbleEnabled(): boolean { return override ?? TAPE_WOBBLE_ENABLED }

/** Further from 1 than any wobble: someone else (FF's 8×) owns the rate — leave it. */
const FOREIGN_RATE = 0.05

function setPitchKeeping(el: HTMLMediaElement, on: boolean): void {
  el.preservesPitch = on
  ;(el as HTMLMediaElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch = on
}

// Each element's own pitch-keeping before the wobble took it over (MusicKit's
// element keeps pitch; the preview player's doesn't, for its chipmunk FF), so
// leaving the wobble restores exactly what was there — HI stays unchanged.
const ownPitchKeeping = new WeakMap<HTMLMediaElement, boolean>()

function takeOverPitch(el: HTMLMediaElement): void {
  if (!ownPitchKeeping.has(el)) ownPitchKeeping.set(el, el.preservesPitch)
  if (el.preservesPitch) setPitchKeeping(el, false)
}

/** Back to normal speed and the element's own pitch-keeping (unless FF owns the rate). */
function leaveWobble(): void {
  const el = getPlaybackElement()
  if (!el) return
  if (Math.abs(el.playbackRate - 1) <= FOREIGN_RATE && el.playbackRate !== 1) el.playbackRate = 1
  const own = ownPitchKeeping.get(el)
  if (own !== undefined) {
    if (el.preservesPitch !== own) setPitchKeeping(el, own)
    ownPitchKeeping.delete(el)
  }
}

/**
 * Wow & flutter: wobbles the playing element's playbackRate (pitch-keeping
 * off, so it's heard) while the tape plays at MID or LO. Paused while FF or
 * rewind is held (`held`: they own the rate), and back to exactly 1 when
 * stopped, switched to HI, or the page is hidden (no frames run there, so a
 * frozen 1.003 would play the music off-speed in the background).
 */
export function useTapeWobble(running: boolean, quality: AudioQuality, held: boolean): void {
  useEffect(() => {
    if (!running || held || WOBBLE[quality].wow === 0) {
      if (!held) leaveWobble() // held: FF/rewind own the rate (and FF chipmunks at MID/LO)
      return
    }
    const t0 = performance.now()
    let raf = 0
    const tick = () => {
      const el = getPlaybackElement() // re-read: MusicKit may swap or reset its element
      if (el && Math.abs(el.playbackRate - 1) <= FOREIGN_RATE) {
        if (wobbleEnabled() && !document.hidden) {
          takeOverPitch(el)
          el.playbackRate = wobbleRate((performance.now() - t0) / 1000, quality)
        } else {
          leaveWobble()
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    const onVisibility = () => { if (document.hidden) leaveWobble() }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [running, quality, held])
}

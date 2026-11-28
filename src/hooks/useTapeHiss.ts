import { useEffect } from 'react'
import type { AudioQuality } from '../types/music'
import { setTapeHiss } from '../services/tapeHiss'

/** Tape hiss while the tape runs (same condition as the motor), per LO/MID/HI × volume. */
export function useTapeHiss(running: boolean, quality: AudioQuality, volume: number): void {
  useEffect(() => {
    setTapeHiss({ running, quality, volume })
  }, [running, quality, volume])

  // Unmount (eject → player gone, sign out): silence.
  useEffect(() => () => setTapeHiss({ running: false, quality: 'hi', volume: 0 }), [])
}

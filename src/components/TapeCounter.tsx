import { useEffect, useState } from 'react'
import { sidePositionOf, usePlayerStore } from '../store/playerStore'
import type { PlayerState } from '../store/playerStore'
import { counterUnits } from '../lib/tapeSide'

/** How quickly the shown count catches up with the tape (s): NEXT / PREV spin it there. */
const CHASE_TAU_S = 0.12

/** Counter units the tape is at, relative to the RESET mark (unwrapped). */
function counterTarget(s: PlayerState): number {
  return counterUnits(sidePositionOf(s) / s.sideMs) - counterUnits(s.counterMarkMs / s.sideMs)
}

/** The three digits for a (possibly negative) count: below the mark it wraps to 999, 998… */
function wrap(units: number): number {
  return ((Math.floor(units + 1e-6) % 1000) + 1000) % 1000
}

/**
 * The tape counter in the deck's bottom-right corner (mirrors the logo): a
 * small screen in the main LCD's style with the side letter and a 000–999
 * count of the position on the side (lib/tapeSide.ts counterUnits — the same
 * curve as the 3D packs), plus RESET and AUTO-REV above it.
 */
export function TapeCounter({ onPress }: { onPress: () => void }) {
  const side = usePlayerStore((s) => s.side)
  const autoReverse = usePlayerStore((s) => s.autoReverse)
  const setAutoReverse = usePlayerStore((s) => s.setAutoReverse)
  const [reading, setReading] = useState(() => wrap(counterTarget(usePlayerStore.getState())))

  // The shown count chases the tape's position every animation frame, so a
  // jump (NEXT, PREV, a flip) spins the wheels instead of snapping. It only
  // runs while it is catching up; any store change wakes it. React re-renders
  // only when the three digits change (setReading bails out otherwise).
  useEffect(() => {
    let shown = counterTarget(usePlayerStore.getState())
    let raf = 0
    let last = 0
    const step = (now: number) => {
      raf = 0
      const target = counterTarget(usePlayerStore.getState())
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60
      last = now
      shown += (target - shown) * (1 - Math.exp(-dt / CHASE_TAU_S))
      if (Math.abs(target - shown) < 0.01) shown = target
      setReading(wrap(shown))
      if (shown !== target) raf = requestAnimationFrame(step)
      else last = 0
    }
    const wake = () => { if (!raf) raf = requestAnimationFrame(step) }
    const unsubscribe = usePlayerStore.subscribe(wake)
    wake()
    return () => { unsubscribe(); if (raf) cancelAnimationFrame(raf) }
  }, [])

  const digits = String(reading).padStart(3, '0')

  function reset() {
    onPress()
    const s = usePlayerStore.getState()
    s.setSide({ counterMarkMs: sidePositionOf(s) })
  }

  function toggleAutoReverse() {
    onPress()
    setAutoReverse(!autoReverse)
  }

  return (
    <>
      <div className="np-counter-labels">
        <button type="button" className="np-counter-btn" onClick={reset}>RESET</button>
        <button type="button" className="np-counter-btn" aria-pressed={autoReverse} onClick={toggleAutoReverse}>
          AUTO-REV
          <span className={`np-counter-led${autoReverse ? ' np-counter-led--on' : ''}`} aria-hidden="true" />
        </button>
      </div>
      <div className="np-counter" role="img" aria-label={`Tape counter ${digits}, side ${side}`}>
        <div className="np-counter-side" aria-hidden="true">
          <span className="np-counter-side-label">SIDE</span>
          <span className="np-counter-side-letter">{side}</span>
        </div>
        <div className="np-counter-digits" aria-hidden="true">
          {digits.split('').map((d, i) => <span key={i} className="np-counter-digit">{d}</span>)}
        </div>
      </div>
    </>
  )
}

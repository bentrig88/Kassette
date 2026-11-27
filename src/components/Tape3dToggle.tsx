import { setTape3d, useTape3d } from '../hooks/useTape3d'

/**
 * Dev button (bottom-right, LEFT of the ⚙ BackgroundDebug button) switching the
 * loading-screen tape between the 2D composite and the experimental 3D model.
 * Sits beside ⚙ rather than above it: ⚙'s panel opens upward and would cover
 * a button stacked on top of it.
 */
export function Tape3dToggle() {
  const on = useTape3d()
  return (
    <div className="dbg-root dbg-root--tape3d">
      <button
        className={`dbg-toggle dbg-toggle--text${on ? ' dbg-toggle--on' : ''}`}
        onClick={() => setTape3d(!on)}
        title={on ? 'Loading tape: 3D (click for 2D)' : 'Loading tape: 2D (click for 3D)'}
        aria-label="Toggle 3D loading tape"
        aria-pressed={on}
      >
        {on ? '3D' : '2D'}
      </button>
    </div>
  )
}
